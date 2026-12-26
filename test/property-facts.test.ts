/**
 * Signed property facts (0.78.0): a data service signs what it says about one address, hybrid, with its own token type;
 * a provider checks it at receipt, on its own clock, against the keys the service lists at its domain.
 */
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { generateMlDsa } from "../src/protocol/signatures";
import { keysFromManifest, RecordKey } from "../src/protocol/registry";
import { PropertyFacts, propertyFactsIssues, signPropertyFacts, propertyFactAttributeIssues, REGISTERED_ATTRIBUTES } from "../src/protocol/propertyFacts";
import { Scenario } from "../src/core/shopper";
import { QuoteRequest } from "../src/protocol/requests";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }), pq = generateMlDsa("ML-DSA-65");
const other = generateKeyPairSync("ec", { namedCurve: "P-256" }), otherPq = generateMlDsa("ML-DSA-65");
const ecJwk = (k: KeyObject) => { const j = k.export({ format: "jwk" }) as { x: string; y: string }; return { kty: "EC" as const, crv: "P-256" as const, x: j.x, y: j.y }; };
const keys = keysFromManifest([RecordKey.parse({ kid: "svc-es256", jwk: ecJwk(ec.publicKey) }), RecordKey.parse({ kid: "svc-mldsa65", jwk: pq.jwk })]);
const lookup = (d: string) => (d === "data.example" ? keys : undefined);
const NOW = "2026-12-18T15:00:00Z";

const body = {
  id: "pf-0001", schemaVersion: "0.78.0", service: { name: "Example Property Data", domain: "data.example" }, issuedAt: "2026-12-18T14:00:00Z",
  subject: { address: { line1: "100 Example St", city: "Springfield", state: "IL", zip5: "62701" }, latitude: 39.7990, longitude: -89.6440, matchPrecision: "exact" as const },
  facts: [
    { attributeId: "flood_zone", value: "X", asOf: "2026-12-18", source: { kind: "third_party_estimate" as const, provider: "Example Property Data", ref: "map read" } },
    { attributeId: "roof_aspect_deg", value: "flat", asOf: "2025-06-01", source: { kind: "third_party_estimate" as const },
      accuracy: { figure: 0.92, metric: "precision", method: "cross_validated" as const, scope: "17167" } },
  ],
};
const hybrid = signPropertyFacts(body, ec.privateKey, "svc-es256", [{ key: pq.secretKey, kid: "svc-mldsa65" }]);

report(propertyFactsIssues(hybrid, lookup, NOW).length === 0, "property facts: a hybrid record signed by the service verifies", propertyFactsIssues(hybrid, lookup, NOW).join("; "));
report(propertyFactsIssues(JSON.parse(JSON.stringify(hybrid)), lookup, NOW).length === 0, "property facts: it still verifies after a round trip through JSON");

const es256Only = signPropertyFacts(body, ec.privateKey, "svc-es256");
report(propertyFactsIssues(es256Only, lookup, NOW).length > 0, "property facts: ES256 alone is refused (hybrid from 0.68.0)");

const changed = { ...hybrid, facts: [{ ...hybrid.facts[0], value: "AE" }, hybrid.facts[1]] };
report(propertyFactsIssues(changed, lookup, NOW).some((i) => i.includes("changed after")), "property facts: a fact changed after signing is refused");
const moved = { ...hybrid, subject: { ...hybrid.subject, latitude: 39.8 } };
report(propertyFactsIssues(moved, lookup, NOW).some((i) => i.includes("changed after")), "property facts: the coordinates are signed");
const extra = { ...hybrid, subject: { ...hybrid.subject, buildingId: "vendor-123" } };
report(propertyFactsIssues(extra, lookup, NOW).some((i) => i.includes("doesn't cover")), "property facts: a field the signature doesn't cover (a vendor id) is refused");

const forged = signPropertyFacts(body, other.privateKey, "svc-es256", [{ key: otherPq.secretKey, kid: "svc-mldsa65" }]);
report(propertyFactsIssues(forged, lookup, NOW).length > 0, "property facts: signed with keys that aren't the service's is refused");
report(propertyFactsIssues({ ...hybrid, service: { ...hybrid.service, domain: "elsewhere.example" } }, lookup, NOW).length > 0, "property facts: a service whose keys aren't known is refused");

const future = signPropertyFacts({ ...body, issuedAt: "2026-12-19T15:00:00Z", facts: body.facts.map((f) => ({ ...f, asOf: "2026-12-18" })) }, ec.privateKey, "svc-es256", [{ key: pq.secretKey, kid: "svc-mldsa65" }]);
report(propertyFactsIssues(future, lookup, NOW).some((i) => i.includes("future")), "property facts: dated after the verifier's own time is refused");

// a key the service retired signs nothing more: judged at the verifier's time, never at issuedAt
const retired = keysFromManifest([RecordKey.parse({ kid: "svc-es256", jwk: ecJwk(ec.publicKey), validUntil: "2026-12-18T14:30:00Z" }), RecordKey.parse({ kid: "svc-mldsa65", jwk: pq.jwk, validUntil: "2026-12-18T14:30:00Z" })]);
report(propertyFactsIssues(hybrid, () => retired, NOW).length > 0, "property facts: keys retired before receipt don't verify it, whatever issuedAt says");

// its own token type: a property facts token isn't any other signed thing's, and no other token passes as one
report(JSON.parse(Buffer.from(hybrid.signature.token.split(".")[0], "base64url").toString()).typ === "pf-property-facts+jwt", "property facts: the token type is pf-property-facts+jwt");

// a test record is never relied on (like test signature evidence), unless the verifier asks for test records
const testRec = signPropertyFacts({ ...body, test: true }, ec.privateKey, "svc-es256", [{ key: pq.secretKey, kid: "svc-mldsa65" }]);
report(propertyFactsIssues(testRec, lookup, NOW).some((i) => i.includes("test")), "property facts: a test record is refused on a real application");
report(propertyFactsIssues(testRec, lookup, NOW, { allowTest: true }).length === 0, "property facts: a test record verifies when test records are allowed");

// from 0.79.0 the street and state are enough: city and ZIP are optional, the coordinates place the home
const bare = signPropertyFacts({ ...body, schemaVersion: "0.79.0", subject: { ...body.subject, address: { line1: "100 Example St", state: "IL" } } }, ec.privateKey, "svc-es256", [{ key: pq.secretKey, kid: "svc-mldsa65" }]);
report(propertyFactsIssues(bare, lookup, NOW).length === 0, "property facts: an address with no city or ZIP verifies (0.79.0)", propertyFactsIssues(bare, lookup, NOW).join("; "));
report(!PropertyFacts.safeParse({ ...bare, subject: { ...bare.subject, address: { state: "IL" } } }).success, "property facts: the street is still required");

// the schema
const dup = PropertyFacts.safeParse({ ...hybrid, facts: [hybrid.facts[0], hybrid.facts[0]] });
report(!dup.success, "property facts: a fact stated twice is refused");
const selfReported = PropertyFacts.safeParse({ ...hybrid, facts: [{ ...hybrid.facts[0], source: { kind: "self_reported" } }] });
report(!selfReported.success, "property facts: a service states what it found, not what the person said");
const det = PropertyFacts.safeParse({ ...hybrid, facts: [{ ...hybrid.facts[0], source: { kind: "regulated_determination" } }] });
report(!det.success, "property facts: a regulated determination names its document");
report(PropertyFacts.safeParse(hybrid).success && hybrid.facts[0].source.kind === "third_party_estimate",
  "property facts: the signature proves origin, not standing: an estimate signed by a service is still an estimate");

// never anonymous: scenarios and quote requests have no place for them
report(!("propertyFacts" in (Scenario as unknown as { shape: Record<string, unknown> }).shape) && !("propertyFacts" in (QuoteRequest as unknown as { shape: Record<string, unknown> }).shape),
  "property facts: no scenario or quote request carries them, only an application");

// 0.106.0: a count is a whole number, judged by the record's schemaVersion
{
  const faces = (value: number) => [{ attributeId: "roof_face_count", value, asOf: "2026-12-18", source: { kind: "third_party_estimate" as const } }];
  const now = { ...body, schemaVersion: "0.106.0", facts: faces(2.5) };
  let threw = false; try { signPropertyFacts(now, ec.privateKey, "svc-es256", [{ key: pq.secretKey, kid: "svc-mldsa65" }]); } catch { threw = true; }
  report(threw, "property facts: the signer refuses 2.5 roof faces on a 0.106.0 record");
  const whole = signPropertyFacts({ ...now, facts: faces(14) }, ec.privateKey, "svc-es256", [{ key: pq.secretKey, kid: "svc-mldsa65" }]);
  report(propertyFactsIssues(whole, lookup, NOW, { attributes: true }).length === 0, "property facts: a whole count verifies with attributes checked");
  const old = signPropertyFacts({ ...body, schemaVersion: "0.105.0", facts: faces(2.5) }, ec.privateKey, "svc-es256", [{ key: pq.secretKey, kid: "svc-mldsa65" }]);
  report(propertyFactsIssues(old, lookup, NOW, { attributes: true }).length === 0, "property facts: a record written for 0.105.0 keeps the earlier rule");
  const noUnit = REGISTERED_ATTRIBUTES.map((a) => (a.id === "roof_face_count" ? { ...a, unit: undefined } : a));
  const forced = signPropertyFacts(now, ec.privateKey, "svc-es256", [{ key: pq.secretKey, kid: "svc-mldsa65" }], { attributes: noUnit });
  const issues = propertyFactsIssues(forced, lookup, NOW, { attributes: true });
  report(issues.some((m) => m.includes("whole number")), "property facts: a verifier checking attributes refuses a fractional count on a 0.106.0 record", issues.join("; "));
  // 0.107.0: stories has its own unit, since half-stories are real
  report(propertyFactAttributeIssues([{ attributeId: "stories", value: 1.5 }]).length === 0, "property facts: 1.5 stories (a Cape Cod) passes");
  report(propertyFactAttributeIssues([{ attributeId: "stories", value: 11 }]).length === 1, "property facts: stories keeps its range");
  report(propertyFactAttributeIssues(faces(2.5)).length === 1 && propertyFactAttributeIssues(faces(2.5), REGISTERED_ATTRIBUTES, "0.95.0").length === 0, "property facts: without a schemaVersion, facts are judged as written now");
}

const fixtures = JSON.parse(readFileSync("conformance/property-facts.json", "utf8"));
report(fixtures.valid.length > 0 && fixtures.invalid.length > 0, "property facts: conformance fixtures exist");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
