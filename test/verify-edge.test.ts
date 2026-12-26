/**
 * personal-finance-protocol/verify/edge (0.93.0): the registry's checks built for a Worker without nodejs_compat or a
 * browser. The bundle imports nothing from node: and sets no global; with no global Buffer it gives exactly the Node
 * verifier's answers on the conformance vectors (signing.json, batch.json, a signed letter) and on tampered copies;
 * and it runs inside workerd with no nodejs_compat (driven from Node: see test/workerd/run-in-workerd.mjs).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createPrivateKey } from "node:crypto";
import { buildVerifyEdge, EDGE_EXTERNAL } from "../scripts/build-verify-edge";
import * as node from "../src/verify";
import { signLetter } from "../src/protocol/prequal";
import { mlDsaFromSeed } from "../src/protocol/signatures";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

// ---- the bundle
const text = await buildVerifyEdge();
const imports = [...text.matchAll(/^import\s[^;]*?from\s*"([^"]+)"/gm)].map((m) => m[1]);
const foreign = [...new Set(imports)].filter((m) => !EDGE_EXTERNAL.some((p) => m === p || m.startsWith(`${p}/`)));
report(foreign.length === 0 && !/\brequire\(|\bimport\s*\(/.test(text), "edge verifier: imports only zod, @noble and tldts (nothing from node:), statically", foreign.join(", "));
report(!/globalThis\.Buffer\s*=|globalThis\[["']Buffer["']\]\s*=|\bglobal\.Buffer\s*=/.test(text), "edge verifier: sets no global Buffer in its host");
const dir = "node_modules/.cache/pfp-verify-edge";
mkdirSync(dir, { recursive: true });
writeFileSync(`${dir}/verify-edge.mjs`, text);
console.log(`edge verifier: ${(text.length / 1024).toFixed(0)} KB, ${(Bun.gzipSync(text).byteLength / 1024).toFixed(0)} KB gzipped`);

// load and use it with no global Buffer, as a Worker without nodejs_compat or a browser would
const saved = (globalThis as { Buffer?: unknown }).Buffer;
const noBuffer = <T>(f: () => T): T => { delete (globalThis as { Buffer?: unknown }).Buffer; try { return f(); } finally { (globalThis as { Buffer?: unknown }).Buffer = saved; } };
delete (globalThis as { Buffer?: unknown }).Buffer;
let edge: typeof node;
try { edge = await import(`../${dir}/verify-edge.mjs`) as typeof node; } finally { (globalThis as { Buffer?: unknown }).Buffer = saved; }
const exported = (m: object) => Object.keys(m).sort().join(",");
report(exported(edge) === exported(node), "edge verifier: exports exactly what personal-finance-protocol/verify does", exported(edge));

// ---- the same answers as the Node verifier
const same = (label: string, n: unknown, e: unknown, expect: (x: unknown) => boolean) =>
  report(JSON.stringify(n) === JSON.stringify(e) && expect(e), `edge verifier: ${label}`, `node ${JSON.stringify(n).slice(0, 200)} / edge ${JSON.stringify(e).slice(0, 200)}`);
const ok = (x: unknown) => Array.isArray(x) && x.length === 0;
const refused = (why: string) => (x: unknown) => Array.isArray(x) && x.some((i: string) => i.includes(why));
const tamper = <T extends { signature: { token: string } }>(r: T): T => {
  const [h, p, s] = r.signature.token.split("."), last = s.at(-2) === "A" ? "B" : "A";
  return { ...r, signature: { ...r.signature, token: `${h}.${p}.${s.slice(0, -2)}${last}${s.at(-1)}` } };
};

const sv = JSON.parse(readFileSync("conformance/signing.json", "utf8"));
const nRing = node.keysFromManifest(sv.keys.recordKeys), eRing = noBuffer(() => edge.keysFromManifest(sv.keys.recordKeys));
const nSvc = (d: string) => (d === "data.example" ? nRing : undefined), eSvc = (d: string) => (d === "data.example" ? eRing : undefined);
const [rec, pf, sq] = sv.valid;
const nProv = (id: string) => (id === "example-lender:institution" ? nRing : undefined), eProv = (id: string) => (id === "example-lender:institution" ? eRing : undefined);
same("signing vectors: the signed quote verifies", node.quoteSignatureIssues(sq.signed, nProv, sv.verifyAt), noBuffer(() => edge.quoteSignatureIssues(sq.signed, eProv, sv.verifyAt)), ok);
same("a quote with a changed signature is refused alike", node.quoteSignatureIssues(tamper(sq.signed), nProv, sv.verifyAt), noBuffer(() => edge.quoteSignatureIssues(tamper(sq.signed), eProv, sv.verifyAt)), refused("verify"));
same("signing vectors: the signed record verifies", node.verifyRecord(rec.signed, nRing, sv.verifyAt), noBuffer(() => edge.verifyRecord(rec.signed, eRing, sv.verifyAt)), ok);
same("signing vectors: the signed property facts verify", node.propertyFactsIssues(pf.signed, nSvc, sv.verifyAt), noBuffer(() => edge.propertyFactsIssues(pf.signed, eSvc, sv.verifyAt)), ok);
for (const c of sv.invalid) {
  const n = c.kind === "record" ? node.verifyRecord(c.signed, nRing, sv.verifyAt) : c.kind === "quote" ? node.quoteSignatureIssues(c.signed, nProv, sv.verifyAt) : node.propertyFactsIssues(c.signed, nSvc, sv.verifyAt);
  const e = noBuffer(() => c.kind === "record" ? edge.verifyRecord(c.signed, eRing, sv.verifyAt) : c.kind === "quote" ? edge.quoteSignatureIssues(c.signed, eProv, sv.verifyAt) : edge.propertyFactsIssues(c.signed, eSvc, sv.verifyAt));
  same(`signing vectors: refused alike, ${c.name}`, n, e, refused(c.expectIssue));
}
same("a record with a changed ES256 or ML-DSA signature byte is refused alike", node.verifyRecord(tamper(rec.signed), nRing, sv.verifyAt), noBuffer(() => edge.verifyRecord(tamper(rec.signed), eRing, sv.verifyAt)), refused("doesn't verify"));
const cos = { ...rec.signed, cosignatures: rec.signed.cosignatures.map((c: { token: string }) => tamper({ signature: c }).signature) };
same("a record with a changed cosignature is refused alike", node.verifyRecord(cos, nRing, sv.verifyAt), noBuffer(() => edge.verifyRecord(cos, eRing, sv.verifyAt)), refused("doesn't verify"));
same("property facts with a changed signature are refused alike", node.propertyFactsIssues(tamper(pf.signed), nSvc, sv.verifyAt), noBuffer(() => edge.propertyFactsIssues(tamper(pf.signed), eSvc, sv.verifyAt)), refused("verify"));
same("judged later than the keys' windows, refused alike", node.verifyRecord(rec.signed, nRing, "2099-01-01T00:00:00Z"), noBuffer(() => edge.verifyRecord(rec.signed, eRing, "2099-01-01T00:00:00Z")), (x) => Array.isArray(x));

const bv = JSON.parse(readFileSync("conformance/batch.json", "utf8"));
const nb = node.keysFromManifest(bv.recordKeys), eb = noBuffer(() => edge.keysFromManifest(bv.recordKeys));
const page = bv.valid[0].page;
same("batch vectors: the signed page expands to the same records", node.expandPage(page, page.batch.envelope.page), noBuffer(() => edge.expandPage(page, page.batch.envelope.page)), (x) => !!(x as { ok: boolean }).ok);
same("batch vectors: each record with its proof verifies", bv.valid[1].records.map((r: never) => node.verifyRecord(r, nb, bv.verifyAt)), noBuffer(() => bv.valid[1].records.map((r: never) => edge.verifyRecord(r, eb, bv.verifyAt))), (x) => (x as unknown[][]).every(ok));
for (const c of bv.invalid) same(`batch vectors: refused alike, ${c.name}`, node.verifyRecord(c.record, nb, bv.verifyAt), noBuffer(() => edge.verifyRecord(c.record, eb, bv.verifyAt)), refused(c.expectIssue));
for (const c of bv.invalidPages) same(`batch vectors: page refused alike, ${c.name}`, node.expandPage(c.page, c.servedAt), noBuffer(() => edge.expandPage(c.page, c.servedAt)), (x) => !(x as { ok: boolean }).ok && refused(c.expectIssue)((x as { issues: string[] }).issues));

// a letter, signed hybrid with the vectors' test keys
const lv = JSON.parse(readFileSync("conformance/prequal-letter.json", "utf8"));
const { signature: _s, cosignatures: _c, ...fixture } = lv.valid[0].record;
const unsigned = { ...fixture, issuedAt: "2026-12-18T16:00:00Z", expiresAt: "2027-01-17T00:00:00Z" };   // current at the vectors' verifyAt
const es = createPrivateKey({ key: sv.keys.es256.privateJwk, format: "jwk" });
const pq = mlDsaFromSeed("ML-DSA-65", Buffer.from(sv.keys.mlDsa65.seed, "base64url"));
const letter = signLetter(unsigned, es, sv.keys.es256.kid, [{ key: pq.secretKey, kid: sv.keys.mlDsa65.kid }]);
same("a hybrid-signed letter verifies", node.verifyLetter(letter, nRing, undefined, sv.verifyAt), noBuffer(() => edge.verifyLetter(letter, eRing, undefined, sv.verifyAt)), ok);
same("a letter with a changed amount is refused alike", node.verifyLetter({ ...letter, loanAmountCents: letter.loanAmountCents + 100 }, nRing, undefined, sv.verifyAt), noBuffer(() => edge.verifyLetter({ ...letter, loanAmountCents: letter.loanAmountCents + 100 }, eRing, undefined, sv.verifyAt)), (x) => Array.isArray(x) && x.length > 0);
same("a letter with only its ES256 signature is refused alike", node.verifyLetter({ ...letter, cosignatures: undefined }, nRing, undefined, sv.verifyAt), noBuffer(() => edge.verifyLetter({ ...letter, cosignatures: undefined }, eRing, undefined, sv.verifyAt)), refused("ML-DSA"));
// a key from a JWK: an off-curve point is refused as node refuses it
const offCurve = { kty: "EC" as const, crv: "P-256" as const, x: sv.keys.recordKeys[0].jwk.x, y: sv.keys.recordKeys[0].jwk.x };
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
report(throws(() => node.keyFromJwk(offCurve)) && noBuffer(() => throws(() => edge.keyFromJwk(offCurve))), "edge verifier: a JWK whose point isn't on P-256 is refused, as node refuses it");

// 0.93.1: the replacement for node:crypto knows a digest only by its own name, never one inherited from Object
const shim = await import("../src/edge/node-crypto");
report(["constructor", "toString", "__proto__", "hasOwnProperty"].every((n) => throws(() => shim.createHash(n)) && throws(() => shim.createHmac(n, "k")))
  && shim.createHash("sha256").update("abc").digest("hex") === "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  "edge verifier: a digest or HMAC is chosen only by its own name, never one inherited from Object (0.93.1)");

// ---- inside workerd, with no nodejs_compat
const proc = Bun.spawn(["node", "test/workerd/run-in-workerd.mjs", "test/workerd/verify-edge-worker.ts"], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
proc.stdin.write(JSON.stringify([{ keys: sv.keys.recordKeys, at: sv.verifyAt, record: rec.signed, tampered: tamper(rec.signed), facts: pf.signed, letter, page }]));
proc.stdin.end();
const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
await proc.exited;
let ran: { status: number; body: { record?: string[]; tampered?: string[]; facts?: string[]; letter?: string[]; page?: boolean; error?: string } }[] | undefined;
try { ran = JSON.parse(stdout); } catch { console.log("workerd run failed:", stderr.slice(-1500) || stdout.slice(0, 500)); }
const w = ran?.[0]?.body;
report(ran?.[0]?.status === 200 && ok(w?.record) && ok(w?.facts) && ok(w?.letter) && w?.page === true, "edge verifier in workerd: a record, property facts, a letter and a page verify there", JSON.stringify(w ?? stderr.slice(-500)));
report(Array.isArray(w?.tampered) && refused("doesn't verify")(w!.tampered), "edge verifier in workerd: a changed signature is refused there", JSON.stringify(w?.tampered));

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
