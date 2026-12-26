/**
 * Writes conformance/signing.json: language-neutral test vectors for signing, so a signer or verifier written in any
 * language can check itself before it goes live. test/signing-vectors.test.ts checks the file against this package.
 *
 * Signatures are randomized (ECDSA, hedged ML-DSA), so the file is written once and kept; run this again only when a
 * vector is added or changed:
 *
 *   bun run scripts/build-signing-vectors.ts --write
 *
 * The keys are TEST KEYS, published here on purpose: never sign anything real with them.
 */
import { createPrivateKey } from "node:crypto";
import { writeFileSync } from "node:fs";
import { p256 } from "@noble/curves/nist.js";
import { canonicalJson, canonicalHash } from "../src/core/canonical";
import { mlDsaFromSeed, signClaims } from "../src/protocol/signatures";
import { signRecord, publishedRecordClaims } from "../src/protocol/registry";
import { signPropertyFacts, normalPropertyFacts, propertyFactsBody, propertyFactsClaims } from "../src/protocol/propertyFacts";
import { signQuote, normalQuote, quoteBody, quoteClaims } from "../src/protocol/quoteSignature";

if (!process.argv.includes("--write")) { console.error("usage: bun run scripts/build-signing-vectors.ts --write  (rewrites conformance/signing.json with fresh signatures)"); process.exit(2); }

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
// fixed test keys: an ES256 key from the scalar 1..32, an ML-DSA-65 key from the seed 0..31
const d = Uint8Array.from({ length: 32 }, (_, i) => i + 1), point = p256.getPublicKey(d, false);
const es256 = { kty: "EC", crv: "P-256", x: b64u(point.subarray(1, 33)), y: b64u(point.subarray(33)), d: b64u(d) } as const;
const seed = Uint8Array.from({ length: 32 }, (_, i) => i), ml = mlDsaFromSeed("ML-DSA-65", seed);
const ecKey = createPrivateKey({ key: es256, format: "jwk" });
const also = [{ key: ml.secretKey, kid: "test-mldsa65" }];
const recordKeys = [{ kid: "test-es256", jwk: { kty: "EC", crv: "P-256", x: es256.x, y: es256.y } }, { kid: "test-mldsa65", jwk: ml.jwk }];

// a published record
const toPublish = {
  kind: "instrument-price" as const, publisherId: "example-markets:institution", publishedAt: "2026-12-18T21:00:00Z",
  record: { id: "example:px-912797xx0-2026-12-18", schemaVersion: "0.78.0", instrumentId: "example:ust-bill-912797xx0", asOf: "2026-12-18", source: "fedinvest", buy: 99.1, sell: 99.08, endOfDay: 99.09 },
};
const record = signRecord(toPublish, ecKey, "test-es256", also);

// property facts, given without `test`: the schema's default (false) is part of what's hashed
const factsIn = {
  id: "pf-vector-1", schemaVersion: "0.79.0", service: { name: "Example Property Data", domain: "data.example" }, issuedAt: "2026-12-18T14:00:00Z",
  subject: { address: { line1: "100 Example St", state: "IL" }, latitude: 39.799, longitude: -89.644, matchPrecision: "exact" as const },
  facts: [{ attributeId: "flood_zone", value: "X", asOf: "2026-12-18", source: { kind: "third_party_estimate" as const } }],
};
const facts = signPropertyFacts(factsIn, ecKey, "test-es256", also), normal = normalPropertyFacts(factsIn);

// a quote (0.104.0), given without currency, lang, fees, discounts or disclosures: the schema's defaults are hashed
const quoteIn = {
  id: "example-lender:q-vector-1", schemaVersion: "0.104.0", kind: "indicative" as const, productId: "example-lender:conforming-30", productVersion: 1,
  scenarioId: "example-shopper:sc-1", provider: { institutionId: "example-lender:institution", kindAtQuote: "independent_mortgage_bank" as const, role: "lender" as const, channel: "direct" as const, affiliated: false, nmlsId: "0000002" },
  createdAt: "2026-12-18T20:00:00Z", expiresAt: "2027-01-17T20:00:00Z", status: "active" as const, headline: { value: 6.5, unit: "pct" as const, basis: "note_rate" as const },
  disclosures: [{ code: "indicative_not_binding" as const, text: "This is an indicative quote, not a commitment to lend." }],
  detail: { family: "financing" as const, noteRate: 6.5 },
};
const quote = signQuote(quoteIn, ecKey, "test-es256", also), normalQ = normalQuote(quoteIn);

const canonicalCases = [
  { name: "keysSortedByUtf16CodeUnits", value: { b: 1, a: 2, "10": 3, "2": 4, "é": 5, "z": 6 } },
  { name: "numbersAsEcmaScriptPrintsThem", value: { one: 1.0, big: 1e21, small: 1e-7, sum: 0.1 + 0.2 } },
  { name: "nullKeptEmptyContainersKept", value: { kept: null, list: [1, null, "x"], nested: { b: [], a: {} } } },
  { name: "stringsEscapedAsJsonStringify", value: { quote: "say \"hi\"", newline: "a\nb", unicode: "café ☕", control: "\u0001" } },
];

const file = {
  description: "Signing test vectors for the Personal Finance Protocol: canonical JSON, the hashes and claims each signed thing covers, and hybrid-signed examples a verifier must accept or refuse. A quote's signer is the provider it names (provider.institutionId), whose manifest lists keys.recordKeys here. The payload of a JWS is the claims as JSON; a verifier compares claim values, so a signer in another language needn't reproduce the payload's bytes, only its claims. Signatures are randomized, so a signer checks itself by verifying its own output, not by matching these signatures.",
  warning: "TEST KEYS. They are published on purpose. Never sign anything real with them.",
  verifyAt: "2026-12-18T22:00:00Z",
  keys: { es256: { kid: "test-es256", privateJwk: es256 }, mlDsa65: { kid: "test-mldsa65", alg: "ML-DSA-65", seed: b64u(seed) }, recordKeys },
  canonicalJson: canonicalCases.map((c) => ({ name: c.name, input: c.value, canonical: canonicalJson(c.value), sha256: canonicalHash(c.value) })),
  valid: [
    { name: "publishedRecord", typ: "pf-record+jwt", input: toPublish, canonicalRecord: canonicalJson(toPublish.record), claims: publishedRecordClaims(toPublish), signed: record },
    { name: "propertyFactsDefaultsFilledIn", typ: "pf-property-facts+jwt", input: factsIn, hashedBody: canonicalJson(propertyFactsBody(normal)), claims: propertyFactsClaims(normal), signed: facts },
    { name: "quoteDefaultsFilledIn", typ: "pf-quote+jwt", providerKeys: "example-lender:institution lists keys.recordKeys", input: quoteIn, hashedBody: canonicalJson(quoteBody(normalQ)), claims: quoteClaims(normalQ), signed: quote },
  ],
  invalid: [
    { name: "es256Alone", kind: "record", why: "ES256 alone is refused: every signature is hybrid", expectIssue: "ES256 alone is refused", signed: { ...record, cosignatures: undefined } },
    { name: "recordChangedAfterSigning", kind: "record", why: "recordHash doesn't match", expectIssue: "recordHash doesn't match", signed: { ...record, record: { ...record.record, endOfDay: 99.5 } } },
    { name: "factsTokenAsRecord", kind: "record", why: "a pf-property-facts+jwt token isn't a pf-record+jwt token", expectIssue: "not pf-record+jwt", signed: { ...record, signature: facts.signature, cosignatures: facts.cosignatures } },
    { name: "factsWithUnsignedField", kind: "propertyFacts", why: "a field the signature doesn't cover", expectIssue: "doesn't cover", signed: { ...facts, subject: { ...facts.subject, buildingId: "vendor-123" } } },
    { name: "factsTestDefaultLeftOutOfHash", kind: "propertyFacts", why: "hashed without test: false, so the hash doesn't match: the mistake a signer outside this package makes", expectIssue: "changed after", signed: (() => {
      const wrongHash = canonicalHash({ ...propertyFactsBody(normal), test: undefined });
      const claims = { ...propertyFactsClaims(normal), factsHash: wrongHash };
      return { ...normal, ...signClaims("pf-property-facts+jwt", claims, { key: ecKey, kid: "test-es256" }, also) };
    })() },
    { name: "quoteChangedAfterSigning", kind: "quote", why: "the note rate changed, so quoteHash doesn't match", expectIssue: "changed after", signed: { ...quote, detail: { ...quote.detail, noteRate: 5.5 }, headline: { ...quote.headline, value: 5.5 } } },
    { name: "quoteWithUnsignedField", kind: "quote", why: "a field the signature doesn't cover", expectIssue: "doesn't cover", signed: { ...quote, referralCode: "x-123" } },
    { name: "quoteEs256Alone", kind: "quote", why: "ES256 alone is refused: every signature is hybrid", expectIssue: "ES256 alone is refused", signed: { ...quote, cosignatures: undefined } },
    { name: "recordTokenAsQuote", kind: "quote", why: "a pf-record+jwt token isn't a pf-quote+jwt token", expectIssue: "not pf-quote+jwt", signed: { ...quote, signature: record.signature, cosignatures: record.cosignatures } },
  ],
};
writeFileSync("conformance/signing.json", JSON.stringify(file, null, 2) + "\n");
console.log("wrote conformance/signing.json");
