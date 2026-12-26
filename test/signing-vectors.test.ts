/**
 * conformance/signing.json, the signing test vectors (0.80.1), against this package: the canonical JSON, hashes and
 * claims recompute exactly; the valid examples verify; the invalid ones are refused for the reason given; and the edge
 * signer, loaded with the vectors' test keys, signs what verifies.
 */
import { readFileSync } from "node:fs";
import { canonicalJson, canonicalHash } from "../src/core/canonical";
import { keysFromManifest, RecordKey, verifyRecord, publishedRecordClaims } from "../src/protocol/registry";
import { propertyFactsIssues, normalPropertyFacts, propertyFactsBody, propertyFactsClaims } from "../src/protocol/propertyFacts";
import { mlDsaFromSeed } from "../src/protocol/signatures";
import { quoteSignatureIssues, normalQuote, quoteBody, quoteClaims } from "../src/protocol/quoteSignature";
import { createEdgeSigner } from "../src/signer";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

const v = JSON.parse(readFileSync("conformance/signing.json", "utf8"));
const at = v.verifyAt as string;
const ring = keysFromManifest(v.keys.recordKeys.map((k: unknown) => RecordKey.parse(k)));
const svc = (d: string) => (d === "data.example" ? ring : undefined);

for (const c of v.canonicalJson) {
  report(canonicalJson(c.input) === c.canonical && canonicalHash(c.input) === c.sha256, `signing vectors: canonical JSON ${c.name}`, canonicalJson(c.input));
}

const [rec, pf, sq] = v.valid;
const prov = (id: string) => (id === "example-lender:institution" ? ring : undefined);
report(canonicalJson(rec.input.record) === rec.canonicalRecord, "signing vectors: the published record's canonical form recomputes");
report(JSON.stringify(publishedRecordClaims(rec.input)) === JSON.stringify(rec.claims), "signing vectors: the published record's claims recompute");
report(verifyRecord(rec.signed, ring, at).length === 0, "signing vectors: the signed published record verifies", verifyRecord(rec.signed, ring, at).join("; "));
const normal = normalPropertyFacts(pf.input);
report(canonicalJson(propertyFactsBody(normal)) === pf.hashedBody && pf.hashedBody.includes('"test":false'), "signing vectors: property facts hash their body with test: false filled in");
report(JSON.stringify(propertyFactsClaims(normal)) === JSON.stringify(pf.claims), "signing vectors: the property facts claims recompute");
report(propertyFactsIssues(pf.signed, svc, at).length === 0, "signing vectors: the signed property facts verify", propertyFactsIssues(pf.signed, svc, at).join("; "));

const nq = normalQuote(sq.input);
report(canonicalJson(quoteBody(nq)) === sq.hashedBody && sq.hashedBody.includes('"currency":"USD"') && sq.hashedBody.includes('"fees":[]'), "signing vectors: a quote hashes its body with the schema's defaults filled in");
report(JSON.stringify(quoteClaims(nq)) === JSON.stringify(sq.claims), "signing vectors: the quote's claims recompute");
report(quoteSignatureIssues(sq.signed, prov, at).length === 0, "signing vectors: the signed quote verifies", quoteSignatureIssues(sq.signed, prov, at).join("; "));

for (const c of v.invalid) {
  const issues = c.kind === "record" ? verifyRecord(c.signed, ring, at) : c.kind === "quote" ? quoteSignatureIssues(c.signed, prov, at) : propertyFactsIssues(c.signed, svc, at);
  report(issues.some((i) => i.includes(c.expectIssue)), `signing vectors: refused, ${c.name} (${c.why})`, issues.join("; "));
}

// the published test keys are the ones the vectors' manifest lists, and the edge signer loads them and signs what verifies
report(mlDsaFromSeed("ML-DSA-65", Buffer.from(v.keys.mlDsa65.seed, "base64url")).jwk.pub === v.keys.recordKeys[1].jwk.pub, "signing vectors: the ML-DSA test seed derives the published key");
const signer = await createEdgeSigner({ es256: { kid: v.keys.es256.kid, jwk: v.keys.es256.privateJwk }, mlDsa: { kid: v.keys.mlDsa65.kid, alg: "ML-DSA-65", seed: v.keys.mlDsa65.seed } }, v.keys.recordKeys, { now: () => new Date(at) });
const again = await signer.signRecord(rec.input);
report(verifyRecord(again, ring, at).length === 0 && again.signature.token.split(".")[1] === rec.signed.signature.token.split(".")[1], "signing vectors: the edge signer, with the test keys, signs the same claims, and they verify");
const facts = await signer.signPropertyFacts(pf.input);
report(propertyFactsIssues(facts, svc, at).length === 0, "signing vectors: the edge signer's property facts verify");
const q = await signer.signQuote(sq.input);
report(quoteSignatureIssues(q, prov, at).length === 0 && q.signature!.token.split(".")[1] === sq.signed.signature.token.split(".")[1], "signing vectors: the edge signer signs the quote's same claims, and they verify");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
