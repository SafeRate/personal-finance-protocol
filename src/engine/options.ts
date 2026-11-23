/**
 * Comparing options for the same scenario: monthly principal and interest, and how long points take to pay for
 * themselves against a provider's no-points option. Buydown options get no break-even (their first-year saving is
 * the point); they're compared on payment schedule instead.
 */
import type { z } from "zod";
import type { Quote } from "../core/quote";

type Q = z.infer<typeof Quote>;
type Fin = Extract<Q["detail"], { family: "financing" }>;

/** Monthly principal and interest in cents for a fully amortizing loan. */
export function monthlyPrincipalAndInterestCents(loanAmountCents: number, ratePct: number, termMonths: number): number {
  const r = ratePct / 100 / 12;
  return Math.round(r === 0 ? loanAmountCents / termMonths : (loanAmountCents * r) / (1 - Math.pow(1 + r, -termMonths)));
}

/** Months until the extra upfront cost of `option` is recovered by its lower payment versus `base`; null when not applicable. */
export function breakEvenMonths(option: Q, base: Q, loanAmountCents: number, termMonths: number) {
  const a = option.detail as Fin, b = base.detail as Fin;
  if (a.family !== "financing" || b.family !== "financing" || a.buydown || b.buydown) return null;
  const extraCostCents = Math.round(((a.discountPoints - a.lenderCredit) - (b.discountPoints - b.lenderCredit)) / 100 * loanAmountCents);
  const monthlySavingsCents = monthlyPrincipalAndInterestCents(loanAmountCents, b.noteRate, termMonths) - monthlyPrincipalAndInterestCents(loanAmountCents, a.noteRate, termMonths);
  if (extraCostCents <= 0 || monthlySavingsCents <= 0) return null;
  return { months: Math.ceil(extraCostCents / monthlySavingsCents), extraCostCents, monthlySavingsCents };
}

/** The option to measure others against: tagged par or no_points, else the one with the least net points. */
export function baseOption(quotes: Q[]): Q | undefined {
  const fin = quotes.filter((q) => q.detail.family === "financing" && !(q.detail as Fin).buydown);
  return fin.find((q) => q.option?.strategy === "par" || q.option?.strategy === "no_points")
    ?? [...fin].sort((x, y) => ((x.detail as Fin).discountPoints - (x.detail as Fin).lenderCredit) - ((y.detail as Fin).discountPoints - (y.detail as Fin).lenderCredit))[0];
}
