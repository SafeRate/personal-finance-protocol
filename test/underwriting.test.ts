/**
 * Underwriting Pat and Sam's joint application at a broker: credit reports under each borrower's authorization,
 * verifications, automated underwriting findings and the conditions that point back to them, the appraisal and the
 * borrowers' copy, status milestones feeding the purchase (and the buyer's agent's view), and the rate lock's changes.
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceRouter } from "../src/protocol/router";
import { signMandate } from "../src/protocol/mandates";
import { CreditReport, Appraisal, appraisalCopyDue, weekdaysBefore } from "../src/protocol/underwriting";
import { InfoRequest } from "../src/core/infoRequests";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
let clock = "2026-11-17T15:00:00Z";
const at = (minutes: number) => { clock = new Date(Date.parse("2026-11-17T15:00:00Z") + minutes * 60000).toISOString().replace(/\.\d{3}Z$/, "Z"); };
const sha = (c: string) => `sha256:${c.repeat(64).slice(0, 64)}`;   // a digest names its algorithm (0.61.0)

const L = load("licenses.json");
const B = "example:inst_chicago_broker", A = "example:inst_first_bank";
const accepts = [{ requestType: "quote_request", verticals: ["mortgage"], purposes: ["purchase"], states: ["IL"], loanAmountCents: { min: 10000000, max: 200000000 }, minCreditScore: 620 }];
const profile = (id: string, host: string) => ({ institutionId: id, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts,
  delivery: { webhook: { url: `https://${host}/hooks`, signing: "standard-webhooks" }, fallback: { email: [`quotes@${host}`] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } });
const HH = "example:hh_pat_sam", PAT = "example:pat", SAM = "example:sam";
const patK = generateKeyPairSync("ec", { namedCurve: "P-256" }), samK = generateKeyPairSync("ec", { namedCurve: "P-256" });
const sent: { url: string; body: string }[] = [];
const notes: { to: string; body: string }[] = [];
const router = new ReferenceRouter({
  profiles: [profile(B, "broker.example"), profile(A, "bank.example")] as never, institutions: L.institutions, licenses: L.licenses, products: [],
  webhookSecrets: { [B]: "secret-b-0123456789", [A]: "secret-a-0123456789" },
  personKeys: { "pat-key": { key: patK.publicKey, personId: PAT, householdRef: HH }, "sam-key": { key: samK.publicKey, personId: SAM, householdRef: HH } },
  now: () => clock, transport: (url, _h, body) => { sent.push({ url, body }); return 200; }, notify: (_c, to, _s, body) => notes.push({ to, body }),
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
});
type K = typeof patK;
let n = 0;
const m = (k: K, kid: string, personId: string, claims: object) => signMandate({ id: `example:m-${++n}`, subject: HH, personId, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true, ...claims } as never, k.privateKey, kid);
const idOf = (x: { token: string }) => JSON.parse(Buffer.from(x.token.split(".")[1], "base64url").toString()).id as string;

// setup: a quote request with channels, the joint application shared with the broker, and the purchase using it
const sc = { id: "example:sc-uw", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" }, amountCents: 42000000, termMonths: 360,
  creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 52500000 }] };
const qr = { id: "example:qr-uw", scenario: sc, routing: { mode: "chosen", providerIds: [B] }, createdAt: clock, respondBy: "2026-11-18T15:00:00Z" };
router.submit(qr as never);
router.setShopperNotifications({ requestId: qr.id, recipients: [{ personId: PAT, channels: [{ kind: "email", to: "pat@home.example" }] }, { personId: SAM, channels: [{ kind: "email", to: "sam@home.example" }] }] });
const app = { ...load("application.json").valid.find((c: { name: string }) => c.name === "deniedApplication").record, id: "example:app-uw", householdRef: HH, providerId: B,
  applicants: [{ personId: PAT, role: "primary" }, { personId: SAM, role: "coborrower" }] };
const share = (k: K, kid: string, personId: string, other: string) => m(k, kid, personId, { type: "data_sharing_consent", providerId: B, applicationId: app.id, fields: ["income", "assets"], ssn: true, jointWith: [other] });
report(router.shareApplication(app, B, [share(patK, "pat-key", PAT, SAM), share(samK, "sam-key", SAM, PAT)]).length === 0, "setup: the joint application is shared with the broker");
router.putTransaction({ id: "example:tx-uw", schemaVersion: "0.61.1", kind: "purchase", householdRef: HH, buyers: [{ personId: PAT, borrower: true }, { personId: SAM, borrower: true }],
  parties: [{ id: "buyer-agent", role: "buyer_agent", name: "Alex Agent", email: "alex@realty.example" }], contract: { purchasePriceCents: 52500000, closingDate: "2026-12-30" },
  applicationId: app.id, requestId: qr.id });
report(router.putTransaction({ id: "example:tx-intruder", schemaVersion: "0.61.1", kind: "purchase", householdRef: "example:hh_other", buyers: [{ personId: PAT, borrower: true }, { personId: SAM, borrower: true }],
  parties: [{ id: "buyer-agent", role: "buyer_agent", name: "Alex Agent", email: "alex@realty.example" }], contract: { purchasePriceCents: 52500000, closingDate: "2026-12-30" },
  applicationId: app.id, requestId: qr.id }).some((x) => x.includes("isn't this household's")), "transaction: another household can't attach this application to its transaction");
router.grantParticipant("example:tx-uw", [m(patK, "pat-key", PAT, { type: "participant_access", transactionId: "example:tx-uw", participantId: "buyer-agent", scopes: ["milestones"] })]);

// ---- 1. credit
const patHard = m(patK, "pat-key", PAT, { type: "credit_authorization", providerId: B, pull: "hard", purpose: "application", applicationId: app.id });
const samSoft = m(samK, "sam-key", SAM, { type: "credit_authorization", providerId: B, pull: "soft", purpose: "application", applicationId: app.id });
report(router.authorizeCredit(m(patK, "pat-key", PAT, { type: "credit_authorization", providerId: B, pull: "hard", purpose: "application", humanPresent: false }), HH).some((x) => x.includes("present")), "credit: a hard pull needs the person present");
{
  // a withdrawn authorization can't be presented again
  const once = m(patK, "pat-key", PAT, { type: "credit_authorization", providerId: B, pull: "soft", purpose: "application", humanPresent: true, id: "example:m-withdrawn" });
  router.revokedMandates.add("example:m-withdrawn");
  report(router.authorizeCredit(once, HH).some((x) => x.includes("withdrawn")), "credit: a withdrawn authorization is refused");
}
report(router.authorizeCredit(patHard, HH).length === 0 && router.authorizeCredit(samSoft, HH).length === 0, "credit: Pat authorizes a hard pull, Sam a soft one");
const creditReport = (over: object = {}) => ({ id: "example:cr-1", schemaVersion: "0.61.1", providerId: B, applicationId: app.id, people: [PAT, SAM], pull: "hard", reportType: "tri_merge",
  bureaus: ["equifax", "experian", "transunion"], referenceNumber: "CR-000001", pulledAt: clock, authorizationIds: [idOf(patHard), idOf(samSoft)],
  scores: [{ personId: PAT, bureau: "equifax", model: "classic_fico", score: 742 }], ...over });
report(!CreditReport.safeParse(creditReport({ bureaus: ["equifax", "experian"] })).success, "credit: a tri-merge names three bureaus");
report(!CreditReport.safeParse(creditReport({ scores: [{ personId: "example:stranger", bureau: "equifax", model: "classic_fico", score: 700 }] })).success, "credit: scores are for the report's people");
report(CreditReport.safeParse(creditReport({ scores: [{ personId: PAT, bureau: "experian", model: "fico_sbss", score: 162 }] })).success && !CreditReport.safeParse(creditReport({ scores: [{ personId: PAT, bureau: "experian", model: "fico_sbss", score: 742 }] })).success
  && !CreditReport.safeParse(creditReport({ scores: [{ personId: PAT, bureau: "equifax", model: "classic_fico", score: 162 }] })).success, "credit: each score is on its model's scale: FICO SBSS 0 to 300, consumer models 300 to 900");
report(router.recordCreditReport(creditReport() as never).some((x) => x.includes(`${SAM} didn't authorize a hard pull`)), "credit: a hard pull of Sam, who authorized only a soft one, is refused");
report(router.recordCreditReport(creditReport({ providerId: A }) as never).some((x) => x.includes("wasn't shared")), "credit: only by a provider the application was shared with");
report(router.recordCreditReport(creditReport({ pull: "soft", reportType: "single_bureau", bureaus: ["equifax"] }) as never).length === 0, "credit: a soft pull of both is recorded");
report(router.creditInquiries(HH).length === 1 && router.creditInquiries(HH)[0].pull === "soft", "credit: the household sees every pull");
const revokeSam = m(samK, "sam-key", SAM, { type: "revocation", revokesMandateId: idOf(samSoft), humanPresent: false });
const s0 = sent.length;
report(router.revokeConsent(revokeSam, HH).length === 0 && sent.slice(s0).some((x) => JSON.parse(x.body).data?.kind === "credit"), "credit: Sam withdraws the authorization, and the broker is told");
report(router.recordCreditReport(creditReport({ id: "example:cr-2", pull: "soft", reportType: "single_bureau", bureaus: ["equifax"], pulledAt: clock }) as never).some((x) => x.includes(SAM)), "credit: no pull of Sam after that");

// ---- 2. verifications
const verification = (over: object = {}) => ({ id: "example:ver-1", schemaVersion: "0.61.1", providerId: B, applicationId: app.id, personId: PAT, kind: "income", method: "payroll_connection",
  result: "verified", verifiedAt: clock, ...over });
report(router.recordVerification(verification() as never).length === 0, "verifications: Pat's income, verified through a payroll connection");
report(router.recordVerification(verification({ id: "example:ver-2", personId: "example:stranger" }) as never).some((x) => x.includes("isn't an applicant")), "verifications: only of applicants");
report(router.recordVerification(verification({ id: "example:ver-3", kind: "assets", method: "bank_connection", result: "discrepancy", note: "large deposit on 9/14" }) as never).length === 0, "verifications: a discrepancy is recorded as one");

// ---- 3. automated underwriting
const findings = (submission: number, over: object = {}) => ({ id: `example:aus-${submission}`, schemaVersion: "0.61.1", providerId: B, applicationId: app.id, system: "desktop_underwriter",
  submission, recommendation: "Approve/Eligible", eligible: true, runAt: clock, conditions: [{ key: "paystub-30-days", text: "Most recent 30 days of pay stubs", category: "income" }], ...over });
report(router.recordFindings(findings(2) as never).some((x) => x.includes("next desktop_underwriter submission is 1")), "findings: runs are numbered in order");
report(router.recordFindings(findings(1) as never).length === 0 && router.recordFindings(findings(2, { recommendation: "Approve/Eligible", conditions: [] }) as never).length === 0, "findings: the first run and a resubmission");
report(!InfoRequest.safeParse({ key: "paystubs", stage: "prior_to_approval", kind: "document", reason: "income", requestedOf: "borrower", status: "open", source: { kind: "automated_underwriting" } }).success,
  "conditions: one from automated underwriting names the findings and the condition");
report(router.conditionSourceIssues(app.id, [{ key: "paystubs", source: { kind: "automated_underwriting", findingsId: "example:aus-1", conditionKey: "paystub-30-days" } }]).length === 0
  && router.conditionSourceIssues(app.id, [{ key: "x", source: { kind: "automated_underwriting", findingsId: "example:aus-1", conditionKey: "nope" } }]).length === 1,
  "conditions: one pointing back to its finding checks out; one pointing nowhere doesn't");

// ---- 4. the appraisal, and the borrowers' copy
const appraisal = (over: object = {}) => ({ id: "example:appr-1", schemaVersion: "0.61.1", providerId: B, applicationId: app.id, kind: "full_interior", status: "ordered", orderedAt: clock, noticeOfRightAt: clock, ...over });
report(router.updateAppraisal(appraisal() as never).length === 0, "appraisal: ordered, with the right-to-a-copy notice");
report(router.participantView("example:tx-uw", "buyer-agent")!.milestones!.some((x) => x.kind === "appraisal_ordered"), "appraisal: ordering it is a milestone the buyer's agent sees");
report(!Appraisal.safeParse(appraisal({ status: "received" })).success, "appraisal: a received appraisal says when, and the value");
at(60 * 24 * 14);
report(router.updateAppraisal(appraisal({ status: "received", receivedAt: clock, appraisedValueCents: 53000000, effectiveDate: "2026-11-28", document: { documentId: "example:doc-appraisal", sha256: sha("a") } }) as never).length === 0,
  "appraisal: received at $530,000");
report(router.transactions.get("example:tx-uw")!.milestones.some((x) => x.kind === "appraisal_received"), "appraisal: receiving it is a milestone too");
report(!Appraisal.safeParse(appraisal({ status: "received", receivedAt: clock, appraisedValueCents: 53000000, copyDelivered: { at: clock, method: "electronic" } })).success, "copy: electronic only under E-SIGN consent");
report(router.updateAppraisal(appraisal({ status: "received", receivedAt: clock, appraisedValueCents: 53000000, copyDelivered: { at: clock, method: "electronic", esignConsentIds: ["example:m-nope"] } }) as never).some((x) => x.includes("E-SIGN")),
  "copy: the consents must be ones the borrowers gave this provider");
const esign = m(patK, "pat-key", PAT, { type: "esign_consent", providerId: B, disclosure: { version: "v1", sha256: sha("e") }, accessDemonstrated: true, scope: { kind: "provider" } });
router.consentToEsign(esign, HH);
report(router.updateAppraisal(appraisal({ status: "received", receivedAt: clock, appraisedValueCents: 53000000, copyDelivered: { at: clock, method: "electronic", esignConsentIds: [idOf(esign)] } }) as never).some((x) => x.includes(SAM)),
  "copy: Pat's E-SIGN consent alone doesn't cover Sam's copy on their joint application");
const samEsign = m(samK, "sam-key", SAM, { type: "esign_consent", providerId: B, disclosure: { version: "v1", sha256: sha("e") }, accessDemonstrated: true, scope: { kind: "provider" } });
router.consentToEsign(samEsign, HH);
report(router.updateAppraisal(appraisal({ status: "received", receivedAt: clock, appraisedValueCents: 53000000, copyDelivered: { at: clock, method: "electronic", esignConsentIds: [idOf(esign), idOf(samEsign)] } }) as never).length === 0, "copy: delivered electronically under Pat's and Sam's E-SIGN consents");
report(weekdaysBefore("2026-12-30", 3) === "2026-12-25", "copy: three weekdays before Wednesday 30 December is Friday 25 December (indicatively; the provider's business days govern)");
const due = (receivedAt: string, over: object = {}) => appraisalCopyDue(Appraisal.parse(appraisal({ status: "received", receivedAt, appraisedValueCents: 53000000, ...over })), "2026-12-30");
report(due("2026-12-01T12:00:00Z").dueBy === "2026-12-01" && due("2026-12-29T12:00:00Z").dueBy === "2026-12-25" && due("2026-12-29T12:00:00Z", { timingWaiver: { at: "2026-12-20T00:00:00Z", personIds: [PAT, SAM] } }).dueBy === "2026-12-30",
  "copy: due on completion or three business days before closing, whichever is earlier; at closing if they waived the timing");
report(due("2026-12-29T12:00:00Z", { timingWaiver: { at: "2026-12-29T09:00:00Z", personIds: [PAT, SAM] } }).dueBy === "2026-12-25",
  "copy: a timing waiver given less than three business days before closing doesn't move the date (1002.14(a)(1))");

// ---- 5. status milestones
const n0 = notes.length;
report(router.updateApplicationStatus(app.id, B, "submitted_to_underwriting").length === 0 && router.updateApplicationStatus(app.id, B, "clear_to_close").length === 0, "status: submitted to underwriting, then clear to close");
report(router.transactions.get("example:tx-uw")!.milestones.some((x) => x.kind === "clear_to_close") && notes.slice(n0).some((x) => x.to === "sam@home.example" && x.body.includes("clear to close")),
  "status: clear to close is a milestone, and both borrowers hear about it");
report(router.updateApplicationStatus(app.id, A, "clear_to_close").some((x) => x.includes("wasn't shared")) && router.updateApplicationStatus(app.id, B, "teleported" as never).length > 0, "status: only from the provider, only real statuses");

// ---- 6. the rate lock
report(router.recordLock({ id: "example:lock-1", schemaVersion: "0.61.1", providerId: B, quoteId: "example:q-1", applicationId: app.id, noteRate: 6.25, lockedAt: clock, expiresAt: "2026-12-16T00:00:00Z", status: "active" }).length === 0, "lock: recorded at 6.25%");
report(router.changeLock("example:lock-1", B, { kind: "extended", at: clock, expiresAt: "2026-12-23T00:00:00Z" }).length === 0, "lock: a free extension needs no new consent");
report(router.changeLock("example:lock-1", B, { kind: "extended", at: clock, expiresAt: "2027-01-06T00:00:00Z", costCents: 52500 }).some((x) => x.includes("lock_change")), "lock: a paid extension needs the borrower's agreement");
const ext = (over: object = {}) => m(patK, "pat-key", PAT, { type: "lock_change", lockId: "example:lock-1", change: "extended", newExpiresAt: "2027-01-06T00:00:00Z", costCents: 52500, ...over });
report(router.changeLock("example:lock-1", B, { kind: "extended", at: clock, expiresAt: "2027-01-06T00:00:00Z", costCents: 52500 }, ext({ costCents: 40000 }), HH).some((x) => x.includes("different terms")), "lock: refused when the borrower agreed to a different price");
const paidExt = ext();
report(router.changeLock("example:lock-1", B, { kind: "extended", at: clock, expiresAt: "2027-01-06T00:00:00Z", costCents: 52500 }, paidExt, HH).length === 0 && router.locks.get("example:lock-1")!.expiresAt === "2027-01-06T00:00:00Z",
  "lock: extended to 6 January for $525, with Pat's agreement on record");
report(router.changeLock("example:lock-1", B, { kind: "extended", at: clock, expiresAt: "2027-01-06T00:00:00Z", costCents: 52500 }, paidExt, HH).some((x) => x.includes("already used"))
  && router.locks.get("example:lock-1")!.changes.filter((c) => c.costCents).length === 1, "lock: the same paid extension mandate can't be charged twice");
const fd = m(patK, "pat-key", PAT, { type: "lock_change", lockId: "example:lock-1", change: "float_down", noteRate: 6.0 });
report(router.changeLock("example:lock-1", B, { kind: "float_down", at: clock, noteRate: 6.0 }, fd, HH).length === 0 && router.locks.get("example:lock-1")!.noteRate === 6.0, "lock: floated down to 6%");
router.changeLock("example:lock-1", B, { kind: "expired", at: clock });
report(router.changeLock("example:lock-1", B, { kind: "extended", at: clock, expiresAt: "2027-01-13T00:00:00Z" }).some((x) => x.includes("expired")), "lock: nothing after it expires");

// ---- 7. the borrowers' view
const view = router.underwritingView(app.id);
report(view.status === "clear_to_close" && view.creditReports.length === 1 && view.verifications.length === 2 && view.findings.length === 2 && view.appraisals[0].copyDelivered?.method === "electronic" && view.locks[0].changes.length === 4,
  "view: the borrowers see status, credit pulls, verifications, findings, the appraisal and their copy, and the lock's history", JSON.stringify({ s: view.status, c: view.creditReports.length, v: view.verifications.length, f: view.findings.length, l: view.locks[0]?.changes.length }));

// a record id is its writer's: another provider can't replace it, nor can it be moved to another application
{ // the application shared with a second lender too: that lender still can't write over the first's record by its id
  const shareA = (k: K, kid: string, personId: string, other: string) => m(k, kid, personId, { type: "data_sharing_consent", providerId: A, applicationId: app.id, fields: ["income", "assets"], ssn: true, jointWith: [other], id: `example:m-share-a-${personId}` } as never);
  const sharedA = router.shareApplication(app, A, [shareA(patK, "pat-key", PAT, SAM), shareA(samK, "sam-key", SAM, PAT)]);
  const over = router.recordVerification(verification({ providerId: A }) as never);
  report(sharedA.length === 0 && over.some((x) => x.includes("another provider's record")) && router.verifications.get("example:ver-1")!.providerId === B,
    "records: a second lender with the application can't write over the first's verification by reusing its id", JSON.stringify({ sharedA, over }));
}
report(router.recordVerification(verification({ applicationId: "example:app-other" }) as never).length > 0, "records: a record id can't be moved to another application");
report(router.recordVerification(verification({ result: "verified", note: "rechecked" }) as never).length === 0, "records: the provider may update its own record under the same id");
// one live lock per application in the router's own records too
router.recordLock({ id: "example:lock-live", schemaVersion: "0.61.1", providerId: B, quoteId: "example:q-1", applicationId: app.id, noteRate: 6.4, lockedAt: clock, expiresAt: "2026-12-30T00:00:00Z", status: "active", changes: [] } as never);
report(router.recordLock({ id: "example:lock-second", schemaVersion: "0.61.1", providerId: B, quoteId: "example:q-2", applicationId: app.id, noteRate: 6.1, lockedAt: clock, expiresAt: "2026-12-30T00:00:00Z", status: "active", changes: [] } as never)
  .some((x) => x.includes("already has a live lock (example:lock-live")), "lock: the router records one live lock per application");
router.changeLock("example:lock-live", B, { kind: "cancelled", at: clock });

// a lock past its expiry with nothing recorded reads as expired, and can still be relocked
router.recordLock({ id: "example:lock-2", schemaVersion: "0.61.1", providerId: B, quoteId: "example:q-1", applicationId: app.id, noteRate: 6.5, lockedAt: clock, expiresAt: "2026-11-20T00:00:00Z", status: "active", changes: [] } as never);
const saved = clock; clock = "2026-11-21T00:00:00Z";
const late = router.underwritingView(app.id).locks.find((l) => l.id === "example:lock-2") as { status: string; expiredBy?: string };
const relock = router.changeLock("example:lock-2", B, { kind: "relocked", at: clock, expiresAt: "2026-12-05T00:00:00Z" });
const relocked = router.underwritingView(app.id).locks.find((l) => l.id === "example:lock-2") as { status: string };
clock = saved;
report(late.status === "expired" && late.expiredBy === "time" && router.locks.get("example:lock-2")!.status === "active" && relocked.status === "active",
  "view: a lock past its expiry reads as expired; the record stays open to a relock", JSON.stringify({ late, relock, relocked: relocked.status }));

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
