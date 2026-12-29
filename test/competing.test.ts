/**
 * Offers to beat: Pat and Sam have First Bank's Loan Estimate and ask a broker they chose to beat it. Not anonymous:
 * the broker gets their application with it, under the same consents. The Loan Estimate goes whole and checkable, or
 * as figures only with First Bank withheld. The broker answers with its own Loan Estimate, a revised quote, or a
 * decline, by a deadline; the two are compared section by section; First Bank isn't told; Pat and Sam are told who saw it.
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceRouter } from "../src/protocol/router";
import { signMandate } from "../src/protocol/mandates";
import { CompetingOfferRequest, CompetingOfferResponse, LoanEstimateFigures, compareLoanEstimates, competingResponseIssues, totals, type LoanEstimateFiguresT } from "../src/protocol/competing";
import { monthlyPrincipalAndInterestCents } from "../src/engine/options";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
let clock = "2026-11-17T15:00:00Z";
const sha = (c: string) => `sha256:${c.repeat(64).slice(0, 64)}`;   // a digest names its algorithm (0.61.0)

// ---- figures, computed: payments from the amortization formula, APRs by solving for the rate that makes the payments
// worth the amount financed (here the loan less sections A and B, a simplification: which charges are finance charges
// depends on the loan, under 1026.4).
const aprPct = (amountFinancedCents: number, paymentCents: number, n: number) => {
  let lo = 0, hi = 0.05;
  for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2, pv = paymentCents * (1 - (1 + m) ** -n) / m; pv > amountFinancedCents ? (lo = m) : (hi = m); }
  return Math.round(((lo + hi) / 2) * 12 * 100 * 1000) / 1000;
};
const figures = (rate: number, s: { A: number; B: number; C: number }, credits = 0, locked = true): LoanEstimateFiguresT => {
  const loan = 42000000, n = 360, pi = monthlyPrincipalAndInterestCents(loan, rate, n);
  const sections = { ...s, E: 45000, F: 380000, G: 290000, H: 150000 };
  const J = totals({ sections, lenderCreditsCents: credits }).J;
  return LoanEstimateFigures.parse({ loanAmountCents: loan, termMonths: n, product: "30 Year Fixed Rate", loanType: "conventional", purpose: "purchase", noteRate: rate,
    apr: aprPct(loan - s.A - s.B, pi, n), monthlyPrincipalInterestCents: pi, ...(locked ? { rateLockedUntil: "2026-12-30T00:00:00Z" } : {}), sections, lenderCreditsCents: credits,
    cashToCloseCents: 10500000 + J });   // the down payment plus closing costs
};
const firstBank = figures(6.5, { A: 210000, B: 95000, C: 180000 });

// ---- the figures themselves
report(totals(firstBank).D === 485000 && totals(firstBank).I === 865000 && totals(firstBank).J === 1350000, "figures: D = A+B+C, I = E+F+G+H, J = D+I less credits");
report(!LoanEstimateFigures.safeParse({ ...firstBank, stated: { J: 1 } }).success && LoanEstimateFigures.safeParse({ ...firstBank, stated: { D: 485000, J: 1350000 } }).success,
  "figures: totals stated on the page must add up");
report(firstBank.apr > firstBank.noteRate, "figures: the APR, computed, is above the note rate", `${firstBank.apr}`);

// ---- the setting
const L = load("licenses.json");
const A = "example:inst_first_bank", B = "example:inst_chicago_broker", HH = "example:hh_pat_sam", PAT = "example:pat", SAM = "example:sam", APP = "example:app_1";
const profile = (id: string, host: string, types: string[]) => ({ institutionId: id, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry",
  accepts: types.map((requestType) => ({ requestType, verticals: ["mortgage"], states: ["IL"] })),
  delivery: { webhook: { url: `https://${host}/hooks`, signing: "standard-webhooks" }, fallback: { email: [`quotes@${host}`] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } });
const pk = generateKeyPairSync("ec", { namedCurve: "P-256" }), sk = generateKeyPairSync("ec", { namedCurve: "P-256" });
const sent: { url: string; body: string }[] = [], notes: { to: string; subject: string; body: string }[] = [];
const router = new ReferenceRouter({
  profiles: [profile(B, "broker.example", ["application", "competing_offer"]), profile(A, "bank.example", ["application"])] as never,
  institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { [B]: "secret-b-0123456789", [A]: "secret-a-0123456789" },
  personKeys: { "pat-key": { key: pk.publicKey, personId: PAT, householdRef: HH }, "sam-key": { key: sk.publicKey, personId: SAM, householdRef: HH } },
  now: () => clock, transport: (url, _h, body) => { sent.push({ url, body }); return 200; }, notify: (_c, to, subject, body) => notes.push({ to, subject, body }),
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
});
router.submit({ id: "example:qr-cmp", scenario: { id: "example:sc-cmp", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" }, amountCents: 42000000, termMonths: 360,
  creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 52500000 }] }, routing: { mode: "chosen", providerIds: [A] }, createdAt: clock, respondBy: "2026-11-18T15:00:00Z" } as never);
router.setShopperNotifications({ requestId: "example:qr-cmp", recipients: [{ personId: PAT, channels: [{ kind: "email", to: "pat@home.example" }] }, { personId: SAM, channels: [{ kind: "email", to: "sam@home.example" }] }] });
router.setAlertChannels(PAT, HH, [{ kind: "email", to: "pat@home.example" }] as never); router.setAlertChannels(SAM, HH, [{ kind: "email", to: "sam@home.example" }] as never);   // their household's alert channels
const app = { ...load("application.json").valid.find((c: { name: string }) => c.name === "deniedApplication").record, householdRef: HH, providerId: A,
  applicants: [{ personId: PAT, role: "primary" }, { personId: SAM, role: "coborrower" }] };
const LE = "example:doc-le-firstbank";
router.holdDocument({ id: LE, schemaVersion: "0.61.1", kind: "loan_estimate", issuedBy: A, people: [PAT, SAM], periodOrDate: "2026-11-16", receivedAt: clock, sha256: sha("e"),
  storageRef: `vault://${LE}`, sensitivity: "sensitive", contentType: "application/pdf" }, HH);
let n = 0;
const consent = (who: "pat" | "sam", over: object = {}) => signMandate({ id: `example:m-cmp-${++n}`, subject: HH, personId: who === "pat" ? PAT : SAM, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true,
  type: "data_sharing_consent", providerId: B, applicationId: APP, fields: ["application"], ssn: false, jointWith: [who === "pat" ? SAM : PAT], documents: { ids: [LE] }, ...over } as never,
  who === "pat" ? pk.privateKey : sk.privateKey, `${who}-key`);
const both = (over: object = {}) => [consent("pat", over), consent("sam", over)];
let r = 0;
const ask = (over: object = {}, offer: object = {}) => ({ id: `example:co-${++r}`, schemaVersion: "0.61.1", householdRef: HH, applicationId: APP, providerId: B, createdAt: clock, respondBy: "2026-11-19T15:00:00Z",
  offer: { documentId: LE, sha256: sha("e"), issuer: { institutionId: A, name: "First Bank", nmlsId: "0000002" }, figures: firstBank, ...offer }, ...over });

// ---- 1. the request's shape
report(CompetingOfferRequest.safeParse(ask()).success, "request: names the application, the lender asked, the Loan Estimate and its issuer");
report(!CompetingOfferRequest.safeParse(ask({}, { redacted: true })).success && CompetingOfferRequest.safeParse(ask({}, { redacted: true, documentId: undefined, sha256: undefined, issuer: undefined })).success,
  "request: figures only means no document, hash or issuer");
report(!CompetingOfferRequest.safeParse(ask({ providerId: A })).success, "request: a lender isn't asked to beat its own Loan Estimate");
report(!CompetingOfferRequest.safeParse(ask({ respondBy: "2026-11-30T15:00:00Z" })).success, "request: the deadline is within seven days");

// ---- 2. sending it
const firstBankEvents = () => sent.filter((x) => x.url.startsWith("https://bank.example")).length;
const bankBefore = firstBankEvents();
report(router.requestToBeat(ask({ providerId: A }, { issuer: { name: "Other Lender" } }), both({ providerId: A })).some((x) => x.includes("doesn't take offers to beat")), "send: only to a lender that takes offers to beat");
report(router.requestToBeat(ask(), both()).some((x) => x.includes("doesn't hold the application")), "send: not anonymous: the lender must hold the application, or get it with the request");
report(router.requestToBeat(ask(), [consent("pat")], app).some((x) => x.includes("consent")), "send: a joint application needs both applicants' consents");
report(router.requestToBeat(ask(), both({ documents: { ids: ["example:doc-other"] } }), app).some((x) => x.includes("doesn't name the Loan Estimate")), "send: the consents name the Loan Estimate");
report(router.requestToBeat(ask(), both({ humanPresent: false }), app).some((x) => x.includes("present")), "send: with the shopper present");
report(router.requestToBeat(ask({}, { sha256: sha("f") }), both(), app).some((x) => x.includes("hash")), "send: the hash must be the Loan Estimate's");
report(router.requestToBeat(ask(), both({ documents: { ids: [LE, "example:doc-not-held"] } }), app).some((x) => x.includes("doc-not-held")) && router.getApplication(B, APP) === undefined
  && !router.events.some((e) => e.type === "application.delivered" && e.subject.providerId === B),
  "send: a document the consents name but the household doesn't hold stops it before anything, the application included, is shared");
const s0 = sent.length, n0 = notes.length, first = ask();
const out = router.requestToBeat(first, both(), app);
report(out.length === 0, "send: with both consents, the application and the Loan Estimate go to the broker together", out.join("; "));
const evs = sent.slice(s0).filter((x) => x.url.startsWith("https://broker.example")).map((x) => JSON.parse(x.body));
const ev = evs.find((e) => e.type === "competing_offer.requested");
report(evs.some((e) => e.type === "application.delivered") && evs.some((e) => e.type === "documents.shared"), "send: the broker receives the application and the document grant", evs.map((e) => e.type).join(", "));
report(ev?.data.provenance === "matches_issuer" && ev.data.issuer.name === "First Bank" && ev.data.sha256 === sha("e") && ev.data.figures.noteRate === 6.5 && ev.data.respondBy,
  "send: the broker sees the whole offer, with its hash, checkable against First Bank");
report(firstBankEvents() === bankBefore, "send: First Bank isn't told");
const told = notes.slice(n0);
report(told.some((x) => x.to === "pat@home.example" && x.subject.includes("now has your Loan Estimate from First Bank")) && told.some((x) => x.to === "sam@home.example"),
  "send: Pat and Sam are told who now has their Loan Estimate", told.map((x) => x.subject).join(" | "));
report(router.loanEstimateShares(HH).length === 1 && router.loanEstimateShares(HH)[0].providerId === B, "send: and it's in their record of who has seen it");

// ---- 3. figures only
const red = ask({}, { redacted: true, documentId: undefined, sha256: undefined, issuer: undefined });
const s1 = sent.length;
report(router.requestToBeat(red, both({ documents: undefined })).length === 0, "figures only: the shopper can withhold First Bank's name and the document");
const rev = sent.slice(s1).map((x) => JSON.parse(x.body)).find((e) => e.type === "competing_offer.requested");
report(rev?.data.provenance === "figures_only" && rev.data.redacted && !rev.data.issuer && !rev.data.fetch && rev.data.note.includes("can't be checked"), "figures only: the broker is told they can't be checked");

// ---- 4. the answer
const base = load("quote.json").valid.find((c: { name: string }) => c.name === "providerQuoteWithLoanEstimate").record;
const brokerFigures = figures(6.25, { A: 150000, B: 95000, C: 180000 }, 50000);
const quote = (f: LoanEstimateFiguresT, leHash = sha("b"), over: object = {}) => ({ ...base, id: `example:q-broker-${f.noteRate}`, applicationId: APP,
  // the quote's own figures
  detail: { ...base.detail, noteRate: f.noteRate, apr: f.apr, buydown: undefined, totalLoanCostsCents: f.sections.A + f.sections.B + f.sections.C, cashToCloseCents: f.cashToCloseCents },
  paymentSchedule: undefined, headline: { ...base.headline, value: f.apr },
  disclosures: base.disclosures.map((d: { documentId?: string }) => d.documentId === base.loanEstimate.documentId ? { ...d, contentHash: leHash } : d), ...over });
const answer = (over: object = {}) => ({ requestId: first.id, providerId: B, outcome: "loan_estimate", quote: quote(brokerFigures), figures: brokerFigures, respondedAt: clock, ...over });
const wrongLender = router.respondToBeat(answer({ providerId: A }));
report(wrongLender.some((x) => x.includes("only the lender asked")), "answer: only from the lender asked", wrongLender.join("; "));
report(router.respondToBeat(answer({ figures: { ...brokerFigures, noteRate: 5.99 } })).some((x) => x.includes("rate and APR")), "answer: the figures are the quote's");
report(router.respondToBeat(answer({ quote: quote(brokerFigures, sha("e")) })).some((x) => x.includes("answers with its own")), "answer: the broker can't send back First Bank's Loan Estimate as its own");
report(router.respondToBeat(answer({ quote: quote(brokerFigures, sha("b"), { applicationId: "example:app_other" }) })).some((x) => x.includes("shopper's application")), "answer: the quote is on the shopper's application");
report(router.respondToBeat(answer({ outcome: "decline" })).length > 0, "answer: a decline says why, and carries no quote");
const n1 = notes.length;
const ans = router.respondToBeat(answer());
report(ans.length === 0, "answer: the broker answers with its own Loan Estimate", ans.join("; "));
report(notes.slice(n1).some((x) => x.to === "pat@home.example" && x.body.includes("6.25%")), "answer: Pat and Sam are told, with the rate and APR");
report(router.respondToBeat(answer()).includes("already answered"), "answer: once");

// ---- 5. side by side
const cmp = router.competingComparison(first.id)!;
const line = (k: string) => cmp.comparison!.lines.find((l) => l.key === k)!;
report(cmp.comparison!.comparable && line("noteRate").better === "answer" && line("A").delta === -60000 && line("lenderCredits").better === "answer" && line("J").delta === -110000,
  "compare: section by section: the broker's rate, origination and credits are better; total closing costs $1,100 lower", JSON.stringify(cmp.comparison!.lines.map((l) => [l.key, l.delta])));
report(!line("F").lenderControlled && line("A").lenderControlled, "compare: taxes, prepaids and escrow are marked as mostly not the lender's doing");
report(cmp.comparison!.summary.includes("beats"), "compare: the summary says it beats the offer on what the lender controls", cmp.comparison!.summary);
const smaller = compareLoanEstimates(firstBank, { ...brokerFigures, loanAmountCents: 40000000 });
report(!smaller.comparable && smaller.differences[0].includes("loan amounts differ") && smaller.summary.includes("don't compare"), "compare: a smaller loan isn't a better offer: the loans must match");
const unlocked = compareLoanEstimates(firstBank, figures(6.25, { A: 150000, B: 95000, C: 180000 }, 50000, false));
report(unlocked.differences.some((d) => d.includes("locked")), "compare: a locked rate against a floating one is flagged");
const mixed = compareLoanEstimates(firstBank, figures(6.125, { A: 420000, B: 95000, C: 180000 }));
report(mixed.summary.startsWith("Mixed"), "compare: a lower rate bought with points is called mixed, not better");
const arm = compareLoanEstimates(firstBank, { ...figures(6.0, { A: 150000, B: 95000, C: 180000 }), product: "5/1 Adjustable Rate" });
report(!arm.comparable && arm.differences.some((d) => d.includes("adjustable")), "compare: a 5/1 ARM against a 30-year fixed isn't like for like", arm.differences.join("; "));
const higherApr = compareLoanEstimates(firstBank, { ...firstBank, noteRate: 6.25, apr: 6.9 });
report(!higherApr.summary.includes("beats"), "compare: a lower rate with a higher APR doesn't 'beat' the offer", higherApr.summary);
report(competingResponseIssues(first as never, { ...answer(), respondedAt: "2026-11-25T00:00:00Z" } as never).some((x) => x.includes("deadline")), "answer: one sent after the deadline is flagged");
report(!CompetingOfferResponse.safeParse({ ...answer(), quote: quote(brokerFigures, sha("b"), { detail: { ...quote(brokerFigures).detail, totalLoanCostsCents: 990000 } }) }).success,
  "answer: its figures must be its own quote's (loan costs and cash to close)");

// ---- 5b. 1.0.0: an anonymous first step (figures only, no application), the quote ask, and a neutral comparison
{
  const fig = { redacted: true, documentId: undefined, sha256: undefined, issuer: undefined };
  const anon = (over: object = {}, offer: object = fig) => ask({ applicationId: undefined, scenarioRef: "example:scn-pat-1", ...over }, offer);
  report(CompetingOfferRequest.safeParse(anon()).success, "anonymous: a first step names the scenario and shares figures only");
  report(CompetingOfferRequest.safeParse(anon({ scenarioRef: undefined, requestId: "example:qr-pat-1" })).success, "anonymous: or names the quote request");
  report(!CompetingOfferRequest.safeParse(anon({ scenarioRef: undefined })).success, "anonymous: it names a scenario or quote request");
  report(!CompetingOfferRequest.safeParse(anon({}, {})).success, "anonymous: a whole Loan Estimate isn't anonymous: figures only");
  report(!CompetingOfferRequest.safeParse(ask({ scenarioRef: "example:scn-pat-1" })).success, "identified: names the application only, not a scenario too");
  report(CompetingOfferRequest.safeParse(ask({ ask: "quote" })).success && !CompetingOfferRequest.safeParse(ask({ ask: "compare" })).success, "ask: quote is an ask, alongside beat and match_or_beat");
  const anonConsents = both({ applicationId: undefined, documents: undefined, fields: ["income"] });
  const req = anon({ ask: "quote" });
  const before = sent.length, nb = notes.length;
  const res = router.requestToBeat(req, anonConsents);
  report(res.length === 0, "anonymous: the router sends a first step under consents that name the lender and no application", res.join("; "));
  const ev = sent.slice(before).map((x) => JSON.parse(x.body)).find((e) => e.type === "competing_offer.requested");
  report(!!ev && ev.data.anonymous === true && ev.data.scenarioRef === "example:scn-pat-1" && !ev.data.fetchApplication && !ev.data.issuer && !ev.subject.applicationId,
    "anonymous: the lender gets the figures and the scenario, no application, document or issuer", JSON.stringify(ev?.data ?? {}).slice(0, 300));
  report(notes.slice(nb).some((x) => x.body.includes("quote the same loan as")), "anonymous: the shopper is told they asked for a quote on the same loan");
  report(router.requestToBeat(anon(), anonConsents, app).some((x) => x.includes("shares no application")), "anonymous: an application sent with a first step is refused");
  report(router.requestToBeat(anon(), both()).some((x) => x.includes("anonymous step's consent names none")), "anonymous: a consent naming an application doesn't cover a first step");
  const leAnswer = { requestId: req.id, providerId: B, outcome: "loan_estimate", quote: quote(brokerFigures), figures: brokerFigures, respondedAt: clock };
  report(router.respondToBeat(leAnswer).some((x) => x.includes("no Loan Estimate")), "anonymous: a first step can't be answered with a Loan Estimate");
  const { loanEstimate: _le, ...noLe } = quote(brokerFigures) as Record<string, unknown>;
  const onApp = { requestId: req.id, providerId: B, outcome: "revised_quote", quote: noLe, figures: brokerFigures, respondedAt: clock };
  report(router.respondToBeat(onApp).some((x) => x.includes("can't be on one")), "anonymous: the answer's quote can't be on an application");
  report(router.respondToBeat({ ...onApp, quote: { ...noLe, applicationId: undefined } }).length > 0, "anonymous: a provider quote doesn't answer it (it follows an application)");
  const ind = load("quote.json").valid.find((c: { name: string }) => c.name === "brokerIndicativeBeforePlacing").record;
  const indQ = { ...ind, id: "example:q-broker-anon", detail: { ...ind.detail, noteRate: brokerFigures.noteRate, apr: brokerFigures.apr, totalLoanCostsCents: undefined, cashToCloseCents: undefined, buydown: undefined }, paymentSchedule: undefined,
    headline: { ...ind.headline, value: ind.headline.metric === "apr" ? brokerFigures.apr : brokerFigures.noteRate } };
  const revised = { ...onApp, quote: indQ };
  const rv = router.respondToBeat(revised);
  report(rv.length === 0, "anonymous: it's answered with a revised quote, on no application", rv.join("; "));
  const neutral = compareLoanEstimates(firstBank, brokerFigures, { judge: false });
  report(!("summary" in neutral) && neutral.lines.every((l) => !("better" in l)) && neutral.lines.some((l) => l.key === "J" && l.delta === -110000),
    "neutral: judge false gives the lines and deltas with no better and no summary");
  const judged = compareLoanEstimates(firstBank, brokerFigures);
  report("summary" in judged && judged.lines.every((l) => "better" in l), "neutral: the default still judges, as before");
}

// ---- 6. the deadline
const late = ask();
router.requestToBeat(late, both());
clock = "2026-11-19T15:00:01Z";
const n2 = notes.length;
router.tick();
report(router.competingComparison(late.id)!.status === "expired" && notes.slice(n2).some((x) => x.subject.includes("didn't answer in time")), "deadline: an unanswered request expires, and the shopper is told");
report(router.respondToBeat({ ...answer(), requestId: late.id }).some((x) => x.includes("deadline")), "deadline: and can't be answered after");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
