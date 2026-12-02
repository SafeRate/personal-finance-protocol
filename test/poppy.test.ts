/**
 * The Poppy extension personalfinanceprotocol.org/mandate: a provider's Poppy operation offers mandate claims, the
 * person signs them, the agent sends the signed mandate with the Poppy approval, and the provider checks it.
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { signMandate, MandateClaims } from "../src/protocol/mandates";
import { mandateOperation, approvalWithMandate, messageWithMandate, mandateFromMessage, checkPoppyMandate, encodeMandateHeader, decodeMandateHeader, declaresMandateExtension,
  PoppyMandateExtensionEntry, POPPY_MANDATE_EXTENSION } from "../src/protocol/poppy";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

const claims = MandateClaims.parse(JSON.parse(readFileSync("conformance/mandate.json", "utf8")).valid.find((v: { name: string }) => v.name === "dataSharingConsent").record);
const person = generateKeyPairSync("ec", { namedCurve: "P-256" }), stranger = generateKeyPairSync("ec", { namedCurve: "P-256" });
const keys = { "pat-1": { key: person.publicKey, personId: claims.personId!, householdRef: claims.subject } };
const NOW = "2026-12-01T12:00:00Z";

// the provider's poppy.json lists the extension
report(PoppyMandateExtensionEntry.safeParse({ version: "1", formats: ["jws", "webauthn"], manifest: "https://lender.example/.well-known/personal-finance.json" }).success,
  "poppy.json: a provider lists the extension, the formats it takes and its PFP manifest");
report(declaresMandateExtension('"operations";v="3", "personalfinanceprotocol.org/mandate";v="1"') && !declaresMandateExtension('"operations";v="3"')
  && !declaresMandateExtension('"personalfinanceprotocol.org/mandate";v="2"'), "Poppy-Extensions: the agent declares version 1, and only that is recognized");

const op = mandateOperation({ operationId: "op_share_1", revision: "r1", claims, expiresAt: "2026-12-01T13:00:00Z", summary: "Share your income and assets with the lender." });
report(JSON.stringify(op.terms[POPPY_MANDATE_EXTENSION]).includes("data_sharing_consent"), "operation: the claims to sign ride in the operation's terms, under the extension's name");

const signed = signMandate(claims, person.privateKey, "pat-1");
const approval = approvalWithMandate({ operation_id: "op_share_1", revision: "r1", approver: "user", approved_at: 1796126400, input_type: "tap" }, signed);
const ok = checkPoppyMandate(op, approval, undefined, keys, NOW);
report(ok.ok && ok.claims.type === "data_sharing_consent", "approval: over MCP or a conversation, the signed mandate is a member of the approval, and it checks", JSON.stringify(ok));
report(checkPoppyMandate(op, { operation_id: "op_share_1", revision: "r1", approver: "user" }, decodeMandateHeader(encodeMandateHeader(signed)), keys, NOW).ok,
  "approval: on an API call, the mandate in the PFP-Mandate header checks the same way");

const msg = messageWithMandate({ id: "m1", role: "user", text: "Approved." } as { id: string; role: string; text: string; extensions?: Record<string, unknown> }, signed);
report(checkPoppyMandate(op, { operation_id: "op_share_1", revision: "r1", approver: "user" }, mandateFromMessage(msg), keys, NOW).ok,
  "conversation: a mandate under the message's extensions, where Poppy's message schema puts extension content, is accepted");
report(mandateFromMessage({ approval: approval as Record<string, unknown> }) !== undefined && mandateFromMessage({ id: "m2" }) === undefined, "conversation: a mandate as an approval member is read too, and a message without one gives none");
const issues = (r: ReturnType<typeof checkPoppyMandate>) => (r.ok ? [] : r.issues).join("; ");
report(issues(checkPoppyMandate(op, { ...approval, approver: "agent" }, undefined, keys, NOW)).includes("person's own approval"), "refused: the agent approving on the person's behalf");
report(issues(checkPoppyMandate(op, { ...approval, revision: "r0" }, undefined, keys, NOW)).includes("different operation"), "refused: an approval of another revision");
report(issues(checkPoppyMandate(op, approval, undefined, keys, "2026-12-01T14:00:00Z")).includes("expired"), "refused: after the operation expired");
report(issues(checkPoppyMandate(op, { operation_id: "op_share_1", revision: "r1", approver: "user" }, undefined, keys, NOW)).includes("no signed mandate"), "refused: an approval without a mandate");
const otherClaims = MandateClaims.parse({ ...claims, fields: ["income", "assets", "employment"] });
report(issues(checkPoppyMandate(op, approvalWithMandate(approval, signMandate(otherClaims, person.privateKey, "pat-1")), undefined, keys, NOW)).includes("different claims"),
  "refused: a mandate signing more than the operation offered");
report(!checkPoppyMandate(op, approvalWithMandate(approval, signMandate(claims, stranger.privateKey, "pat-1")), undefined, keys, NOW).ok, "refused: a mandate signed by someone else's key");
report(decodeMandateHeader("not base64 json") === undefined, "header: a value that isn't a signed mandate reads as none");

{
  const lapsed = MandateClaims.parse({ ...claims, id: "example:m-lapsed", issuedAt: "2026-10-01T00:00:00Z", expiresAt: "2026-11-01T00:00:00Z" });
  const op2 = mandateOperation({ operationId: "op_lapsed", revision: "r1", claims: lapsed, expiresAt: "2026-12-01T13:00:00Z" });
  const r2 = checkPoppyMandate(op2, approvalWithMandate({ operation_id: "op_lapsed", revision: "r1", approver: "user" }, signMandate(lapsed, person.privateKey, "pat-1")), undefined, keys, NOW);
  report(!r2.ok, "refused: a mandate that had already expired, inside an operation that hadn't");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
