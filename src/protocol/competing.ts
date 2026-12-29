/**
 * Offers to beat: after one lender's Loan Estimate, the shopper asks another lender, one they choose, to beat it.
 *
 * It isn't anonymous. A Loan Estimate follows an application, and a lender can answer with a Loan Estimate of its own
 * only once it has one too (Regulation Z 1026.2(a)(3)(ii): name, income, SSN, property address, value, loan amount),
 * so the request goes to a lender that holds the shopper's application, under the same consent that shares it. By
 * default the Loan Estimate goes whole, with its hash, so the lender can check it's the issuer's; the shopper may
 * instead send the figures only, with the issuing lender's name withheld, and the lender is told it can't be checked.
 *
 * The answer is structured (a Loan Estimate, a revised quote, or a decline) by a deadline, and the two offers are lined
 * up section by section, separating what the lender controls (sections A to C, the rate and credits) from what it
 * mostly doesn't (taxes, prepaids, escrow). The issuing lender isn't told. The shopper is told who saw which Loan
 * Estimate. A lender answers with its own quote and its own Loan Estimate, never the one it was shown.
 */
import { z } from "zod";
import { Cents, IsoDateTime, RecordId, SchemaVersion, Digest, sameDigest, digestsNameAlgorithm } from "../core/primitives";
import { Quote } from "../core/quote";

const C = Cents.nonnegative();

/** A Loan Estimate's comparable figures, as on its pages 1 and 2. Sections D, I and J are computed, and checked if stated. */
export const LoanEstimateFigures = z.object({
  loanAmountCents: C,
  termMonths: z.number().int().positive(),
  product: z.string().min(1),                           // as page 1 states it, e.g. "30 Year Fixed Rate"
  loanType: z.enum(["conventional", "fha", "va", "usda", "other"]),
  purpose: z.enum(["purchase", "refinance", "construction", "home_equity"]),
  noteRate: z.number().min(0).max(30),
  apr: z.number().min(0).max(40),
  monthlyPrincipalInterestCents: C,
  rateLockedUntil: IsoDateTime.optional(),              // absent: the rate isn't locked
  /** Page 2: A origination charges, B services you cannot shop for, C services you can shop for, E taxes and government fees, F prepaids, G initial escrow, H other. */
  sections: z.object({ A: C, B: C, C: C, E: C, F: C, G: C, H: C }).strict(),
  lenderCreditsCents: C.default(0),                     // shown as a negative on the Loan Estimate; stated here as a positive amount
  pointsCents: C.optional(),                            // the part of section A that is discount points
  cashToCloseCents: z.number().int(),                   // can be negative on a refinance
  stated: z.object({ D: C.optional(), I: C.optional(), J: C.optional() }).strict().optional(),
}).superRefine((f, ctx) => {
  const t = totals(f);
  for (const k of ["D", "I", "J"] as const) {
    const s = f.stated?.[k];
    if (s != null && s !== t[k]) ctx.addIssue({ code: "custom", path: ["stated", k], message: `section ${k} is ${t[k]} cents from the sections, not ${s}` });
  }
  if (f.pointsCents != null && f.pointsCents > f.sections.A) ctx.addIssue({ code: "custom", path: ["pointsCents"], message: "points are part of section A" });
});
export type LoanEstimateFiguresT = z.infer<typeof LoanEstimateFigures>;

/** D = A + B + C (total loan costs), I = E + F + G + H (total other costs), J = D + I − lender credits (total closing costs). */
export function totals(f: { sections: Record<"A" | "B" | "C" | "E" | "F" | "G" | "H", number>; lenderCreditsCents?: number }) {
  const s = f.sections, D = s.A + s.B + s.C, I = s.E + s.F + s.G + s.H;
  return { D, I, J: D + I - (f.lenderCreditsCents ?? 0) };
}

/** Who issued the Loan Estimate being shared. Withheld when the shopper sends figures only. */
const Issuer = z.object({ institutionId: RecordId.optional(), name: z.string().min(1), nmlsId: z.string().regex(/^\d{1,12}$/).optional() }).strict();

export const CompetingOfferRequest = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  householdRef: z.string().min(1),
  /**
   * The shopper's application, which the lender holds or receives with this request: the identified step, where a
   * lender can answer with its own Loan Estimate. From 1.0.0 it may be absent for an anonymous first step, which
   * names the scenario or quote request instead and shares figures only.
   */
  applicationId: RecordId.optional(),
  /** 1.0.0: the anonymous step's scenario, as an application's scenarioRef names it. */
  scenarioRef: z.string().min(1).optional(),
  /** 1.0.0: the anonymous step's quote request, when the shopper sent one. */
  requestId: RecordId.optional(),
  providerId: RecordId,                                 // the lender asked: one the shopper chose
  /** beat, match_or_beat, or (1.0.0) quote: the lender quotes the same loan, with no ask to beat it. */
  ask: z.enum(["beat", "match_or_beat", "quote"]).default("beat"),
  offer: z.object({
    /** Figures only: no document, and the issuing lender withheld. The lender is told it can't check them. */
    redacted: z.boolean().default(false),
    documentId: RecordId.optional(),                    // the Loan Estimate the holder keeps for the household
    sha256: Digest.optional(),                          // the Loan Estimate's digest; the name is historical, the value names its algorithm
    issuer: Issuer.optional(),
    quoteId: RecordId.optional(),                       // the issuing lender's quote, when the Loan Estimate came with one
    figures: LoanEstimateFigures,
  }).strict(),
  createdAt: IsoDateTime,
  respondBy: IsoDateTime,
}).superRefine((r, ctx) => {
  digestsNameAlgorithm(r, ["offer.sha256"], ctx);   // 0.61.0: a digest names its algorithm
  const o = r.offer, issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (o.redacted && (o.documentId || o.sha256 || o.issuer || o.quoteId)) issue(["offer"], "figures only: no document, hash, issuer or quote");
  if (!o.redacted && (!o.documentId || !o.sha256 || !o.issuer)) issue(["offer"], "a whole Loan Estimate names its document, hash and issuer");
  if (o.issuer?.institutionId && o.issuer.institutionId === r.providerId) issue(["providerId"], "ask another lender: this is the lender's own Loan Estimate");
  // 1.0.0: an identified step names the application; an anonymous one names the scenario or quote request, and shares figures only
  const anonymous = !r.applicationId;
  if (anonymous && !r.scenarioRef && !r.requestId) issue(["applicationId"], "name the application, or for an anonymous step the scenario (scenarioRef) or quote request (requestId)");
  if (!anonymous && (r.scenarioRef || r.requestId)) issue(["applicationId"], "an identified step names the application only, not a scenario or quote request");
  if (anonymous && !o.redacted) issue(["offer", "redacted"], "an anonymous step shares figures only (redacted): a whole Loan Estimate identifies the shopper");
  const hours = (Date.parse(r.respondBy) - Date.parse(r.createdAt)) / 3.6e6;
  if (!(hours >= 1 && hours <= 7 * 24)) issue(["respondBy"], "the deadline is between an hour and seven days away");
});
export type CompetingOfferRequest = z.infer<typeof CompetingOfferRequest>;
export type CompetingOfferRequestT = z.infer<typeof CompetingOfferRequest>;

export const DECLINE_REASONS = ["cannot_beat", "not_eligible", "needs_more_information", "capacity", "other"] as const;

export const CompetingOfferResponse = z.object({
  requestId: RecordId,
  providerId: RecordId,
  outcome: z.enum(["loan_estimate", "revised_quote", "decline"]),
  /** The lender's own quote on the shopper's application: a provider quote, with its own Loan Estimate for outcome loan_estimate. */
  quote: Quote.optional(),
  figures: LoanEstimateFigures.optional(),              // the quote's figures, for the side-by-side
  declineReason: z.enum(DECLINE_REASONS).optional(),
  note: z.string().max(500).optional(),
  respondedAt: IsoDateTime,
}).superRefine((r, ctx) => {
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (r.outcome === "decline") {
    if (!r.declineReason) issue(["declineReason"], "a decline says why");
    if (r.quote || r.figures) issue(["quote"], "a decline carries no quote");
    return;
  }
  if (!r.quote || !r.figures) { issue(["quote"], "an answer carries the lender's quote and its figures"); return; }
  // 1.0.0: an indicative quote answers an anonymous first step (no application yet); competingResponseIssues says which a request takes
  if (r.quote.kind === "estimate") issue(["quote", "kind"], "an answer is the lender's own quote: a provider quote, or an indicative one for an anonymous step");
  if (r.outcome === "loan_estimate" && r.quote.kind !== "provider_quote") issue(["quote", "kind"], "a Loan Estimate answer is a provider quote");
  if (r.outcome === "loan_estimate" && !r.quote.loanEstimate) issue(["quote", "loanEstimate"], "a Loan Estimate answer carries the lender's Loan Estimate");
  const d = r.quote.detail;
  if (d.family !== "financing") issue(["quote", "detail"], "a financing quote");
  else {
    if (Math.abs(d.noteRate - r.figures.noteRate) > 1e-9 || d.apr == null || Math.abs(d.apr - r.figures.apr) > 1e-9) issue(["figures"], "the figures are the quote's: its rate and APR");
    if (d.totalLoanCostsCents != null && d.totalLoanCostsCents !== totals(r.figures).D) issue(["figures", "sections"], `the figures' loan costs (D) are the quote's: ${d.totalLoanCostsCents} cents, not ${totals(r.figures).D}`);
    if (d.cashToCloseCents != null && d.cashToCloseCents !== r.figures.cashToCloseCents) issue(["figures", "cashToCloseCents"], `the figures' cash to close is the quote's: ${d.cashToCloseCents} cents, not ${r.figures.cashToCloseCents}`);
  }
});
export type CompetingOfferResponse = z.infer<typeof CompetingOfferResponse>;
export type CompetingOfferResponseT = z.infer<typeof CompetingOfferResponse>;

/** Problems with an answer to a request ([] when it's fine): from the lender asked, on the shopper's application, its own quote. */
export function competingResponseIssues(req: CompetingOfferRequestT, res: CompetingOfferResponseT, leHashes: { shared?: string; answer?: string } = {}): string[] {
  const out: string[] = [];
  if (res.requestId !== req.id) out.push("the answer is to a different request");
  if (res.providerId !== req.providerId) out.push("only the lender asked can answer");
  if (Date.parse(res.respondedAt) > Date.parse(req.respondBy)) out.push(`the answer came after the deadline (${req.respondBy})`);
  if (res.quote) {
    if (res.quote.provider.institutionId !== req.providerId) out.push("the quote must be the answering lender's own");
    if (req.applicationId && res.quote.applicationId !== req.applicationId) out.push("the quote must be on the shopper's application");
    if (!req.applicationId && res.quote.applicationId) out.push("an anonymous step has no application: the quote can't be on one");
    if (req.applicationId && res.quote.kind !== "provider_quote") out.push("an identified step is answered with a provider quote on the application");
    if (!req.applicationId && res.quote.kind !== "indicative") out.push("an anonymous step is answered with an indicative quote: a provider quote follows an application");
    if (leHashes.shared && leHashes.answer && sameDigest(leHashes.shared, leHashes.answer)) out.push("the answer's Loan Estimate is the one it was shown: a lender answers with its own");
  }
  // 1.0.0: a Loan Estimate needs an application, so an anonymous step is answered with a revised quote or a decline
  if (!req.applicationId && res.outcome === "loan_estimate") out.push("an anonymous step has no application, so no Loan Estimate: answer with a revised quote (figures) or decline");
  return out;
}

/** Fixed or adjustable, as a Loan Estimate's product line states it ("30 Year Fixed Rate", "5/1 Adjustable Rate", "7/6 ARM"); undefined when it doesn't say. */
function rateKind(product: string): "fixed" | "adjustable" | undefined {
  if (/\barm\b|adjustable|\b\d+\s*\/\s*\d+\b/i.test(product)) return "adjustable";
  return /fixed/i.test(product) ? "fixed" : undefined;
}

type Line = { key: string; label: string; offered: number; answer: number; delta: number; better: "answer" | "offered" | "same"; lenderControlled: boolean };
/** The two offers side by side, each line saying which is better, with a summary. */
export type Comparison = { comparable: boolean; differences: string[]; lines: Line[]; summary: string };
/** 1.0.0: the same with no judgment (`judge: false`): no `better` on a line and no summary, for a neutral tool. */
export type NeutralComparison = { comparable: boolean; differences: string[]; lines: Omit<Line, "better">[] };

/**
 * The two offers side by side. Lower is better except lender credits. Lines the lender controls are marked, since
 * taxes, prepaid interest and escrow (E, F, G) mostly depend on the closing date and the property, not the lender.
 * `comparable` is false, with reasons, when the loans themselves differ: a cheaper smaller loan isn't a better offer.
 */
export function compareLoanEstimates(offered: LoanEstimateFiguresT, answer: LoanEstimateFiguresT): Comparison;
export function compareLoanEstimates(offered: LoanEstimateFiguresT, answer: LoanEstimateFiguresT, opts: { judge: false }): NeutralComparison;
export function compareLoanEstimates(offered: LoanEstimateFiguresT, answer: LoanEstimateFiguresT, opts?: { judge?: boolean }): Comparison | NeutralComparison;
export function compareLoanEstimates(offered: LoanEstimateFiguresT, answer: LoanEstimateFiguresT, opts: { judge?: boolean } = {}): Comparison | NeutralComparison {
  const differences: string[] = [];
  if (offered.loanAmountCents !== answer.loanAmountCents) differences.push(`the loan amounts differ (${offered.loanAmountCents} and ${answer.loanAmountCents} cents)`);
  if (offered.termMonths !== answer.termMonths) differences.push(`the terms differ (${offered.termMonths} and ${answer.termMonths} months)`);
  if (offered.loanType !== answer.loanType) differences.push(`the loan types differ (${offered.loanType} and ${answer.loanType})`);
  if (offered.purpose !== answer.purpose) differences.push("the purposes differ");
  const ro = rateKind(offered.product), ra = rateKind(answer.product);
  if (ro && ra && ro !== ra) differences.push(`one is ${ro}-rate and the other ${ra}-rate (${offered.product} and ${answer.product})`);
  if (!!offered.rateLockedUntil !== !!answer.rateLockedUntil) differences.push(offered.rateLockedUntil ? "the offer shared is locked; the answer isn't" : "the answer is locked; the offer shared isn't");
  const to = totals(offered), ta = totals(answer);
  const rows: [string, string, number, number, boolean, boolean?][] = [
    ["noteRate", "Interest rate", offered.noteRate, answer.noteRate, true],
    ["apr", "APR", offered.apr, answer.apr, true],
    ["monthlyPrincipalInterest", "Monthly principal and interest", offered.monthlyPrincipalInterestCents, answer.monthlyPrincipalInterestCents, true],
    ["A", "A. Origination charges", offered.sections.A, answer.sections.A, true],
    ["B", "B. Services you cannot shop for", offered.sections.B, answer.sections.B, true],
    ["C", "C. Services you can shop for", offered.sections.C, answer.sections.C, true],
    ["D", "D. Total loan costs", to.D, ta.D, true],
    ["E", "E. Taxes and other government fees", offered.sections.E, answer.sections.E, false],
    ["F", "F. Prepaids", offered.sections.F, answer.sections.F, false],
    ["G", "G. Initial escrow payment at closing", offered.sections.G, answer.sections.G, false],
    ["H", "H. Other", offered.sections.H, answer.sections.H, false],
    ["I", "I. Total other costs", to.I, ta.I, false],
    ["lenderCredits", "Lender credits", offered.lenderCreditsCents, answer.lenderCreditsCents, true, true],
    ["J", "J. Total closing costs", to.J, ta.J, true],
    ["cashToClose", "Cash to close", offered.cashToCloseCents, answer.cashToCloseCents, false],
  ];
  const lines: Line[] = rows.map(([key, label, o, a, lenderControlled, higherIsBetter]) => {
    const delta = Math.round((a - o) * 1e6) / 1e6;
    const better = delta === 0 ? "same" : (delta < 0) !== !!higherIsBetter ? "answer" : "offered";
    return { key, label, offered: o, answer: a, delta, better, lenderControlled };
  });
  // what the lender controls: its rate, its loan costs, its credits, and the APR, which folds its charges into one rate
  const lc = lines.filter((l) => ["noteRate", "apr", "D", "lenderCredits"].includes(l.key));
  const summary = differences.length ? "The loans differ, so the figures don't compare like for like." :
    lc.every((l) => l.better !== "offered") && lc.some((l) => l.better === "answer") ? "The answer beats the offer shared on what the lender controls." :
    lc.every((l) => l.better === "same") ? "The answer matches the offer shared on what the lender controls." :
    "Mixed: better on some lines, worse on others. A lower rate with higher costs can still cost more over a short horizon.";
  if (opts.judge === false) return { comparable: differences.length === 0, differences, lines: lines.map(({ better: _b, ...l }) => l) };
  return { comparable: differences.length === 0, differences, lines, summary };
}
