/**
 * Batch signing (0.82.0): one hybrid signature over a page of records through an RFC 6962 Merkle tree. The tree matches
 * Certificate Transparency's reference roots; a page signed in Node or by the edge signer verifies record by record;
 * a registry takes a signed page by pull and a batched record by push; and conformance/batch.json holds.
 */
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { generateMlDsa } from "../src/protocol/signatures";
import { keysFromManifest, RecordKey, SignedPage, ReferenceRegistry, verifyRecord, signPage, expandPage, hostedPage, signRecord, type PageRecordT } from "../src/protocol/registry";
import { leafHash, treeRoot, inclusionPath, allInclusionPaths, verifyInclusion, hexOf } from "../src/protocol/merkle";
import { digestOf } from "../src/core/digest";
import { createEdgeSigner } from "../src/signer";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

// ---- the tree: Certificate Transparency's reference roots, and every proof in trees of 1 to 33 leaves
const CT_ROOTS = ["6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d", "fac54203e7cc696cf0dfcb42c92a1d9dbaf70ad9e621f4bd8d98662f00e3c125",
  "aeb6bcfe274b70a14fb067a5e5578264db0fa9b51af5e0ba159158f329e06e77", "d37ee418976dd95753c1c73862b9398fa2a2cf9b4ff0fdfe8b30cd95209614b7",
  "4e3bbb1f7b478dcfe71fb631631519a3bca12c9aefca1612bfce4c13a86264d4", "76e67dadbcdf1e10e1b74ddc608abd2f98dfb16fbce75277b5232a127f2087ef",
  "ddb89be403809e325750d3d263cd78929c2942b7942a34b77e122c9594a74c8c", "5dc9da79a70659a9ad559cb701ded9a2ab9d823aad2f4960cfe370eff4604328"];
const hexBytes = (h: string) => Uint8Array.from((h.match(/../g) ?? []).map((b) => parseInt(b, 16)));
const ct = ["", "00", "10", "2021", "3031", "40414243", "5051525354555657", "606162636465666768696a6b6c6d6e6f"].map((h) => leafHash(hexBytes(h)));
report(CT_ROOTS.every((r, i) => hexOf(treeRoot(ct.slice(0, i + 1))) === r), "merkle: roots match Certificate Transparency's reference values (RFC 6962) for 1 to 8 leaves");
const many = Array.from({ length: 33 }, (_, i) => leafHash(new TextEncoder().encode(`leaf ${i}`)));
let allProofs = true, noForgery = true;
for (let n = 1; n <= 33; n++) {
  const t = many.slice(0, n), root = treeRoot(t);
  for (let m = 0; m < n; m++) {
    const path = inclusionPath(t, m);
    allProofs &&= verifyInclusion(t[m], m, n, path, root);
    if (n > 1 && verifyInclusion(t[m], (m + 1) % n, n, path, root)) noForgery = false;   // the right proof at the wrong position
    if (verifyInclusion(leafHash(new TextEncoder().encode("not a leaf")), m, n, path, root)) noForgery = false;
  }
}
report(allProofs, "merkle: every leaf's proof verifies in every tree from 1 to 33 leaves");
report(noForgery, "merkle: a proof doesn't verify another position or another leaf");
{ // 0.89.0: no 32-bit wrap past 2^31, and every hash is 32 bytes
  const t = many.slice(0, 2), root = treeRoot(t), path = inclusionPath(t, 1);
  report(!verifyInclusion(t[1], 2 ** 32 + 1, 2 ** 32 + 2, path, root) && !verifyInclusion(t[1], 1, 2, [path[0].slice(0, 31)], root) && !verifyInclusion(t[1], 1, 2, path, root.slice(0, 16)) && verifyInclusion(t[1], 1, 2, path, root),
    "merkle: an index past 2^32 doesn't wrap onto a small one, and short hashes are refused (0.89.0)");
}

// ---- signing a page
const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }), pq = generateMlDsa("ML-DSA-65");
const ecJwk = ec.privateKey.export({ format: "jwk" }) as { kty: "EC"; crv: "P-256"; x: string; y: string; d: string };
const recordKeys = [{ kid: "rk-es256", jwk: { kty: "EC", crv: "P-256", x: ecJwk.x, y: ecJwk.y } }, { kid: "rk-mldsa65", jwk: pq.jwk }];
const ring = keysFromManifest(recordKeys.map((k) => RecordKey.parse(k)));
const NOW = new Date().toISOString(), AT = "2026-12-18T12:00:00Z";
const PUB = "example:inst_markets", URL1 = "https://markets.example/pfp/prices-1.json";
const price = (n: number): PageRecordT => ({ kind: "instrument-price", publisherId: PUB, publishedAt: AT,
  record: { id: `example:px-${n}`, schemaVersion: "0.78.0", instrumentId: `example:ust-${n}`, asOf: "2026-12-18", source: "fedinvest", endOfDay: 99 + n / 100 } });
const recs = Array.from({ length: 5 }, (_, i) => price(i));
const signRecordFor = (r: PageRecordT) => signRecord(r as never, ec.privateKey, "rk-es256", [{ key: pq.secretKey, kid: "rk-mldsa65" }]);
const page = signPage(recs, URL1, ec.privateKey, "rk-es256", [{ key: pq.secretKey, kid: "rk-mldsa65" }]);
const ex = expandPage(page, URL1);
report(ex.ok && ex.records.every((r) => verifyRecord(r, ring, NOW).length === 0), "batch: every record of a signed page verifies on its own, with its proof", ex.ok ? ex.records.map((r) => verifyRecord(r, ring, NOW).join(";")).join("|") : ex.issues.join());
// the saving is in bulk: one signature per page instead of two per record (a record traveling alone still carries the page's)
const hundred = Array.from({ length: 100 }, (_, i) => price(i)), big = signPage(hundred, URL1, ec.privateKey, "rk-es256", [{ key: pq.secretKey, kid: "rk-mldsa65" }]);
const perRecordInPage = JSON.stringify(big).length / 100, alone = JSON.stringify(signRecordFor(hundred[0])).length;
report(perRecordInPage < 600 && alone > 5000, "batch: a page of 100 costs a few hundred bytes a record; signed one by one, each carries ~5 KB of signatures", `${Math.round(perRecordInPage)} vs ${alone}`);
report(!expandPage(page, "https://markets.example/pfp/other.json").ok, "batch: a page is checked against the URL it's served at");
report(!expandPage({ ...page, records: [...recs.slice(1), recs[0]] }, URL1).ok, "batch: records reordered don't hash to the signed root");
// 0.82.1: the page's schema refuses what verifying each record would
const sp = (b: unknown) => SignedPage.safeParse(b);
report(!sp({ ...page, records: recs.slice(1) }).success, "batch: a signed page's leafCount is its number of records");
report(!sp({ ...page, records: [...recs.slice(1), { kind: "institution", publisherId: PUB, publishedAt: AT, record: { id: PUB } }] }).success, "batch: a signed page can't hold a record that stands alone");
report(!sp({ ...page, records: [...recs.slice(1), { ...recs[0], publisherId: "example:other" }] }).success, "batch: a signed page's records are its publisher's");
report(!sp({ ...page, records: [...recs.slice(1), { ...recs[0], publishedAt: "2026-12-18T12:00:01Z" }] }).success, "batch: a signed page's records share its publishedAt");
report(!sp({ ...page, records: [...recs.slice(1), { ...recs[0], host: "host.example" }] }).success, "batch: a signed page's records share its host");
report(!sp({ ...page, records: [...recs.slice(1), { ...recs[0], kind: "financing-product" }] }).success, "batch: a signed page's records are the kind it names");
let threw = "";
try { signPage([price(1), { ...price(2), publishedAt: "2026-12-18T22:00:00Z" }], URL1, ec.privateKey, "rk-es256"); } catch (e) { threw = String(e); }
report(threw.includes("same publisherId, publishedAt"), "batch: a page's records share one publisher, time and host");
threw = "";
try { signPage([{ kind: "institution", publisherId: PUB, publishedAt: AT, record: { id: PUB } }], URL1, ec.privateKey, "rk-es256"); } catch (e) { threw = String(e); }
report(threw.includes("stand alone"), "batch: an institution record stands alone, never in a page");
if (ex.ok) {
  const one = ex.records[2];
  report(verifyRecord({ ...one, record: { ...one.record, endOfDay: 1 } }, ring, NOW).some((i) => i.includes("inclusion proof")), "batch: a record changed after signing fails its proof");
  report(verifyRecord({ ...one, batch: { ...one.batch!, cosignatures: undefined } }, ring, NOW).some((i) => i.includes("ES256 alone")), "batch: a page signed by ES256 alone is refused");
  report(verifyRecord({ ...one, signature: page.batch.signature } as never, ring, NOW).some((i) => i.includes("one of them")), "batch: verifyRecord refuses a record carrying both its own and a batch signature");
}

// the edge signer signs the same pages
const edge = await createEdgeSigner({ es256: { kid: "rk-es256", jwk: ecJwk }, mlDsa: { kid: "rk-mldsa65", alg: "ML-DSA-65", seed: pq.seed } }, recordKeys);
const ePage = await edge.signPage(recs, URL1);
const eEx = expandPage(ePage, URL1);
report(eEx.ok && eEx.records.every((r) => verifyRecord(r, ring, NOW).length === 0) && ePage.batch.signature.token.split(".")[1] === page.batch.signature.token.split(".")[1],
  "batch: the edge signer's page has the same claims and every record verifies");

// ---- a registry: a signed page by pull, a batched record by push
const reg = new ReferenceRegistry({ now: () => NOW, hosts: ["instrument-price"] });
reg.registerPublisher({ publisherId: PUB, domain: "markets.example", keys: ring, domainVerified: true });
const text = JSON.stringify(page), bytes = new TextEncoder().encode(text);
const index = { schemaVersion: "0.82.0", pages: [{ url: URL1, kind: "instrument-price" as const, count: recs.length, bytes: bytes.length, sha256: digestOf(bytes), updatedAt: NOW }] };
const pulled = reg.pull(PUB, index, { [URL1]: text });
report(!("error" in pulled) && pulled.added.length === 5 && pulled.refused.length === 0, "registry: a signed page in a record index is pulled and every record published", JSON.stringify(pulled).slice(0, 300));
report(reg.history("example:px-3")[0]?.published.batch?.proof.length === 3, "registry: each stored record keeps the page's signature and its own proof, so it stands alone");
report(hostedPage(text, { ...index.pages[0], count: 4 }).ok === false, "registry: a signed page's record count is the index's");
const single = reg.pull(PUB, signPage([price(9)], "https://markets.example/pfp/one.json", ec.privateKey, "rk-es256", [{ key: pq.secretKey, kid: "rk-mldsa65" }]));
report(!("error" in single) && single.added.join() === "example:px-9", "registry: a records URL may serve one signed page");
if (ex.ok) {
  const reg2 = new ReferenceRegistry({ now: () => NOW, hosts: ["instrument-price"] });
  reg2.registerPublisher({ publisherId: PUB, domain: "markets.example", keys: ring, domainVerified: true });
  report(reg2.publish(ex.records[1]).ok, "registry: a batched record can be pushed on its own, proof and all");
}

// ---- conformance/batch.json
const v = JSON.parse(readFileSync("conformance/batch.json", "utf8"));
const vring = keysFromManifest(v.recordKeys.map((k: unknown) => RecordKey.parse(k)));
const vLeaves = v.tree.leafData.map((h: string) => leafHash(hexBytes(h)));
report(v.tree.roots.every((r: { size: number; root: string }) => hexOf(treeRoot(vLeaves.slice(0, r.size))) === r.root), "vectors: tree roots recompute");
report(v.tree.proofs.every((p: { leafIndex: number; size: number; path: string[] }) => JSON.stringify(inclusionPath(vLeaves.slice(0, p.size), p.leafIndex).map(hexOf)) === JSON.stringify(p.path)), "vectors: tree proofs recompute");
const vPage = v.valid[0].page, vEx = expandPage(vPage, vPage.batch.envelope.page);
report(vEx.ok && JSON.stringify(vEx.records) === JSON.stringify(v.valid[1].records), "vectors: the signed page expands to the records with proofs given");
report(v.valid[1].records.every((r: never) => verifyRecord(r, vring, v.verifyAt).length === 0), "vectors: each record with its proof verifies");
for (const c of v.invalid) { const issues = verifyRecord(c.record, vring, v.verifyAt); report(issues.some((i) => i.includes(c.expectIssue)), `vectors: refused, ${c.name} (${c.why})`, issues.join("; ")); }
for (const c of v.invalidPages) { const r = expandPage(c.page, c.servedAt); report(!r.ok && r.issues.some((i) => i.includes(c.expectIssue)), `vectors: page refused, ${c.name} (${c.why})`, r.ok ? "accepted" : r.issues.join("; ")); }

// 0.110.1: every proof at once, the same proofs and root as one at a time, with each subtree hashed once
{
  const leavesOf = (n: number) => Array.from({ length: n }, (_, i) => leafHash(new TextEncoder().encode(`leaf-${i}`)));
  const sizes = [...Array.from({ length: 70 }, (_, i) => i), 127, 128, 129, 255, 256, 257, 464, 500];
  const same = sizes.every((n) => { const L = leavesOf(n), all = allInclusionPaths(L);
    return hexOf(all.root) === hexOf(treeRoot(L)) && all.paths.length === n && all.paths.every((p, i) => p.map(hexOf).join() === inclusionPath(L, i).map(hexOf).join() && verifyInclusion(L[i], i, n, p, all.root)); });
  report(same, "merkle: allInclusionPaths gives inclusionPath's proofs and treeRoot's root, for every size to 69 and around powers of two to 500");
  const big = leavesOf(464), t0 = performance.now(); allInclusionPaths(big); const ms = performance.now() - t0;
  report(ms < 100, "merkle: a page of 464 records gets every proof in well under a Worker's CPU budget", `${ms.toFixed(1)} ms`);
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
