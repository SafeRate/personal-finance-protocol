/**
 * Closing (under review): business days under 1026.2(a)(6), the waiting periods, the mailbox rule, tolerance cures,
 * rescission, Closing Disclosures and revisions, the closing and funding as milestones, and wire instructions the
 * buyers can check, with a loud warning when they change.
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { generateMlDsa } from "../src/protocol/signatures";
import { ReferenceRouter } from "../src/protocol/router";
import { signMandate } from "../src/protocol/mandates";
import { keysFromManifest, RecordKey } from "../src/protocol/registry";
import { Closing, legalPublicHolidays, isSpecificBusinessDay, addSpecificBusinessDays, receivedOn, earliestConsummation, toleranceCure, rescissionEnds, routingNumberValid,
  ClosingDisclosure, signWireInstructions, verifyWireInstructions } from "../src/protocol/closing";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
let clock = "2026-12-01T15:00:00Z";
const sha = (c: string) => `sha256:${c.repeat(64).slice(0, 64)}`;   // a digest names its algorithm (0.61.0)

// ---- 1. business days and the waiting periods
const h2026 = legalPublicHolidays(2026);
report(h2026.has("2026-11-26") && h2026.has("2026-12-25") && h2026.has("2026-01-19") && h2026.has("2026-06-19") && h2026.size === 11, "business days: the eleven legal public holidays of 5 U.S.C. 6103(a), e.g. Thanksgiving 26 November 2026");
report(h2026.has("2026-07-04") && isSpecificBusinessDay("2026-07-03"), "business days: Independence Day on a Saturday stays a holiday; the observed Friday is a business day (comment 2(a)(6)-2)");
report(!isSpecificBusinessDay("2026-12-27") && isSpecificBusinessDay("2026-12-26"), "business days: Sundays don't count; Saturdays do");
report(addSpecificBusinessDays("2026-12-22", 3) === "2026-12-26", "business days: three after Tuesday 22 December skips Christmas and lands on Saturday 26 December");
report(receivedOn({ method: "mail", at: "2026-12-14T12:00:00Z" }) === "2026-12-17" && receivedOn({ method: "in_person", at: "2026-12-14T12:00:00Z" }) === "2026-12-14",
  "mailbox rule: mailed Monday 14 December counts as received Thursday 17 December; in person, that day");
report(rescissionEnds({ consummatedAt: "2018-06-01T15:00:00Z" }) === "2018-06-05T23:59:59Z", "rescission: consummation on Friday 1 June 2018 ends at midnight on 5 June, the commentary's own example (comment 23(a)(3)-1)");
// counted where the property is: a Friday 4:30 p.m. closing in California is already Saturday in UTC
report(rescissionEnds({ consummatedAt: "2026-11-21T00:30:00Z", rescissionNoticeAt: "2026-11-21T00:30:00Z" }, "America/Los_Angeles") === "2026-11-25T07:59:59Z",
  "rescission: a Friday 4:30 p.m. Pacific closing ends at midnight Tuesday 24 November, Pacific time (07:59:59Z on the 25th)");
report(rescissionEnds({ consummatedAt: "2026-11-21T00:30:00Z", rescissionNoticeAt: "2026-11-21T00:30:00Z" }) === "2026-11-25T23:59:59Z", "rescission: without a time zone, the same closing counts UTC days, a day later");
report(receivedOn({ method: "in_person", at: "2026-11-17T01:30:00Z" }, "America/Chicago") === "2026-11-16", "received: delivered in person on Monday evening in Chicago counts as Monday, not Tuesday");
report(isSpecificBusinessDay("2026-11-20T15:00:00Z") && addSpecificBusinessDays("2026-11-20T15:00:00Z", 1) === "2026-11-21", "business days: a timestamp works as well as a date");

const cdRaw = (version: number, over: object = {}) => ({ id: `example:cd-${version}`, schemaVersion: "0.61.1", providerId: "example:inst_chicago_broker", applicationId: "example:app-close", version,
  issuedAt: "2026-12-21T12:00:00Z", delivery: { method: "in_person", at: "2026-12-21T12:00:00Z" }, consummationDate: "2026-12-30", loanAmountCents: 42000000, noteRate: 6.0, apr: 6.12,
  product: "30 Year Fixed Rate", prepaymentPenalty: false, cashToCloseCents: 11000000, ...over });
const cd = (version: number, over: object = {}) => ClosingDisclosure.parse(cdRaw(version, version > 1 && !("revision" in over) ? { revision: { reasons: ["other"] }, ...over } : over));
const e1 = earliestConsummation({ loanEstimateDeliveredAt: "2026-12-01T12:00:00Z", closingDisclosures: [cd(1)] });
report(e1.date === "2026-12-24", "waiting periods: seven business days after the Loan Estimate (9 December) and three after the Closing Disclosure received 21 December: 24 December", e1.because.join(" | "));
const cd2 = cd(2, { issuedAt: "2026-12-23T12:00:00Z", apr: 6.4, delivery: { method: "electronic", at: "2026-12-23T12:00:00Z", receivedAt: "2026-12-23T13:00:00Z", esignConsentIds: ["example:m-e"] }, revision: { reasons: ["apr_inaccurate"] } });
report(earliestConsummation({ loanEstimateDeliveredAt: "2026-12-01T12:00:00Z", closingDisclosures: [cd(1), cd2] }).date === "2026-12-28", "waiting periods: an APR that became inaccurate starts a new three-day wait, to Monday 28 December");
const cd3 = cd(3, { issuedAt: "2026-12-26T12:00:00Z", revision: { reasons: ["other"], note: "seller credit adjusted" } });
report(earliestConsummation({ closingDisclosures: [cd(1), cd2, cd3] }).date === "2026-12-28", "waiting periods: other revisions don't start a new wait");
report(earliestConsummation({ closingDisclosures: [cd(1)], revisedLoanEstimates: [{ method: "in_person", at: "2026-12-22T12:00:00Z" }] }).date === "2026-12-28", "waiting periods: four business days after a revised Loan Estimate received 22 December, skipping Christmas and the Sunday: 28 December");
report(!ClosingDisclosure.safeParse(cdRaw(2)).success, "Closing Disclosure: a revision says why");

const le = [{ key: "origination", tolerance: "zero" as const, amountCents: 100000 }, { key: "appraisal", tolerance: "ten_percent" as const, amountCents: 60000 }, { key: "title", tolerance: "ten_percent" as const, amountCents: 140000 }];
const closingFees = [{ key: "origination", tolerance: "zero" as const, amountCents: 110000 }, { key: "appraisal", tolerance: "ten_percent" as const, amountCents: 60000 }, { key: "title", tolerance: "ten_percent" as const, amountCents: 165000 }];
const cure = toleranceCure(le, closingFees);
report(cure.zeroTolerance[0].overCents === 10000 && cure.tenPercent.overCents === 5000 && cure.totalCents === 15000, "tolerances: $100 over on a zero-tolerance fee, and $50 over 110% of the 10% bucket: $150 to cure", JSON.stringify(cure));
// a fee put in different buckets on the two disclosures is judged by the stricter, and reported
const moved = toleranceCure(le, closingFees.map((f) => (f.key === "appraisal" ? { ...f, tolerance: "zero" as const, amountCents: 65000 } : f)));
report(moved.bucketMismatches?.[0]?.key === "appraisal" && moved.bucketMismatches[0].judgedAs === "zero" && moved.zeroTolerance.some((z) => z.key === "appraisal" && z.overCents === 5000)
  && !toleranceCure(le, closingFees).bucketMismatches, "tolerances: a fee in different buckets on the two disclosures is judged by the stricter and reported", JSON.stringify(moved));
{ // 0.90.0: a smaller lender credit is a zero-tolerance increase; a 10% service not charged at closing leaves both totals
  const credited = toleranceCure(le, closingFees, { loanEstimateCents: 200000, closingCents: 150000 });
  report(credited.lenderCreditOverCents === 50000 && credited.totalCents === cure.totalCents + 50000, "tolerances: a lender credit $500 smaller at closing is $500 to cure (Comment 19(e)(3)(i)-5) (0.90.0)", JSON.stringify(credited));
  const leWithSurvey = [...le, { key: "survey", tolerance: "ten_percent" as const, amountCents: 40000 }];
  const dropped = toleranceCure(leWithSurvey, closingFees);
  report(dropped.tenPercent.loanEstimateCents === cure.tenPercent.loanEstimateCents && dropped.tenPercent.overCents === cure.tenPercent.overCents && dropped.tenPercent.notCharged?.[0] === "survey",
    "tolerances: a $400 survey estimated but never charged doesn't pad the 10% baseline (Comment 19(e)(3)(ii)-2) (0.90.0)", JSON.stringify(dropped.tenPercent));
}

// ---- 2. the router: disclosures, the closing, milestones
const L = load("licenses.json");
const B = "example:inst_chicago_broker", TITLE = "example:inst_title";
const profile = { institutionId: B, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts: [{ requestType: "quote_request", verticals: ["mortgage"], states: ["IL"] }],
  delivery: { webhook: { url: "https://broker.example/hooks", signing: "standard-webhooks" }, fallback: { email: ["quotes@broker.example"] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } };
const HH = "example:hh_pat_sam", PAT = "example:pat", SAM = "example:sam", KIM = "example:kim";   // Kim lives with them but isn't applying
const kimK = generateKeyPairSync("ec", { namedCurve: "P-256" });
const patK = generateKeyPairSync("ec", { namedCurve: "P-256" }), samK = generateKeyPairSync("ec", { namedCurve: "P-256" }), titleK = generateKeyPairSync("ec", { namedCurve: "P-256" }), fraudK = generateKeyPairSync("ec", { namedCurve: "P-256" });
const tj = titleK.publicKey.export({ format: "jwk" }) as { x: string; y: string };
const titlePq = generateMlDsa("ML-DSA-65"), TITLE_PQ = [{ key: titlePq.secretKey, kid: "title-pq-1" }];   // 0.68.0: hybrid
const titlePqKey = RecordKey.parse({ kid: "title-pq-1", jwk: titlePq.jwk });
const titleKeys = keysFromManifest([RecordKey.parse({ kid: "title-1", jwk: { kty: "EC", crv: "P-256", x: tj.x, y: tj.y } }), titlePqKey]);
const notes: { to: string; subject: string; body: string }[] = [];
const router = new ReferenceRouter({
  profiles: [profile] as never, institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { [B]: "secret-b-0123456789" },
  personKeys: { "pat-key": { key: patK.publicKey, personId: PAT, householdRef: HH }, "sam-key": { key: samK.publicKey, personId: SAM, householdRef: HH },
    "kim-key": { key: kimK.publicKey, personId: KIM, householdRef: HH } },
  providerKeys: { [TITLE]: { keys: titleKeys } },
  now: () => clock, transport: () => 200, notify: (_c, to, subject, body) => notes.push({ to, subject, body }),
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
});
let n = 0;
const m = (k: typeof patK, kid: string, personId: string, claims: object) => signMandate({ id: `example:m-${++n}`, subject: HH, personId, issuedAt: clock, expiresAt: "2027-01-31T00:00:00Z", humanPresent: true, ...claims } as never, k.privateKey, kid);
const idOf = (x: { token: string }) => JSON.parse(Buffer.from(x.token.split(".")[1], "base64url").toString()).id as string;
const sc = { id: "example:sc-close", asOf: "2026-12-01", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" }, amountCents: 42000000, termMonths: 360,
  creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 52500000 }] };
router.submit({ id: "example:qr-close", scenario: sc, routing: { mode: "chosen", providerIds: [B] }, createdAt: clock, respondBy: "2026-12-02T15:00:00Z" } as never);
router.setShopperNotifications({ requestId: "example:qr-close", recipients: [{ personId: PAT, channels: [{ kind: "email", to: "pat@home.example" }, { kind: "sms", to: "+13125550111", textConsentAt: clock }] }, { personId: SAM, channels: [{ kind: "email", to: "sam@home.example" }] }] });
const app = { ...load("application.json").valid.find((c: { name: string }) => c.name === "deniedApplication").record, id: "example:app-close", householdRef: HH, providerId: B,
  applicants: [{ personId: PAT, role: "primary" }, { personId: SAM, role: "coborrower" }] };
router.shareApplication(app, B, [m(patK, "pat-key", PAT, { type: "data_sharing_consent", providerId: B, applicationId: app.id, fields: ["income"], ssn: false, jointWith: [SAM] }),
  m(samK, "sam-key", SAM, { type: "data_sharing_consent", providerId: B, applicationId: app.id, fields: ["income"], ssn: false, jointWith: [PAT] })]);
router.putTransaction({ id: "example:tx-close", schemaVersion: "0.61.1", kind: "purchase", householdRef: HH, buyers: [{ personId: PAT, borrower: true }, { personId: SAM, borrower: true }],
  parties: [{ id: "title", role: "settlement_agent", name: "Example Title Co", institutionId: TITLE, email: "closings@title.example" }, { id: "buyer-agent", role: "buyer_agent", name: "Alex Agent", email: "alex@realty.example" }],
  contract: { purchasePriceCents: 52500000, closingDate: "2026-12-30" }, applicationId: app.id, requestId: "example:qr-close" });

report(router.issueClosingDisclosure(cd(2)).some((x) => x.includes("version 1")), "router: Closing Disclosures are numbered in order");
report(router.issueClosingDisclosure(cd(1)).length === 0, "router: the Closing Disclosure is given in person on 21 December");
const esign = m(patK, "pat-key", PAT, { type: "esign_consent", providerId: B, disclosure: { version: "v1", sha256: sha("e") }, accessDemonstrated: true, scope: { kind: "provider" } });
router.consentToEsign(esign, HH);
report(router.issueClosingDisclosure({ ...cd2, delivery: { ...cd2.delivery, esignConsentIds: ["example:m-nope"] } }).some((x) => x.includes("E-SIGN")), "router: electronic delivery only under the borrowers' E-SIGN consents");
{ // 0.89.0: a consent on file isn't enough: it must be this household's, for this application (or everything) and for disclosures
  const signOnly = m(patK, "pat-key", PAT, { type: "esign_consent", providerId: B, disclosure: { version: "v1", sha256: sha("e") }, accessDemonstrated: true, scope: { kind: "signature_request", signatureRequestId: "example:sr-x" } });
  const otherApp = m(patK, "pat-key", PAT, { type: "esign_consent", providerId: B, disclosure: { version: "v1", sha256: sha("e") }, accessDemonstrated: true, scope: { kind: "application", applicationId: "example:app-other" } });
  const agreementsOnly = m(patK, "pat-key", PAT, { type: "esign_consent", providerId: B, disclosure: { version: "v1", sha256: sha("e") }, accessDemonstrated: true, scope: { kind: "provider" }, records: ["agreement"] });
  for (const e of [signOnly, otherApp, agreementsOnly]) router.consentToEsign(e, HH);
  const tries = [signOnly, otherApp, agreementsOnly].map((e) => router.issueClosingDisclosure({ ...cd2, delivery: { ...cd2.delivery, esignConsentIds: [idOf(e)] } }));
  report(tries.every((t) => t.some((x) => x.includes("E-SIGN"))), "router: a consent for one signature request, another application, or only agreements doesn't cover a Closing Disclosure (0.89.0)", JSON.stringify(tries));
}
{ // on a joint application, each borrower's own consent: Pat's alone isn't Sam's, and Kim, who lives with them but isn't applying, can't stand in for Sam
  const samEsign = m(samK, "sam-key", SAM, { type: "esign_consent", providerId: B, disclosure: { version: "v1", sha256: sha("e") }, accessDemonstrated: true, scope: { kind: "application", applicationId: app.id } });
  const kimEsign = m(kimK, "kim-key", KIM, { type: "esign_consent", providerId: B, disclosure: { version: "v1", sha256: sha("e") }, accessDemonstrated: true, scope: { kind: "provider" } });
  router.consentToEsign(samEsign, HH); router.consentToEsign(kimEsign, HH);
  const patOnly = router.issueClosingDisclosure({ ...cd2, delivery: { ...cd2.delivery, esignConsentIds: [idOf(esign)] } });
  const withKim = router.issueClosingDisclosure({ ...cd2, delivery: { ...cd2.delivery, esignConsentIds: [idOf(esign), idOf(kimEsign)] } });
  report(patOnly.some((x) => x.includes(SAM) && x.includes("E-SIGN")) && withKim.some((x) => x.includes(`${KIM} isn't an applicant`)), "router: electronic delivery on a joint application needs each borrower's own E-SIGN consent, and only theirs", JSON.stringify([patOnly, withKim]));
  report(router.issueClosingDisclosure({ ...cd2, delivery: { ...cd2.delivery, esignConsentIds: [idOf(esign), idOf(samEsign)] } }).length === 0, "router: the revised Closing Disclosure goes electronically under Pat's and Sam's consents");
}
router.recordChangedCircumstance({ id: "example:cc-1", schemaVersion: "0.61.1", providerId: B, applicationId: app.id, reason: "settlement_charges", learnedAt: "2026-12-22T12:00:00Z",
  description: "appraisal came in low", revisedLoanEstimate: { quoteId: "example:le-2", delivery: { method: "in_person", at: "2026-12-22T12:00:00Z" } } });
const closing = { id: "example:closing-1", schemaVersion: "0.61.1", providerId: B, applicationId: app.id, transactionId: "example:tx-close", purpose: "purchase", primaryResidence: true,
  scheduledAt: "2026-12-24T15:00:00Z", format: "in_person", settlementAgentPartyId: "title", status: "scheduled" };
report(router.scheduleClosing(closing as never).length === 0 && router.transactions.get("example:tx-close")!.milestones.some((x) => x.kind === "closing_scheduled"), "router: the closing is scheduled, a milestone");
const view = router.closingView(app.id, { loanEstimateDeliveredAt: "2026-12-01T12:00:00Z", loanEstimateFees: le });
report(view.underReview === true && view.earliestConsummation.date === "2026-12-28" && view.warnings.some((w) => w.includes("before the waiting periods allow")), "view: a closing on 24 December is flagged: the new wait runs to the 28th", view.warnings.join(" | "));
report(view.warnings.some((w) => w.includes("revised Loan Estimate") && w.includes("on or after the Closing Disclosure")), "view: a revised Loan Estimate given after the Closing Disclosure is flagged");
report(view.warnings.some((w) => w.includes("exceed the tolerances")) === false, "view: no tolerance warning without the closing fees to compare");
router.issueClosingDisclosure(cd(3, { issuedAt: "2026-12-26T12:00:00Z", revision: { reasons: ["other"] },
  fees: closingFees.map((f) => ({ ...f, description: f.key, section: f.tolerance === "zero" ? "A" : "C" })) }));
report(router.closingView(app.id, { loanEstimateFees: le }).toleranceCure?.totalCents === 15000, "view: with the fees, the $150 tolerance cure is shown");
router.scheduleClosing({ ...closing, scheduledAt: "2026-12-29T15:00:00Z", status: "rescheduled" } as never);
clock = "2026-12-29T17:00:00Z";
router.scheduleClosing({ ...closing, scheduledAt: "2026-12-29T15:00:00Z", status: "completed", consummatedAt: "2026-12-29T16:00:00Z", fundedAt: "2026-12-29T17:00:00Z" } as never);
report(!Closing.safeParse({ ...closing, status: "completed", consummatedAt: "2026-12-29T16:00:00Z", fundedAt: "2026-12-29T10:00:00Z" }).success, "closing: funded before it was consummated is refused");
const ms = router.transactions.get("example:tx-close")!.milestones.map((x) => x.kind);
report(ms.includes("closed") && ms.includes("funded") && router.transactions.get("example:tx-close")!.status === "closed", "router: closing and funding are milestones, and close the transaction");
report(router.closingView(app.id).rescissionEnds === undefined, "rescission: none for a purchase");

// ---- 3. wire instructions
clock = "2026-12-20T15:00:00Z";
const wire = (version: number, over: object = {}) => ({ id: `example:wire-${version}`, schemaVersion: "0.61.1", transactionId: "example:tx-close", version,
  issuedBy: { institutionId: TITLE, name: "Example Title Co", partyId: "title" }, beneficiary: { name: "Example Title Co Escrow", bankName: "Example Bank", routingNumber: "123456780", accountNumber: "000123456789", reference: "File 2026-0001" },
  amountCents: 11000000, issuedAt: clock, validUntil: "2026-12-31T00:00:00Z", ...over });
report(routingNumberValid("123456780") && !routingNumberValid("123456789"), "wires: routing numbers are checksummed");
report(router.issueWireInstructions(signWireInstructions({ ...wire(1), issuedBy: { institutionId: TITLE, name: "Example Title Co", partyId: "buyer-agent" } }, titleK.privateKey, "title-1", TITLE_PQ)).some((x) => x.includes("settlement agent")),
  "wires: only from the settlement agent, escrow officer, or closing attorney");
report(router.issueWireInstructions(signWireInstructions(wire(1), fraudK.privateKey, "title-1")).some((x) => x.includes("don't send money")), "wires: refused when not signed with the title company's key");
const w1 = signWireInstructions(wire(1), titleK.privateKey, "title-1", TITLE_PQ);
report(router.issueWireInstructions({ ...w1, forFurtherCreditTo: "account 999" } as never).some((x) => x.includes("forFurtherCreditTo")),
  "wires: a field added after signing is refused by the router, not dropped and passed as verified");
const n0 = notes.length;
report(router.issueWireInstructions(w1).length === 0 && notes.slice(n0).some((x) => x.to === "sam@home.example" && x.body.includes("call the settlement agent")), "wires: signed instructions reach both buyers, with a reminder to confirm by phone");
report(verifyWireInstructions(w1, titleKeys, clock).length === 0, "wires: the buyers' agent checks them against the title company's keys");
report(verifyWireInstructions({ ...w1, beneficiary: { ...w1.beneficiary, accountNumber: "999999999999" } }, titleKeys, clock).some((x) => x.includes("changed after")), "wires: an edited account number is caught");
report(verifyWireInstructions({ ...w1, beneficiary: { ...w1.beneficiary, furtherCreditTo: "000111222333" } }, titleKeys, clock).some((x) => x.includes("no signature covers") && x.includes("beneficiary.furtherCreditTo")), "wires: a field added after signing, which no signature covers, is refused");
report(verifyWireInstructions({ ...w1, note: "call this number to confirm" }, titleKeys, clock).some((x) => x.includes("no signature covers")), "wires: an unsigned top-level note is refused");
report(verifyWireInstructions(w1, titleKeys, "2027-01-01T00:00:00Z").some((x) => x.includes("expired")), "wires: expired instructions fail");
// judged at the verifier's time: a key the title company has since reported compromised signs nothing, whatever date it states
const compromised = keysFromManifest([RecordKey.parse({ kid: "title-1", jwk: { kty: "EC", crv: "P-256", x: tj.x, y: tj.y }, validUntil: "2026-12-01T00:00:00Z", compromised: true }), titlePqKey]);
report(verifyWireInstructions(w1, compromised, clock).some((x) => x.includes("stopped being valid") && x.includes("don't send money")), "wires: signed with a key reported compromised before now: don't send money");
report(verifyWireInstructions(signWireInstructions(wire(1, { issuedAt: "2026-11-15T00:00:00Z" }), titleK.privateKey, "title-1", TITLE_PQ), compromised, clock).some((x) => x.includes("stopped being valid")),
  "wires: backdating issuedAt to when the key was good doesn't help");
report(verifyWireInstructions(signWireInstructions(wire(1, { issuedAt: "2026-12-25T00:00:00Z" }), titleK.privateKey, "title-1", TITLE_PQ), titleKeys, clock).some((x) => x.includes("in the future")), "wires: instructions dated in the future fail");
const n1 = notes.length;
router.issueWireInstructions(signWireInstructions(wire(2, { beneficiary: { ...wire(1).beneficiary, accountNumber: "000987654321" } }), titleK.privateKey, "title-1", TITLE_PQ));
const warned = notes.slice(n1);
report(warned.some((x) => x.subject.includes("WARNING") && x.to === "pat@home.example") && warned.some((x) => x.to === "+13125550111") && warned.some((x) => x.to === "sam@home.example"),
  "wires: a changed account is a WARNING, sent at once on every channel, texts included");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
