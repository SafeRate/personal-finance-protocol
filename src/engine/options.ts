/**
 * Comparing options for the same scenario: monthly principal and interest, and how long points take to pay for
 * themselves against a provider's no-points option. Buydown options get no break-even (their first-year saving is
 * the point); they're compared on payment schedule instead. Payments are fully amortizing at the note rate: an
 * interest-only period or an ARM's later rates aren't modelled here.
 */
import type { z } from "zod";
import type { Quote } from "../core/quote";

type Q = z.infer<typeof Quote>;
type Fin = Extract<Q["detail"], { family: "financing" }>;

/** Monthly principal and interest in cents for a fully amortizing loan. Throws on a term that isn't a positive number of months. */
export function monthlyPrincipalAndInterestCents(loanAmountCents: number, ratePct: number, termMonths: number): number {
  if (!Number.isFinite(termMonths) || termMonths <= 0) throw new RangeError(`a loan's term is a positive number of months, not ${termMonths}`);
  const r = ratePct / 100 / 12;
  return Math.round(r === 0 ? loanAmountCents / termMonths : (loanAmountCents * r) / (1 - Math.pow(1 + r, -termMonths)));
}

/**
 * A quote's origination charges beyond its points, in cents: borrower-paid, one-time fees in Loan Estimate section A
 * (or typed "origination" with no section), less any that are the discount points themselves, which the detail already
 * carries. A percentage fee is priced against the loan amount.
 */
export function originationFeesCents(q: Q, loanAmountCents: number): number {
  return q.fees
    .filter((f) => (f.paidBy ?? "borrower") === "borrower" && (f.recurring ?? "once") === "once"
      && (f.leSection === "A" || (!f.leSection && /origination/i.test(f.type))) && !/point/i.test(f.type))
    .reduce((s, f) => s + (f.amountCents ?? Math.round(((f.pct ?? 0) / 100) * loanAmountCents)), 0);
}

/**
 * Months until the extra upfront cost of `option` (net points, plus any difference in origination charges) is
 * recovered by its lower payment versus `base`; null when not applicable.
 */
export function breakEvenMonths(option: Q, base: Q, loanAmountCents: number, termMonths: number) {
  const a = option.detail as Fin, b = base.detail as Fin;
  if (a.family !== "financing" || b.family !== "financing" || a.buydown || b.buydown) return null;
  if (!Number.isFinite(termMonths) || termMonths <= 0) return null;
  const extraCostCents = Math.round(((a.discountPoints - a.lenderCredit) - (b.discountPoints - b.lenderCredit)) / 100 * loanAmountCents)
    + originationFeesCents(option, loanAmountCents) - originationFeesCents(base, loanAmountCents);
  const monthlySavingsCents = monthlyPrincipalAndInterestCents(loanAmountCents, b.noteRate, termMonths) - monthlyPrincipalAndInterestCents(loanAmountCents, a.noteRate, termMonths);
  if (extraCostCents <= 0 || monthlySavingsCents <= 0) return null;
  return { months: Math.ceil(extraCostCents / monthlySavingsCents), extraCostCents, monthlySavingsCents };
}

/**
 * The option to measure others against: tagged par or no_points, else the one closest to par (net points nearest
 * zero). A tie goes to the option with the lender credit (the borrower pays less up front), then the lower note rate,
 * then the order given.
 */
export function baseOption(quotes: Q[]): Q | undefined {
  const fin = quotes.filter((q) => q.detail.family === "financing" && !(q.detail as Fin).buydown);
  const net = (q: Q) => (q.detail as Fin).discountPoints - (q.detail as Fin).lenderCredit;
  return fin.find((q) => q.option?.strategy === "par" || q.option?.strategy === "no_points")
    ?? [...fin].sort((x, y) => Math.abs(net(x)) - Math.abs(net(y)) || net(x) - net(y) || (x.detail as Fin).noteRate - (y.detail as Fin).noteRate)[0];
}
