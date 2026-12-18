/**
 * Writes the batch signing fixtures and test vectors (0.82.0):
 *
 *   conformance/batch.json          RFC 6962 tree vectors, a signed page, its records with inclusion proofs, and cases to refuse
 *   conformance/signed-page.json    signed-page schema fixtures
 *   conformance/published-record.json   adds batch-signed valid and invalid records (rewrites only those it owns)
 *
 * It signs with the TEST KEYS in conformance/signing.json. Signatures are randomized, so run it again only when a vector
 * changes:  bun run scripts/build-batch-vectors.ts --write
 */
import { createPrivateKey } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { mlDsaFromSeed, signClaims } from "../src/protocol/signatures";
import { signPage, expandPage, pageClaims, signRecord, type PageRecordT } from "../src/protocol/registry";
import { leafHash, treeRoot, inclusionPath, hexOf } from "../src/protocol/merkle";

if (!process.argv.includes("--write")) { console.error("usage: bun run scripts/build-batch-vectors.ts --write"); process.exit(2); }
const sv = JSON.parse(readFileSync("conformance/signing.json", "utf8"));
const ec = createPrivateKey({ key: sv.keys.es256.privateJwk, format: "jwk" });
const ml = mlDsaFromSeed("ML-DSA-65", Buffer.from(sv.keys.mlDsa65.seed, "base64url"));
const also = [{ key: ml.secretKey, kid: sv.keys.mlDsa65.kid }], kid = sv.keys.es256.kid;

// RFC 6962 tree vectors: the leaf data Certificate Transparency's reference tests use, and the roots they give
const hexBytes = (h: string) => Uint8Array.from((h.match(/../g) ?? []).map((b) => parseInt(b, 16)));
const ctData = ["", "00", "10", "2021", "3031", "40414243", "5051525354555657", "606162636465666768696a6b6c6d6e6f"];
const ctLeaves = ctData.map((h) => leafHash(hexBytes(h)));
const tree = {
  leafData: ctData,
  roots: ctData.map((_, i) => ({ size: i + 1, root: hexOf(treeRoot(ctLeaves.slice(0, i + 1))) })),
  proofs: [[0, 8], [5, 8], [2, 3], [6, 7], [4, 5]].map(([m, n]) => ({ leafIndex: m, size: n, path: inclusionPath(ctLeaves.slice(0, n), m).map(hexOf) })),
};

const PAGE = "https://data.example/pfp/records/prices-2026-12-18.json";
const price = (cusip: string, endOfDay: number): PageRecordT => ({
  kind: "instrument-price", publisherId: "example-markets:institution", publishedAt: "2026-12-18T21:00:00Z",
  record: { id: `example:px-${cusip.toLowerCase()}-2026-12-18`, schemaVersion: "0.78.0", instrumentId: `example:ust-${cusip.toLowerCase()}`, asOf: "2026-12-18", source: "fedinvest", endOfDay },
});
const records = [price("912797XX0", 99.09), price("91282CYY0", 100.08), price("912828ZZ0", 97.5)];
const page = signPage(records, PAGE, ec, kid, also);
const expanded = expandPage(page, PAGE);
if (!expanded.ok) throw new Error(expanded.issues.join("; "));
const [r0, r1] = expanded.records;

const file = {
  description: "Batch signing test vectors (0.82.0). A page of records is signed once: a hybrid JWS (pf-page+jwt) over an envelope naming the publisher, publishedAt, kind, page, leafCount and the RFC 6962 Merkle root of the records' leaves. A leaf is SHA-256(0x00 || canonicalJson({kind, record, publisherId, publishedAt, host?})); a node is SHA-256(0x01 || left || right); a tree splits at the largest power of two below its size. A record travels alone with the page's signature, its leafIndex and its inclusion proof (leaf to root). Keys are the test keys in signing.json.",
  warning: "TEST KEYS. Never sign anything real with them.",
  verifyAt: sv.verifyAt,
  recordKeys: sv.keys.recordKeys,
  tree,
  valid: [
    { name: "signedPage", page, claims: pageClaims(page.batch.envelope) },
    { name: "recordsWithProofs", records: expanded.records },
  ],
  invalid: [
    { name: "recordChanged", why: "the record isn't the one the proof leads from", expectIssue: "inclusion proof", record: { ...r0, record: { ...r0.record, endOfDay: 99.5 } } },
    { name: "wrongLeafIndex", why: "the proof is for another position", expectIssue: "inclusion proof", record: { ...r0, batch: { ...r0.batch!, leafIndex: 1 } } },
    { name: "proofFromAnotherRecord", why: "another record's proof", expectIssue: "inclusion proof", record: { ...r0, batch: { ...r0.batch!, proof: r1.batch!.proof } } },
    { name: "envelopeChanged", why: "the envelope isn't what was signed", expectIssue: "doesn't match what was signed", record: { ...r0, batch: { ...r0.batch!, envelope: { ...r0.batch!.envelope, leafCount: 4 } } } },
    { name: "es256Alone", why: "ES256 alone is refused", expectIssue: "ES256 alone is refused", record: { ...r0, batch: { ...r0.batch!, cosignatures: undefined } } },
    { name: "recordTokenAsPage", why: "a pf-record+jwt token isn't a page's", expectIssue: "not pf-page+jwt", record: (() => { const s = signRecord(records[0] as never, ec, kid, also); return { ...r0, batch: { ...r0.batch!, signature: s.signature, cosignatures: s.cosignatures } }; })() },
    { name: "pageTokenAsRecord", why: "a pf-page+jwt token isn't a record's", expectIssue: "not pf-record+jwt", record: { ...records[0], signature: page.batch.signature, cosignatures: page.batch.cosignatures } },
  ],
  invalidPages: [
    { name: "servedElsewhere", why: "signed for another URL", expectIssue: "signed as", servedAt: "https://data.example/pfp/records/other.json", page },
    { name: "recordAdded", why: "more records than the envelope signs", expectIssue: "signs 3 records and holds 4", servedAt: PAGE, page: { ...page, records: [...records, price("912810AA0", 101)] } },
    { name: "recordSwapped", why: "the records don't hash to the signed root", expectIssue: "don't hash to the root", servedAt: PAGE, page: { ...page, records: [records[1], records[0], records[2]] } },
  ],
};
writeFileSync("conformance/batch.json", JSON.stringify(file, null, 2) + "\n");

// schema fixtures
writeFileSync("conformance/signed-page.json", JSON.stringify({
  valid: [{ name: "threePrices", record: page }],
  invalid: [
    { name: "noRecords", record: { ...page, records: [] }, expectIssue: "records" },
    { name: "proofOnARecord", record: { ...page, records: [{ ...records[0], proof: [] }] }, expectIssue: "records" },
    { name: "unknownKind", record: { ...page, batch: { ...page.batch, envelope: { ...page.batch.envelope, kind: "rate-sheet" } } }, expectIssue: "kind" },
    // 0.82.1: the schema refuses what verifying each record would
    { name: "leafCountOff", record: { ...page, records: records.slice(1) }, expectIssue: "signs 3 records and holds 2" },
    { name: "standaloneRecord", record: { ...page, records: [...records.slice(0, 2), { kind: "institution", publisherId: records[0].publisherId, publishedAt: records[0].publishedAt, record: { id: records[0].publisherId } }] }, expectIssue: "stand alone" },
    { name: "recordFromAnotherPublisher", record: { ...page, records: [...records.slice(0, 2), { ...records[2], publisherId: "acme:institution" }] }, expectIssue: "another publisher" },
    { name: "recordAtAnotherTime", record: { ...page, records: [...records.slice(0, 2), { ...records[2], publishedAt: "2026-12-18T21:00:01Z" }] }, expectIssue: "another time" },
  ],
}, null, 2) + "\n");

const prPath = "conformance/published-record.json", pr = JSON.parse(readFileSync(prPath, "utf8"));
const mine = new Set(["batchSigned", "bothSignatures", "batchForAStandaloneKind", "batchForAnotherPublisher", "leafIndexPastTheEnd"]);
pr.valid = pr.valid.filter((c: { name: string }) => !mine.has(c.name)).concat([{ name: "batchSigned", record: r0 }]);
const inst = { ...r0, kind: "institution", record: { id: "example-markets:institution" } };
pr.invalid = pr.invalid.filter((c: { name: string }) => !mine.has(c.name)).concat([
  { name: "bothSignatures", record: { ...r0, signature: page.batch.signature }, expectIssue: "one of them" },
  { name: "batchForAStandaloneKind", record: inst, expectIssue: "stand alone" },
  { name: "batchForAnotherPublisher", record: { ...r0, publisherId: "acme:institution" }, expectIssue: "another publisher's" },
  { name: "leafIndexPastTheEnd", record: { ...r0, batch: { ...r0.batch!, leafIndex: 3 } }, expectIssue: "past the end" },
]);
writeFileSync(prPath, JSON.stringify(pr, null, 2) + "\n");
void signClaims;
console.log("wrote conformance/batch.json, conformance/signed-page.json, and batch cases in conformance/published-record.json");
