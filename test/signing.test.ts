/**
 * E-signature: a broker asks two borrowers (Pat and Sam) to sign a disclosure package and an authorization for their
 * joint application. Native signatures with each person's key after E-SIGN consent; evidence from an e-signature
 * service; sequential order; declining, voiding, expiry, and withdrawing E-SIGN consent; electronic Loan Estimate
 * delivery; and a forwarded Loan Estimate read by the gateway.
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceRouter } from "../src/protocol/router";
import { signMandate } from "../src/protocol/mandates";
import { SignatureRequest, SignatureEvidence, signEvidence } from "../src/protocol/signing";
import { Quote } from "../src/core/quote";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
let clock = "2026-11-17T15:00:00Z";
const at = (minutes: number) => { clock = new Date(Date.parse("2026-11-17T15:00:00Z") + minutes * 60000).toISOString().replace(/\.\d{3}Z$/, "Z"); };
const sha = (c: string) => `sha256:${c.repeat(64).slice(0, 64)}`;   // a digest names its algorithm (0.61.0)

const L = load("licenses.json");
const B = "example:inst_chicago_broker", A = "example:inst_first_bank";
const institutions = L.institutions.map((i: { id: string }) => (i.id === B ? { ...i, domain: "broker.example" } : i));
const accepts = [{ requestType: "quote_request", verticals: ["mortgage"], purposes: ["purchase"], states: ["IL"], loanAmountCents: { min: 10000000, max: 200000000 }, minCreditScore: 620 }];
const profile = (id: string, host: string) => ({ institutionId: id, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts,
  delivery: { webhook: { url: `https://${host}/hooks`, signing: "standard-webhooks" }, fallback: { email: [`quotes@${host}`] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } });

const HH = "example:hh_pat_sam", PAT = "example:pat", SAM = "example:sam";
const { privateKey: patKey, publicKey: patPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const { privateKey: samKey, publicKey: samPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const keys = { pat: [patKey, "pat-key", PAT] as const, sam: [samKey, "sam-key", SAM] as const };
const { privateKey: svcKey, publicKey: svcPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });   // the signing service's key, listed at sign.example
const { privateKey: forgerKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const sent: { url: string; body: string }[] = [];
const notes: { to: string; body: string }[] = [];
const router = new ReferenceRouter({
  profiles: [profile(B, "broker.example"), profile(A, "bank.example")] as never, institutions, licenses: L.licenses, products: [],
  webhookSecrets: { [B]: "secret-b-0123456789", [A]: "secret-a-0123456789" },
  personKeys: { "pat-key": { key: patPub, personId: PAT, householdRef: HH }, "sam-key": { key: samPub, personId: SAM, householdRef: HH } },
  now: () => clock, transport: (url, _h, body) => { sent.push({ url, body }); return 200; }, notify: (_c, to, _s, body) => notes.push({ to, body }),
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
  signingServices: { "sign.example": { "svc-1": svcPub } },
  readDocument: (ref) => (ref.endsWith("le.pdf") ? { kind: "loan_estimate", noteRate: 6.25, apr: 6.41, discountPoints: 0.125 } : undefined),
});
type K = readonly [typeof patKey, string, string];
const mandate = (k: K, claims: object) => signMandate({ id: `example:m-${Math.random().toString(36).slice(2, 10)}`, subject: HH, personId: k[2], issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true, ...claims } as never, k[0], k[1]);

// ---- setup: a quote request with both borrowers' channels, and the joint application shared with the broker
const sc = { id: "example:sc-sign", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" }, householdRef: HH,
  amountCents: 40000000, termMonths: 360, creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 50000000 }] };
const qr = { id: "example:qr-sign", scenario: sc, routing: { mode: "chosen", providerIds: [B] }, createdAt: clock, respondBy: "2026-11-18T15:00:00Z" };
router.submit(qr as never);
router.setShopperNotifications({ requestId: qr.id, recipients: [{ personId: PAT, channels: [{ kind: "email", to: "pat@home.example" }] }, { personId: SAM, channels: [{ kind: "email", to: "sam@home.example" }] }] });
const app = { ...load("application.json").valid.find((c: { name: string }) => c.name === "deniedApplication").record, id: "example:app-sign", householdRef: HH, providerId: B,
  applicants: [{ personId: PAT, role: "primary" }, { personId: SAM, role: "coborrower" }] };
const share = (k: K, other: string) => mandate(k, { type: "data_sharing_consent", providerId: B, applicationId: app.id, fields: ["income"], ssn: false, jointWith: [other] });
report(router.shareApplication(app, B, [share(keys.pat, SAM), share(keys.sam, PAT)]).length === 0, "setup: the joint application is shared with the broker");

// ---- 1. the signature request
const DISCLOSURE = { version: "esign-2026-11", sha256: sha("e") };
const request = (id: string, over: object = {}) => ({
  id, schemaVersion: "0.61.1", providerId: B, applicationId: app.id, requestId: qr.id, createdAt: clock, expiresAt: "2026-11-20T15:00:00Z", esignDisclosure: DISCLOSURE, onDecline: "ends_for_all",
  documents: [
    { id: "disclosures", title: "Initial disclosures", kind: "disclosure", pages: 6, sha256: sha("a"), uploadedSha256: sha("9"), preparation: ["removed scripts", "flattened form fields"] },
    { id: "auth", title: "Borrower authorization", kind: "authorization", pages: 1, sha256: sha("b") }],
  signers: [{ personId: PAT, role: "borrower" }, { personId: SAM, role: "coborrower" }],
  fields: [
    { key: "pat-sign-1", kind: "signature", documentId: "disclosures", signer: PAT, placement: { page: 6, x: 0.1, y: 0.8, width: 0.3, height: 0.05 } },
    { key: "pat-date-1", kind: "date_signed", documentId: "disclosures", signer: PAT, placement: { page: 6, x: 0.5, y: 0.8, width: 0.2, height: 0.03 } },
    { key: "pat-sign-2", kind: "signature", documentId: "auth", signer: PAT, placement: { page: 1, x: 0.1, y: 0.7, width: 0.3, height: 0.05 } },
    { key: "sam-sign-1", kind: "signature", documentId: "disclosures", signer: SAM, placement: { page: 6, x: 0.1, y: 0.9, width: 0.3, height: 0.05 } },
    { key: "sam-note", kind: "text", documentId: "disclosures", signer: SAM, required: false, placement: { page: 5, x: 0.1, y: 0.5, width: 0.5, height: 0.05 } }],
  cc: [{ name: "Example Agent", email: "agent@realty.example" }], ...over });
report(SignatureRequest.safeParse(request("example:sr-1")).success, "request: documents bound by their pre-signing hash, fields per signer, page-relative placement", SignatureRequest.safeParse(request("example:sr-1")).error?.message ?? "");
const r1 = request("example:sr-1");
report(!SignatureRequest.safeParse({ ...r1, fields: [{ ...r1.fields[0], placement: { page: 6, x: 0.9, y: 0.8, width: 0.3, height: 0.05 } }, ...r1.fields.slice(1)] }).success, "request: a field must stay on the page");
report(!SignatureRequest.safeParse({ ...r1, fields: [{ ...r1.fields[0], placement: { ...r1.fields[0].placement, page: 7 } }, ...r1.fields.slice(1)] }).success, "request: a field must be on a page the document has");
report(!SignatureRequest.safeParse({ ...r1, fields: r1.fields.filter((f) => f.signer !== SAM || f.kind === "text") }).success, "request: every signer has something to sign or initial");
report(!SignatureRequest.safeParse({ ...r1, routing: "sequential" }).success, "request: sequential signing gives every signer an order");
report(!SignatureRequest.safeParse({ ...r1, documents: [{ ...r1.documents[0], uploadedSha256: undefined }, r1.documents[1]] }).success, "request: when preparation changed the file, say what was uploaded");

report(router.requestSignatures({ ...r1, applicationId: "example:app-unknown" } as never).some((x) => x.includes("wasn't shared")), "request: only for an application shared with that provider");
report(router.requestSignatures({ ...r1, signers: [...r1.signers as never, { personId: "example:stranger", role: "cosigner" as never }], fields: [...r1.fields as never, { ...r1.fields[0], key: "x", signer: "example:stranger" } as never] } as never).some((x) => x.includes("isn't an applicant")),
  "request: borrowers who sign must be the application's applicants");
const n0 = notes.length;
report(router.requestSignatures(r1 as never).length === 0, "request: accepted");
report(notes.slice(n0).some((n) => n.to === "pat@home.example" && n.body.includes("documents for you to sign")) && notes.slice(n0).some((n) => n.to === "sam@home.example"), "request: both signers are told, on their own channels");

// ---- 2. native signatures: E-SIGN consent, then each person's key over the pre-signing hash
const sign = (k: K, req: string, doc: string, hash: string, fields: string[], over: object = {}) =>
  mandate(k, { type: "document_signature", signatureRequestId: req, documentId: doc, preSigningSha256: hash, fieldKeys: fields, values: { "pat-date-1": "2026-11-17" }, ...over });
const esign = (k: K, scope: object, disclosure = DISCLOSURE, over: object = {}) => mandate(k, { type: "esign_consent", providerId: B, disclosure, accessDemonstrated: true, scope, ...over });
report(router.signDocument(sign(keys.pat, r1.id, "disclosures", sha("a"), ["pat-sign-1", "pat-date-1"]), HH).some((x) => x.includes("E-SIGN consent")), "native: no signing before E-SIGN consent");
report(router.consentToEsign(esign(keys.pat, { kind: "application", applicationId: app.id }, { version: "esign-2025", sha256: sha("d") }), HH).length === 0
  && router.signDocument(sign(keys.pat, r1.id, "disclosures", sha("a"), ["pat-sign-1", "pat-date-1"]), HH).some((x) => x.includes("E-SIGN consent")), "native: consent to an older disclosure doesn't count");
report(router.consentToEsign(esign(keys.pat, { kind: "application", applicationId: app.id }, DISCLOSURE, { humanPresent: false }), HH).some((x) => x.includes("present")), "native: E-SIGN consent needs the person present");
report(router.consentToEsign(esign(keys.pat, { kind: "application", applicationId: app.id }), HH).length === 0, "native: Pat consents to this disclosure for the application");
report(router.signDocument(sign(keys.pat, r1.id, "disclosures", sha("c"), ["pat-sign-1", "pat-date-1"]), HH).some((x) => x.includes("different version")), "native: signing a different version of the document is refused");
report(router.signDocument(sign(keys.pat, r1.id, "disclosures", sha("a"), ["pat-sign-1"]), HH).some((x) => x.includes("required fields")), "native: required fields can't be skipped");
report(router.signDocument(sign(keys.pat, r1.id, "disclosures", sha("a"), ["pat-sign-1", "pat-date-1", "sam-sign-1"]), HH).some((x) => x.includes("aren't this person's")), "native: Pat can't fill Sam's fields");
report(router.signDocument(sign(keys.sam, r1.id, "disclosures", sha("a"), ["pat-sign-1", "pat-date-1"], { personId: PAT }), HH).some((x) => x.includes("different person")), "native: Sam's key can't sign as Pat");
report(router.signDocument(sign(keys.pat, r1.id, "disclosures", sha("a"), ["pat-sign-1", "pat-date-1"]), HH).length === 0, "native: Pat signs the disclosures");
report(router.signDocument(sign(keys.pat, r1.id, "auth", sha("b"), ["pat-sign-2"]), HH).length === 0 && router.signatureRequests.get(r1.id)!.status === "sent", "native: and the authorization; still waiting for Sam");
router.consentToEsign(esign(keys.sam, { kind: "signature_request", signatureRequestId: r1.id }), HH);
const s0 = sent.length;
report(router.signDocument(sign(keys.sam, r1.id, "disclosures", sha("a"), ["sam-sign-1"]), HH).length === 0 && router.signatureRequests.get(r1.id)!.status === "completed", "native: Sam signs (the optional note left blank), and the request completes");
const signedEv = sent.slice(s0).map((x) => JSON.parse(x.body)).find((e) => e.type === "documents.signed");
report(!!signedEv && signedEv.data.method === "native" && signedEv.data.signatures.length === 2 && sent.slice(s0).every((x) => x.url.includes("broker.example")), "native: the broker gets documents.signed with every signed mandate");

// ---- 3. sequential order
const r2 = request("example:sr-2", { routing: "sequential", signers: [{ personId: PAT, role: "borrower", order: 2 }, { personId: SAM, role: "coborrower", order: 1 }] });
report(router.requestSignatures(r2 as never).length === 0, "sequential: Sam first, then Pat");
router.consentToEsign(esign(keys.sam, { kind: "provider" }), HH);
report(router.signDocument(sign(keys.pat, r2.id, "disclosures", sha("a"), ["pat-sign-1", "pat-date-1"]), HH).some((x) => x.includes("turn")), "sequential: Pat can't sign before Sam");
report(router.signDocument(sign(keys.sam, r2.id, "disclosures", sha("a"), ["sam-sign-1"]), HH).length === 0 && router.signDocument(sign(keys.pat, r2.id, "disclosures", sha("a"), ["pat-sign-1", "pat-date-1"]), HH).length === 0,
  "sequential: once Sam has signed, Pat can");

// ---- 4. evidence from an e-signature service
const r3 = request("example:sr-3");
router.requestSignatures(r3 as never);
at(30);
const evidence = (over: object = {}, key = svcKey) => signEvidence({ schemaVersion: "0.61.1", signatureRequestId: r3.id, outcome: "completed", test: false, service: { name: "Example Sign", domain: "sign.example" }, envelopeId: "env-123",
  documents: [{ documentId: "disclosures", uploadedSha256: sha("9"), preSigningSha256: sha("a"), sealedSha256: sha("f"), preparation: ["removed scripts"] }, { documentId: "auth", preSigningSha256: sha("b"), sealedSha256: sha("1") }],
  signers: [
    { personId: PAT, authenticatedBy: ["email_code"], consentedAt: "2026-11-17T15:10:00Z", consentDisclosure: DISCLOSURE, signedAt: "2026-11-17T15:12:00Z" },
    { personId: SAM, authenticatedBy: ["federated_sign_in"], consentedAt: "2026-11-17T15:20:00Z", consentDisclosure: DISCLOSURE, signedAt: "2026-11-17T15:21:00Z", attachments: [{ fieldKey: "sam-note", sha256: sha("2") }] }],
  seal: { format: "pades", timestamped: true, sealedAt: "2026-11-17T15:22:00Z" }, auditTrail: { headSha256: sha("3"), records: 14 }, endedAt: "2026-11-17T15:22:00Z", ...over } as never, key, "svc-1");
report(SignatureEvidence.safeParse(evidence()).success, "evidence: pre-signing and sealed hashes, how each signer was authenticated, consent and signing times, the audit trail's hash-chain head");
const rejects = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
report(rejects(() => evidence({ signers: [{ ...evidence().signers[0], signedAt: "2026-11-17T15:00:00Z" }] })), "evidence: consent comes before signing");
report(router.receiveSignatureEvidence({ ...evidence(), envelopeId: "env-999" }).some((x) => x.includes("changed after")), "evidence: refused when changed after the service signed it");
report(router.receiveSignatureEvidence(evidence({}, forgerKey)).some((x) => x.includes("doesn't verify")), "evidence: refused when not signed with the service's key");
report(router.receiveSignatureEvidence(evidence({ service: { name: "Other Sign", domain: "other-sign.example" } })).some((x) => x.includes("isn't a signing service")), "evidence: refused from a service whose keys the router doesn't know");
report(router.receiveSignatureEvidence(evidence({ test: true })).some((x) => x.includes("test evidence")), "evidence: test evidence can't complete a real request");
{ // a profile naming the services it takes evidence from takes it from no other
  const prof = router.profiles.get(r3.providerId)!, saved = prof.features;
  prof.features = { ...saved, signatures: { ...saved.signatures, evidenceFrom: ["other-sign.example"] } };
  const refused = router.receiveSignatureEvidence(evidence({ test: true }));
  prof.features = { ...saved, signatures: { ...saved.signatures, evidenceFrom: ["sign.example"] } };
  const listed = router.receiveSignatureEvidence(evidence({ test: true }));
  prof.features = saved;
  report(refused.some((x) => x.includes("takes signing evidence from other-sign.example")) && !listed.some((x) => x.includes("takes signing evidence")),
    "evidence: refused from a service the provider's profile doesn't list, when it lists any", refused.join("; "));
}
report(router.receiveSignatureEvidence(evidence({ documents: [{ documentId: "disclosures", preSigningSha256: sha("c"), sealedSha256: sha("f") }, evidence().documents[1]] })).some((x) => x.includes("different version")),
  "evidence: refused when a document was signed in another version");
report(router.receiveSignatureEvidence(evidence({ signers: [evidence().signers[0], { ...evidence().signers[1], consentDisclosure: { version: "old", sha256: sha("d") } }] })).some((x) => x.includes("different E-SIGN disclosure")),
  "evidence: refused when a signer consented to a different disclosure");
report(router.receiveSignatureEvidence(evidence({ documents: [{ ...evidence().documents[0], uploadedSha256: sha("8") }, evidence().documents[1]] })).some((x) => x.includes("different upload")),
  "evidence: refused when the document was prepared from a different upload");
report(router.receiveSignatureEvidence(evidence({ signers: [evidence().signers[0]] })).some((x) => x.includes(`${SAM} didn't sign`)), "evidence: refused when a signer is missing");
report(router.receiveSignatureEvidence(evidence({ signers: [{ ...evidence().signers[0], mandates: [sign(keys.pat, r3.id, "disclosures", sha("c"), ["pat-sign-1"])] }, evidence().signers[1]] })).some((x) => x.includes("native signature")),
  "evidence: a native signature it carries must verify for the request");
const [pe, se] = evidence().signers;
report(router.receiveSignatureEvidence(evidence({ signers: [{ ...pe, consentedAt: "2025-01-01T00:00:00Z", signedAt: "2025-01-02T00:00:00Z" }, se] })).some((x) => x.includes("outside the request")),
  "evidence: a signature dated before the request was made is refused");
report(router.receiveSignatureEvidence(evidence({ documents: [...evidence().documents, { documentId: "arbitration-rider", preSigningSha256: sha("4"), sealedSha256: sha("5") }] })).some((x) => x.includes("wasn't in the request")),
  "evidence: a document that was never in the request is refused");
report(router.receiveSignatureEvidence(evidence({ signers: [{ ...pe, attachments: [{ fieldKey: "sam-note", sha256: sha("6") }] }, se] })).some((x) => x.includes("isn't one of their fields")),
  "evidence: a signer can't fill in another signer's field");
report(router.receiveSignatureEvidence({ ...evidence(), note: "added after signing" } as never).some((x) => x.includes("doesn't cover")), "evidence: members the service's signature doesn't cover are refused");
{
  // native signatures in evidence: all the person's required fields, and not one withdrawn
  const partial = sign(keys.pat, r3.id, "disclosures", sha("a"), ["pat-sign-1"]);
  report(router.receiveSignatureEvidence(evidence({ signers: [{ ...evidence().signers[0], mandates: [partial] }, evidence().signers[1]] })).some((x) => x.includes("required fields")),
    "evidence: a native signature that leaves out a required field is refused");
  const withdrawn = sign(keys.pat, r3.id, "disclosures", sha("a"), ["pat-sign-1", "pat-date-1"], { id: "example:m-sig-withdrawn" });
  router.revokedMandates.add("example:m-sig-withdrawn");
  report(router.receiveSignatureEvidence(evidence({ signers: [{ ...evidence().signers[0], mandates: [withdrawn] }, evidence().signers[1]] })).some((x) => x.includes("withdrawn")),
    "evidence: a withdrawn native signature is refused");
}
const s1 = sent.length;
report(router.receiveSignatureEvidence(evidence({ signers: [{ ...evidence().signers[0], mandates: [sign(keys.pat, r3.id, "disclosures", sha("a"), ["pat-sign-1", "pat-date-1"])] }, evidence().signers[1]] })).length === 0
  && router.signatureRequests.get(r3.id)!.status === "completed", "evidence: accepted, with a native signature alongside the service's");
report(sent.slice(s1).some((x) => JSON.parse(x.body).type === "documents.signed" && JSON.parse(x.body).data.method === "evidence"), "evidence: the broker gets documents.signed with the evidence");

// ---- 5. declining, voiding, expiry
const r4 = request("example:sr-4");
router.requestSignatures(r4 as never);
const s2 = sent.length;
report(router.declineSignature(r4.id, SAM, "the fees are wrong").length === 0 && sent.slice(s2).some((x) => JSON.parse(x.body).type === "signature.declined"), "decline: Sam declines with a reason, and the broker is told");
report(router.signDocument(sign(keys.pat, r4.id, "disclosures", sha("a"), ["pat-sign-1", "pat-date-1"]), HH).some((x) => x.includes("declined")), "decline: it ends the request for everyone");
const r5 = request("example:sr-5");
router.requestSignatures(r5 as never);
report(router.voidSignatureRequest(r5.id, A, "mine").some((x) => x.includes("only the provider")) && router.voidSignatureRequest(r5.id, B, "replaced").length === 0, "void: only the provider that sent it");
const r6 = request("example:sr-6", { expiresAt: "2026-11-17T16:00:00Z" });
router.requestSignatures(r6 as never);
at(61);
report(router.signDocument(sign(keys.pat, r6.id, "disclosures", sha("a"), ["pat-sign-1", "pat-date-1"]), HH).some((x) => x.includes("expired")), "expiry: nothing is signed after it expires");

// a signer who wants paper declines and withdraws E-SIGN consent; the signing service records it
at(62);
const samPaperConsent = esign(keys.sam, { kind: "provider" });
router.consentToEsign(samPaperConsent, HH);
const r7 = request("example:sr-7");
router.requestSignatures(r7 as never);
const s4 = sent.length;
const samWithdrawal = mandate(keys.sam, { type: "revocation", revokesMandateId: JSON.parse(Buffer.from(samPaperConsent.token.split(".")[1], "base64url").toString()).id, humanPresent: false });
report(router.declineSignature(r7.id, SAM, "I want paper copies", "2026-11-17T16:02:00Z").some((x) => x.includes("signed revocation")), "paper: withdrawing E-SIGN consent with a decline takes Sam's signed revocation");
report(router.declineSignature(r7.id, SAM, "I want paper copies", "2026-11-17T16:02:00Z", samWithdrawal, HH).length === 0 && router.signatureRequests.get(r7.id)!.declines[0]?.esignWithdrawnAt === "2026-11-17T16:02:00Z",
  "paper: Sam declines and withdraws E-SIGN consent; the request records when");
const evs = sent.slice(s4).map((x) => JSON.parse(x.body));
report(evs.some((e) => e.type === "signature.declined" && e.data.esignWithdrawnAt) && evs.some((e) => e.type === "consent.revoked" && e.data.kind === "esign" && e.data.source === "signing_service" && e.data.consentIds.length >= 1),
  "paper: the broker is told both: the decline, and that Sam's E-SIGN consent ended");
report((router as unknown as { trails: Map<string, { action: string; refs: Record<string, unknown> }[]> }).trails.get(r7.providerId)!.some((e) => e.action === "consent_revoked" && e.refs.kind === "esign" && e.refs.source === "signing_service"),
  "paper: the withdrawal is in the lender's audit trail, as one made directly would be");
const r8 = request("example:sr-8", { signers: [{ personId: SAM, role: "coborrower" }], fields: r1.fields.filter((f) => f.signer === SAM) });
router.requestSignatures(r8 as never);
report(router.signDocument(sign(keys.sam, r8.id, "disclosures", sha("a"), ["sam-sign-1"]), HH).some((x) => x.includes("E-SIGN consent")), "paper: Sam can't sign electronically with that provider until consenting again");

// ---- 6. withdrawing E-SIGN consent
const patConsent = esign(keys.pat, { kind: "provider" });
router.consentToEsign(patConsent, HH);
const consentId = JSON.parse(Buffer.from(patConsent.token.split(".")[1], "base64url").toString()).id;
const revoke = (k: K, id: string) => mandate(k, { type: "revocation", revokesMandateId: id, humanPresent: false });
report(router.revokeConsent(revoke(keys.sam, consentId), HH).some((x) => x.includes("only the person")), "withdrawal: only Pat can withdraw Pat's E-SIGN consent");
const s3 = sent.length;
report(router.revokeConsent(revoke(keys.pat, consentId), HH).length === 0 && sent.slice(s3).some((x) => JSON.parse(x.body).type === "consent.revoked" && JSON.parse(x.body).data.kind === "esign"),
  "withdrawal: Pat withdraws it, explicitly, and the broker is told");
report(router.consentToEsign(patConsent, HH).some((x) => x.includes("withdrawn")), "withdrawal: a withdrawn consent can't be used again");

// ---- 7. what a decline ends, outcomes in evidence, standing consent, consent by kind of record
at(70);
const rx = (id: string, over: object = {}) => request(id, over);
const freshConsent = (k: K, over: object = {}) => { const m = esign(k, { kind: "provider" }, DISCLOSURE, over); router.consentToEsign(m, HH); return { m, id: JSON.parse(Buffer.from(m.token.split(".")[1], "base64url").toString()).id as string }; };
freshConsent(keys.pat); freshConsent(keys.sam);
report(!SignatureRequest.safeParse({ ...rx("example:sr-x"), onDecline: undefined }).success, "decline scope: every request says what one decline ends; there's no default");
const r10 = rx("example:sr-10", { onDecline: "ends_for_signer" });
router.requestSignatures(r10 as never);
const s5 = sent.length;
router.declineSignature(r10.id, SAM, "not my loan to sign");
report(router.signatureRequests.get(r10.id)!.status === "sent" && sent.slice(s5).some((x) => JSON.parse(x.body).data?.endsFor === "signer"), "ends_for_signer: Sam declines; the request goes on for Pat, and the broker is told it ended only Sam's part");
router.signDocument(sign(keys.pat, r10.id, "disclosures", sha("a"), ["pat-sign-1", "pat-date-1"]), HH);
const s6 = sent.length;
router.signDocument(sign(keys.pat, r10.id, "auth", sha("b"), ["pat-sign-2"]), HH);
const done10 = sent.slice(s6).map((x) => JSON.parse(x.body)).find((e) => e.type === "documents.signed");
report(router.signatureRequests.get(r10.id)!.status === "completed" && done10?.data.declined.includes(SAM), "ends_for_signer: once Pat has signed, it completes, saying Sam declined");
const r11 = rx("example:sr-11");
router.requestSignatures(r11 as never);
const declinedEvidence = signEvidence({ ...evidence({ signatureRequestId: r11.id, outcome: "declined",
  documents: [{ documentId: "disclosures", preSigningSha256: sha("a") }, { documentId: "auth", preSigningSha256: sha("b") }],
  signers: [{ personId: PAT, authenticatedBy: ["email_code"], consentedAt: "2026-11-17T16:10:00Z", consentDisclosure: DISCLOSURE, signedAt: "2026-11-17T16:11:00Z" },
    { personId: SAM, authenticatedBy: ["email_code"], consentedAt: "2026-11-17T16:12:00Z", consentDisclosure: DISCLOSURE, declinedAt: "2026-11-17T16:13:00Z", declineReason: "wants paper", esignWithdrawnAt: "2026-11-17T16:13:00Z" }],
  endedAt: "2026-11-17T16:13:00Z", seal: undefined }), signature: undefined } as never, svcKey, "svc-1");
const s7 = sent.length;
report(router.receiveSignatureEvidence(declinedEvidence).length === 0 && router.signatureRequests.get(r11.id)!.status === "declined"
  && sent.slice(s7).some((x) => JSON.parse(x.body).type === "consent.revoked"), "evidence outcome: a declined envelope's evidence declines the request and carries Sam's E-SIGN withdrawal");
report(!SignatureEvidence.safeParse({ ...declinedEvidence, documents: [{ documentId: "disclosures", preSigningSha256: sha("a"), sealedSha256: sha("f") }] }).success, "evidence outcome: only a completed envelope has sealed files");
const r12 = rx("example:sr-12");
router.requestSignatures(r12 as never);
const standing = freshConsent(keys.pat);
const withStanding = (consentMandateId: string) => evidence({ signatureRequestId: r12.id, signers: [
  { personId: PAT, authenticatedBy: ["email_code"], consentMandateId, signedAt: "2026-11-17T16:20:00Z" },
  { personId: SAM, authenticatedBy: ["email_code"], consentedAt: "2026-11-17T16:21:00Z", consentDisclosure: DISCLOSURE, signedAt: "2026-11-17T16:22:00Z" }], endedAt: "2026-11-17T16:23:00Z" });
report(router.receiveSignatureEvidence(withStanding("example:m-not-a-consent")).some((x) => x.includes("standing E-SIGN consent")), "standing consent: refused when the service names a consent the router doesn't hold");
report(router.receiveSignatureEvidence(withStanding(standing.id)).length === 0 && router.signatureRequests.get(r12.id)!.status === "completed", "standing consent: a service may honour Pat's standing consent instead of collecting its own");
const r13 = rx("example:sr-13", { signers: [{ personId: PAT, role: "borrower" }], fields: r1.fields.filter((f) => f.signer === PAT), esignDisclosure: { ...DISCLOSURE, version: "esign-2026-12", sha256: sha("7"), url: "https://broker.example/esign-2026-12.txt" } });
report(router.requestSignatures(r13 as never).length === 0, "disclosure: a request can link the disclosure's exact text");
router.consentToEsign(esign(keys.pat, { kind: "provider" }, { version: "esign-2026-12", sha256: sha("7") }, { records: ["authorization"] }), HH);
report(router.signDocument(sign(keys.pat, r13.id, "disclosures", sha("a"), ["pat-sign-1", "pat-date-1"]), HH).some((x) => x.includes("E-SIGN consent")), "consent by kind: consent to authorizations only doesn't cover a disclosure package");

// ---- 8. Loan Estimates
const pq = load("quote.json").valid.find((c: { name: string }) => c.name === "providerQuote").record;
const leDoc = { ...(pq.documents?.[0] ?? {}), kind: "loan_estimate", ref: "doc:le-1", issuedAt: "2026-11-17T15:00:00Z" };
const withLe = (le: object) => ({ ...pq, documents: [...(pq.documents ?? []), leDoc], disclosures: [...pq.disclosures, { code: "tila", mustPresent: true, documentId: "doc:le-1", contentHash: sha("4") }],
  loanEstimate: { documentId: "doc:le-1", issuedAt: "2026-11-17T15:00:00Z", deliveredAt: "2026-11-17T15:05:00Z", ...le } });
report(!Quote.safeParse(withLe({ delivery: "electronic" })).success, "Loan Estimate: delivered electronically only under E-SIGN consent, named on it");
report(Quote.safeParse(withLe({ delivery: "electronic", esignConsentIds: [consentId] })).success && Quote.safeParse(withLe({ delivery: "mail" })).success, "Loan Estimate: electronic with the consent named, or by mail",
  Quote.safeParse(withLe({ delivery: "electronic", esignConsentIds: [consentId] })).error?.message ?? "");
const fwd = router.forwardingAddressFor(qr.id, PAT)!;
router.receiveForward({ via: "email", to: fwd, from: "pat@home.example", text: "Here is my Loan Estimate, rate 6.5%", attachments: ["doc:broker-le.pdf"], original: { fromName: "Example Mortgage Brokers", dkimDomain: "broker.example" } });
const f = router.forwarded.get(qr.id)!.at(-1)!;
report(f.documents[0].kind === "loan_estimate" && f.extracted.noteRate === 6.25 && f.extracted.apr === 6.41, "forwarded Loan Estimate: the gateway reads the PDF, and its figures win over the email text", JSON.stringify(f.extracted));
report(f.lender.verified && f.applicationId === app.id, "forwarded Loan Estimate: from a verified lender holding the household's application, it's tied to that application");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
