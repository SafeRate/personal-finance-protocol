/**
 * The edge signer (0.80.1): signs with Web Crypto and @noble/post-quantum alone, so it runs in a Cloudflare Worker, and
 * what it signs is exactly what the verifiers check. Run in Bun, then inside workerd with no nodejs_compat.
 */
import { generateKeyPairSync } from "node:crypto";
import { createEdgeSigner, type EdgeSignerKeys, type PublishedKey } from "../src/signer";
import { generateMlDsa, mlDsaFromSeed, checkSigned } from "../src/protocol/signatures";
import { keysFromManifest, RecordKey, signRecord, verifyRecord } from "../src/protocol/registry";
import { propertyFactsIssues, signPropertyFacts } from "../src/protocol/propertyFacts";
import { expandPage } from "../src/protocol/registry";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const throwsWith = async (f: () => Promise<unknown>, text: string) => { try { await f(); return "didn't throw"; } catch (e) { const m = e instanceof Error ? e.message : String(e); return m.includes(text) ? "" : m; } };

const ecJwk = () => { const k = generateKeyPairSync("ec", { namedCurve: "P-256" }); return k.privateKey.export({ format: "jwk" }) as { kty: "EC"; crv: "P-256"; x: string; y: string; d: string }; };
const ec = ecJwk(), pq = generateMlDsa("ML-DSA-65");
const keys: EdgeSignerKeys = { es256: { kid: "rec-es256", jwk: ec }, mlDsa: { kid: "rec-mldsa65", alg: "ML-DSA-65", seed: pq.seed } };
const published: PublishedKey[] = [{ kid: "rec-es256", jwk: { kty: "EC", crv: "P-256", x: ec.x, y: ec.y } }, { kid: "rec-mldsa65", jwk: pq.jwk }];
const ring = keysFromManifest(published.map((k) => RecordKey.parse(k)));
const NOW = new Date().toISOString();

const record = {
  kind: "instrument-price" as const, publisherId: "example-markets:institution", publishedAt: "2026-12-18T21:00:00Z",
  record: { id: "example:px-912797xx0-2026-12-18", schemaVersion: "0.78.0", instrumentId: "example:ust-bill-912797xx0", asOf: "2026-12-18", source: "fedinvest", buy: 99.1, sell: 99.08, endOfDay: 99.09 },
};
const facts = {
  id: "pf-edge-1", schemaVersion: "0.79.0", service: { name: "Example Property Data", domain: "data.example" }, issuedAt: "2026-12-18T14:00:00Z",
  subject: { address: { line1: "100 Example St", state: "IL" }, latitude: 39.799, longitude: -89.644, matchPrecision: "exact" as const },
  facts: [{ attributeId: "flood_zone", value: "X", asOf: "2026-12-18", source: { kind: "third_party_estimate" as const } }],
};   // no `test`: the schema's default fills it in, and the signer must hash it the way the verifier does
const payloadOf = (t: string) => t.split(".")[1];

const signer = await createEdgeSigner(keys, published);
const r = await signer.signRecord(record);
report(verifyRecord(r, ring, NOW).length === 0, "edge signer: a published record it signs passes verifyRecord", verifyRecord(r, ring, NOW).join("; "));
report(verifyRecord(JSON.parse(JSON.stringify(r)), ring, NOW).length === 0, "edge signer: still verifies after a JSON round trip");
const nodeR = signRecord(record, generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey, "x");
report(payloadOf(r.signature.token) === payloadOf(nodeR.signature.token), "edge signer: its record claims are byte for byte the package's own signRecord's");
const hybrid = checkSigned(r.signature, r.cosignatures, ring, NOW, "the publisher's", "pf-record+jwt");
report(hybrid.ok && hybrid.all.map((c) => c.alg).sort().join(",") === "ES256,ML-DSA-65", "edge signer: every signature is hybrid, ES256 and ML-DSA, over one payload");

const pf = await signer.signPropertyFacts(facts);
const svc = (d: string) => (d === "data.example" ? ring : undefined);
report(propertyFactsIssues(pf, svc, NOW).length === 0, "edge signer: property facts it signs pass propertyFactsIssues", propertyFactsIssues(pf, svc, NOW).join("; "));
report(pf.test === false, "edge signer: property facts are read through the schema first (test: false filled in)");
const nodePf = signPropertyFacts(facts, generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey, "x");
report(payloadOf(pf.signature.token) === payloadOf(nodePf.signature.token), "edge signer: its property facts claims are byte for byte the package's own");

// guardrails
const p384 = generateKeyPairSync("ec", { namedCurve: "P-384" }).privateKey.export({ format: "jwk" }) as never;
const cases: [string, () => Promise<unknown>, string][] = [
  ["no ML-DSA key: ES256 alone is refused", () => createEdgeSigner({ es256: keys.es256 } as never, published), "hybrid"],
  ["ML-DSA-44 is refused", () => createEdgeSigner({ ...keys, mlDsa: { ...keys.mlDsa, alg: "ML-DSA-44" as never } }, published), "ML-DSA-44"],
  ["a P-384 key is refused", () => createEdgeSigner({ ...keys, es256: { kid: "rec-es256", jwk: p384 } }, published), "P-256"],
  ["a private key that doesn't match its public half is refused", () => createEdgeSigner({ ...keys, es256: { kid: "rec-es256", jwk: { ...ec, d: ecJwk().d } } }, published), "doesn't belong"],
  ["a stale ES256 public key in the manifest is refused at load", () => createEdgeSigner(keys, [{ ...published[0], jwk: { ...published[0].jwk, x: ecJwk().x, y: ecJwk().y } }, published[1]]), "stale public key file"],
  ["a stale ML-DSA public key in the manifest is refused at load", () => createEdgeSigner(keys, [published[0], { kid: "rec-mldsa65", jwk: generateMlDsa().jwk }]), "stale public key file"],
  ["a key the manifest doesn't list is refused", () => createEdgeSigner(keys, [published[0]]), "doesn't list key rec-mldsa65"],
  ["a retired key is refused", () => createEdgeSigner(keys, [{ ...published[0], validUntil: "2026-01-01T00:00:00Z" }, published[1]]), "stopped being valid"],
  ["a compromised key is refused", () => createEdgeSigner(keys, [{ ...published[0], compromised: true, validUntil: "2027-01-01T00:00:00Z" }, published[1]]), "compromised"],
  ["a manifest key carrying a private field is refused", () => createEdgeSigner(keys, [{ ...published[0], jwk: { ...published[0].jwk, d: ec.d } }, published[1]]), "leaked a secret"],
  ["an unreadable validUntil fails closed", () => createEdgeSigner(keys, [{ ...published[0], validUntil: "someday" }, published[1]]), "isn't a date"],
  ["a private field on any manifest key, even one not in use, is refused", () => createEdgeSigner(keys, [...published, { kid: "old-es256", jwk: { kty: "EC", crv: "P-256", x: ec.x, y: ec.y, d: ec.d }, validUntil: "2026-01-01T00:00:00Z" }]), "leaked a secret"],
  ["an ML-DSA alg that's an inherited property name is refused", () => createEdgeSigner({ ...keys, mlDsa: { ...keys.mlDsa, alg: "toString" as never } }, published), "ML-DSA-65 or ML-DSA-87"],
  ["one kid for both keys is refused", () => createEdgeSigner({ ...keys, mlDsa: { ...keys.mlDsa, kid: "rec-es256" } }, published), "different kids"],
  ["a seed that isn't 32 bytes is refused", () => createEdgeSigner({ ...keys, mlDsa: { ...keys.mlDsa, seed: new Uint8Array(31) } }, published), "32 bytes"],
  ["a token type that isn't the protocol's is refused", () => signer.signClaims("JWT", {}), "token type"],
];
for (const [label, f, text] of cases) { const why = await throwsWith(f, text); report(why === "", `edge signer: ${label}`, why); }

// a base64url seed works the same as bytes, and derives the key the package derives
const fromText = await createEdgeSigner({ ...keys, mlDsa: { ...keys.mlDsa, seed: Buffer.from(pq.seed).toString("base64url") } }, published);
report(fromText.kids.mlDsa === "rec-mldsa65" && mlDsaFromSeed("ML-DSA-65", pq.seed).jwk.pub === pq.jwk.pub, "edge signer: a base64url seed loads the same key");

// no node: and no Buffer in what a Worker bundles
const built = await Bun.build({ entrypoints: ["src/signer/index.ts"], target: "browser" });
const code = built.success ? await built.outputs[0].text() : "";
report(built.success && !/["']node:/.test(code) && !/\bBuffer\./.test(code), "edge signer: its bundle has no node: import and no Buffer", built.success ? "" : built.logs.join("; "));

// inside workerd, with no nodejs_compat: what it signs there verifies here (driven from Node: see run-in-workerd.mjs)
const wire = { ...keys, mlDsa: { ...keys.mlDsa, seed: Buffer.from(pq.seed).toString("base64url") } };
const staleKeys = [published[0], { kid: "rec-mldsa65", jwk: generateMlDsa().jwk }];
const proc = Bun.spawn(["node", "test/workerd/run-in-workerd.mjs"], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
proc.stdin.write(JSON.stringify([{ keys: wire, published, record, facts }, { keys: wire, published: staleKeys, record, facts }]));
proc.stdin.end();
const [stdout, stderr] = [await new Response(proc.stdout).text(), await new Response(proc.stderr).text()];
await proc.exited;
let ran: { status: number; body: { record?: typeof r; facts?: typeof pf; page?: unknown; error?: string } }[] = [];
try { ran = JSON.parse(stdout); } catch { console.log("workerd run failed:", stderr.slice(-1500) || stdout.slice(0, 500)); }
const [good, stale] = ran;
report(good?.status === 200 && !!good.body.record && verifyRecord(good.body.record, ring, NOW).length === 0, "edge signer in workerd: a record signed there passes verifyRecord", good?.body.error ?? (good?.body.record ? verifyRecord(good.body.record, ring, NOW).join("; ") : "no response"));
report(!!good?.body.facts && propertyFactsIssues(good.body.facts, svc, NOW).length === 0, "edge signer in workerd: property facts signed there pass propertyFactsIssues", good?.body.facts ? propertyFactsIssues(good.body.facts, svc, NOW).join("; ") : "");
{ const ex = good?.body.page ? expandPage(good.body.page, "https://markets.example/pfp/p.json") : undefined;
  report(!!ex?.ok && ex.records.every((x) => verifyRecord(x, ring, NOW).length === 0), "edge signer in workerd: a page signed there verifies record by record", ex && !ex.ok ? ex.issues.join("; ") : ""); }
// (workerd may define a Buffer global of its own; the bundle check above is what shows the signer uses none)
report(stale?.status === 400 && !!stale.body.error?.includes("stale"), "edge signer in workerd: a stale published key stops it at load", stale?.body.error ?? "");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
