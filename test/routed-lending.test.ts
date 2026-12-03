/**
 * The reference provider's routed operations (src/protocol/routed/lending.ts): each through ReferenceProvider.handle,
 * with headers, role, scope and ownership, against a ReferenceRouter (and ReferenceRegistry) it routes to.
 * Closing, underwriting, audit and the registry, for a broker, a bank the application wasn't shared with, the
 * household that shared it, another household, the title company and a buyer's agent. All fictional.
 */
import { generateMlDsa } from "../src/protocol/signatures";
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceProvider } from "../src/protocol/reference";
import { ReferenceRouter } from "../src/protocol/router";
import { ReferenceRegistry, keysFromManifest, signRecord, RecordKey } from "../src/protocol/registry";
import { signMandate } from "../src/protocol/mandates";
import { signWireInstructions } from "../src/protocol/closing";
import { verifyExamPackage, type AuditEntryT, type ExamPackageT } from "../src/protocol/audit";
import { CAPABILITY_VERSION, OPERATIONS, type OperationName } from "../src/protocol/protocol";
import type { Principal } from "../src/protocol/security";
import type { Routing } from "../src/protocol/routed";
import { SCHEMA_VERSION } from "../src/core/primitives";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const clock = "2026-12-21T15:00:00Z";
const sha = (c: string) => `sha256:${c.repeat(64).slice(0, 64)}`;   // a digest names its algorithm (0.61.0)
const SV = SCHEMA_VERSION;

// ---- the setting: a broker the application is shared with, a bank it isn't, a household and another, a title company
const L = load("licenses.json");
const B = "example:inst_chicago_broker", A = "example:inst_first_bank", TITLE = "example:inst_title";
const HH = "example:hh_pat_sam", PAT = "example:pat", SAM = "example:sam", OTHER_HH = "example:hh_other", OLIVE = "example:olive";
const APP = "example:app-lend", TX = "example:tx-lend";
const profile = (id: string, host: string) => ({ institutionId: id, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts: [{ requestType: "quote_request", verticals: ["mortgage"], states: ["IL"] }],
  delivery: { webhook: { url: `https://${host}/hooks`, signing: "standard-webhooks" }, fallback: { email: [`quotes@${host}`] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } });
const patK = generateKeyPairSync("ec", { namedCurve: "P-256" }), samK = generateKeyPairSync("ec", { namedCurve: "P-256" }), oliveK = generateKeyPairSync("ec", { namedCurve: "P-256" });
const titleK = generateKeyPairSync("ec", { namedCurve: "P-256" }), examK = generateKeyPairSync("ec", { namedCurve: "P-256" }), lenderK = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwkOf = (k: typeof titleK) => { const j = k.publicKey.export({ format: "jwk" }) as { x: string; y: string }; return { kty: "EC" as const, crv: "P-256" as const, x: j.x, y: j.y }; };
// 0.68.0: every signature is hybrid, so each party has an ML-DSA-65 key beside its ES256 key
const titlePq = generateMlDsa("ML-DSA-65"), examPq = generateMlDsa("ML-DSA-65"), lenderPq = generateMlDsa("ML-DSA-65");
const titleKeys = keysFromManifest([RecordKey.parse({ kid: "title-1", jwk: jwkOf(titleK) }), RecordKey.parse({ kid: "title-pq-1", jwk: titlePq.jwk })]);
const router = new ReferenceRouter({
  profiles: [profile(B, "broker.example"), profile(A, "bank.example")] as never, institutions: L.institutions, licenses: L.licenses, products: [],
  webhookSecrets: { [B]: "secret-b-0123456789", [A]: "secret-a-0123456789" },
  personKeys: { "pat-key": { key: patK.publicKey, personId: PAT, householdRef: HH }, "sam-key": { key: samK.publicKey, personId: SAM, householdRef: HH },
    "olive-key": { key: oliveK.publicKey, personId: OLIVE, householdRef: OTHER_HH } },
  providerKeys: { [TITLE]: { keys: titleKeys } },
  now: () => clock, transport: () => 200, notify: () => {}, replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
});
let n = 0;
type K = typeof patK;
const mandate = (k: K, kid: string, personId: string, claims: object, subject = HH) =>
  signMandate({ id: `example:m-lend-${++n}`, subject, personId, issuedAt: clock, expiresAt: "2027-01-31T00:00:00Z", humanPresent: true, ...claims } as never, k.privateKey, kid);
const idOf = (x: { token: string }) => JSON.parse(Buffer.from(x.token.split(".")[1], "base64url").toString()).id as string;
const app = { ...load("application.json").valid.find((c: { name: string }) => c.name === "deniedApplication").record, id: APP, householdRef: HH, providerId: B,
  applicants: [{ personId: PAT, role: "primary" }, { personId: SAM, role: "coborrower" }] };
report(router.shareApplication(app, B, [mandate(patK, "pat-key", PAT, { type: "data_sharing_consent", providerId: B, applicationId: APP, fields: ["income"], ssn: false, jointWith: [SAM] }),
  mandate(samK, "sam-key", SAM, { type: "data_sharing_consent", providerId: B, applicationId: APP, fields: ["income"], ssn: false, jointWith: [PAT] })]).length === 0, "setup: the household shares its application with the broker");
report(router.putTransaction({ id: TX, schemaVersion: SV, kind: "purchase", householdRef: HH, buyers: [{ personId: PAT, borrower: true }, { personId: SAM, borrower: true }],
  parties: [{ id: "title", role: "settlement_agent", name: "Example Title Co", institutionId: TITLE, email: "closings@title.example" }, { id: "buyer-agent", role: "buyer_agent", name: "Example Buyer Agent", email: "agent@realty.example" }],
  contract: { purchasePriceCents: 52500000, closingDate: "2026-12-30" }, applicationId: APP }).length === 0, "setup: the purchase, with its settlement agent");

// the registry, with a lender registered as a publisher
const product = load("financing-product.json").valid.find((c: { name: string }) => c.name === "wholesaleConforming").record;
const LENDER = product.institutionId as string;
const registry = new ReferenceRegistry({ now: () => clock, hosts: ["financing-product", "provider-profile", "license"] });
registry.registerPublisher({ publisherId: LENDER, domain: "wholesale.example", keys: keysFromManifest([RecordKey.parse({ kid: "records-2026", jwk: jwkOf(lenderK) }), RecordKey.parse({ kid: "records-pq", jwk: lenderPq.jwk })]), domainVerified: true });

// ---- principals (in production these come from OAuth tokens) and the provider
const UW = ["finance:read", "finance:underwrite", "finance:lock"];
const tokens: Record<string, Principal> = {
  broker: { role: "provider", subjectId: B, scopes: UW },
  bank: { role: "provider", subjectId: A, scopes: UW },
  "broker-audit": { role: "provider", subjectId: B, scopes: ["finance:audit"] },
  "bank-audit": { role: "provider", subjectId: A, scopes: ["finance:audit"] },
  shopper: { role: "shopper", subjectId: HH, scopes: ["finance:read", "finance:apply"] },
  "other-shopper": { role: "shopper", subjectId: OTHER_HH, scopes: ["finance:read", "finance:apply"] },
  title: { role: "participant", subjectId: `participant:${TX}:title`, scopes: ["finance:participate"] },
  "title-institution": { role: "participant", subjectId: TITLE, scopes: ["finance:participate"] },
  "buyer-agent": { role: "participant", subjectId: `participant:${TX}:buyer-agent`, scopes: ["finance:participate"] },
  lender: { role: "provider", subjectId: LENDER, scopes: ["finance:publish"] },
  "broker-publish": { role: "provider", subjectId: B, scopes: ["finance:publish"] },
};
const examKey = { key: examK.privateKey, kid: "broker-audit-1", also: [{ key: examPq.secretKey, kid: "broker-audit-pq" }] };
const mk = (o: { routing?: Routing; auth?: boolean } = {}) => new ReferenceProvider({ products: [], households: [], personKeys: {}, now: () => clock, requestSigning: "off",
  ...(o.auth === false ? {} : { authenticate: (h: Record<string, string>) => tokens[(h.authorization ?? "").replace("Bearer ", "")] ?? null }), ...(o.routing ? { routing: o.routing } : {}) });
const p = mk({ routing: { router, registry, examKey } });
let seq = 0;
const H = (token: string | null, extra: Record<string, string> = {}) => ({ "agent-id": "agent:example", "signature-input": "x", signature: "x", "request-id": `r${++seq}`,
  "protocol-version": CAPABILITY_VERSION, ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra });
type R = { httpStatus: number; body: Record<string, unknown> };
const call = (op: OperationName, token: string | null, body: object, provider = p): R =>
  provider.handle(op, H(token, OPERATIONS[op].mutating ? { "idempotency-key": `key-${++seq}` } : {}), body);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const data = (r: R) => r.body.data as any;
const ok = (r: R) => r.httpStatus === 200 && r.body.status === "ok";
const refused = (r: R, why: string) => r.httpStatus === 200 && r.body.status === "rejected" && JSON.stringify(r.body.messages).includes(why);
const show = (r: R) => `${r.httpStatus} ${JSON.stringify(r.body).slice(0, 300)}`;

// ---- 0. the hook itself
report(call("get_closing", "shopper", { applicationId: APP }, mk()).httpStatus === 501, "hook: a provider built without routing answers 501 for a routed operation");
const anonymous = mk({ routing: { router, registry }, auth: false });
report(call("get_closing", null, { applicationId: APP }, anonymous).httpStatus === 401, "hook: a routed operation that acts for the caller, with no way to know who's calling, is 401");
const noScope = call("get_closing", "broker-audit", { applicationId: APP }), wrongRole = call("issue_wire_instructions", "broker", { wireInstructions: {} });
report(noScope.httpStatus === 403 && JSON.stringify(noScope.body).includes("finance:read") && wrongRole.httpStatus === 403 && JSON.stringify(wrongRole.body).includes("providers can't"),
  "hook: role and scope are checked before the adapter (a credential without finance:read, a provider calling a participant's operation)", show(noScope) + " " + show(wrongRole));

// ---- 1. closing
const fees = [{ key: "origination", tolerance: "zero" as const, amountCents: 110000 }, { key: "appraisal", tolerance: "ten_percent" as const, amountCents: 60000 }, { key: "title", tolerance: "ten_percent" as const, amountCents: 165000 }];
const le = [{ key: "origination", tolerance: "zero" as const, amountCents: 100000 }, { key: "appraisal", tolerance: "ten_percent" as const, amountCents: 60000 }, { key: "title", tolerance: "ten_percent" as const, amountCents: 140000 }];
const cd = (over: object = {}) => ({ id: "example:cd-1", schemaVersion: SV, providerId: B, applicationId: APP, version: 1, issuedAt: "2026-12-21T12:00:00Z",
  delivery: { method: "in_person", at: "2026-12-21T12:00:00Z" }, consummationDate: "2026-12-30", loanAmountCents: 42000000, noteRate: 6.0, apr: 6.12, product: "30 Year Fixed Rate",
  prepaymentPenalty: false, cashToCloseCents: 11000000, fees: fees.map((f) => ({ ...f, description: f.key, section: f.tolerance === "zero" ? "A" : "C" })), ...over });
const cdBank = call("issue_closing_disclosure", "bank", { closingDisclosure: cd() });
report(cdBank.httpStatus === 403, "issue_closing_disclosure: the bank can't issue one naming the broker", show(cdBank));
const cd1 = call("issue_closing_disclosure", "broker", { closingDisclosure: cd() });
report(ok(cd1) && data(cd1).closingDisclosureId === "example:cd-1" && router.closingDisclosures.get("example:cd-1")?.providerId === B, "issue_closing_disclosure: the broker issues version 1", show(cd1));
report(call("issue_closing_disclosure", "bank", { closingDisclosure: cd({ providerId: A }) }).httpStatus === 403 && router.closingDisclosures.get("example:cd-1")?.providerId === B,
  "issue_closing_disclosure: the bank can't replace the broker's by reusing its id");
report(refused(call("issue_closing_disclosure", "bank", { closingDisclosure: cd({ id: "example:cd-bank", providerId: A }) }), "wasn't shared"), "issue_closing_disclosure: nor issue one of its own on an application not shared with it");

const cc = (over: object = {}) => ({ id: "example:cc-1", schemaVersion: SV, providerId: B, applicationId: APP, reason: "settlement_charges", learnedAt: "2026-12-18T12:00:00Z", description: "title fees revised", ...over });
report(call("record_changed_circumstance", "bank", { changedCircumstance: cc() }).httpStatus === 403, "record_changed_circumstance: not for another provider");
const cc1 = call("record_changed_circumstance", "broker", { changedCircumstance: cc() });
report(ok(cc1) && data(cc1).changedCircumstanceId === "example:cc-1", "record_changed_circumstance: the broker records one", show(cc1));

const closing = (over: object = {}) => ({ id: "example:closing-1", schemaVersion: SV, providerId: B, applicationId: APP, transactionId: TX, purpose: "purchase", primaryResidence: true,
  scheduledAt: "2026-12-24T15:00:00Z", format: "in_person", settlementAgentPartyId: "title", status: "scheduled", ...over });
const sc1 = call("schedule_closing", "broker", { closing: closing() });
report(ok(sc1) && data(sc1).closingId === "example:closing-1" && router.transactions.get(TX)!.milestones.some((m) => m.kind === "closing_scheduled"), "schedule_closing: the broker schedules it, a milestone", show(sc1));
report(call("schedule_closing", "bank", { closing: closing({ providerId: A, status: "cancelled" }) }).httpStatus === 403 && router.closings.get("example:closing-1")?.status === "scheduled",
  "schedule_closing: the bank can't cancel the broker's closing by putting its id");

const wire = (version: number, partyId = "title") => signWireInstructions({ id: `example:wire-${version}`, schemaVersion: SV, transactionId: TX, version,
  issuedBy: { institutionId: TITLE, name: "Example Title Co", partyId }, beneficiary: { name: "Example Title Co Escrow", bankName: "Example Bank", routingNumber: "123456780", accountNumber: "000123456789", reference: "File 2026-0001" },
  amountCents: 11000000, issuedAt: clock, validUntil: "2026-12-31T00:00:00Z" } as never, titleK.privateKey, "title-1", [{ key: titlePq.secretKey, kid: "title-pq-1" }]);
const w1 = call("issue_wire_instructions", "title", { wireInstructions: wire(1) });
report(ok(w1) && data(w1).version === 1 && router.wires.get(TX)?.length === 1, "issue_wire_instructions: the settlement agent issues signed instructions", show(w1));
report(call("issue_wire_instructions", "buyer-agent", { wireInstructions: wire(2) }).httpStatus === 403 && router.wires.get(TX)?.length === 1,
  "issue_wire_instructions: the buyer's agent can't send instructions in the settlement agent's name");
report(refused(call("issue_wire_instructions", "buyer-agent", { wireInstructions: wire(2, "buyer-agent") }), "settlement agent"), "issue_wire_instructions: nor in its own (the router keeps it to the settlement agent)");
report(ok(call("issue_wire_instructions", "title-institution", { wireInstructions: wire(2) })) && router.wires.get(TX)?.length === 2, "issue_wire_instructions: the title company, as itself, issues the next version");
report(call("issue_wire_instructions", "title", { wireInstructions: { ...wire(3), transactionId: "example:tx-nope" } }).httpStatus === 404, "issue_wire_instructions: an unknown transaction is not found");

const gc = call("get_closing", "shopper", { applicationId: APP });
report(ok(gc) && data(gc).view.closingDisclosures.length === 1 && data(gc).view.closing.id === "example:closing-1" && data(gc).view.wireInstructions.length === 2 && !data(gc).view.toleranceCure,
  "get_closing: the household sees its closing, disclosures and wire instructions", show(gc));
report(data(gc).view.earliestConsummation.date === "2026-12-24" && !data(gc).view.warnings.some((w: string) => w.includes("waiting periods")), "get_closing: without the Loan Estimate, three business days after the Closing Disclosure: 24 December");
const gcLe = call("get_closing", "shopper", { applicationId: APP, loanEstimateDeliveredAt: "2026-12-17T12:00:00Z" });
report(data(gcLe).view.earliestConsummation.date === "2026-12-26" && data(gcLe).view.warnings.some((w: string) => w.includes("before the waiting periods allow")),
  "get_closing: with a Loan Estimate delivered 17 December, the seven-day wait runs to the 26th, and the closing on the 24th is flagged", show(gcLe));
const gcFees = call("get_closing", "broker", { applicationId: APP, loanEstimateFees: le });
report(ok(gcFees) && data(gcFees).view.toleranceCure?.totalCents === 15000 && data(gcFees).view.warnings.some((w: string) => w.includes("exceed the tolerances")),
  "get_closing: with the Loan Estimate's fees, the provider sees the $150 tolerance cure", show(gcFees));
report(call("get_closing", "other-shopper", { applicationId: APP }).httpStatus === 403 && call("get_closing", "bank", { applicationId: APP }).httpStatus === 403,
  "get_closing: another household and a provider it wasn't shared with are forbidden");
report(call("get_closing", "shopper", { applicationId: "example:app-nope" }).httpStatus === 404, "get_closing: an unknown application is not found");

// ---- 2. underwriting
const patHard = mandate(patK, "pat-key", PAT, { type: "credit_authorization", providerId: B, pull: "hard", purpose: "application", applicationId: APP });
report(call("authorize_credit", "other-shopper", { householdRef: HH, authorization: patHard }).httpStatus === 403, "authorize_credit: another household's agent can't authorize for this one");
report(refused(call("authorize_credit", "other-shopper", { householdRef: OTHER_HH, authorization: patHard }), "household"), "authorize_credit: nor pass off this household's mandate as its own");
const ac = call("authorize_credit", "shopper", { householdRef: HH, authorization: patHard });
report(ok(ac) && data(ac).authorizationId === idOf(patHard), "authorize_credit: the household authorizes a hard pull by the broker", show(ac));

const creditReport = (over: object = {}) => ({ id: "example:cr-1", schemaVersion: SV, providerId: B, applicationId: APP, people: [PAT], pull: "hard", reportType: "single_bureau",
  bureaus: ["equifax"], referenceNumber: "CR-000001", pulledAt: clock, authorizationIds: [idOf(patHard)], scores: [{ personId: PAT, bureau: "equifax", model: "classic_fico", score: 742 }], ...over });
report(call("record_credit_report", "bank", { report: creditReport() }).httpStatus === 403, "record_credit_report: not in another provider's name");
const cr = call("record_credit_report", "broker", { report: creditReport() });
report(ok(cr) && data(cr).reportId === "example:cr-1", "record_credit_report: the broker records the pull Pat authorized", show(cr));
report(refused(call("record_credit_report", "bank", { report: creditReport({ id: "example:cr-bank", providerId: A }) }), "wasn't shared"), "record_credit_report: the bank, as itself, is refused on an application not shared with it");

const verification = (over: object = {}) => ({ id: "example:ver-1", schemaVersion: SV, providerId: B, applicationId: APP, personId: PAT, kind: "income", method: "payroll_connection", result: "verified", verifiedAt: clock, ...over });
report(call("record_verification", "bank", { verification: verification() }).httpStatus === 403, "record_verification: not in another provider's name");
const ver = call("record_verification", "broker", { verification: verification() });
report(ok(ver) && data(ver).verificationId === "example:ver-1", "record_verification: the broker verifies Pat's income", show(ver));

const findings = (over: object = {}) => ({ id: "example:aus-1", schemaVersion: SV, providerId: B, applicationId: APP, system: "desktop_underwriter", submission: 1,
  recommendation: "Approve/Eligible", eligible: true, runAt: clock, conditions: [{ key: "paystub-30-days", text: "Most recent 30 days of pay stubs", category: "income" }], ...over });
report(call("record_findings", "bank", { findings: findings() }).httpStatus === 403, "record_findings: not in another provider's name");
const fi = call("record_findings", "broker", { findings: findings() });
report(ok(fi) && data(fi).findingsId === "example:aus-1", "record_findings: the broker records the first run", show(fi));

const appraisal = (over: object = {}) => ({ id: "example:appr-1", schemaVersion: SV, providerId: B, applicationId: APP, kind: "full_interior", status: "ordered", orderedAt: clock, noticeOfRightAt: clock, ...over });
const ap = call("update_appraisal", "broker", { appraisal: appraisal() });
report(ok(ap) && data(ap).appraisalId === "example:appr-1", "update_appraisal: the broker orders the appraisal", show(ap));
report(call("update_appraisal", "bank", { appraisal: appraisal({ providerId: A, status: "cancelled" }) }).httpStatus === 403 && router.appraisals.get("example:appr-1")?.status === "ordered",
  "update_appraisal: the bank can't cancel the broker's appraisal by putting its id");

const st = call("update_application_status", "broker", { applicationId: APP, status: "clear_to_close" });
report(ok(st) && data(st).applicationId === APP && data(st).status === "clear_to_close", "update_application_status: the broker reports clear to close", show(st));
report(refused(call("update_application_status", "bank", { applicationId: APP, status: "denied" }), "wasn't shared") && router.applicationStatus.get(APP)!.length === 1,
  "update_application_status: the bank acts as itself, and the application wasn't shared with it");

const lock = (over: object = {}) => ({ id: "example:lock-1", schemaVersion: SV, providerId: B, quoteId: "example:q-1", applicationId: APP, noteRate: 6.25, lockedAt: clock, expiresAt: "2026-12-28T00:00:00Z", status: "active", ...over });
report(call("record_lock", "bank", { lock: lock() }).httpStatus === 403, "record_lock: not in another provider's name");
const rl = call("record_lock", "broker", { lock: lock() });
report(ok(rl) && data(rl).lockId === "example:lock-1", "record_lock: the broker records the lock", show(rl));
report(call("record_lock", "bank", { lock: lock({ providerId: A, applicationId: undefined, noteRate: 9.9 }) }).httpStatus === 403 && router.locks.get("example:lock-1")?.noteRate === 6.25,
  "record_lock: the bank can't replace the broker's lock by reusing its id");

const free = call("change_lock", "broker", { lockId: "example:lock-1", change: { kind: "extended", at: clock, expiresAt: "2026-12-31T00:00:00Z", mandateId: "example:m-made-up" } });
report(ok(free) && data(free).lock.expiresAt === "2026-12-31T00:00:00Z" && !data(free).lock.changes[0].mandateId, "change_lock: a free extension, and a mandate id the provider made up isn't recorded", show(free));
report(call("change_lock", "bank", { lockId: "example:lock-1", change: { kind: "cancelled", at: clock } }).httpStatus === 403 && router.locks.get("example:lock-1")?.status === "active",
  "change_lock: the bank can't cancel the broker's lock");
report(call("change_lock", "broker", { lockId: "example:lock-nope", change: { kind: "cancelled", at: clock } }).httpStatus === 404, "change_lock: an unknown lock is not found");
report(refused(call("change_lock", "broker", { lockId: "example:lock-1", change: { kind: "teleported", at: clock } }), "change.kind"), "change_lock: a change that isn't one is refused");
const paid = { kind: "extended", at: clock, expiresAt: "2027-01-06T00:00:00Z", costCents: 52500 };
const oliveOk = mandate(oliveK, "olive-key", OLIVE, { type: "lock_change", lockId: "example:lock-1", change: "extended", newExpiresAt: "2027-01-06T00:00:00Z", costCents: 52500 }, OTHER_HH);
report(refused(call("change_lock", "broker", { lockId: "example:lock-1", change: paid, mandate: oliveOk, householdRef: OTHER_HH }), "whose borrowers are"),
  "change_lock: another household's agreement can't pay for this household's lock");
const patOk = mandate(patK, "pat-key", PAT, { type: "lock_change", lockId: "example:lock-1", change: "extended", newExpiresAt: "2027-01-06T00:00:00Z", costCents: 52500 });
const paidR = call("change_lock", "broker", { lockId: "example:lock-1", change: paid, mandate: patOk, householdRef: HH });
report(ok(paidR) && data(paidR).lock.expiresAt === "2027-01-06T00:00:00Z" && data(paidR).lock.changes.at(-1).mandateId === idOf(patOk), "change_lock: a paid extension with Pat's agreement on record", show(paidR));

const uw = call("get_underwriting", "shopper", { applicationId: APP });
report(ok(uw) && data(uw).view.status === "clear_to_close" && data(uw).view.creditReports.length === 1 && data(uw).view.verifications.length === 1 && data(uw).view.findings.length === 1
  && data(uw).view.appraisals.length === 1 && data(uw).view.locks[0].changes.length === 2, "get_underwriting: the household sees where its application is", show(uw));
report(ok(call("get_underwriting", "broker", { applicationId: APP })), "get_underwriting: so does the broker");
report(call("get_underwriting", "other-shopper", { applicationId: APP }).httpStatus === 403 && call("get_underwriting", "bank", { applicationId: APP }).httpStatus === 403,
  "get_underwriting: another household and a provider it wasn't shared with are forbidden");
report(call("get_underwriting", "broker", { applicationId: "example:app-nope" }).httpStatus === 404, "get_underwriting: an unknown application is not found");

// ---- 3. audit: the calling provider's own trail
const ev = call("record_compliance_event", "broker", { applicationId: APP, action: "loan_estimate_delivered", occurredAt: "2026-12-17T12:00:00Z", refs: { quoteId: "example:le-1" } });
report(ok(ev) && typeof data(ev).seq === "number", "record_compliance_event: the broker records the Loan Estimate it sent", show(ev));
report(refused(call("record_compliance_event", "bank", { applicationId: APP, action: "loan_estimate_delivered", occurredAt: "2026-12-17T12:00:00Z" }), "wasn't shared"),
  "record_compliance_event: the bank can't record events on an application not shared with it");
const trail = call("get_audit_trail", "broker-audit", {});
const entries = (data(trail)?.entries ?? []) as AuditEntryT[];
report(ok(trail) && entries.every((e) => e.providerId === B) && entries.find((e) => e.action === "loan_estimate_delivered")?.seq === data(ev).seq && entries.at(-1)!.action === "audit_read",
  "get_audit_trail: the broker's compliance staff read its trail, with the event's seq, ending with this read", show(trail));
const one = call("get_audit_trail", "broker-audit", { applicationId: APP });
report(ok(one) && data(one).timeline && (data(one).entries as AuditEntryT[]).every((e) => e.applicationId === APP), "get_audit_trail: one application's entries, with its timeline");
const bankTrail = call("get_audit_trail", "bank-audit", { applicationId: APP });
report(ok(bankTrail) && (data(bankTrail).entries as AuditEntryT[]).every((e) => e.providerId === A && e.action === "audit_read"), "get_audit_trail: the bank asking about the broker's application sees only its own trail");
report(call("get_audit_trail", "broker", {}).httpStatus === 403, "get_audit_trail: a loan officer's credential, without finance:audit, can't");

const exam = { id: "example:exam-1", request: { authority: "Example State Department of Financial Regulation", reference: "EX-2026-001", requestedAt: "2026-12-20T15:00:00Z" },
  period: { from: "2026-12-01T00:00:00Z", to: "2027-01-01T00:00:00Z" }, applicationIds: [APP] };
const ex = call("export_exam_package", "broker-audit", exam);
const pkg = data(ex)?.package as ExamPackageT;
report(ok(ex) && pkg.providerId === B && pkg.entries.length > 0 && pkg.entries.every((e) => e.providerId === B) && verifyExamPackage(pkg, { "broker-audit-1": examK.publicKey, "broker-audit-pq": { key: examPq.publicKey } }, clock).length === 0,
  "export_exam_package: signed with the broker's audit key, its own entries, and it checks", show(ex));
const bankEx = call("export_exam_package", "bank-audit", { ...exam, id: "example:exam-bank" });
report(ok(bankEx) && (data(bankEx).package as ExamPackageT).entries.every((e) => e.providerId === A), "export_exam_package: the bank's package holds only the bank's trail");
report(refused(call("export_exam_package", "broker-audit", { ...exam, id: "example:exam-2" }, mk({ routing: { router, registry } })), "audit key"), "export_exam_package: refused when no audit key is configured");

// ---- 4. the registry
const published = signRecord({ kind: "financing-product", record: product, publisherId: LENDER, publishedAt: clock }, lenderK.privateKey, "records-2026", [{ key: lenderPq.secretKey, kid: "records-pq" }]);
report(call("publish_record", "broker-publish", { published }).httpStatus === 403, "publish_record: a provider can't publish a record in another publisher's name");
const pub = call("publish_record", "lender", { published });
report(ok(pub) && data(pub).recordId === product.id && data(pub).revision === 1 && data(pub).receivedAt === clock, "publish_record: the lender publishes its signed product", show(pub));
report(refused(call("publish_record", "lender", { published: { ...published, record: { ...product, name: "changed after signing" } } }), "signed"), "publish_record: a record changed after signing is refused by the registry");
report(refused(call("publish_record", "lender", { published }, mk({ routing: { router } })), "no registry"), "publish_record: refused when no registry is configured");

const gr = call("get_record", null, { recordId: product.id });
report(ok(gr) && data(gr).entry.revision === 1 && data(gr).entry.published.publisherId === LENDER, "get_record: anyone reads it, without credentials", show(gr));
report(ok(call("get_record", null, { recordId: product.id }, anonymous)), "get_record: on a provider with no authenticate at all, too (an open operation)");
report(ok(call("get_record", "shopper", { recordId: product.id, revision: 1 })) && call("get_record", null, { recordId: product.id, revision: 2 }).httpStatus === 404, "get_record: a given revision; one that doesn't exist is not found");
report(call("get_record", null, { recordId: "example:nope" }).httpStatus === 404 && call("get_record", null, { recordId: product.id }, mk({ routing: { router } })).httpStatus === 404,
  "get_record: an unknown record, or no registry, is not found");
const lr = call("list_records", null, { publisherId: LENDER });
report(ok(lr) && data(lr).entries.length === 1 && ok(call("list_records", null, { kind: "license" })) && data(call("list_records", null, { kind: "license" })).entries.length === 0,
  "list_records: by publisher, and by kind", show(lr));
report(call("list_records", null, {}, mk({ routing: { router } })).httpStatus === 404, "list_records: no registry is not found");
const rh = call("record_history", null, { recordId: product.id });
report(ok(rh) && data(rh).entries.length === 1 && call("record_history", null, { recordId: "example:nope" }).httpStatus === 404, "record_history: every revision; an unknown record is not found", show(rh));

// ---- an application submitted through the provider is shared with the router, under the same consent
{
  const submitting = (providerId: string) => {
    const prov = new ReferenceProvider({ products: [], households: [], now: () => clock, requestSigning: "off", routing: { router, registry },
      personKeys: { "pat-key": { key: patK.publicKey, personId: PAT, householdRef: HH } },
      authenticate: (h: Record<string, string>) => tokens[(h.authorization ?? "").replace("Bearer ", "")] ?? null });
    const created = call("create_application", "shopper", { householdRef: HH, scenarioId: "example:sc-lend", productId: "example:prod-lend", providerId }, prov);
    const appId = data(created).application.id as string;
    const consent = mandate(patK, "pat-key", PAT, { type: "data_sharing_consent", providerId, applicationId: appId, fields: ["income"], ssn: false });
    return { appId, submitted: call("submit_application", "shopper", { applicationId: appId, consent }, prov) };
  };
  const { appId, submitted } = submitting(A);
  report(ok(submitted) && data(submitted).application.status === "delivered" && router.applicationParties(appId).providers.includes(A) && router.getApplication(A, appId)?.id === appId,
    "submit_application: the router serving routed operations holds the application for the provider it was submitted to", show(submitted));
  report(router.applicationParties(appId).providers.length === 1, "submit_application: and for that provider only");
  const unknown = submitting("example:inst_no_profile").submitted;
  report(ok(unknown) && data(unknown).application.status === "delivered" && JSON.stringify(unknown.body.messages).includes("routed operations can't see it"),
    "submit_application: delivered even when the router can't take it, with a warning that routed operations won't find it", show(unknown));
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
