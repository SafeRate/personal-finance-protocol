/**
 * Builds the published distribution of registry/ into out/data/, for the R2 bucket behind data.personalfinanceprotocol.org:
 *   - every record as gzipped JSON at a path carrying a hash of its content, so a published file never changes;
 *   - tables keyed by county or tract also split by state (the first two digits of the key), so a lookup fetches one
 *     state, not the country, and as CSV for analysis;
 *   - index.json listing every file with its sha256, signed (ES256, detached JWS over the index's canonical hash) with
 *     the key in PFP_INDEX_SIGNING_KEY, and cosigned with ML-DSA (post-quantum) when PFP_INDEX_PQ_SIGNING_KEY holds an
 *     ML-DSA key's seed. keys.json carries the public keys to verify it.
 *
 *   doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/build-distribution.ts
 *   bun run scripts/build-distribution.ts --unsigned      (a local preview; the deploy script refuses to upload it)
 */
import { createHash, createPrivateKey } from "node:crypto";
import { mlDsaFromSeed, signClaims, type MlDsaAlg, type SignKey, type Signer } from "../src/protocol/signatures";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { canonicalHash } from "../src/protocol/mandates";
import { REGISTRY_LIMITS, QUESTION_SETS, GUIDELINES } from "../src/registryData";
import type { LimitTableT } from "../src/core/limits";

export type FileRef = { path: string; sha256: string; bytes: number };
export type IndexEntry = {
  kind: "limit-table" | "question-set" | "guideline" | "attributes"; id: string; recordHash: string; files: { full: FileRef; csv?: FileRef; shards?: Record<string, FileRef> };
  publisher?: string; limit?: string; keyedBy?: string; effectiveFrom?: string; effectiveTo?: string; checkedAt?: string; version?: string;
  nationalCents?: number; source?: unknown;
};
export type DistributionIndex = {
  protocol: "personal-finance"; kind: "registry-index"; publishedAt: string; entries: IndexEntry[];
  signature?: { format: "jws-es256" | "jws"; kid: string; token: string };
  cosignatures?: { format: "jws-es256" | "jws"; kid: string; token: string }[];
};

/**
 * Only tables whose source we may republish go into the public distribution. US government works (FHFA's and HUD's
 * files, from their .gov sites) may; Fannie Mae's and Freddie Mac's files carry terms that restrict redistribution, so
 * they stay out until the terms are cleared. Everything left out is named when the distribution is built.
 */
export const mayRepublish = (t: LimitTableT) => { try { return new URL(t.source.url ?? "").hostname.endsWith(".gov"); } catch { return false; } };

const sha = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");

/** The index's signed claims: a hash of everything but the signature. */
export const indexClaims = (index: DistributionIndex) => ({ typ: "pf-registry-index", indexHash: canonicalHash({ ...index, signature: undefined, cosignatures: undefined }) });

/** Signs the index; `also` cosigns it (an ML-DSA key alongside the ES256 one makes a hybrid signature). */
export function signIndex(index: DistributionIndex, key: SignKey, kid: string, also: Signer[] = []): DistributionIndex {
  const s = signClaims("pf-registry-index+jwt", indexClaims(index), { key, kid }, also);
  return { ...index, signature: { ...s.signature, kid }, ...(s.cosignatures ? { cosignatures: s.cosignatures.map((c, i) => ({ ...c, kid: also[i].kid })) } : {}) };
}

/**
 * The index's signers, from the secrets: the ES256 key (PKCS8 PEM) signs with the newest EC key in keys.json, and an
 * ML-DSA seed (base64url, 32 bytes), when set, cosigns with the newest AKP key there.
 */
export function indexSigners(pem: string, pqSeed?: string, file = "registry/keys.json"): { key: SignKey; kid: string; also: Signer[] } {
  const keys = (JSON.parse(readFileSync(file, "utf8")) as { keys: { kid: string; jwk: { kty: string; alg?: string } }[] }).keys;
  const ec = keys.filter((k) => k.jwk.kty === "EC").at(-1), pq = keys.filter((k) => k.jwk.kty === "AKP").at(-1);
  if (!ec) throw new Error(`${file} lists no EC key`);
  const also: Signer[] = [];
  if (pqSeed) {
    if (!pq) throw new Error(`PFP_INDEX_PQ_SIGNING_KEY is set but ${file} lists no ML-DSA key`);
    const sk = mlDsaFromSeed(pq.jwk.alg as MlDsaAlg, new Uint8Array(Buffer.from(pqSeed.trim(), "base64url")));
    if (Buffer.from(sk.publicKey.pub).toString("base64url") !== (pq.jwk as { pub?: string }).pub) throw new Error(`PFP_INDEX_PQ_SIGNING_KEY isn't the key ${pq.kid} in ${file}`);
    also.push({ key: sk.secretKey, kid: pq.kid });
  }
  return { key: createPrivateKey(pem.replace(/\\n/g, "\n")), kid: ec.kid, also };
}

/** Writes the distribution; returns its index. */
export function buildDistribution(out: string, opts: { key?: SignKey; kid?: string; also?: Signer[]; publishedAt: string }): DistributionIndex {
  rmSync(out, { recursive: true, force: true });
  const put = (base: string, ext: "json" | "csv", content: string): FileRef => {
    const hash = sha(content), path = `${base}.${hash.slice(0, 12)}.${ext}.gz`, gz = gzipSync(content, { level: 9 });
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), gz);
    return { path, sha256: sha(gz), bytes: gz.length };
  };
  const entries: IndexEntry[] = [];
  const withheld = REGISTRY_LIMITS.filter((t) => !mayRepublish(t)).map((t) => t.id);
  if (withheld.length) console.error(`left out of the public distribution (redistribution terms not cleared): ${withheld.join(", ")}`);
  for (const t of REGISTRY_LIMITS.filter(mayRepublish)) {
    const id = t.id.split(":")[1], base = `registry/limits/${id}`;
    const entry: IndexEntry = { kind: "limit-table", id: t.id, recordHash: canonicalHash(t), files: { full: put(base, "json", JSON.stringify(t)) },
      publisher: t.publisher, limit: t.limit, keyedBy: t.keyedBy, effectiveFrom: t.effectiveFrom, ...(t.effectiveTo ? { effectiveTo: t.effectiveTo } : {}),
      checkedAt: t.checkedAt, source: t.source, ...(t.nationalCents != null ? { nationalCents: t.nationalCents } : {}) };
    if (t.amountsCents) {
      const byState = new Map<string, Record<string, number>>();
      for (const [k, v] of Object.entries(t.amountsCents)) { const st = k.slice(0, 2); byState.set(st, { ...(byState.get(st) ?? {}), [k]: v }); }
      entry.files.shards = Object.fromEntries([...byState].sort(([a], [b]) => a.localeCompare(b)).map(([st, amounts]) =>
        [st, put(`${base}/${st}`, "json", JSON.stringify({ tableId: t.id, state: st, amountsCents: amounts }))]));
      entry.files.csv = put(base, "csv", ["key,amount_cents", ...Object.entries(t.amountsCents).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k},${v}`)].join("\n") + "\n");
    }
    entries.push(entry);
  }
  for (const s of QUESTION_SETS) entries.push({ kind: "question-set", id: s.id, version: s.version, recordHash: canonicalHash(s), files: { full: put(`registry/question-sets/${s.id.split(":")[1]}`, "json", JSON.stringify(s)) } });
  for (const g of GUIDELINES) entries.push({ kind: "guideline", id: g.id, version: g.version, recordHash: canonicalHash(g), files: { full: put(`registry/guidelines/${g.id.split(":")[1]}`, "json", JSON.stringify(g)) } });
  const attributes = JSON.parse(readFileSync("registry/attributes.json", "utf8"));
  entries.push({ kind: "attributes", id: "pfp:attributes", recordHash: canonicalHash(attributes), files: { full: put("registry/attributes", "json", JSON.stringify(attributes)) } });
  let index: DistributionIndex = { protocol: "personal-finance", kind: "registry-index", publishedAt: opts.publishedAt, entries };
  if (opts.key) index = signIndex(index, opts.key, opts.kid ?? "index", opts.also);
  writeFileSync(join(out, "index.json"), JSON.stringify(index, null, 2) + "\n");
  writeFileSync(join(out, "keys.json"), readFileSync("registry/keys.json"));
  return index;
}

if (process.argv[1]?.endsWith("build-distribution.ts")) {
  const unsigned = process.argv.includes("--unsigned"), pem = process.env.PFP_INDEX_SIGNING_KEY;
  if (!pem && !unsigned) { console.error("PFP_INDEX_SIGNING_KEY is not set: run under `doppler run -p personal-finance-protocol-api -c prd --`, or pass --unsigned for a local preview."); process.exit(1); }
  const index = buildDistribution("out/data", { publishedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"), ...(pem ? indexSigners(pem, process.env.PFP_INDEX_PQ_SIGNING_KEY) : {}) });
  console.log(`built out/data: ${index.entries.length} records, ${index.signature ? `signed with ${index.signature.kid}` : "UNSIGNED (preview only)"}`);
}
