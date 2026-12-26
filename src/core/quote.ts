/**
 * One Quote envelope for every family. Publishers produce estimates; only providers
 * (lenders, carriers, banks, issuers) produce quotes and commitments.
 * Instruments have no quotes: prices are Observations.
 */
import { writtenFor, SINCE_0_50, SINCE_0_59, SINCE_0_98, SINCE_0_104, SINCE_0_105, referenceShapeIssues, ordered } from "./primitives";
import { z } from "zod";
import { Cents, Currency, Disclosure, Fee, Headline, Hostname, IsoDateTime, LanguageTag, PaymentPeriod, SchemaVersion, RecordId, TermKey, PriceAdjustment, duplicateKeys, PlainText } from "./primitives";
import { RateLimits } from "./referenceIndex";
import { EndorsementEntry, PolicyTerm, QuotedDeductible, QuotedValuation, Mortgagees, FinancialStrengthRatings, deductibleCents, repeatedPerils } from "./propertyInsurance";

export const Lock = z.object({
  kind: z.literal("lock"),
  status: z.enum(["floating", "locked", "extended", "float_down", "expired", "cancelled", "closed"]),
  lockedAt: IsoDateTime.optional(),
  lockDays: z.number().int().positive().optional(),
  expiresAt: IsoDateTime.optional(),
  extensions: z.array(z.object({ days: z.number().int(), costPct: z.number(), at: IsoDateTime })).default([]),
  floatDownExercisedAt: IsoDateTime.optional(),
}).refine((l) => l.status === "floating" || (l.lockedAt && l.lockDays && l.expiresAt), {
  message: "a lock that isn't floating needs lockedAt, lockDays, and expiresAt",
});

export const Bind = z.object({
  kind: z.literal("bind"),
  status: z.enum(["quoted", "bound", "declined", "expired"]),
  boundAt: IsoDateTime.optional(),
  effectiveAt: IsoDateTime.optional(),
  policyNumber: z.string().optional(),
});

export const RateGuarantee = z.object({
  kind: z.literal("rate_guarantee"),
  rate: z.number(),
  guaranteedUntil: IsoDateTime,              // e.g. while annuity premium or CD funds transfer
});

export const Commitment = z.discriminatedUnion("kind", [Lock, Bind, RateGuarantee]);

/**
 * An upfront guarantee or insurance fee added to the loan. kind: FHA's upfront mortgage insurance premium, the VA
 * funding fee, USDA's upfront guarantee fee, or SBA's upfront guaranty fee (0.101.0). amountCents is the whole fee; financedCents the part added to the
 * loan (omitted: all of it), the rest paid in cash at closing.
 */
export const FinancedFee = z.object({
  kind: z.enum(["fha_ufmip", "va_funding_fee", "usda_guarantee_fee", "sba_guaranty_fee"]),
  /** The fee as a percent of the base loan amount (1.75 = 1.75%). */
  pct: z.number().min(0).max(100).optional(),
  amountCents: Cents.nonnegative(),
  financedCents: Cents.nonnegative().optional(),
});

/**
 * An ARM quote's terms. The caps reuse a product's RateLimits: initial and periodic adjustment caps, and the lifetime
 * cap as a ceiling (relative_to_initial for "5 over the start rate"). A 5/1 ARM with 2/2/5 caps is firstResetMonths
 * 60, resetMonths 12, initial up 2, periodic up 2, ceiling relative_to_initial 5.
 */
export const QuoteArm = z.object({
  /** The reference index, by its stable id (a ReferenceIndex id, e.g. "sofr_30d_avg"). */
  indexId: z.string().regex(/^[a-z0-9_]+$/),
  /** The note's own words for the index. */
  indexAsWritten: z.string().optional(),
  /** The index value the quote used, percent. */
  indexValue: z.number().optional(),
  /** Added to the index at each reset, percentage points. */
  margin: z.number().min(0),
  /** Months at the start rate before the first reset. */
  firstResetMonths: z.number().int().positive(),
  /** Months between resets after the first. */
  resetMonths: z.number().int().positive(),
  limits: RateLimits,
  /** The rate the borrower's payment is qualified at, percent. */
  qualifyingRate: z.number(),
});

/**
 * When mortgage insurance ends. hpa: borrower-paid private MI under the Homeowners Protection Act: cancelled on the
 * borrower's request when the balance is first scheduled to reach requestAtLtv (80) percent of the original value,
 * ended automatically at automaticAtLtv (78), and in any case after the midpoint of the amortization period (12 USC
 * 4901(2), (7), (18) and 4902(a)-(c)); the months are payments on the initial schedule. fixed_years: a premium charged
 * for a set number of years (FHA's annual MIP is 11 years at an LTV of 90% or less). life_of_loan: for the whole term.
 */
export const MiTermination = z.discriminatedUnion("rule", [
  z.object({
    rule: z.literal("hpa"),
    requestAtLtv: z.number().positive().max(100),
    automaticAtLtv: z.number().positive().max(100),
    /** The original value the LTVs are measured against, in cents: for a purchase, the lesser of price and appraised value. */
    originalValueCents: Cents.positive().optional(),
    requestMonth: z.number().int().positive().optional(),
    automaticMonth: z.number().int().positive().optional(),
    midpointMonth: z.number().int().positive().optional(),
  }),
  z.object({ rule: z.literal("fixed_years"), years: z.number().int().positive() }),
  z.object({ rule: z.literal("life_of_loan") }),
]);

/** Mortgage insurance on a quote. program: private MI, FHA's annual MIP, or USDA's annual fee (VA loans carry none). */
export const MortgageInsurance = z.object({
  program: z.enum(["private", "fha_annual_mip", "usda_annual_fee"]),
  paidBy: z.enum(["borrower", "lender"]),
  /** monthly, single (one upfront premium) or split (part upfront, part monthly); FHA's and USDA's annual premiums are monthly. */
  premium: z.enum(["monthly", "single", "split"]),
  /** The annual premium as a percent of the balance (0.55 = 0.55%). */
  annualRatePct: z.number().min(0).max(100).optional(),
  /** The upfront premium of a single or split premium, as a percent of the loan amount. */
  upfrontRatePct: z.number().min(0).max(100).optional(),
  monthlyCents: Cents.nonnegative().optional(),
  /** Private MI's coverage: the share of the loan the insurer covers, percent (0.101.0). */
  coveragePct: z.number().min(0).max(100).optional(),
  /** The mortgage insurer, by name (0.101.0). */
  insurer: PlainText(120, 1).optional(),
  /** When it ends. Required when the borrower pays; lender-paid MI is in the rate and has no premium to end. */
  termination: MiTermination.optional(),
});

/** A lien that stays behind a refinanced first: its position, balance, and whether its holder has resubordinated. */
export const SubordinateLien = z.object({
  lienPosition: z.number().int().min(2),
  kind: z.enum(["heloc", "closed_end", "pace", "other"]).optional(),
  balanceCents: Cents.nonnegative(),
  /** A line's credit limit, in cents. */
  creditLimitCents: Cents.nonnegative().optional(),
  /** Whether the holder has agreed to stay behind the new loan. */
  resubordinated: z.boolean(),
});

export const FinancingQuoteDetail = z.object({
  family: z.literal("financing"),
  loanOfficerNmls: z.string().optional(),
  rateSheetRef: z.string().optional(),
  noteRate: z.number(),
  discountPoints: z.number().default(0),
  /** Lender credit in points, like discountPoints: percent of the loan amount (0.5 = 0.5%), not cents (engine/options.ts nets the two). */
  lenderCredit: z.number().default(0),
  /**
   * The lock period the price assumes, in days (0.101.0). Not a lock: an indicative quote never holds one, and a lock
   * is its commitment. Prices differ by lock period, so a quote says which it priced.
   */
  pricedLockDays: z.number().int().positive().max(400).optional(),
  /** Seller credits toward the borrower's costs, in cents (0.101.0). */
  sellerCreditCents: Cents.nonnegative().optional(),
  /**
   * An SBA loan's priced figures (0.101.0); the program, guaranty share and fee schedule are on the product. 504: the
   * first lien here is the third-party lender's, and the debenture and the borrower's contribution complete the project.
   */
  sba: z.strictObject({
    guaranteedCents: Cents.nonnegative().optional(),
    sba504: z.strictObject({ thirdPartyLoanCents: Cents.positive(), debentureCents: Cents.positive(), borrowerContributionCents: Cents.nonnegative(),
      debentureRate: z.number().min(0).max(100).optional(), debentureTermMonths: z.number().int().positive().optional() }).optional(),
  }).optional(),
  /**
   * The price adjustments behind this price, as far as the provider chooses to show them (0.100.0, experimental): each
   * one's points or rate, in the borrower's direction like discountPoints, and which a waiver took off. They explain a
   * price; noteRate and discountPoints are still the quote.
   */
  priceAdjustments: z.array(PriceAdjustment).optional().superRefine((list, ctx) => {
    for (const k of duplicateKeys(list)) ctx.addIssue({ code: "custom", message: `duplicate key ${k}` });
    const keys = new Set((list ?? []).map((a) => a.key));
    (list ?? []).forEach((a, i) => {
      if (a.waivedBy && !keys.has(a.waivedBy)) ctx.addIssue({ code: "custom", path: [i, "waivedBy"], message: `waived by ${a.waivedBy}, which isn't in the list` });
    });
  }),
  apr: z.number().optional(),                // required on provider quotes (validator)
  aprMethod: z.literal("reg_z_actuarial").optional(),
  /**
   * A temporary buydown. noteRate stays the permanent rate (and the rate the borrower qualifies at); steps say the
   * reduced rate for each stretch of months. Standard schedules imply their steps; custom ones state them.
   * Buydown quotes carry a payment schedule that matches the steps, and the subsidy funds the payment differences.
   */
  buydown: z.object({
    schedule: z.enum(["3-2-1", "2-1", "1-1", "1-0", "custom"]),
    steps: z.array(z.object({ fromMonth: z.number().int().min(1), toMonth: z.number().int().min(1), rate: z.number() })).optional(),
    fundedBy: z.enum(["seller", "builder", "lender", "borrower"]),
    subsidyCents: Cents,
  }).optional(),
  interestOnlyMonths: z.number().int().optional(),
  totalLoanCostsCents: Cents.optional(),
  cashToCloseCents: Cents.optional(),
  /** The loan term in months (Loan Estimate "Loan Term"). */
  termMonths: z.number().int().positive().optional(),
  /** The loan amount before any financed upfront fee, in cents: what LTV and the fee itself are figured on. */
  baseLoanAmountCents: Cents.positive().optional(),
  /** An upfront guarantee or insurance fee added to the loan: FHA's upfront MIP, the VA funding fee or USDA's guarantee fee. */
  financedFee: FinancedFee.optional(),
  /** The note amount, in cents (Loan Estimate "Loan Amount"): baseLoanAmountCents plus the financed part of financedFee. */
  loanAmountCents: Cents.positive().optional(),
  /** An adjustable rate's terms: index, margin, caps, reset period and the qualifying rate. Absent on a fixed rate. */
  arm: QuoteArm.optional(),
  /** Mortgage insurance: program, who pays, the premium, and when it ends, as data. */
  mortgageInsurance: MortgageInsurance.optional(),
  /** Loan-to-value, percent: the base loan amount over the property's value (FHA leaves the financed upfront MIP out). */
  ltv: z.number().min(0).max(200).optional(),
  /** Combined loan-to-value, percent: this loan plus the subordinate liens that stay, over the value. */
  cltv: z.number().min(0).max(200).optional(),
  /** Front-end (housing) debt-to-income ratio, percent: the housing payment over monthly income. */
  housingDti: z.number().min(0).max(100).optional(),
  /** Back-end debt-to-income ratio, percent: the housing payment plus other monthly debts over monthly income. */
  dti: z.number().min(0).max(100).optional(),
  /**
   * How a mortgage broker on the quote is paid: by the borrower or by the creditor. One or the other, never both:
   * Regulation Z, 12 CFR 1026.36(d)(2)(i), bars anyone else from paying an originator the consumer pays directly.
   */
  brokerCompensation: z.object({
    type: z.enum(["borrower_paid", "lender_paid"]),
    amountCents: Cents.nonnegative().optional(),
    /** Percent of the loan amount (1 = 1%). */
    pct: z.number().min(0).max(100).optional(),
  }).optional(),
  /** On a refinance: the liens behind this one that stay in place, each by position, with its balance and whether its holder has resubordinated. */
  subordinateLiens: z.array(SubordinateLien).min(1).optional(),
  /**
   * 0.90.0: this loan's ability-to-repay status as priced. A product states the status it's designed for; a loan's own
   * depends on its pricing (APR against the average prime offer rate, APOR) and its points and fees, which only a quote
   * knows. aporPct is the APOR for a comparable transaction when the rate was set.
   */
  atrQm: z.strictObject({
    status: z.enum(["qm_safe_harbor", "qm_rebuttable", "non_qm", "exempt"]),
    lienPosition: z.enum(["first", "second"]).optional(),
    aporPct: z.number().min(0).max(100).optional(),
    pointsAndFeesCents: Cents.nonnegative().optional(),
  }).optional(),
});

/** Months of a fully amortizing schedule, at the note rate, until the balance first reaches `targetCents`. */
function scheduledMonthAtOrBelow(loanCents: number, ratePct: number, termMonths: number, targetCents: number): number {
  const r = ratePct / 100 / 12;
  const pmt = r === 0 ? loanCents / termMonths : (loanCents * r) / (1 - (1 + r) ** -termMonths);
  for (let m = 1; m <= termMonths; m++) {
    const bal = r === 0 ? loanCents - pmt * m : loanCents * (1 + r) ** m - pmt * (((1 + r) ** m - 1) / r);
    if (bal <= targetCents + 1e-6) return m;
  }
  return termMonths;
}

/**
 * The Homeowners Protection Act dates for a fixed-rate loan on its initial amortization schedule (12 USC 4901(2), (7)
 * and (18); 4902(a)-(c)): the payment after which the balance is first scheduled to reach `requestAtLtv` percent of the
 * original value (cancellation on request), `automaticAtLtv` percent (automatic termination), and the midpoint of the
 * amortization period. Months count payments from the first.
 */
export function hpaMonths(loanAmountCents: number, noteRate: number, termMonths: number, originalValueCents: number, requestAtLtv = 80, automaticAtLtv = 78) {
  return {
    requestMonth: scheduledMonthAtOrBelow(loanAmountCents, noteRate, termMonths, originalValueCents * requestAtLtv / 100),
    automaticMonth: scheduledMonthAtOrBelow(loanAmountCents, noteRate, termMonths, originalValueCents * automaticAtLtv / 100),
    midpointMonth: Math.ceil(termMonths / 2),
  };
}

type FinDetail = z.infer<typeof FinancingQuoteDetail>;

/** Problems with a financing quote's mortgage terms: amounts, ARM caps, mortgage insurance, ratios and liens. [] when consistent. */
export function mortgageTermIssues(d: FinDetail, providerRole?: string): { path: (string | number)[]; message: string }[] {
  const out: { path: (string | number)[]; message: string }[] = [];
  const add = (path: (string | number)[], message: string) => out.push({ path: ["detail", ...path], message });
  // amounts: the note amount is the base loan plus the financed part of the upfront fee
  const f = d.financedFee, financed = f ? f.financedCents ?? f.amountCents : 0;
  if (f) {
    if (d.baseLoanAmountCents == null) add(["baseLoanAmountCents"], "a financed fee is figured on the base loan amount: state baseLoanAmountCents");
    if (f.financedCents != null && f.financedCents > f.amountCents) add(["financedFee", "financedCents"], "no more of the fee is financed than the fee itself");
    if (f.pct != null && d.baseLoanAmountCents != null && Math.abs(f.amountCents - d.baseLoanAmountCents * f.pct / 100) > 100)
      add(["financedFee", "amountCents"], `a ${f.pct}% fee on a ${d.baseLoanAmountCents}-cent base loan is about ${Math.round(d.baseLoanAmountCents * f.pct / 100)} cents, not ${f.amountCents}`);
  }
  if (d.loanAmountCents != null && d.baseLoanAmountCents != null && d.loanAmountCents !== d.baseLoanAmountCents + financed)
    add(["loanAmountCents"], `the loan amount is the base loan plus the financed fee: ${d.baseLoanAmountCents + financed} cents, not ${d.loanAmountCents}`);
  // an ARM states its caps, and qualifies at no less than the note rate
  if (d.arm) {
    const lim = d.arm.limits;
    if (!lim.initial || !lim.periodic || !lim.ceiling) add(["arm", "limits"], "an ARM quote states its initial, periodic and lifetime caps");
    if (d.arm.qualifyingRate < d.noteRate) add(["arm", "qualifyingRate"], "the qualifying rate is at least the note rate");
    const ceiling = lim.ceiling && (lim.ceiling.basis === "absolute" ? lim.ceiling.value : d.noteRate + lim.ceiling.value);
    if (ceiling != null && ceiling < d.noteRate) add(["arm", "limits", "ceiling"], "the lifetime cap is no lower than the note rate");
  }
  // 0.90.0: a General QM loan is in the safe harbor only when its APR is less than 1.5 points over APOR on a first lien,
  // 3.5 on a subordinate one (12 CFR 1026.43(e)(1)(i)); above that it's at most rebuttable
  const aq = d.atrQm;
  if (aq?.status === "qm_safe_harbor" && aq.aporPct != null && d.apr != null) {
    const limit = aq.lienPosition === "second" ? 3.5 : 1.5, spread = Math.round((d.apr - aq.aporPct) * 1000) / 1000;
    if (spread >= limit) add(["atrQm", "status"], `an APR ${spread} points over APOR isn't in the safe harbor, which ends at ${limit} for a ${aq.lienPosition ?? "first"} lien`);
  }
  // mortgage insurance: the end it states fits the program
  const mi = d.mortgageInsurance;
  if (mi) {
    const t = mi.termination;
    // 0.90.0: a single premium, paid once at closing, has no recurring premium to end
    if (mi.paidBy === "borrower" && mi.premium !== "single" && !t) add(["mortgageInsurance", "termination"], "borrower-paid mortgage insurance with a recurring premium says when it ends");
    if (t?.rule === "hpa" && !(mi.program === "private" && mi.paidBy === "borrower")) add(["mortgageInsurance", "termination", "rule"], "the Homeowners Protection Act's termination is for borrower-paid private mortgage insurance");
    // 0.90.0: the Act covers a single-family dwelling that's the borrower's principal residence (12 U.S.C. 4901, its definitions of a residential mortgage and a single-family dwelling); a
    // quote doesn't carry occupancy or units, so private MI on a 2-4 unit home, a second home or an investment property may
    // state the lender's own end (fixed_years or life_of_loan) rather than hpa
    if (mi.program === "fha_annual_mip" && t && !["fixed_years", "life_of_loan"].includes(t.rule)) add(["mortgageInsurance", "termination", "rule"], "FHA's annual MIP runs a fixed number of years or the life of the loan");
    if (mi.program === "usda_annual_fee" && t && t.rule !== "life_of_loan") add(["mortgageInsurance", "termination", "rule"], "USDA's annual fee runs the life of the loan");
    if (mi.program !== "private" && mi.paidBy === "lender") add(["mortgageInsurance", "paidBy"], "only private mortgage insurance is lender-paid");
    if (mi.premium !== "monthly" && mi.program !== "private") add(["mortgageInsurance", "premium"], "FHA's annual MIP and USDA's annual fee are paid monthly");
    if (t?.rule === "fixed_years" && d.termMonths != null && t.years * 12 > d.termMonths) add(["mortgageInsurance", "termination", "years"], "mortgage insurance doesn't outlast the loan term");
    if (t?.rule === "hpa") {
      if (t.automaticAtLtv >= t.requestAtLtv) add(["mortgageInsurance", "termination", "automaticAtLtv"], "automatic termination comes at a lower LTV than cancellation on request");
      // 0.90.0: request no later than automatic; the midpoint is a backstop (12 U.S.C. 4902(c)), so on a high-rate, high-LTV
      // loan the scheduled 78% month may fall after it, and the insurance then ends at the midpoint
      if (t.requestMonth != null && t.automaticMonth != null && t.automaticMonth < t.requestMonth)
        add(["mortgageInsurance", "termination"], "cancellation on request comes no later than automatic termination");
      // on a fixed rate with no interest-only period, the months follow from the initial amortization schedule
      if (!d.arm && !d.interestOnlyMonths && d.loanAmountCents != null && d.termMonths != null && t.originalValueCents != null) {
        const want = hpaMonths(d.loanAmountCents, d.noteRate, d.termMonths, t.originalValueCents, t.requestAtLtv, t.automaticAtLtv);
        for (const k of ["requestMonth", "automaticMonth", "midpointMonth"] as const)
          if (t[k] != null && t[k] !== want[k]) add(["mortgageInsurance", "termination", k], `on the initial amortization schedule, ${k} is ${want[k]}, not ${t[k]}`);
      }
    }
  }
  // ratios
  if (d.housingDti != null && d.dti != null && d.housingDti > d.dti) add(["housingDti"], "the housing (front-end) DTI is no more than the back-end DTI, which includes it");
  if (d.ltv != null && d.cltv != null && d.cltv < d.ltv) add(["cltv"], "combined LTV is no less than LTV");
  // broker compensation is a broker's
  if (d.brokerCompensation && providerRole !== "broker") add(["brokerCompensation"], "broker compensation is stated on a broker's quote");
  if (d.brokerCompensation && d.brokerCompensation.amountCents != null && d.brokerCompensation.pct != null && d.loanAmountCents != null
    && Math.abs(d.brokerCompensation.amountCents - d.loanAmountCents * d.brokerCompensation.pct / 100) > 100)
    add(["brokerCompensation", "amountCents"], "the compensation's amount and percent of the loan amount agree");
  // subordinate liens: one per position, behind this one
  const seen = new Set<number>();
  (d.subordinateLiens ?? []).forEach((l, i) => {
    if (seen.has(l.lienPosition)) add(["subordinateLiens", i, "lienPosition"], `two liens in position ${l.lienPosition}`);
    seen.add(l.lienPosition);
    if (l.creditLimitCents != null && l.balanceCents > l.creditLimitCents) add(["subordinateLiens", i, "balanceCents"], "a line's balance is within its credit limit");
  });
  return out;
}

/** The steps a standard schedule implies: 2-1 on 6.25% is 4.25% for months 1–12, then 5.25% for 13–24. */
export function buydownSteps(schedule: string, noteRate: number): { fromMonth: number; toMonth: number; rate: number }[] {
  const cuts: Record<string, number[]> = { "3-2-1": [3, 2, 1], "2-1": [2, 1], "1-1": [1, 1], "1-0": [1] };
  return (cuts[schedule] ?? []).map((c, i) => ({ fromMonth: i * 12 + 1, toMonth: (i + 1) * 12, rate: Math.round((noteRate - c) * 1000) / 1000 }));
}

/** Problems with a buydown quote's steps, payment schedule, subsidy, and headline; [] when consistent. */
export function buydownIssues(q: { detail: { family: string; noteRate?: number; buydown?: { schedule: string; steps?: { fromMonth: number; toMonth: number; rate: number }[]; fundedBy: string; subsidyCents: number } };
  paymentSchedule?: { fromMonth: number; toMonth: number; rate: number; paymentCents: number; breakdown?: { principalAndInterestCents: number } }[]; headline: { value: number; basis: string } }): string[] {
  const d = q.detail, b = d.buydown;
  if (d.family !== "financing" || !b || d.noteRate == null) return [];
  const out: string[] = [];
  const implied = buydownSteps(b.schedule, d.noteRate);
  const steps = b.steps ?? implied;
  if (b.schedule === "custom" && !b.steps?.length) out.push("a custom buydown states its steps");
  if (b.schedule !== "custom" && b.steps && JSON.stringify(b.steps) !== JSON.stringify(implied))
    out.push(`a ${b.schedule} buydown on ${d.noteRate}% steps through ${implied.map((s) => `${s.rate}%`).join(", ")}`);
  steps.forEach((s, i) => {
    // (a backwards step never matched a payment period, whose toMonth is at least its fromMonth, so this rejects nothing new)
    if (s.toMonth < s.fromMonth) out.push(`a buydown step ends no earlier than it starts: months ${s.fromMonth}–${s.toMonth}`);
    if (s.fromMonth !== (i === 0 ? 1 : steps[i - 1].toMonth + 1)) out.push("buydown steps run back to back from month 1");
    if (s.rate >= d.noteRate!) out.push("each buydown step is below the note rate");
  });
  const ps = q.paymentSchedule;
  if (!ps?.length) return [...out, "a buydown quote carries a payment schedule showing each step"];
  const pi = (p: { paymentCents: number; breakdown?: { principalAndInterestCents: number } }) => p.breakdown?.principalAndInterestCents ?? p.paymentCents;
  for (const s of steps) if (!ps.some((p) => p.fromMonth === s.fromMonth && p.toMonth === s.toMonth && Math.abs(p.rate - s.rate) < 1e-9))
    out.push(`the payment schedule shows months ${s.fromMonth}–${s.toMonth} at ${s.rate}%`);
  const after = ps.find((p) => p.fromMonth === (steps.at(-1)?.toMonth ?? 0) + 1);
  if (!after || Math.abs(after.rate - d.noteRate) > 1e-9) out.push(`after the buydown, the payment schedule returns to the ${d.noteRate}% note rate`);
  else {
    const funded = steps.reduce((t, s) => { const p = ps.find((x) => x.fromMonth === s.fromMonth); return p ? t + (pi(after) - pi(p)) * (s.toMonth - s.fromMonth + 1) : t; }, 0);
    if (Math.abs(funded - b.subsidyCents) > Math.max(5000, funded * 0.01)) out.push(`the subsidy funds the payment differences: about $${(funded / 100).toFixed(2)}, not $${(b.subsidyCents / 100).toFixed(2)}`);
  }
  if (q.headline.basis === "note_rate" && Math.abs(q.headline.value - d.noteRate) > 1e-9) out.push("the headline note rate is the permanent rate, not a buydown step");
  return out;
}

export const InsuranceQuoteDetail = z.object({
  family: z.literal("insurance"),
  premiumAnnualCents: Cents,
  policyFeesCents: Cents.default(0),
  coverages: z.array(z.object({ key: TermKey.optional(), kind: z.string(), limitCents: Cents, deductibleCents: Cents.optional() })).default([]),   // key: the product coverage it prices  // policy-level; per-subject in lines
  /** Endorsements priced: a name, or a code, a name, and a limit in cents. */
  endorsements: z.array(EndorsementEntry).default([]),
  /** What the quoted policy excludes. */
  exclusions: z.array(PolicyTerm).optional(),
  discountsApplied: z.array(z.string()).default([]),
  /** The deductible priced for each peril, flat or a percentage of the dwelling limit, one per peril. */
  deductibles: z.array(QuotedDeductible).optional(),
  /** How the quoted policy values the dwelling and the roof. */
  valuation: QuotedValuation.optional(),
  /** The lenders to name on the policy, by lien position. */
  mortgagees: Mortgagees.optional(),
  /** Whether the premium is billed to the mortgage servicer's escrow account rather than to the insured. */
  escrowBilled: z.boolean().optional(),
  /** The carrier's financial-strength ratings when quoted, one per agency. */
  financialStrength: FinancialStrengthRatings.optional(),
  /** The policy term in months (0.101.0): 12 for most homeowners policies, 6 for many auto policies. */
  termMonths: z.number().int().positive().max(60).optional(),
  /** Paying in installments (0.101.0): the monthly premium and any installment fee per payment, in cents. */
  installments: z.strictObject({ monthlyPremiumCents: Cents.nonnegative(), installmentFeeCents: Cents.nonnegative().optional() }).optional(),
  /** Days after purchase before coverage takes effect (0.101.0): an NFIP policy usually waits 30. */
  waitingPeriodDays: z.number().int().min(0).max(365).optional(),
}).superRefine((d, ctx) => {
  for (const p of repeatedPerils(d.deductibles ?? [])) ctx.addIssue({ code: "custom", path: ["deductibles"], message: `one deductible per peril: ${p} is listed twice` });
  // what a percentage deductible comes to is checked against the quoted dwelling limit, when the quote states one
  const dwelling = d.coverages.find((c) => c.kind === "dwelling")?.limitCents;
  (d.deductibles ?? []).forEach((x, i) => {
    const want = deductibleCents(x, dwelling);
    if (x.appliedCents != null && x.pctOfDwelling == null) ctx.addIssue({ code: "custom", path: ["deductibles", i, "appliedCents"], message: "only a percentage deductible states what it comes to" });
    else if (x.appliedCents != null && want != null && x.appliedCents !== want)
      ctx.addIssue({ code: "custom", path: ["deductibles", i, "appliedCents"], message: `${x.pctOfDwelling}% of the dwelling limit comes to ${want} cents, not ${x.appliedCents}` });
  });
  if (d.escrowBilled && !d.mortgagees?.length) ctx.addIssue({ code: "custom", path: ["mortgagees"], message: "escrow billing goes to a mortgagee: name one" });
});

export const DepositQuoteDetail = z.object({
  family: z.literal("deposit"),
  apy: z.number(),
  /** The nominal annual interest rate behind the APY, percent: Regulation DD discloses both (12 CFR 1030.4(b)(1)(i)). */
  interestRate: z.number().min(0).max(100).optional(),
  termMonths: z.number().int().optional(),
  minDepositCents: Cents,                 // to open the account
  minBalanceCents: Cents.optional(),      // to earn the APY or avoid fees
});

export const AnnuityQuoteDetail = z.object({
  family: z.literal("annuity"),
  guaranteedRate: z.number().optional(),     // MYGA
  guaranteeYears: z.number().int().optional(),
  payoutAnnualPer100kCents: Cents.optional(),   // SPIA, DIA: annual payout per $100,000 of premium
  premiumCents: Cents,
});

export const EquityShareQuoteDetail = z.object({
  family: z.literal("equity_share"),
  investmentCents: Cents,
  sharePct: z.number(),
  startingValueCents: Cents,                 // after risk adjustment
  termMonths: z.number().int(),
});

/** Who is quoting, as what, through which channel. Kind is snapshotted: institutions merge and convert charters. */
export const Provider = z.object({
  institutionId: z.string(),
  kindAtQuote: z.enum([
    "bank", "credit_union", "independent_mortgage_bank", "mortgage_broker", "nonbank_lender",
    "insurer", "captive_agency", "independent_agency", "broker_dealer", "government",
    "insurance_broker", "managing_general_agent", "wholesale_broker", "agency_network",
    "data_publisher",                        // 0.98.0: a market estimate's publisher, which offers no product
  ]),
  /** publisher (0.98.0): a data publisher's market estimate, the only quote it makes. */
  role: z.enum(["lender", "broker", "carrier", "agent", "issuer", "publisher"]),
  /** For insurance: whose side the producer is on. An agent represents the carrier; a broker, the buyer. */
  represents: z.enum(["carrier", "buyer"]).optional(),
  /** How a producer who represents the buyer is paid, disclosed to the buyer (some states require it). */
  compensation: z.object({ basis: z.enum(["commission", "fee", "commission_and_fee"]), feeCents: z.number().int().nonnegative().optional(), note: z.string().optional() }).optional(),
  channel: z.enum(["retail", "wholesale_broker", "correspondent", "direct"]),
  affiliated: z.boolean(),                 // the provider is affiliated with the publisher
  nmlsId: z.string().optional(),           // lenders and brokers
  npn: z.string().optional(),              // insurance agents
});

/** A compact JWS, as protocol/jws.ts's Jws (core imports nothing from protocol). */
const QuoteJws = z.object({ format: z.literal("jws"), token: z.string().min(1) });

export const Quote = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  currency: Currency.default("USD"),         // every money field in the quote
  lang: LanguageTag.default("en-US"),        // language the quote and its disclosures are presented in
  /**
   * estimate: a publisher's calculation. indicative: a provider's real but non-binding pricing for a scenario,
   * in answer to a quote request; never lockable. provider_quote: a provider's quote after an application.
   */
  kind: z.enum(["estimate", "indicative", "provider_quote"]),
  /** The product priced. An estimate may instead rest on a market basis (no lender's product), with productId absent. */
  productId: z.string().optional(),
  productVersion: z.number().int().optional(),
  /** For an estimate of the market rather than of any lender's product: the program and where the figures come from. */
  basis: z.object({ kind: z.literal("market"), program: z.string().min(1), source: z.enum(["wholesale_rate_sheets", "published_indexes", "survey", "rate_filings", "other"]), note: z.string().optional() }).optional(),
  provider: Provider,
  /** The creditor when a broker quotes. From 0.98.0 a broker's provider quote must name it; an indicative quote or an estimate may not yet. */
  lenderOfRecordId: z.string().optional(),
  carrierId: z.string().optional(),        // the insurer when an agency quotes
  servicerId: z.string().optional(),       // when known at quote time
  scenarioId: z.string(),
  applicationId: z.string().optional(),      // provider quotes follow an application delivery
  basedOnQuoteId: z.string().optional(),     // the earlier quote this one follows (e.g. the indicative quote behind a Loan Estimate)
  /**
   * One of several options for the same scenario. The label is the provider's own words ("Seller-paid 1/0 buydown");
   * the optional strategy is a standard tag agents use to line options up across providers.
   */
  option: z.object({
    label: z.string().min(1).max(80),
    strategy: z.enum(["lowest_rate", "par", "no_points", "lender_credit", "buydown", "lowest_payment", "lowest_cash_to_close", "other"]).optional(),
  }).optional(),
  /** The provider's note to the person, in plain text (0.101.0), e.g. what the price assumes. Disclosures go in disclosures, never here. */
  note: PlainText(1000, 1).optional(),
  varianceReasons: z.array(z.enum(["scenario_changed", "market_moved", "appraisal_value", "credit_different", "lock_expired",
    "program_changed", "fees_corrected", "other"])).optional(),   // why it differs from the quote it's based on
  /** The Loan Estimate behind a provider quote: the document is authoritative; the quote's fields make it comparable. */
  loanEstimate: z.object({
    documentId: z.string(),
    issuedAt: IsoDateTime,
    deliveredAt: IsoDateTime.optional(),
    /** How it was delivered. Electronically only to people who gave E-SIGN consent first, named here by their consents. */
    delivery: z.enum(["electronic", "mail", "in_person"]).optional(),
    esignConsentIds: z.array(z.string().min(1)).min(1).optional(),
    intentToProceedAt: IsoDateTime.optional(),   // recorded from the person's signed intent-to-proceed mandate
  }).refine((le) => le.delivery !== "electronic" || le.esignConsentIds, { path: ["esignConsentIds"], message: "an electronically delivered Loan Estimate names the E-SIGN consents it went under" }).optional(),
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,                    // price validity, not the lock
  status: z.enum(["active", "expired", "superseded", "accepted", "declined"]),
  headline: Headline,
  fees: z.array(Fee).default([]),
  paymentSchedule: z.array(PaymentPeriod).optional(),
  disclosures: z.array(Disclosure).default([]),
  documents: z.array(z.object({
    kind: z.enum(["loan_estimate", "policy_quote", "illustration", "offer_letter"]),
    ref: z.string(),
    issuedAt: IsoDateTime,
  })).optional(),
  commitment: Commitment.optional(),
  /** One line per insured or pledged subject: each car, driver, dwelling, or collateral asset. */
  lines: z.array(z.object({
    subjectRef: z.string(),                // asset id, or person id for drivers
    role: z.enum(["insured_vehicle", "dwelling", "driver", "insured_vessel", "collateral"]),
    coverages: z.array(z.object({ key: TermKey.optional(), kind: z.string(), limitCents: Cents, deductibleCents: Cents.optional() })).default([]),   // key: the product coverage it prices
    premiumCents: Cents.optional(),
  })).optional(),
  discounts: z.array(z.object({ kind: z.string(), amountCents: Cents.nonnegative() })).default([]),
  bundleId: z.string().optional(),         // links quotes sold together, e.g. home + auto
  detail: z.discriminatedUnion("family", [
    FinancingQuoteDetail, InsuranceQuoteDetail, DepositQuoteDetail, AnnuityQuoteDetail, EquityShareQuoteDetail,
  ]),
  /**
   * 0.104.0: the provider's signature (a pf-quote+jwt JWS over the quote's canonical hash, by a key its manifest lists),
   * so an agent or a shopper can show the quote came from the provider unchanged. Optional, and not a published record:
   * a quote is between the provider and the person, never in a registry.
   */
  signature: QuoteJws.optional(),
  /** The provider's other signatures over the same claims (ES256 and ML-DSA): every one must verify. */
  cosignatures: z.array(QuoteJws).min(1).max(3).optional(),
  /**
   * 0.105.0: the managed host that signed the quote for the provider, by its domain, when the provider's manifest lets
   * that host sign quotes (`host.quotes`). Covered by the signature's claims, so who signed can't be changed or dropped.
   */
  host: Hostname.optional(),
}).superRefine((q, ctx) => {
  // 0.104.0: cosignatures sign the same claims as the signature, so they don't come without one
  if (writtenFor(q.schemaVersion, SINCE_0_104) && q.cosignatures && !q.signature) ctx.addIssue({ code: "custom", path: ["cosignatures"], message: "cosignatures go with a signature" });
  // 0.105.0: a host is named only by what it signed
  if (writtenFor(q.schemaVersion, SINCE_0_105) && q.host && !q.signature) ctx.addIssue({ code: "custom", path: ["host"], message: "a quote names a managed host only when that host signed it" });
  if (writtenFor(q.schemaVersion, SINCE_0_50)) {   // 0.50.0: NMLS ids are digits; a fee's percentage is 0 to 100
    for (const [path, v] of [[["provider", "nmlsId"], q.provider.nmlsId], [["detail", "loanOfficerNmls"], (q.detail as { loanOfficerNmls?: string }).loanOfficerNmls]] as [string[], string | undefined][])
      if (v !== undefined && !/^\d{1,12}$/.test(v)) ctx.addIssue({ code: "custom", path, message: "an NMLS id is digits" });
    q.fees.forEach((f, n) => { if (typeof f.pct === "number" && !(f.pct >= 0 && f.pct <= 100)) ctx.addIssue({ code: "custom", path: ["fees", n, "pct"], message: "a percentage is from 0 to 100" }); });
  }
  // 0.50.0: reference fields hold record ids (records written for an earlier version keep its rules)
  if (writtenFor(q.schemaVersion, SINCE_0_50)) referenceShapeIssues(q, ["applicationId", "basedOnQuoteId", "bundleId", "carrierId", "lenderOfRecordId", "productId", "provider.institutionId", "scenarioId"], (path, message) => ctx.addIssue({ code: "custom", path, message }));
  // 0.59.0: the servicer is a record id too
  if (writtenFor(q.schemaVersion, SINCE_0_59)) referenceShapeIssues(q, ["servicerId"], (path, message) => ctx.addIssue({ code: "custom", path, message }));
  if (writtenFor(q.schemaVersion, SINCE_0_50)) {   // 0.50.0: a lock doesn't expire before it's taken; 0.59.0: it expires after
    const c = q.commitment as { kind?: string; lockedAt?: string; expiresAt?: string } | undefined;
    if (c?.kind === "lock" && !ordered(c.lockedAt, c.expiresAt, writtenFor(q.schemaVersion, SINCE_0_59))) ctx.addIssue({ code: "custom", path: ["commitment", "expiresAt"], message: "a lock expires after it's taken" });
  }
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  for (const m of buydownIssues(q)) issue(["detail", "buydown"], m);
  if (q.detail.family === "financing") for (const m of mortgageTermIssues(q.detail, q.provider.role)) ctx.addIssue({ code: "custom", path: m.path, message: m.message });
  if (q.kind !== "estimate" && (!q.productId || q.productVersion == null)) issue(["productId"], "indicative and provider quotes name the product and its version");
  if (q.kind !== "estimate" && q.basis) issue(["basis"], "only an estimate can rest on a market basis");
  if (q.kind === "estimate" && !q.productId && !q.basis) issue(["productId"], "an estimate names a product or a market basis");
  if (q.kind === "estimate" && q.productId && q.basis) issue(["basis"], "an estimate is of a product or of the market, not both");
  if (q.kind === "estimate") {
    if (q.commitment) issue(["commitment"], "estimates carry no commitment");
    if (q.documents?.some((d) => d.kind === "loan_estimate")) issue(["documents"], "a Loan Estimate is a provider document");
    if (!q.disclosures.some((d) => d.code === "estimate_not_quote")) issue(["disclosures"], "estimates must say they are not quotes");
  }
  if (q.kind === "indicative") {
    if (q.commitment) issue(["commitment"], "indicative quotes carry no commitment; lock after an application");
    if (q.documents?.some((d) => d.kind === "loan_estimate")) issue(["documents"], "a Loan Estimate follows an application");
    if (!q.disclosures.some((d) => d.code === "indicative_not_binding")) issue(["disclosures"], "indicative quotes must say they are not binding");
  }
  if (q.loanEstimate) {
    if (q.kind !== "provider_quote" || !q.applicationId) issue(["loanEstimate"], "a Loan Estimate belongs to a provider quote on an application");
    const doc = q.documents?.find((d) => d.ref === q.loanEstimate!.documentId);
    if (!doc || doc.kind !== "loan_estimate") issue(["loanEstimate", "documentId"], "the Loan Estimate is one of the quote's documents");
    if (!q.disclosures.some((d) => d.mustPresent && d.documentId === q.loanEstimate!.documentId && d.contentHash))
      issue(["disclosures"], "the Loan Estimate is a must-present disclosure bound to its hash");
  }
  if (q.varianceReasons?.length && !q.basedOnQuoteId) issue(["varianceReasons"], "variance reasons explain a difference from basedOnQuoteId");
  if (q.kind === "provider_quote" && !q.applicationId && q.detail.family === "financing")
    issue(["applicationId"], "financing provider quotes follow an application delivery");
  if (q.kind === "provider_quote" && q.detail.family === "financing" && q.detail.apr == null)
    issue(["detail", "apr"], "financing provider quotes state an APR");
  if (q.commitment?.kind === "lock" && q.detail.family !== "financing") issue(["commitment"], "locks are for financing");
  if (q.commitment?.kind === "bind" && q.detail.family !== "insurance") issue(["commitment"], "binds are for insurance");
  if (q.detail.family === "financing" && !["apr", "note_rate"].includes(q.headline.basis)) issue(["headline", "basis"], "financing headlines are APR or note rate");
  if (q.detail.family === "deposit" && q.headline.basis !== "apy") issue(["headline", "basis"], "deposit headlines are APY");
  if (q.detail.family === "insurance" && q.headline.basis !== "annual_premium") issue(["headline", "basis"], "insurance headlines are annual premium");
  const pr = q.provider;
  // A broker prices before it places a loan with a wholesale lender, so from 0.98.0 only its provider quote (after an
  // application, with the Loan Estimate) must name the lender of record. A quote written for an earlier version keeps the old rule.
  if (pr.role === "broker" && q.detail.family === "financing" && !q.lenderOfRecordId && (q.kind === "provider_quote" || !writtenFor(q.schemaVersion, SINCE_0_98)))
    issue(["lenderOfRecordId"], "broker quotes name the lender of record");
  // 0.98.0: a data publisher offers no product, so it makes only market estimates, directly
  if ((pr.role === "publisher") !== (pr.kindAtQuote === "data_publisher"))
    issue(["provider", "role"], "a data publisher quotes in the publisher role, and only a data publisher does");
  if (pr.role === "publisher" && (q.kind !== "estimate" || !q.basis)) issue(["provider", "role"], "a data publisher makes only market estimates");
  if (pr.role === "publisher" && pr.channel !== "direct") issue(["provider", "channel"], "a data publisher's estimate is direct");
  if (pr.role === "agent" && q.detail.family === "insurance" && !q.carrierId)
    issue(["carrierId"], "agency quotes name the carrier");
  if (pr.affiliated && !q.disclosures.some((d) => d.code === "affiliated_lender"))
    issue(["disclosures"], "affiliated providers carry the affiliated disclosure");
  // NMLS identifies mortgage lenders and brokers (the SAFE Act covers residential mortgage lending): a mortgage company
  // (an independent mortgage bank or broker) always, and anyone else on a quote carrying a Loan Estimate. A bank's or
  // credit union's auto or personal loan has none to give, and a quote doesn't say its vertical, so those aren't required.
  const mortgage = ["independent_mortgage_bank", "mortgage_broker"].includes(pr.kindAtQuote) || !!q.loanEstimate;
  if (["lender", "broker"].includes(pr.role) && q.detail.family === "financing" && mortgage && !pr.nmlsId)
    issue(["provider", "nmlsId"], "mortgage lenders and brokers are identified by NMLS ID");
  if (pr.represents === "buyer" && !pr.compensation) issue(["provider", "compensation"], "a producer representing the buyer discloses how it's paid");
  if (pr.kindAtQuote === "insurance_broker" && pr.represents === "carrier") issue(["provider", "represents"], "an insurance broker represents the buyer; an agent represents the carrier");
  if (pr.kindAtQuote === "mortgage_broker" && pr.role !== "broker")
    issue(["provider", "role"], "a mortgage broker quotes in the broker role");
  const priced = q.lines?.filter((l) => l.premiumCents != null) ?? [];
  if (q.detail.family === "insurance" && priced.length) {
    const total = priced.reduce((t, l) => t + l.premiumCents!, 0) + q.detail.policyFeesCents - q.discounts.reduce((t, d) => t + d.amountCents, 0);
    if (total !== q.detail.premiumAnnualCents) issue(["lines"], `line premiums + fees - discounts (${total}) must equal premiumAnnualCents`);
  }
  if (q.detail.family === "insurance" && (q.headline.unit !== "cents" || q.headline.value !== q.detail.premiumAnnualCents))
    issue(["headline"], "insurance headline is premiumAnnualCents, in cents");
  if (writtenFor(q.schemaVersion, SINCE_0_50)) {   // 0.50.0: the headline is the detail's own figure (earlier records keep their rules)
    const h = q.headline, pct = (x: number) => h.unit === "bps" ? x * 100 : x;   // the detail's rates are percentages
    const d = q.detail as { family: string; apr?: number; noteRate?: number; apy?: number };
    const want = d.family === "financing" ? (h.basis === "apr" ? d.apr : h.basis === "note_rate" ? d.noteRate : undefined) : d.family === "deposit" && h.basis === "apy" ? d.apy : undefined;
    if (d.family !== "insurance" && h.unit === "cents") issue(["headline", "unit"], "a rate's headline is in pct or bps, not cents");
    else if (want !== undefined && Math.abs(h.value - pct(want)) > 1e-9) issue(["headline", "value"], `the headline ${h.basis} is the detail's: ${want}%`);
    for (const [path, v] of [[["headline", "value"], d.family === "insurance" ? 0 : h.value], [["detail", "noteRate"], d.noteRate], [["detail", "apr"], d.apr], [["detail", "apy"], d.apy]] as [(string | number)[], number | undefined][])
      if (typeof v === "number" && v < 0) issue(path as string[], "a rate isn't negative");
  }
  // 0.59.0: total loan costs are Loan Estimate Sections A + B + C, so the fees listed there in cents can't add up to more.
  // A quote may list only some of its fees, and a percentage fee has no amount here, so this is a ceiling, not a sum.
  if (writtenFor(q.schemaVersion, SINCE_0_59) && q.detail.family === "financing" && q.detail.totalLoanCostsCents != null) {
    // the borrower's own: a seller- or lender-paid title fee in Section C isn't part of what the borrower is charged
    const listed = q.fees.filter((f) => f.leSection && ["A", "B", "C"].includes(f.leSection) && f.recurring === "once" && (f.paidBy ?? "borrower") === "borrower").reduce((t, f) => t + (f.amountCents ?? 0), 0);
    if (listed > q.detail.totalLoanCostsCents)
      issue(["detail", "totalLoanCostsCents"], `total loan costs (Sections A + B + C) are at least the fees listed there: ${listed} cents, not ${q.detail.totalLoanCostsCents}`);
  }
  if (q.discounts.some((d) => d.kind === "multi_policy") && !q.bundleId) issue(["bundleId"], "multi-policy discounts reference their bundle");
  if (Date.parse(q.expiresAt) <= Date.parse(q.createdAt)) issue(["expiresAt"], "a quote expires after it is created");
});
export type Quote = z.infer<typeof Quote>;

export type QuoteInput = z.input<typeof Quote>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type Lock = z.infer<typeof Lock>;
export type Bind = z.infer<typeof Bind>;
export type RateGuarantee = z.infer<typeof RateGuarantee>;
export type Commitment = z.infer<typeof Commitment>;
export type FinancedFee = z.infer<typeof FinancedFee>;
export type QuoteArm = z.infer<typeof QuoteArm>;
export type MiTermination = z.infer<typeof MiTermination>;
export type MortgageInsurance = z.infer<typeof MortgageInsurance>;
export type SubordinateLien = z.infer<typeof SubordinateLien>;
export type FinancingQuoteDetail = z.infer<typeof FinancingQuoteDetail>;
export type InsuranceQuoteDetail = z.infer<typeof InsuranceQuoteDetail>;
export type DepositQuoteDetail = z.infer<typeof DepositQuoteDetail>;
export type AnnuityQuoteDetail = z.infer<typeof AnnuityQuoteDetail>;
export type EquityShareQuoteDetail = z.infer<typeof EquityShareQuoteDetail>;
export type Provider = z.infer<typeof Provider>;
