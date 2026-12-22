/**
 * The edge signer (0.80.1): signs with Web Crypto and @noble/post-quantum alone, so it runs in a Cloudflare Worker, and
 * what it signs is exactly what the verifiers check. Run in Bun, then inside workerd with no nodejs_compat.
 */
import { generateKeyPairSync } from "node:crypto";
import { createEdgeSigner, kidsFromManifest, SignerError, type EdgeSignerKeys, type PublishedKey, type SignerErrorCode } from "../src/signer";
import { generateMlDsa, mlDsaFromSeed, checkSigned } from "../src/protocol/signatures";
import { keysFromManifest, RecordKey, signRecord, verifyRecord } from "../src/protocol/registry";
import { propertyFactsIssues, signPropertyFacts } from "../src/protocol/propertyFacts";
import { expandPage, hostedListing, hostedPage } from "../src/protocol/registry";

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

// 0.92.0: every refusal is a SignerError with a stable code, still an Error
const codeOf = async (f: () => unknown): Promise<string> => { try { await f(); return "didn't throw"; } catch (e) { return e instanceof SignerError && e instanceof Error ? e.code : `not a SignerError: ${String(e)}`; } };
const codeCases: [string, () => unknown, SignerErrorCode][] = [
  ["no ML-DSA key", () => createEdgeSigner({ es256: keys.es256 } as never, published), "missing-key"],
  ["a stale public key", () => createEdgeSigner(keys, [published[0], { kid: "rec-mldsa65", jwk: generateMlDsa().jwk }]), "key-mismatch"],
  ["an unlisted key", () => createEdgeSigner(keys, [published[0]]), "key-not-listed"],
  ["a retired key", () => createEdgeSigner(keys, [{ ...published[0], validUntil: "2026-01-01T00:00:00Z" }, published[1]]), "key-expired"],
  ["a compromised key", () => createEdgeSigner(keys, [{ ...published[0], compromised: true }, published[1]]), "key-compromised"],
  ["a leaked private field", () => createEdgeSigner(keys, [{ ...published[0], jwk: { ...published[0].jwk, d: ec.d } }, published[1]]), "private-field-in-manifest"],
  ["a kid listed twice", () => createEdgeSigner(keys, [...published, { ...published[0] }]), "duplicate-kid"],
  // the same public key under another kid marked compromised: refused, whichever kid the caller chose
  ["a key compromised under another kid", () => createEdgeSigner(keys, [...published, { kid: "old-es256", jwk: published[0].jwk, compromised: true }]), "key-compromised"],
  ["a bad token type", () => signer.signClaims("JWT", {}), "bad-token-type"],
  ["a bad page", () => signer.signPage([], "https://data.example/p/1"), "bad-page"],
];
for (const [label, f, code] of codeCases) { const got = await codeOf(f); report(got === code, `edge signer: ${label} is a SignerError coded ${code}`, got); }
{
  let msg = "";
  try { await createEdgeSigner({ ...keys, es256: { kid: "rec-es256", jwk: { ...ec, d: ecJwk().d } } }, published); } catch (e) { msg = `${(e as Error).message} ${JSON.stringify(e)}`; }
  report(msg !== "" && ![ec.d, Buffer.from(pq.seed).toString("base64url")].some((secret) => msg.includes(secret)), "edge signer: a refusal's message and fields carry no key material");
}

// 0.92.0: kidsFromManifest finds each key's kid by its public half, and stays right during a rotation
{
  const secrets = { es256: { jwk: ec }, mlDsa: { alg: "ML-DSA-65" as const, seed: pq.seed } };
  const found = kidsFromManifest(secrets, published);
  report(found.es256.kid === "rec-es256" && found.mlDsa.kid === "rec-mldsa65", "kids from manifest: each key's kid is found by its public half");
  const ec2 = ecJwk(), pq2 = generateMlDsa("ML-DSA-65");
  // a rotation: the old keys first, then the new ones, both valid now
  const rotating: PublishedKey[] = [
    { kid: "old-es256", jwk: { kty: "EC", crv: "P-256", x: ec2.x, y: ec2.y } }, { kid: "old-mldsa", jwk: pq2.jwk },
    { kid: "new-es256", jwk: published[0].jwk }, { kid: "new-mldsa", jwk: pq.jwk },
  ];
  const r2 = kidsFromManifest(secrets, rotating);
  report(r2.es256.kid === "new-es256" && r2.mlDsa.kid === "new-mldsa", "kids from manifest: during a rotation it picks the kid of the key actually held, not the first listed");
  const s2 = await createEdgeSigner(r2, rotating);
  const rec2 = await s2.signRecord(record);
  report(verifyRecord(rec2, keysFromManifest(rotating.map((k) => RecordKey.parse(k))), NOW).length === 0, "kids from manifest: a signer built from it signs records that verify");
  const kidCases: [string, PublishedKey[], SignerErrorCode][] = [
    ["a key the manifest doesn't publish", [{ kid: "other", jwk: { kty: "EC", crv: "P-256", x: ec2.x, y: ec2.y } }, published[1]], "key-not-listed"],
    ["the same key under two kids valid now", [...published, { kid: "dup-es256", jwk: published[0].jwk }], "ambiguous-key"],
    ["the same key under a compromised kid", [...published, { kid: "old-es256", jwk: published[0].jwk, compromised: true, validUntil: "2026-01-01T00:00:00Z" }], "key-compromised"],
    ["a kid listed twice", [...published, { ...published[1] }], "duplicate-kid"],
    ["its only entry expired", [{ ...published[0], validUntil: "2026-01-01T00:00:00Z" }, published[1]], "key-expired"],
  ];
  for (const [label, man, code] of kidCases) { const got = await codeOf(() => kidsFromManifest(secrets, man)); report(got === code, `kids from manifest: ${label} is refused, coded ${code}`, got); }
  const retiredToo = kidsFromManifest(secrets, [{ kid: "was-es256", jwk: published[0].jwk, validUntil: "2026-01-01T00:00:00Z" }, ...published]);
  report(retiredToo.es256.kid === "rec-es256", "kids from manifest: a retired entry for the same key is passed over for the one valid now");
}

// a base64url seed works the same as bytes, and derives the key the package derives
const fromText = await createEdgeSigner({ ...keys, mlDsa: { ...keys.mlDsa, seed: Buffer.from(pq.seed).toString("base64url") } }, published);
report(fromText.kids.mlDsa === "rec-mldsa65" && mlDsaFromSeed("ML-DSA-65", pq.seed).jwk.pub === pq.jwk.pub, "edge signer: a base64url seed loads the same key");

// no node: and no Buffer in what a Worker bundles
const built = await Bun.build({ entrypoints: ["src/signer/index.ts"], target: "browser" });
const code = built.success ? await built.outputs[0].text() : "";
report(built.success && !/["']node:/.test(code) && !/\bBuffer\./.test(code), "edge signer: its bundle has no node: import and no Buffer", built.success ? "" : built.logs.join("; "));
// 0.92.0: the records-only entry carries no zod, so a Worker that signs only records and pages stays small
const slim = await Bun.build({ entrypoints: ["src/signer/records.ts"], target: "browser", minify: true });
const slimCode = slim.success ? await slim.outputs[0].text() : "";
report(slim.success && !/["']node:/.test(slimCode) && !/\bBuffer\./.test(slimCode) && !slimCode.includes("ZodError") && !slimCode.includes("$ZodType") && slimCode.length < 80 * 1024,
  "signer/records: its bundle has no node:, no Buffer and no zod, and is under 80 KB minified", `${(slimCode.length / 1024).toFixed(1)} KB`);
{
  const rs = await (await import("../src/signer/records")).createEdgeSigner(keys, published);
  const rr = await rs.signRecord(record);
  report(verifyRecord(rr, ring, NOW).length === 0 && !("signPropertyFacts" in rs), "signer/records: a record it signs verifies, and it has no property-facts method");
}

// ---- 0.94.0: signPages, a whole list as signed pages and the index that lists them
{
  const px = (i: number, day = "2026-12-18") => ({ ...record, record: { ...record.record, id: `example:px-${String(i).padStart(5, "0")}-${day}`, asOf: day } });
  const many = Array.from({ length: 2500 }, (_, i) => px(i));
  const url = (i: number, p: { shard?: string; part: number }) => `https://markets.example/pfp/${p.shard ?? "all"}-${p.part}.json`;
  const out = await signer.signPages(many, { pageUrl: url, updatedAt: NOW });
  const listing = hostedListing(out.index, "markets.example");
  const read = out.pages.map((pg) => hostedPage(pg.body, out.index.pages.find((e) => e.url === pg.url)!));
  const records = read.flatMap((x) => (x.ok ? x.records : []));
  report(listing.ok && "pages" in listing && listing.pages.length === 3 && out.pages.map((p) => p.count).join() === "1000,1000,500",
    "signPages: 2,500 records make three pages of at most 1,000, and an index the registry reads", JSON.stringify(out.index.pages.map((p) => [p.url, p.count])));
  report(read.every((x) => x.ok) && records.length === 2500 && records.every((x) => verifyRecord(x as never, ring, NOW).length === 0),
    "signPages: each page's served text matches its index entry byte for byte, and every record on it verifies", read.filter((x) => !x.ok).map((x) => !x.ok && x.issues.join("; ")).join(" | "));
  report(out.pages.every((p) => p.kind === "instrument-price" && p.bytes === new TextEncoder().encode(p.body).length), "signPages: each page says its kind and its exact size in bytes");

  // shards: a change in one shard leaves the other's pages, and their hashes, as they were
  const byDay = [...Array.from({ length: 30 }, (_, i) => px(i, "2026-12-17")), ...Array.from({ length: 30 }, (_, i) => px(i, "2026-12-18"))];
  const shard = (r: { record: Record<string, unknown> }) => String(r.record.asOf);
  const a = await signer.signPages(byDay, { pageUrl: url, shard, updatedAt: NOW });
  const changed = byDay.map((r, i) => (i === 45 ? { ...r, record: { ...r.record, buy: 99.5 } } : r));
  const b = await signer.signPages([...changed.slice(30), ...changed.slice(0, 30)], { pageUrl: url, shard, updatedAt: "2026-12-19T00:00:00Z", previous: a });   // the days in the other order
  const hash = (o: typeof a, u: string) => o.index.pages.find((p) => p.url === u)?.sha256;
  report(a.index.pages.map((p) => p.url).join() === "https://markets.example/pfp/2026-12-17-0.json,https://markets.example/pfp/2026-12-18-0.json"
    && hash(a, "https://markets.example/pfp/2026-12-17-0.json") === hash(b, "https://markets.example/pfp/2026-12-17-0.json")
    && hash(a, "https://markets.example/pfp/2026-12-18-0.json") !== hash(b, "https://markets.example/pfp/2026-12-18-0.json"),
    "signPages: with shard and previous, a change in one day leaves the other day's page and its hash as they were, whichever day comes first");
  const kept = b.index.pages.find((p) => p.url.endsWith("2026-12-17-0.json")), resigned = b.index.pages.find((p) => p.url.endsWith("2026-12-18-0.json"));
  report(kept?.updatedAt === NOW && resigned?.updatedAt === "2026-12-19T00:00:00Z" && b.pages.every((pg) => hostedPage(pg.body, b.index.pages.find((e) => e.url === pg.url)!).ok),
    "signPages: a kept page keeps its updatedAt, a re-signed one takes the new one, and both read back");
  // 0.95.0: a page is kept by its content, publishedAt aside, so restamping every run keeps unchanged pages
  const restamped = changed.map((r) => ({ ...r, publishedAt: "2026-12-19T21:00:00Z" }));
  const c = await signer.signPages(restamped, { pageUrl: url, shard, updatedAt: NOW, previous: b });
  const keptBody = JSON.parse(c.pages[0].body) as { records: { publishedAt: string }[] };
  report(c.pages.every((p, i) => p.sha256 === b.pages[i].sha256) && keptBody.records.every((r) => r.publishedAt === "2026-12-18T21:00:00Z"),
    "signPages: a run that gives unchanged records a new publishedAt keeps their pages, with the publishedAt they were signed with (0.95.0)");
  const noStamp = byDay.map(({ publishedAt: _p, ...r }) => r);
  const d = await signer.signPages(noStamp, { pageUrl: url, shard, publishedAt: "2026-12-20T21:00:00Z", updatedAt: NOW, previous: a });
  const e = await signer.signPages([...noStamp, (({ publishedAt: _p, ...r }) => r)(px(99, "2026-12-18"))], { pageUrl: url, shard, publishedAt: "2026-12-20T21:00:00Z", updatedAt: NOW, previous: a });
  const eNew = JSON.parse(e.pages[1].body) as { records: { publishedAt: string }[] };
  report(d.pages.every((p, i) => p.sha256 === a.pages[i].sha256) && e.pages[0].sha256 === a.pages[0].sha256 && e.pages[1].sha256 !== a.pages[1].sha256 && eNew.records.every((r) => r.publishedAt === "2026-12-20T21:00:00Z"),
    "signPages: records may leave publishedAt to opts.publishedAt; unchanged pages are kept, and a changed one is signed with the new publishedAt (0.95.0)");
  const { HostedRecordIndex } = await import("../src/protocol/registryRecords");
  report(HostedRecordIndex.safeParse(d.index).success && d.index.schemaVersion === (await import("../src/core/primitives")).SCHEMA_VERSION, "signPages: the index carries schemaVersion, a HostedRecordIndex as returned (0.95.0)");
  // standalone records: each signed on its own, on array pages a registry reads, kept by content too
  const inst = { kind: "institution" as const, publisherId: "example-markets:institution", record: { id: "example-markets:institution", schemaVersion: "0.77.0", legalName: "Example Markets LLC", kind: "data_publisher", identifiers: [] } };
  const f = await signer.signPages(noStamp, { pageUrl: url, shard, publishedAt: "2026-12-20T21:00:00Z", updatedAt: NOW, standalone: [inst] });
  const sPage = f.pages.find((p) => p.url.endsWith("all-0.json"))!;
  const sRead = hostedPage(sPage.body, f.index.pages.find((x) => x.url === sPage.url)!);
  report(!!sPage && sRead.ok && sRead.records.length === 1 && verifyRecord(sRead.records[0] as never, ring, NOW).length === 0 && hostedListing(f.index, "markets.example").ok,
    "signPages: standalone records are signed one by one on an array page the registry reads, and each verifies (0.95.0)", sRead.ok ? "" : sRead.issues.join("; "));
  const g = await signer.signPages(noStamp, { pageUrl: url, shard, publishedAt: "2026-12-21T21:00:00Z", updatedAt: NOW, standalone: [inst], previous: f });
  const { digestOf } = await import("../src/core/digestCore");
  const forgedBody = sPage.body.replace("Example Markets LLC", "Other Markets LLC");
  const h = await signer.signPages(noStamp, { pageUrl: url, shard, publishedAt: "2026-12-21T21:00:00Z", updatedAt: NOW, standalone: [{ ...inst, record: { ...inst.record, legalName: "Other Markets LLC" } }],
    previous: { pages: f.pages.map((pg) => pg.url === sPage.url ? { ...pg, body: forgedBody, sha256: digestOf(forgedBody) } : pg) } });
  report(g.pages.every((p, i) => p.sha256 === f.pages[i].sha256) && h.pages.find((p) => p.url === sPage.url)!.sha256 !== f.pages.find((p) => p.url === sPage.url)!.sha256,
    "signPages: an unchanged standalone page is kept, and one whose stored text was changed is signed again (0.95.0)");
  const fresh = await signer.signPages(byDay, { pageUrl: url, shard, updatedAt: NOW });
  report(fresh.pages.every((p, i) => p.sha256 !== a.pages[i].sha256), "signPages: without previous, every page is signed again (a signature is new each time)");
  const pq2 = generateMlDsa("ML-DSA-65"), rotated = await createEdgeSigner({ es256: keys.es256, mlDsa: { kid: "rec-mldsa65-2", alg: "ML-DSA-65", seed: pq2.seed } }, [...published, { kid: "rec-mldsa65-2", jwk: pq2.jwk }]);
  const afterRotation = await rotated.signPages(byDay, { pageUrl: url, shard, updatedAt: NOW, previous: a });
  report(afterRotation.pages.every((p, i) => p.sha256 !== a.pages[i].sha256), "signPages: after a key rotation, a previous page signed by the old kid is signed again");
  const forged = { pages: a.pages.map((pg, i) => i === 0 ? { ...pg, body: pg.body.replace('"buy":99.1', '"buy":98.1') } : pg) };
  const afterForgery = await signer.signPages(byDay, { pageUrl: url, shard, updatedAt: NOW, previous: forged });
  report(afterForgery.pages[0].sha256 !== a.pages[0].sha256 && afterForgery.pages[0].body.includes('"buy":99.1'), "signPages: a previous page whose records were changed after signing isn't kept");

  // a byte limit: pages stay under it
  const small = await signer.signPages(many.slice(0, 600), { pageUrl: url, maxBytes: 64 * 1024, updatedAt: NOW });
  report(small.pages.length > 2 && small.pages.every((p) => p.bytes <= 64 * 1024) && small.pages.reduce((n, p) => n + p.count, 0) === 600,
    "signPages: with maxBytes, every page stays under it and no record is lost", small.pages.map((p) => p.bytes).join(","));

  // refusals, each with its code
  const code = async (f: () => Promise<unknown>) => { try { await f(); return "none"; } catch (e) { return e instanceof SignerError ? e.code : String(e); } };
  const huge = { ...record, record: { ...record.record, note: "x".repeat(40 * 1024) } };
  const refusals: [string, () => Promise<unknown>, SignerErrorCode][] = [
    ["no records", () => signer.signPages([], { pageUrl: url }), "bad-page"],
    ["a kind that stands alone, on a signed page", () => signer.signPages([{ ...record, kind: "institution" as never }], { pageUrl: url }), "bad-page"],
    ["a record with no publishedAt and none given", () => signer.signPages([{ kind: record.kind, publisherId: record.publisherId, record: record.record }], { pageUrl: url }), "bad-page"],
    ["two pages at one URL", () => signer.signPages(many, { pageUrl: () => "https://markets.example/pfp/same.json" }), "bad-page"],
    ["maxRecords over 1,000", () => signer.signPages(many, { pageUrl: url, maxRecords: 1001 }), "bad-page"],
    ["a record bigger than a page", () => signer.signPages([huge], { pageUrl: url, maxBytes: 40 * 1024 }), "page-too-large"],
    ["more than 1,000 pages", () => signer.signPages(Array.from({ length: 1001 }, (_, i) => px(i)), { pageUrl: (i) => `https://markets.example/pfp/${i}.json`, maxRecords: 1 }), "page-too-large"],
  ];
  for (const [what, f, want] of refusals) { const got = await code(f); report(got === want, `signPages: refuses ${what} (${want})`, got); }
}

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
