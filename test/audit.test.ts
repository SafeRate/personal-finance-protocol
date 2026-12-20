/**
 * Audit and examination: First Bank's compliance officer reads its trail under finance:audit, which reads and does
 * nothing else; an examiner from a state regulator gets a signed package of the trail for a period, checks it against
 * First Bank's registry keys, and recomputes the timelines. The trail is a hash chain, so an altered, dropped or
 * rewritten entry shows. There's no regulator role: the regulator never connects.
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceRouter } from "../src/protocol/router";
import { signMandate } from "../src/protocol/mandates";
import { accessIssue, OPERATION_ACCESS } from "../src/protocol/security";
import { generateMlDsa } from "../src/protocol/signatures";
import { AuditEntry, buildExamPackage, chainIssues, complianceTimeline, verifyExamPackage, weekdaysAfter } from "../src/protocol/audit";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
let clock = "2026-12-01T15:00:00Z";   // a Tuesday

// ---- the setting
const L = load("licenses.json");
const A = "example:inst_first_bank", HH = "example:hh_pat_sam", PAT = "example:pat", SAM = "example:sam", APP = "example:app-audit", APP2 = "example:app-audit-2";
const profile = { institutionId: A, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts: [{ requestType: "application", verticals: ["mortgage"], states: ["IL"] }],
  delivery: { webhook: { url: "https://bank.example/hooks", signing: "standard-webhooks" }, fallback: { email: ["q@bank.example"] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } };
const pk = generateKeyPairSync("ec", { namedCurve: "P-256" }), sk = generateKeyPairSync("ec", { namedCurve: "P-256" });
const router = new ReferenceRouter({
  profiles: [profile] as never, institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { [A]: "secret-a-0123456789" },
  personKeys: { "pat-key": { key: pk.publicKey, personId: PAT, householdRef: HH }, "sam-key": { key: sk.publicKey, personId: SAM, householdRef: HH } },
  now: () => clock, transport: () => 200, notify: () => {}, replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
});
let n = 0;
const sign = (who: "pat" | "sam", claims: object) => signMandate({ id: `example:m-aud-${++n}`, subject: HH, personId: who === "pat" ? PAT : SAM, issuedAt: clock, expiresAt: "2027-03-31T00:00:00Z", humanPresent: true, ...claims } as never,
  who === "pat" ? pk.privateKey : sk.privateKey, `${who}-key`);
const consents = (appId: string) => [sign("pat", { type: "data_sharing_consent", providerId: A, applicationId: appId, fields: ["application"], ssn: false, jointWith: [SAM] }),
  sign("sam", { type: "data_sharing_consent", providerId: A, applicationId: appId, fields: ["application"], ssn: false, jointWith: [PAT] })];
const app = (id: string) => ({ ...load("application.json").valid.find((c: { name: string }) => c.name === "deniedApplication").record, id, householdRef: HH, providerId: A,
  applicants: [{ personId: PAT, role: "primary" }, { personId: SAM, role: "coborrower" }] });
const idOf = (x: { token: string }) => JSON.parse(Buffer.from(x.token.split(".")[1], "base64url").toString()).id as string;

// ---- 1. who may do what
const auditor = { role: "provider" as const, subjectId: A, scopes: ["finance:audit"] };
report(accessIssue("get_audit_trail", auditor) === null && accessIssue("export_exam_package", auditor) === null, "access: a compliance officer's credential, finance:audit, reads the trail and exports for examiners");
report(["submit_quote_response", "update_application_status", "post_message", "record_lock", "get_application"].every((op) => accessIssue(op as never, auditor) !== null),
  "access: and nothing else: it can't quote, underwrite, message, lock, or read the application itself");
report(accessIssue("get_audit_trail", { role: "shopper", subjectId: HH, scopes: ["finance:audit"] }) !== null && accessIssue("get_audit_trail", { role: "provider", subjectId: A, scopes: ["finance:read", "finance:underwrite"] }) !== null,
  "access: shoppers can't read a lender's trail, and a loan officer's credential can't either, without finance:audit");
report(Object.values(OPERATION_ACCESS).every((a) => !(a.roles as string[]).includes("regulator")), "access: there's no regulator role: a regulator gets a package, not a connection");

// ---- 2. the trail, as things happen
report(router.shareApplication(app(APP), A, consents(APP)).length === 0, "trail: Pat and Sam share their application with First Bank on Tuesday 1 December");
router.shareApplication(app(APP2), A, consents(APP2));
report(router.recordComplianceEvent(A, APP, "loan_estimate_delivered", "2026-12-10T12:00:00Z").some((x) => x.includes("hasn't happened")), "lender: can't record what hasn't happened yet");
report(router.recordComplianceEvent(A, "example:app-nope", "loan_estimate_delivered", clock).some((x) => x.includes("wasn't shared")), "lender: only on applications shared with it");
report(router.recordComplianceEvent(A, APP, "loan_estimate_delivered", clock, { quoteId: "example:le-1", borrower: "Pat Example", email: "pat@home.example" }).some((x) => x.includes("never free text"))
  && router.recordComplianceEvent(A, APP, "loan_estimate_delivered", clock, { ssn: "123-45-6789" }).length > 0,
  "lender: a compliance event can't carry a name, an email address or an SSN in its refs");
report(!AuditEntry.safeParse({ seq: 0, at: clock, providerId: A, action: "audit_read", actor: { role: "provider", id: "Jane Officer" }, refs: {}, prevHash: "0".repeat(64), hash: "0".repeat(64) }).success,
  "entries: the actor is a record id, never a name");
{
  const entry = (consentId: string) => AuditEntry.safeParse({ seq: 0, at: clock, providerId: A, action: "consent_revoked", actor: { role: "shopper" }, refs: { consentId }, prevHash: "0".repeat(64), hash: "0".repeat(64) }).success;
  report(entry("m-doc-1") && entry("3f2b9c1e-4a5d-4e6f-8a7b-9c0d1e2f3a4b") && entry("550e8400-e29b-41d4-a716-446655440000") && entry("550E8400-E29B-41D4-A716-44665544ABCD")
    && !entry("123-45-6789") && !entry("pat@home.example") && !entry("+1 312 555 0100"),
    "trail: an opaque consent id, such as a UUID, is a valid ref; something that looks like an SSN or an email still isn't");
}
clock = "2026-12-04T18:00:00Z";
report(router.recordComplianceEvent(A, APP, "loan_estimate_delivered", "2026-12-04T14:00:00Z", { quoteId: "example:le-1", method: "electronic" }).length === 0,
  "lender: records the Loan Estimate it sent on Friday the 4th, the third weekday, with when it went out");
clock = "2026-12-10T15:00:00Z";
router.updateApplicationStatus(APP, A, "in_review");
router.updateApplicationStatus(APP, A, "denied");
clock = "2026-12-14T15:00:00Z";
router.recordComplianceEvent(A, APP, "action_notice_sent", "2026-12-14T15:00:00Z", { kind: "adverse_action" });
const tl = router.auditTrail(A, "example:person-compliance", APP);
const t = tl.timeline!;
report(t.receivedAt === "2026-12-01T15:00:00Z" && t.loanEstimate.dueBy === "2026-12-04" && t.loanEstimate.deliveredAt === "2026-12-04T14:00:00Z", "timeline: received the 1st, Loan Estimate due and sent the 4th");
report(t.decision?.status === "denied" && t.actionNotice.dueBy === "2026-12-31" && t.actionNotice.sentAt === "2026-12-14T15:00:00Z" && t.warnings.length === 0, "timeline: denied, notice due within 30 days and sent on the 14th: nothing flagged", t.warnings.join(" | "));
report(t.retainUntil === "2029-01-14", "timeline: records kept 25 months after the notice (Regulation B), until January 2029");
report(t.indicative && t.underReview && t.basis.loanEstimate.includes("1026.19(e)(1)(iii)(A)"), "timeline: indicative, under review, and says where each date comes from");
report(tl.entries.every((e) => e.applicationId === APP) && tl.entries.map((e) => e.action).join(",") === "application_shared,loan_estimate_delivered,status_changed,status_changed,action_notice_sent,audit_read",
  "trail: one application's entries, in order, ending with this read", tl.entries.map((e) => e.action).join(","));
const whole = router.auditTrail(A, "example:person-compliance").entries;
report(whole.filter((e) => e.action === "audit_read").length === 2 && whole.find((e) => e.action === "audit_read")!.actor.id === "example:person-compliance", "trail: every read is itself recorded, with who read");
report(chainIssues(whole).length === 0 && whole.every((e) => AuditEntry.safeParse(e).success), "trail: a hash chain that checks", chainIssues(whole).join(" | "));
report(!JSON.stringify(whole).includes("Pat") && !JSON.stringify(whole).includes("@"), "trail: ids and hashes, no names or contact details");

// tampering
const altered = whole.map((e, i) => (i === 2 ? { ...e, refs: { status: "approved" } } : e));
report(chainIssues(altered).some((x) => x.includes("altered")), "tamper: changing an entry shows");
report(chainIssues(whole.filter((_, i) => i !== 2)).some((x) => x.includes("removed") || x.includes("missing")), "tamper: dropping an entry shows");

// the other application: late and missing
const t2 = complianceTimeline(whole, APP2, "2026-12-14T15:00:00Z");
report(t2.loanEstimate.dueBy === "2026-12-04" && t2.warnings.some((w) => w.includes("no Loan Estimate recorded")), "timeline: no Loan Estimate by the 4th is flagged for a look");
report(complianceTimeline(whole, APP2, "2026-12-03T15:00:00Z").warnings.length === 0, "timeline: before it's due, nothing is flagged");
{ // 0.90.0: undecided 30 days on is flagged; a closed loan's retention runs from consummation under TRID
  report(complianceTimeline(whole, APP2, "2027-01-05T15:00:00Z").warnings.some((w) => w.includes("no decision or notice of action taken recorded 30 days")),
    "timeline: an application with no decision 30 days on is flagged (Reg B 1002.9(a)(1)) (0.90.0)");
  const e = (action: string, at: string, refs: Record<string, unknown> = {}) => ({ seq: 0, at, providerId: A, applicationId: "example:app-closed", action, actor: { role: "provider" }, refs, prevHash: "", hash: "" });
  const closed = complianceTimeline([e("application_shared", "2026-01-05T15:00:00Z"), e("loan_estimate_delivered", "2026-01-06T15:00:00Z"), e("status_changed", "2026-01-20T15:00:00Z", { status: "approved" }),
    e("action_notice_sent", "2026-01-21T15:00:00Z"), e("closing_updated", "2026-02-27T18:00:00Z", { status: "completed", consummatedAt: "2026-02-27T18:00:00Z" })] as never, "example:app-closed", "2026-03-01T00:00:00Z");
  report(closed.retention?.loanEstimateUntil?.startsWith("2029-02-27") === true && closed.retention?.closingDisclosureUntil?.startsWith("2031-02-27") === true && closed.retainUntil?.startsWith("2028-02-21") === true,
    "timeline: a loan consummated 27 Feb 2026 keeps Loan Estimate evidence to 2029 and the Closing Disclosure to 2031, beside Reg B's 25 months (0.90.0)", JSON.stringify([closed.retainUntil, closed.retention]));
}
report(weekdaysAfter("2026-12-24", 3) === "2026-12-29", "weekdays: three weekdays after Thursday 24 December is Tuesday the 29th (indicative: the creditor's own business days decide)");

// consent withdrawn: deletion due
clock = "2026-12-15T15:00:00Z";
const c2 = consents("example:app-audit-3");
router.shareApplication(app("example:app-audit-3"), A, c2);
router.revokeConsent(sign("pat", { type: "revocation", revokesMandateId: idOf(c2[0]), humanPresent: false }), HH);
const t3 = complianceTimeline(router.auditTrail(A, "example:person-compliance").entries, "example:app-audit-3", "2027-02-15T00:00:00Z");
report(t3.consentsWithdrawn.length === 1 && t3.warnings.some((w) => w.includes("deletion was due")), "timeline: consent withdrawn, and deletion not confirmed by its due date, is flagged");
clock = "2026-12-20T15:00:00Z";
router.recordComplianceEvent(A, "example:app-audit-3", "deletion_confirmed", clock);
const t3b = complianceTimeline(router.auditTrail(A, "example:person-compliance").entries, "example:app-audit-3", "2027-02-15T00:00:00Z");
report(t3b.deletionConfirmedAt === clock && !t3b.warnings.some((w) => w.includes("deletion")), "timeline: deletion confirmed, no longer flagged", t3b.warnings.join(" | "));

// ---- 3. the exam package
const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }), pq = generateMlDsa("ML-DSA-65"), other = generateKeyPairSync("ec", { namedCurve: "P-256" });
const PQ = [{ key: pq.secretKey, kid: "bank-pq" }];   // 0.68.0: every package is hybrid, ES256 and ML-DSA-65
const ring = { "bank-ec": ec.publicKey, "bank-pq": { key: pq.publicKey } }, hybridRing = { "bank-ec": ec.publicKey, "bank-pq": { key: pq.publicKey, required: true } };
clock = "2027-01-12T15:00:00Z";
const meta = (id: string, over: object = {}) => ({ id, schemaVersion: "0.61.1", providerId: A, by: "example:person-compliance",
  request: { authority: "Example State Department of Financial Regulation", reference: "EX-2027-014", requestedAt: "2027-01-10T15:00:00Z" },
  period: { from: "2026-12-01T00:00:00Z", to: "2027-01-01T00:00:00Z" }, applicationIds: [APP, APP2], ...over });
const pkg = router.exportExamPackage(meta("example:exam-1"), ec.privateKey, "bank-ec", PQ);
report(verifyExamPackage(pkg, ring, clock).length === 0, "exam: the package checks against First Bank's registry key", verifyExamPackage(pkg, ring, clock).join(" | "));
const december = router.auditTrail(A, "example:person-compliance").entries.filter((e) => e.at >= "2026-12-01" && e.at < "2027-01-01");
report(pkg.entries.length === december.length && pkg.entries.every((e, i) => e.hash === december[i].hash), "exam: every entry in December, not a selection");
const after = router.auditTrail(A, "example:person-compliance").entries;
report(after.some((e) => e.action === "exam_exported" && e.refs.packageId === "example:exam-1" && e.refs.authority === pkg.request.authority), "exam: the export is itself recorded");
report(complianceTimeline(pkg.entries, APP, pkg.generatedAt).loanEstimate.deliveredAt === "2026-12-04T14:00:00Z", "exam: the examiner recomputes the timelines from the entries");
report(verifyExamPackage({ ...pkg, entries: pkg.entries.slice(1) }, ring, clock).some((x) => x.includes("changed after")), "exam: an entry dropped after signing shows");
report(verifyExamPackage(pkg, { "bank-ec": other.publicKey }, clock).some((x) => x.includes("doesn't verify") || x.includes("isn't")), "exam: signed by someone else's key fails");
{
  // keys are judged when the examiner receives the package, never at the date the package states
  // the key was retired a second before the examiner got the package; the package claims it was made before that
  const retiredAt = new Date(Date.parse(clock) - 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const retired = { "bank-ec": { key: ec.publicKey, validUntil: retiredAt }, "bank-pq": { key: pq.publicKey } };
  const backdated = buildExamPackage(pkg.entries, { ...(({ cosignatures: _c0, signature: _s0, ...u }) => u)(pkg), generatedAt: pkg.request.requestedAt }, ec.privateKey, "bank-ec", PQ);
  report(verifyExamPackage(backdated, retired, clock).some((x) => x.includes("stopped being valid")), "exam: a retired key can't sign a package by backdating generatedAt");
  report(verifyExamPackage({ ...pkg, generatedAt: "2099-01-01T00:00:00Z" }, ring, clock).some((x) => x.includes("after it was received")), "exam: a package dated after it was received is refused");
}
const es256Only = router.exportExamPackage(meta("example:exam-es"), ec.privateKey, "bank-ec");
report(verifyExamPackage(es256Only, hybridRing, clock).some((x) => x.includes("ML-DSA-65")), "exam: a lender that requires ML-DSA must cosign");
report(verifyExamPackage(es256Only, ring, clock).some((x) => x.includes("ES256 alone is refused")), "exam: from 0.68.0, ES256 alone is refused even where the lender's keys don't require ML-DSA");
const hybrid = router.exportExamPackage(meta("example:exam-2"), ec.privateKey, "bank-ec", [{ key: pq.secretKey, kid: "bank-pq" }]);
report(verifyExamPackage(hybrid, hybridRing, clock).length === 0, "exam: hybrid-signed, ES256 and ML-DSA-65, it checks", verifyExamPackage(hybrid, hybridRing, clock).join(" | "));
// a lender that dropped an entry and re-signed: the chain shows it, and an earlier package catches a rewrite
const { cosignatures: _c, signature: _s, ...unsigned } = pkg;
const dropped = buildExamPackage(pkg.entries.filter((_, i) => i !== 3), { ...unsigned, generatedAt: clock }, ec.privateKey, "bank-ec", PQ);
report(verifyExamPackage(dropped, ring, clock).some((x) => x.includes("removed") || x.includes("missing")), "exam: an entry dropped and re-signed still shows, in the chain");
clock = "2027-04-12T15:00:00Z";
const later = router.exportExamPackage(meta("example:exam-3", { period: { from: "2026-12-01T00:00:00Z", to: "2027-04-01T00:00:00Z" }, request: { ...meta("x").request, requestedAt: "2027-04-10T15:00:00Z" } }), ec.privateKey, "bank-ec", PQ);
report(verifyExamPackage(later, ring, clock, pkg).length === 0 && later.entries.some((e) => e.action === "exam_exported"), "exam: a later package extends the earlier one, and shows the earlier export");
const forged = buildExamPackage(later.entries.map((e) => (e.seq === pkg.head.seq ? { ...e, refs: { ...e.refs, x: 1 } } : e)), { ...later, generatedAt: clock }, ec.privateKey, "bank-ec", PQ);
report(verifyExamPackage(forged, ring, clock, pkg).some((x) => x.includes("rewritten") || x.includes("altered")), "exam: a trail rewritten since the earlier package is caught");
report(verifyExamPackage({ ...pkg, entries: [{ ...pkg.entries[0], providerId: "example:inst_other" }] }, ring, clock).length > 0, "exam: entries from another lender's trail fail");
// omissions at the edges: a lender re-signs a package with its first or last entries left out, or all of them
const resign = (entries: typeof later.entries) => buildExamPackage(entries, { ...unsigned, id: later.id, period: later.period, request: later.request, generatedAt: clock }, ec.privateKey, "bank-ec", PQ);
report(later.edges !== undefined && later.edges.before === null && verifyExamPackage(later, ring, clock).length === 0, "exam: a package names the entries either side of its period (none before, when the trail starts inside it)");
report(verifyExamPackage(resign(later.entries.slice(2)), ring, clock).some((x) => x.includes("start of the period")), "exam: the first entries left out and re-signed show at the start");
const noEdges = (() => { const { edges: _e, ...r } = later; return r; })();
report(verifyExamPackage(noEdges, ring, clock).some((x) => x.includes("changed after") || x.includes("edges")), "exam: a package without its edges can't rule out omissions there");
const q1 = router.exportExamPackage(meta("example:exam-4", { period: { from: "2027-01-01T00:00:00Z", to: "2027-04-01T00:00:00Z" }, request: { ...meta("x").request, requestedAt: "2027-04-10T15:00:00Z" } }), ec.privateKey, "bank-ec", PQ);
report(q1.edges?.before !== null && verifyExamPackage(q1, ring, clock).length === 0, "exam: a package for a later quarter links to the last entry before it", verifyExamPackage(q1, ring, clock).join(" | "));
report(verifyExamPackage(q1, ring, clock, pkg).length === 0, "exam: and checks against the December package");
const fullTrail = router.auditTrail(A, "example:person-compliance").entries, inQ1 = q1.entries.slice(-2).map((e) => e.seq);
const tailCut = buildExamPackage(fullTrail.filter((e) => !inQ1.includes(e.seq)), { ...unsigned, id: q1.id, period: q1.period, request: q1.request, generatedAt: clock }, ec.privateKey, "bank-ec", PQ);
report(q1.edges?.after !== null && verifyExamPackage(tailCut, ring, clock).some((x) => x.includes("end of the period")), "exam: the last entries of the period left out and re-signed show at the end", verifyExamPackage(tailCut, ring, clock).join(" | "));
const g0 = later.entries[0];
report(chainIssues([{ ...g0, prevHash: later.entries[1].hash }]).some((x) => x.includes("first")), "chain: an entry at seq 0 that follows another is caught");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
