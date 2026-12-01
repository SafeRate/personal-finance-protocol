/**
 * Writes the fixture files for record types that had none: license, message, mandate, signed-mandate,
 * investment-product, protocol-manifest and protocol-error. Each invalid case names the issue it must fail on
 * (`expectIssue`), so it can't pass by failing for some other reason. The signed mandate is signed with a key made
 * here and thrown away: only its public token is kept.
 *
 *   bun run scripts/gen-root-fixtures.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { signMandate, type MandateClaimsT } from "../src/protocol/mandates";
import { msg } from "../src/core/messages";
import { SCHEMA_VERSION } from "../src/core/primitives";

type Case = { name: string; record: unknown; expectIssue?: string };
const w = (file: string, valid: Case[], invalid: Case[]) => writeFileSync(`conformance/${file}`, JSON.stringify({ valid, invalid }, null, 2) + "\n");

// license: a broker's state license, as the licence fixtures record it
const license = JSON.parse(readFileSync("conformance/licenses.json", "utf8")).licenses[0];
w("license.json", [{ name: "brokerLicense", record: license }], [
  { name: "noHolder", record: { ...license, holder: undefined }, expectIssue: "holder" },
  { name: "stateNotACode", record: { ...license, state: "Illinois" }, expectIssue: "state" },
]);

// message: what an evaluator says about a scenario
const message = msg("eligibility.state_not_offered", { content: "The product isn't offered in WI.", field: "state", path: "scenario.geo.state" });
w("message.json", [{ name: "stateNotOffered", record: message }, { name: "advisory", record: { ...msg("eligibility.needs_field", { content: "Need dti.", field: "dti" }), type: "warning", severity: "advisory" } }], [
  { name: "unknownCode", record: { ...message, code: "eligibility.made_up" }, expectIssue: "code" },
  { name: "noContent", record: { ...message, content: undefined }, expectIssue: "content" },
]);

// mandate: data-sharing consent and a delegated intent
const base = { id: "example:m-1", subject: "example:hh_pat_sam", personId: "example:pat", issuedAt: "2026-11-17T15:00:00Z", expiresAt: "2026-12-31T00:00:00Z", humanPresent: true };
const consent = { ...base, type: "data_sharing_consent", providerId: "example:inst_chicago_broker", applicationId: "example:app_1", fields: ["income", "assets"], ssn: false };
const intent = { ...base, id: "example:m-2", humanPresent: false, agentId: "agent:example", type: "intent", allowedOperations: ["request_lock"],
  constraints: [{ when: { field: "quoteNoteRate", checks: [{ op: "lte", value: 6.0 }] }, note: "Rate at or below 6.00%" }], scope: { providerIds: ["example:inst_chicago_broker"] },
  promptPlayback: "Lock my 30-year fixed if the rate is 6% or lower." };
w("mandate.json", [{ name: "dataSharingConsent", record: consent }, { name: "intentWithLimit", record: intent }], [
  { name: "consentWithoutProvider", record: { ...consent, providerId: undefined }, expectIssue: "providerId" },
  { name: "issuedAtNotATime", record: { ...consent, issuedAt: "yesterday" }, expectIssue: "issuedAt" },
  { name: "intentWithNoOperations", record: { ...intent, allowedOperations: [] }, expectIssue: "allowedOperations" },
]);

// signed-mandate: the consent, signed (a throwaway key; only the token is kept)
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const signed = signMandate(consent as MandateClaimsT, privateKey, "example-person-key");
w("signed-mandate.json", [{ name: "jwsConsent", record: signed }], [
  { name: "unknownFormat", record: { ...signed, format: "pgp" }, expectIssue: "format" },
  { name: "noToken", record: { format: "jws-es256" }, expectIssue: "token" },
]);

// investment-product: a self-directed brokerage through an introducing broker
const product = {
  id: "example:brokerage", schemaVersion: SCHEMA_VERSION, institutionId: "example:inst_app_broker", programName: "Example Brokerage", effectiveDate: "2026-11-01",
  meta: { version: 1, recordedAt: "2026-11-17T12:00:00Z", status: "active", sources: [{ kind: "lender_api", ref: "example", retrievedAt: "2026-11-17T11:00:00Z" }], freshness: { expected: "monthly", staleAfterHours: 800 } },
  wrappers: ["taxable", "roth_ira"], kind: "self_directed", eligibleAssetClasses: ["equity", "etf", "treasury"], sipcMember: true, fractionalShares: true, treasuryAuctions: true,
  custody: { model: "introducing_broker", clearingFirmId: "example:inst_clearing", holdingMethods: ["street_name", "book_entry_fed"], sipcMemberId: "example:inst_clearing",
    excessCoverage: { underwriter: "Example Underwriters", aggregateLimitCents: 15000000000 }, securitiesLending: "fully_paid_opt_in" },
};
w("investment-product.json", [{ name: "selfDirectedBrokerage", record: product }], [
  { name: "introducingBrokerWithoutClearingFirm", record: { ...product, custody: { ...product.custody, clearingFirmId: undefined } }, expectIssue: "clearingFirmId" },
]);

// protocol-manifest: the example publisher's manifest (examples/well-known)
const manifest = JSON.parse(readFileSync("examples/well-known/personal-finance.json", "utf8"));
w("protocol-manifest.json", [{ name: "examplePublisher", record: manifest }], [
  { name: "noCapabilities", record: { ...manifest, capabilities: [] }, expectIssue: "capabilities" },
]);

// protocol-error: what an operation returns when it refuses a call
const error = { error: { code: "protocol.invalid_signature", detail: "signature doesn't verify" }, requestId: "r-1" };
w("protocol-error.json", [{ name: "invalidSignature", record: error }], [
  { name: "unknownCode", record: { error: { code: "protocol.teapot", detail: "no" } }, expectIssue: "error.code" },
]);
console.log("wrote 7 fixture files");
