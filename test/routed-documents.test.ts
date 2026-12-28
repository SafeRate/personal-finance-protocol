/**
 * The reference provider's routed operations (src/protocol/routed/documents.ts): each through ReferenceProvider.handle,
 * with headers, role, scope and ownership, against a ReferenceRouter (and ReferenceRegistry) it routes to.
 * Signatures, shared documents, transactions and participants, person-key bindings, and watches: for each, a success
 * from the caller it belongs to, and a refusal for one it doesn't.
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceProvider } from "../src/protocol/reference";
import { ReferenceRouter } from "../src/protocol/router";
import { signMandate } from "../src/protocol/mandates";
import { signEvidence } from "../src/protocol/signing";
import { signKeyBinding } from "../src/protocol/keyBindings";
import { keysFromManifest, RecordKey } from "../src/protocol/registry";
import { CAPABILITY_VERSION } from "../src/protocol/protocol";
import type { Principal } from "../src/protocol/security";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
let clock = "2026-11-17T15:00:00Z";
const at = (minutes: number) => { clock = new Date(Date.parse("2026-11-17T15:00:00Z") + minutes * 60000).toISOString().replace(/\.\d{3}Z$/, "Z"); };
const sha = (c: string) => `sha256:${c.repeat(64).slice(0, 64)}`;   // a digest names its algorithm (0.61.0)
const kp = () => generateKeyPairSync("ec", { namedCurve: "P-256" });

// ---- the router, and the provider that routes to it
const L = load("licenses.json");
const B = "example:inst_chicago_broker", A = "example:inst_first_bank";
const accepts = [{ requestType: "quote_request", verticals: ["mortgage"], purposes: ["purchase"], states: ["IL"], loanAmountCents: { min: 10000000, max: 200000000 }, minCreditScore: 620 }];
const profile = (id: string, host: string) => ({ institutionId: id, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts,
  delivery: { webhook: { url: `https://${host}/hooks`, signing: "standard-webhooks" }, fallback: { email: [`quotes@${host}`] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } });
const HH = "example:hh_pat_sam", OTHER_HH = "example:hh_other", PAT = "example:pat", SAM = "example:sam", OLLY = "example:olly";
const patK = kp(), samK = kp(), ollyK = kp(), svc = kp(), enroller = kp(), rogue = kp(), passkey = kp();
type K = readonly [ReturnType<typeof kp>, string, string, string];
const pat: K = [patK, "pat-key", PAT, HH], sam: K = [samK, "sam-key", SAM, HH], olly: K = [ollyK, "olly-key", OLLY, OTHER_HH];
const sent: { url: string; body: string }[] = [];
const router = new ReferenceRouter({
  profiles: [profile(B, "broker.example"), profile(A, "bank.example")] as never, institutions: L.institutions, licenses: L.licenses, products: [],
  webhookSecrets: { [B]: "secret-b-0123456789", [A]: "secret-a-0123456789" },
  personKeys: { "pat-key": { key: patK.publicKey, personId: PAT, householdRef: HH }, "sam-key": { key: samK.publicKey, personId: SAM, householdRef: HH },
    "olly-key": { key: ollyK.publicKey, personId: OLLY, householdRef: OTHER_HH } },
  now: () => clock, transport: (url, _h, body) => { sent.push({ url, body }); return 200; }, notify: () => {},
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
  signingServices: { "sign.example": { "svc-1": svc.publicKey } },
  enrollerKeys: { "publisher.example": keysFromManifest([RecordKey.parse({ kid: "enroll-1", jwk: (({ x, y }) => ({ kty: "EC", crv: "P-256", x, y }))(enroller.publicKey.export({ format: "jwk" }) as { x: string; y: string }) })]) },
});

const SCOPES = ["finance:read", "finance:apply", "finance:sign", "finance:participate", "finance:publish"];
const TX = "example:tx-r1";
const tokens: Record<string, Principal> = {
  shopper: { role: "shopper", subjectId: HH, scopes: SCOPES },
  "shopper-readonly": { role: "shopper", subjectId: HH, scopes: ["finance:read"] },
  "other-shopper": { role: "shopper", subjectId: OTHER_HH, scopes: SCOPES },
  broker: { role: "provider", subjectId: B, scopes: SCOPES },
  bank: { role: "provider", subjectId: A, scopes: SCOPES },
  sign: { role: "service", subjectId: "sign.example", scopes: SCOPES },          // 0.75.0: the signing service itself
  othersign: { role: "service", subjectId: "othersign.example", scopes: SCOPES },
  publisher: { role: "publisher", subjectId: "example:pub_holder", scopes: SCOPES },
  title: { role: "participant", subjectId: `participant:${TX}:title`, scopes: SCOPES },
  "listing-agent": { role: "participant", subjectId: `participant:${TX}:listing-agent`, scopes: SCOPES },
};
const provider = new ReferenceProvider({ products: [], households: [], personKeys: {}, now: () => clock, requestSigning: "off",
  authenticate: (h) => tokens[(h.authorization ?? "").replace("Bearer ", "")] ?? null, routing: { router } });
let seq = 0;
const H = (token: string) => ({ "agent-id": "agent:muse", "signature-input": "x", signature: "x", "request-id": `r${++seq}`, "protocol-version": CAPABILITY_VERSION,
  "idempotency-key": `k${seq}`, authorization: `Bearer ${token}` });
type Res = { httpStatus: number; body: { status?: string; data?: Record<string, any>; messages?: { content?: string }[]; error?: { code: string; detail: string } } };
const call = (op: string, token: string, body: unknown) => provider.handle(op, H(token), body) as Res;
const ok = (r: Res) => r.httpStatus === 200 && r.body.status === "ok";
const refused = (r: Res, words: string) => r.httpStatus === 200 && r.body.status === "rejected" && !!r.body.messages?.some((m) => m.content?.includes(words));
const show = (r: Res) => JSON.stringify(r.body.error ?? { status: r.body.status, data: r.body.data, messages: r.body.messages?.map((m) => m.content) });

let n = 0;
const mandate = (k: K, claims: object) => signMandate({ id: `example:m-r${++n}`, subject: k[3], personId: k[2], issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true, ...claims } as never, k[0].privateKey, k[1]);
const idOf = (m: { token: string }) => JSON.parse(Buffer.from(m.token.split(".")[1], "base64url").toString()).id as string;

// ---- setup: a quote request with both borrowers' channels, and their joint application shared with the broker
const sc = { id: "example:sc-r", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" }, householdRef: HH,
  amountCents: 40000000, termMonths: 360, creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 50000000 }] };
const qr = { id: "example:qr-r", scenario: sc, routing: { mode: "chosen", providerIds: [B] }, createdAt: clock, respondBy: "2026-11-18T15:00:00Z" };
router.submit(qr as never);
router.setShopperNotifications({ requestId: qr.id, recipients: [{ personId: PAT, channels: [{ kind: "email", to: "pat@home.example" }] }, { personId: SAM, channels: [{ kind: "email", to: "sam@home.example" }] }] });
const app = { ...load("application.json").valid.find((c: { name: string }) => c.name === "deniedApplication").record, id: "example:app-r", householdRef: HH, providerId: B,
  applicants: [{ personId: PAT, role: "primary" }, { personId: SAM, role: "coborrower" }] };
const share = (k: K, other: string) => mandate(k, { type: "data_sharing_consent", providerId: B, applicationId: app.id, fields: ["income"], ssn: false, jointWith: [other] });
report(router.shareApplication(app, B, [share(pat, SAM), share(sam, PAT)]).length === 0, "setup: the joint application is shared with the broker");

// ---- 1. signatures
const DISCLOSURE = { version: "esign-2026-11", sha256: sha("e") };
const request = (id: string, over: object = {}) => ({
  id, schemaVersion: "0.50.2", providerId: B, applicationId: app.id, requestId: qr.id, createdAt: clock, expiresAt: "2026-11-20T15:00:00Z", esignDisclosure: DISCLOSURE, onDecline: "ends_for_all",
  documents: [{ id: "disclosures", title: "Initial disclosures", kind: "disclosure", pages: 6, sha256: sha("a") }, { id: "auth", title: "Borrower authorization", kind: "authorization", pages: 1, sha256: sha("b") }],
  signers: [{ personId: PAT, role: "borrower" }, { personId: SAM, role: "coborrower" }],
  fields: [
    { key: "pat-sign-1", kind: "signature", documentId: "disclosures", signer: PAT, placement: { page: 6, x: 0.1, y: 0.8, width: 0.3, height: 0.05 } },
    { key: "pat-sign-2", kind: "signature", documentId: "auth", signer: PAT, placement: { page: 1, x: 0.1, y: 0.7, width: 0.3, height: 0.05 } },
    { key: "sam-sign-1", kind: "signature", documentId: "disclosures", signer: SAM, placement: { page: 6, x: 0.1, y: 0.9, width: 0.3, height: 0.05 } }],
  ...over });

// request_signatures
let r = call("request_signatures", "bank", { request: request("example:sr-r1") });
report(r.httpStatus === 403, "request_signatures: a provider can't ask for signatures as another provider", show(r));
r = call("request_signatures", "broker", { request: request("example:sr-r1") });
report(ok(r) && r.body.data?.signatureRequestId === "example:sr-r1" && router.signatureRequests.has("example:sr-r1"), "request_signatures: the broker asks Pat and Sam to sign", show(r));

// give_esign_consent
const esign = (k: K, scope: object = { kind: "provider" }) => mandate(k, { type: "esign_consent", providerId: B, disclosure: DISCLOSURE, accessDemonstrated: true, scope });
const patConsent = esign(pat);
r = call("give_esign_consent", "other-shopper", { householdRef: HH, consent: patConsent });
report(r.httpStatus === 403, "give_esign_consent: another household's agent can't give it for Pat's household", show(r));
r = call("give_esign_consent", "shopper", { householdRef: HH, consent: patConsent });
report(ok(r) && r.body.data?.consentId === idOf(patConsent), "give_esign_consent: Pat consents to E-SIGN with the broker; the consent's id comes back", show(r));
const samConsent = esign(sam);
report(ok(call("give_esign_consent", "shopper", { householdRef: HH, consent: samConsent })), "give_esign_consent: and Sam");

// sign_document
const sign = (k: K, req: string, doc: string, hash: string, fields: string[]) => mandate(k, { type: "document_signature", signatureRequestId: req, documentId: doc, preSigningSha256: hash, fieldKeys: fields, values: {} });
const patDisclosures = sign(pat, "example:sr-r1", "disclosures", sha("a"), ["pat-sign-1"]);
r = call("sign_document", "shopper", { householdRef: HH, signatureRequestId: "example:sr-r9", signature: patDisclosures });
report(refused(r, "the signature is for example:sr-r1, not example:sr-r9") && !router.signatureRequests.get("example:sr-r1")!.status.includes("completed"),
  "sign_document: a signature for one request isn't taken on another's path (signatureRequestId must be the one it names)", show(r));
r = call("sign_document", "other-shopper", { householdRef: HH, signatureRequestId: "example:sr-r1", signature: patDisclosures });
report(r.httpStatus === 403, "sign_document: another household's agent can't sign for Pat's household", show(r));
r = call("sign_document", "other-shopper", { householdRef: OTHER_HH, signatureRequestId: "example:sr-r1", signature: patDisclosures });
report(refused(r, "different household"), "sign_document: nor pass Pat's signature off as its own household's", show(r));
r = call("sign_document", "shopper", { householdRef: HH, signatureRequestId: "example:sr-r1", signature: patDisclosures });
report(ok(r) && r.body.data?.signatureRequestId === "example:sr-r1" && r.body.data?.status === "sent", "sign_document: Pat signs the disclosures, naming the request; still waiting for the rest", show(r));
r = call("sign_document", "shopper", { householdRef: HH, signature: sign(pat, "example:sr-r1", "auth", sha("b"), ["pat-sign-2"]) });
report(ok(r) && r.body.data?.status === "sent", "sign_document: signatureRequestId is optional; the signature names the request", show(r));
r = call("sign_document", "shopper", { householdRef: HH, signatureRequestId: "example:sr-r1", signature: sign(sam, "example:sr-r1", "disclosures", sha("a"), ["sam-sign-1"]) });
report(ok(r) && r.body.data?.status === "completed", "sign_document: Sam signs, and the request completes", show(r));
r = call("sign_document", "shopper", { householdRef: HH, signature: sign(pat, "example:sr-unknown", "auth", sha("b"), ["pat-sign-2"]) });
report(r.httpStatus === 404, "sign_document: a signature for an unknown request is not found", show(r));

// decline_signature: plain, then withdrawing E-SIGN consent with it
call("request_signatures", "broker", { request: request("example:sr-r2", { onDecline: "ends_for_signer" }) });
r = call("decline_signature", "other-shopper", { signatureRequestId: "example:sr-r2", personId: SAM, reason: "not mine" });
report(r.httpStatus === 403 && router.signatureRequests.get("example:sr-r2")!.declines.length === 0, "decline_signature: another household's agent can't decline for Sam", show(r));
r = call("decline_signature", "shopper", { signatureRequestId: "example:sr-r2", personId: PAT, reason: "the fees are wrong" });
report(ok(r) && r.body.data?.status === "sent" && router.signatureRequests.get("example:sr-r2")!.declines[0]?.personId === PAT, "decline_signature: Pat declines; under ends_for_signer it goes on for Sam", show(r));
r = call("decline_signature", "shopper", { signatureRequestId: "example:sr-unknown", personId: PAT, reason: "x" });
report(r.httpStatus === 404, "decline_signature: an unknown request is not found", show(r));

call("request_signatures", "broker", { request: request("example:sr-r3") });
const withdraw = (k: K, claims: object) => mandate(k, { type: "revocation", humanPresent: false, ...claims });
const paper = (over: object) => ({ signatureRequestId: "example:sr-r3", personId: SAM, reason: "I want paper copies", esignWithdrawnAt: clock, ...over });
r = call("decline_signature", "shopper", paper({}));
report(r.httpStatus === 400 && !!r.body.error?.detail.includes("withdrawal"), "decline_signature: withdrawing E-SIGN consent without the person's signed revocation is refused by the schema", show(r));
r = call("decline_signature", "shopper", paper({ withdrawal: withdraw(pat, { revokesMandateId: idOf(samConsent) }) }));
report(refused(r, "only the person who gave a consent"), "decline_signature: Pat's revocation can't end Sam's E-SIGN consent", show(r));
r = call("decline_signature", "shopper", paper({ withdrawal: withdraw(sam, { revokesMandateId: "example:m-not-a-consent" }) }));
report(refused(r, "names none of"), "decline_signature: a revocation naming none of Sam's E-SIGN consents with the broker (nor the broker) is refused", show(r));
r = call("decline_signature", "shopper", paper({ withdrawal: withdraw(sam, { revokesMandateId: idOf(samConsent), providerId: A }) }));
report(refused(r, "another provider"), "decline_signature: a revocation for another provider is refused", show(r));
r = call("decline_signature", "other-shopper", paper({ withdrawal: withdraw(olly, { revokesMandateId: idOf(samConsent) }) }));
report(r.httpStatus === 403, "decline_signature: another household can't withdraw Sam's consent with a revocation of its own", show(r));
report(router.signatureRequests.get("example:sr-r3")!.declines.length === 0, "decline_signature: none of those refusals recorded a decline");
const s0 = sent.length;
r = call("decline_signature", "shopper", paper({ withdrawal: withdraw(sam, { revokesMandateId: idOf(samConsent) }) }));
const evs = sent.slice(s0).map((x) => JSON.parse(x.body));
report(ok(r) && r.body.data?.status === "declined" && router.signatureRequests.get("example:sr-r3")!.declines[0]?.esignWithdrawnAt === clock
  && evs.some((e) => e.type === "consent.revoked" && e.data.kind === "esign" && e.data.consentIds.includes(idOf(samConsent))),
  "decline_signature: with Sam's signed revocation of his E-SIGN consent, he declines and the consent ends; the broker is told", show(r));
call("request_signatures", "broker", { request: request("example:sr-r4", { signers: [{ personId: SAM, role: "coborrower" }], fields: request("x").fields.filter((f) => f.signer === SAM) }) });
r = call("sign_document", "shopper", { householdRef: HH, signature: sign(sam, "example:sr-r4", "disclosures", sha("a"), ["sam-sign-1"]) });
report(refused(r, "E-SIGN consent"), "decline_signature: after withdrawing, Sam can't sign electronically with the broker", show(r));

// void_signature_request
call("request_signatures", "broker", { request: request("example:sr-r5") });
r = call("void_signature_request", "bank", { signatureRequestId: "example:sr-r5", reason: "mine" });
report(r.httpStatus === 403 && router.signatureRequests.get("example:sr-r5")!.status === "sent", "void_signature_request: another provider can't void the broker's request", show(r));
r = call("void_signature_request", "broker", { signatureRequestId: "example:sr-r5", reason: "replaced" });
report(ok(r) && r.body.data?.status === "voided" && router.signatureRequests.get("example:sr-r5")!.status === "voided", "void_signature_request: the broker voids its own", show(r));
report(call("void_signature_request", "broker", { signatureRequestId: "example:sr-unknown", reason: "x" }).httpStatus === 404, "void_signature_request: an unknown request is not found");

// submit_signature_evidence
call("request_signatures", "broker", { request: request("example:sr-r6") });
at(30);
const evBody = { schemaVersion: "0.50.2", signatureRequestId: "example:sr-r6", outcome: "completed", test: false, service: { name: "Example Sign", domain: "sign.example" }, envelopeId: "env-r6",
  documents: [{ documentId: "disclosures", preSigningSha256: sha("a"), sealedSha256: sha("f") }, { documentId: "auth", preSigningSha256: sha("b"), sealedSha256: sha("1") }],
  signers: [
    { personId: PAT, authenticatedBy: ["email_code"], consentedAt: "2026-11-17T15:10:00Z", consentDisclosure: DISCLOSURE, signedAt: "2026-11-17T15:12:00Z" },
    { personId: SAM, authenticatedBy: ["email_code"], consentedAt: "2026-11-17T15:20:00Z", consentDisclosure: DISCLOSURE, signedAt: "2026-11-17T15:21:00Z" }],
  seal: { format: "pades", timestamped: true, sealedAt: "2026-11-17T15:22:00Z" }, auditTrail: { headSha256: sha("3"), records: 9 }, endedAt: "2026-11-17T15:22:00Z" };
const evidence = signEvidence(evBody as never, svc.privateKey, "svc-1");
r = call("submit_signature_evidence", "othersign", { evidence });
report(r.httpStatus === 403 && router.signatureRequests.get("example:sr-r6")!.status === "sent", "submit_signature_evidence: a service can't submit evidence another service signed", show(r));
r = call("submit_signature_evidence", "bank", { evidence });
report(r.httpStatus === 403 && router.signatureRequests.get("example:sr-r6")!.status === "sent", "submit_signature_evidence: another provider can't submit evidence for the broker's request", show(r));
r = call("submit_signature_evidence", "broker", { evidence });
report(ok(r) && r.body.data?.status === "completed", "submit_signature_evidence: the broker passes on the service's evidence, and the request completes", show(r));
// the signing service submits its own evidence directly, as a service (0.75.0)
call("request_signatures", "broker", { request: request("example:sr-r7") });
r = call("submit_signature_evidence", "sign", { evidence: signEvidence({ ...JSON.parse(JSON.stringify(evBody).replaceAll("2026-11-17T15:", "2026-11-17T16:")), signatureRequestId: "example:sr-r7", envelopeId: "env-r7" } as never, svc.privateKey, "svc-1") });
report(ok(r) && r.body.data?.status === "completed", "submit_signature_evidence: the signing service submits its own evidence as a service", show(r));
report(call("submit_signature_evidence", "broker", { evidence: { ...evidence, signatureRequestId: "example:sr-unknown" } }).httpStatus === 404, "submit_signature_evidence: an unknown request is not found");

// ---- 2. shared documents
const doc = (id: string, over: object = {}) => ({ id, schemaVersion: "0.50.2", kind: "pay_stub", periodOrDate: "2026-11-01", receivedAt: clock, sha256: sha("2"), storageRef: `vault://${id}`, sensitivity: "sensitive", ...over });
const urla = doc("example:doc-urla", { kind: "loan_application", people: [PAT, SAM], sha256: sha("1") }), stub = doc("example:doc-stub", { subject: { personId: PAT } });
report(router.holdDocument(urla as never, HH).length === 0 && router.holdDocument(stub as never, HH).length === 0, "setup: the holder keeps the joint 1003 and Pat's pay stub");
const docConsent = (k: K, ids: string[]) => mandate(k, { type: "data_sharing_consent", providerId: B, fields: ["documents"], ssn: false, documents: { ids, updates: "none" } });
const consents = [docConsent(pat, [urla.id, stub.id]), docConsent(sam, [urla.id])];
r = call("share_documents", "other-shopper", { providerId: B, householdRef: HH, consents });
report(r.httpStatus === 403, "share_documents: another household's agent can't share Pat and Sam's documents", show(r));
r = call("share_documents", "shopper", { providerId: B, householdRef: HH, consents: [docConsent(pat, [urla.id])] });
report(refused(r, `holds ${SAM}'s data`), "share_documents: the router's checks still apply (the joint 1003 needs Sam's consent)", show(r));
r = call("share_documents", "shopper", { providerId: B, householdRef: HH, consents });
report(ok(r) && JSON.stringify([...r.body.data!.shared].sort()) === JSON.stringify([urla.id, stub.id].sort()), "share_documents: with both consents, the 1003 and the pay stub are shared with the broker", show(r));

r = call("fetch_document", "bank", { documentId: urla.id });
report(r.httpStatus === 404, "fetch_document: a provider it wasn't shared with can't fetch it", show(r));
r = call("fetch_document", "broker", { documentId: urla.id });
report(ok(r) && r.body.data?.document.id === urla.id && r.body.data?.url === `https://publisher.example/documents/${encodeURIComponent(urla.id)}`, "fetch_document: the broker fetches the 1003 through the holder", show(r));

r = call("list_document_access", "other-shopper", { householdRef: HH });
report(r.httpStatus === 403, "list_document_access: another household can't read who fetched Pat and Sam's documents", show(r));
r = call("list_document_access", "shopper", { householdRef: HH });
report(ok(r) && r.body.data?.access.length === 1 && r.body.data?.access[0].providerId === B && r.body.data?.access[0].documentId === urla.id, "list_document_access: the household sees the broker's fetch", show(r));

// ---- 3. transactions and participants
const tx = { id: TX, schemaVersion: "0.50.2", kind: "purchase", householdRef: HH, buyers: [{ personId: PAT, borrower: true }, { personId: SAM, borrower: true }], sellers: [{ name: "Example Seller" }],
  parties: [
    { id: "title", role: "settlement_agent", name: "Example Title Co", institutionId: "example:inst_title", email: "closings@title.example" },
    { id: "listing-agent", role: "listing_agent", name: "Example Lister", email: "lister@otherrealty.example" },
    { id: "lender", role: "lender", name: "Example Mortgage Brokers", institutionId: B }],
  contract: { purchasePriceCents: 52500000, acceptedAt: clock, closingDate: "2026-12-30" } };
r = call("put_transaction", "other-shopper", { transaction: tx });
report(r.httpStatus === 403 && !router.transactions.has(TX), "put_transaction: an agent can't record a transaction for another household", show(r));
r = call("put_transaction", "shopper", { transaction: tx });
report(ok(r) && r.body.data?.transactionId === TX && router.transactions.get(TX)?.householdRef === HH, "put_transaction: the household records its purchase", show(r));
r = call("put_transaction", "other-shopper", { transaction: { ...tx, householdRef: OTHER_HH } });
report(r.httpStatus === 403 && router.transactions.get(TX)?.householdRef === HH, "put_transaction: another household can't take over its id", show(r));

r = call("add_milestone", "shopper", { transactionId: TX, kind: "offer_accepted" });
report(ok(r) && r.body.data?.transactionId === TX && router.transactions.get(TX)!.milestones.at(-1)?.by === "shopper", "add_milestone: the household adds one", show(r));
r = call("add_milestone", "other-shopper", { transactionId: TX, kind: "cancelled" });
report(r.httpStatus === 403 && router.transactions.get(TX)!.status === "active", "add_milestone: another household can't (it can't cancel their purchase)", show(r));
r = call("add_milestone", "broker", { transactionId: TX, kind: "preapproved" });
report(ok(r) && router.transactions.get(TX)!.milestones.at(-1)?.by === "provider", "add_milestone: the lender that is a party adds one", show(r));
r = call("add_milestone", "bank", { transactionId: TX, kind: "closed" });
report(r.httpStatus === 403, "add_milestone: a provider that isn't part of it can't", show(r));
r = call("add_milestone", "title", { transactionId: TX, kind: "closing_scheduled" });
report(r.httpStatus === 403, "add_milestone: a participant the buyers haven't granted can't", show(r));
report(call("add_milestone", "shopper", { transactionId: "example:tx-unknown", kind: "closed" }).httpStatus === 404, "add_milestone: an unknown transaction is not found");

const grant = (k: K, claims: object) => mandate(k, { type: "participant_access", transactionId: TX, ...claims });
const grants = [grant(pat, { participantId: "title", scopes: ["milestones", "contract", "documents"], documentIds: [urla.id] }), grant(sam, { participantId: "title", scopes: ["documents"], documentIds: [urla.id] })];
r = call("grant_participant", "other-shopper", { transactionId: TX, grants: [grant(olly, { participantId: "title", scopes: ["milestones"] })] });
report(r.httpStatus === 403, "grant_participant: another household can't grant access to Pat and Sam's transaction", show(r));
r = call("grant_participant", "shopper", { transactionId: TX, grants });
report(ok(r) && r.body.data?.participantId === "title", "grant_participant: Pat and Sam give the title company the contract, milestones, and the 1003", show(r));
report(call("grant_participant", "shopper", { transactionId: "example:tx-unknown", grants }).httpStatus === 404, "grant_participant: an unknown transaction is not found");

r = call("get_transaction", "shopper", { transactionId: TX });
report(ok(r) && r.body.data?.transaction.householdRef === HH && r.body.data?.transaction.parties.length === 3, "get_transaction: the household gets its whole transaction", show(r));
r = call("get_transaction", "title", { transactionId: TX });
const view = r.body.data?.transaction;
report(ok(r) && view?.you.id === "title" && !!view.contract && view.milestones.length === 2 && view.documents[0].documentId === urla.id && !("householdRef" in view) && !("parties" in view),
  "get_transaction: the title company gets only its view: its scopes, no household or parties", show(r));
r = call("get_transaction", "listing-agent", { transactionId: TX });
report(r.httpStatus === 403, "get_transaction: a party the buyers haven't granted gets nothing", show(r));
r = call("get_transaction", "other-shopper", { transactionId: TX });
report(r.httpStatus === 403, "get_transaction: another household gets nothing", show(r));
report(call("get_transaction", "shopper", { transactionId: "example:tx-unknown" }).httpStatus === 404, "get_transaction: an unknown transaction is not found");

r = call("fetch_document", "title", { documentId: urla.id });
report(ok(r) && r.body.data?.document.id === urla.id, "fetch_document: the title company fetches the 1003 the buyers granted it", show(r));
r = call("fetch_document", "title", { documentId: stub.id });
report(r.httpStatus === 404, "fetch_document: but not Pat's pay stub, which they didn't", show(r));
report(call("fetch_document", "listing-agent", { documentId: urla.id }).httpStatus === 404, "fetch_document: nor can a party without a grant");
r = call("add_milestone", "title", { transactionId: TX, kind: "closing_scheduled" });
report(ok(r) && router.transactions.get(TX)!.milestones.at(-1)?.by === "participant", "add_milestone: once granted, the title company adds one", show(r));
{ // a participant granted only letters can't add milestones, so it can't cancel the deal
  const lettersOnly = call("grant_participant", "shopper", { transactionId: TX, grants: [grant(pat, { participantId: "listing-agent", scopes: ["letters"] })] });
  const before = router.transactions.get(TX)!.status;
  const tried = call("add_milestone", "listing-agent", { transactionId: TX, kind: "cancelled" });
  report(ok(lettersOnly) && tried.httpStatus === 403 && router.transactions.get(TX)!.status === before && router.addMilestone(TX, "cancelled", "participant", "listing-agent").some((x) => x.includes("doesn't include milestones")),
    "add_milestone: a participant granted only letters can't add one (and can't cancel the deal)", show(tried));
}
r = call("list_document_access", "shopper", { householdRef: HH });
report(ok(r) && r.body.data?.access.some((a: { providerId: string }) => a.providerId === `participant:${TX}:title`), "list_document_access: the participant's fetch is logged for the household too", show(r));

// ---- 4. person-key bindings
const jwk = (k: ReturnType<typeof kp>) => { const j = k.publicKey.export({ format: "jwk" }) as { x: string; y: string }; return { kty: "EC" as const, crv: "P-256" as const, x: j.x, y: j.y }; };
const binding = (key: ReturnType<typeof kp>) => signKeyBinding({ id: "example:bind-pat-pk", schemaVersion: "0.50.2", enroller: { domain: "publisher.example", name: "Example Publisher" },
  personId: PAT, householdRef: HH, key: { format: "webauthn", kid: "cred-pat-r", jwk: jwk(passkey), rpId: "publisher.example" }, identityCheck: { level: "document_and_selfie", at: clock }, issuedAt: clock } as never, key.privateKey, "enroll-1");
r = call("register_key_binding", "publisher", { binding: binding(rogue) });
report(refused(r, "doesn't verify") && !router.keyBindings.has("example:bind-pat-pk"), "register_key_binding: a binding not signed by the enroller's key is refused", show(r));
r = call("register_key_binding", "publisher", { binding: binding(enroller) });
report(ok(r) && r.body.data?.bindingId === "example:bind-pat-pk" && router.keyBindings.has("example:bind-pat-pk"), "register_key_binding: the enroller's signed binding of Pat's passkey is registered", show(r));
r = call("register_key_binding", "shopper", { binding: binding(enroller) });
report(r.httpStatus === 403, "register_key_binding: only a publisher registers bindings", show(r));

// ---- 5. watches
const mortgage = { id: "example:sc-watch-r", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" }, amountCents: 40000000, termMonths: 360,
  creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 50000000 }] };
const watch = { id: "example:w-r1", schemaVersion: "0.50.2", scenario: mortgage, watch: { kind: "threshold", metric: "note_rate", direction: "below", threshold: 6.0, program: "30-year fixed" },
  channels: [{ kind: "email", to: "pat@home.example" }], createdAt: clock, expiresAt: "2027-02-15T00:00:00Z", once: false };
r = call("create_watch", "shopper-readonly", { watch });
report(r.httpStatus === 403 && !router.watches.has(watch.id), "create_watch: needs finance:apply, not a read scope", show(r));
r = call("create_watch", "shopper", { watch });
report(ok(r) && r.body.data?.watchId === watch.id && router.watches.get(watch.id)?.status === "active", "create_watch: the household sets a watch", show(r));
r = call("update_watch", "other-shopper", { watchId: watch.id, status: "paused" });
report(r.httpStatus === 403 && router.watches.get(watch.id)?.status === "active", "update_watch: another household can't pause it", show(r));
r = call("update_watch", "publisher", { watchId: watch.id, status: "cancelled" });
report(r.httpStatus === 403 && router.watches.get(watch.id)?.status === "active", "update_watch: nor can a publisher that didn't set it", show(r));
r = call("update_watch", "shopper", { watchId: watch.id, status: "paused" });
report(ok(r) && r.body.data?.watchId === watch.id && r.body.data?.status === "paused", "update_watch: the household that set it pauses it", show(r));
r = call("update_watch", "shopper", { watchId: watch.id, status: "active" });
report(ok(r) && r.body.data?.status === "active", "update_watch: and resumes it", show(r));
report(call("update_watch", "shopper", { watchId: "example:w-unknown", status: "paused" }).httpStatus === 404, "update_watch: an unknown watch is not found");
report(router.setWatchStatus(watch.id, "paused").length === 0 && router.setWatchStatus(watch.id, "active").length === 0, "update_watch: the router's own callers (the watch's signed link) still change it without naming an owner");

const obs = (over: object = {}) => ({ watchIds: [watch.id], productId: "example:prod-30yr", institutionId: A, provider: { name: "Example Bank", nmlsId: "0000001" },
  program: "30-year fixed", source: "quote", asOf: clock, noteRate: 5.875, apr: 5.95, ...over });
r = call("observe_prices", "bank", { observations: [obs({ institutionId: B })] });
report(r.httpStatus === 403, "observe_prices: a provider can't report another institution's prices", show(r));
r = call("observe_prices", "bank", { observations: [obs()] });
report(ok(r) && r.body.data?.accepted === 1, "observe_prices: the bank reports its own price for the watch", show(r));
r = call("observe_prices", "publisher", { observations: [obs({ institutionId: "example:inst_not_registered", source: "estimate" })] });
report(refused(r, "isn't in the registry"), "observe_prices: an observation from an institution not in the registry is refused", show(r));
r = call("observe_prices", "publisher", { observations: [obs({ source: "estimate", noteRate: 5.75 }), obs({ institutionId: "example:inst_not_registered", source: "estimate" })] });
report(ok(r) && r.body.data?.accepted === 1, "observe_prices: a publisher's batch counts what was accepted", show(r));

// 0.114.0: an instrument watch has no scenario; a provider reports only its own instrument prices
const iw = { id: "example:w-r-10y", schemaVersion: "0.114.0", watch: { kind: "instrument", target: { instrumentId: "example:ust-note-r" }, publisherId: A, measure: "yield", level: 4.5, direction: "crosses_above" },
  channels: [{ kind: "email", to: "pat@home.example" }], createdAt: clock, expiresAt: "2027-02-15T00:00:00Z", once: false };
r = call("create_watch", "shopper", { watch: iw });
report(ok(r) && router.watches.get(iw.id)?.status === "active", "create_watch: a shopper sets an instrument watch, which names no household", show(r));
const px = (asOf: string, ytm: number) => ({ id: `example:px-r-${asOf}`, schemaVersion: "0.114.0", instrumentId: "example:ust-note-r", asOf, source: "fedinvest", endOfDay: 99,
  computed: { settlementDate: asOf, method: "street-convention YTM", fromPrice: "endOfDay", yieldToMaturity: ytm } });
r = call("observe_instrument_prices", "bank", { publisherId: B, prices: [px("2026-11-16", 4.4)] });
report(r.httpStatus === 403, "observe_instrument_prices: a provider can't report another publisher's prices", show(r));
r = call("observe_instrument_prices", "shopper", { publisherId: A, prices: [px("2026-11-16", 4.4)] });
report(r.httpStatus === 403, "observe_instrument_prices: a shopper can't report prices", show(r));
r = call("observe_instrument_prices", "bank", { publisherId: A, prices: [px("2026-11-16", 4.4), px("2026-11-17", 4.6)] });
report(ok(r) && r.body.data?.accepted === 2 && router.instrumentCrossings.some((c) => c.watchIds[0] === iw.id && c.current.value === 4.6), "observe_instrument_prices: the publisher's own prices cross the watch's level", show(r));

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
