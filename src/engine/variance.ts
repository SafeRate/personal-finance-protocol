/**
 * Honoring a quote response: how a later quote (a revision, or the Loan Estimate) differs from the quote it's based on,
 * and whether a provider's deviations are within tolerance or explained. Indicative quotes stay non-binding; this makes
 * deviations visible and measurable rather than forbidden.
 */
import type { z } from "zod";
import type { Quote } from "../core/quote";

type Q = z.infer<typeof Quote>;
type Fin = Extract<Q["detail"], { family: "financing" }>;

/** feesCents: the flat tolerance for fees with no Loan Estimate section (sectioned fees use the TRID categories below). */
export type Tolerance = { noteRate: number; apr: number; discountPoints: number; feesCents: number };
export const DEFAULT_TOLERANCE: Tolerance = { noteRate: 0.125, apr: 0.125, discountPoints: 0.25, feesCents: 50000 };

type F = Q["fees"][number];
/**
 * Tolerance categories after 12 CFR 1026.19(e)(3) (checked 2026-12-01), read from the Loan Estimate section because the
 * Fee schema carries no tolerance of its own: A (origination charges) and B (services the borrower can't shop for) are
 * zero tolerance; C (services the borrower can shop for) is the 10% aggregate, which assumes the borrower chose a
 * provider from the creditor's list (one chosen off the list has no limit, an affiliate is zero tolerance, and the
 * schema doesn't say which); E (taxes and government fees) is 10% for recording fees and zero for transfer taxes, told
 * apart by the fee's type; F, G and H (prepaids, initial escrow, other) have no limit. A fee with no section is
 * unclassified and held to the flat `feesCents` tolerance, as non-mortgage quotes are.
 */
export type FeeTolerance = "zero" | "ten_percent" | "unlimited" | "unclassified";
export function feeTolerance(f: F): FeeTolerance {
  // the creditor's own statement wins; the section is only a fallback
  const stated = (f as { tridTolerance?: "zero" | "ten_percent" | "unlimited" }).tridTolerance;
  if (stated) return stated;
  switch (f.leSection) {
    case "A": case "B": return "zero";
    case "C": return "ten_percent";
    case "E": return /transfer/i.test(f.type) ? "zero" : "ten_percent";
    case "F": case "G": case "H": return "unlimited";
    default: return "unclassified";
  }
}
/** A fee's amount in cents: its stated amount, or its percentage of the loan amount when that's known; undefined otherwise. */
const feeCents = (f: F, loanAmountCents?: number) =>
  f.amountCents != null ? f.amountCents : f.pct != null && loanAmountCents != null ? Math.round((f.pct / 100) * loanAmountCents) : undefined;
/** Borrower-paid one-time fees (seller-, lender- and holder-paid fees cost the borrower nothing; recurring fees are reported apart). */
const oneTime = (q: Q) => q.fees.filter((f) => (f.paidBy ?? "borrower") === "borrower" && (f.recurring ?? "once") === "once");
const feeTotal = (q: Q, loan: number | undefined, keep: (f: F) => boolean = () => true) =>
  oneTime(q).filter(keep).reduce((s, f) => s + (feeCents(f, loan) ?? 0), 0);
const recurringTotal = (q: Q, every: "monthly" | "annual", loan?: number) =>
  q.fees.filter((f) => (f.paidBy ?? "borrower") === "borrower" && f.recurring === every).reduce((s, f) => s + (feeCents(f, loan) ?? 0), 0);

/**
 * `loanAmountCents` prices fees stated as a percentage; without it they're left out of the totals and counted in
 * `unpricedPctFees`. Fees are compared by tolerance category: any rise in a zero-tolerance fee, or a rise in the 10%
 * category's aggregate of more than 10% of the earlier aggregate, is over; unclassified fees are held to `feesCents`.
 * 0.90.0: zero-tolerance fees are compared charge by charge (12 CFR 1026.19(e)(3)(i) allows no netting, so one fee
 * falling doesn't pay for another rising), matched by key, or by type and section, and a smaller lender credit counts
 * as a zero-tolerance increase (Comment 19(e)(3)(i)-5, as a 2026-12-20 audit cited it; not checked here against the
 * official interpretations).
 */
export function quoteVariance(from: Q, to: Q, tol: Tolerance = DEFAULT_TOLERANCE, loanAmountCents?: number) {
  if (from.detail.family !== "financing" || to.detail.family !== "financing") throw new Error("variance compares financing quotes");
  const a = from.detail as Fin, b = to.detail as Fin, loan = loanAmountCents;
  const d = (x?: number, y?: number) => (x == null || y == null ? undefined : Math.round((y - x) * 1e6) / 1e6);
  const sections = [...new Set([...oneTime(from), ...oneTime(to)].map((f) => f.leSection).filter(Boolean))] as string[];
  const byTol = (q: Q, t: FeeTolerance) => feeTotal(q, loan, (f) => feeTolerance(f) === t);
  const tolerances: FeeTolerance[] = ["zero", "ten_percent", "unlimited", "unclassified"];
  const deltas = {
    noteRate: d(a.noteRate, b.noteRate), apr: d(a.apr, b.apr), discountPoints: d(a.discountPoints ?? 0, b.discountPoints ?? 0), lenderCredit: d(a.lenderCredit ?? 0, b.lenderCredit ?? 0),
    feesCents: feeTotal(to, loan) - feeTotal(from, loan),
    feesBySectionCents: Object.fromEntries(sections.map((s) => [s, feeTotal(to, loan, (f) => f.leSection === s) - feeTotal(from, loan, (f) => f.leSection === s)])),
    feesByToleranceCents: Object.fromEntries(tolerances.map((t) => [t, byTol(to, t) - byTol(from, t)])) as Record<FeeTolerance, number>,
    recurringFeesCents: { monthly: recurringTotal(to, "monthly", loan) - recurringTotal(from, "monthly", loan), annual: recurringTotal(to, "annual", loan) - recurringTotal(from, "annual", loan) },
    totalLoanCostsCents: d(a.totalLoanCostsCents, b.totalLoanCostsCents),
  };
  const unpricedPctFees = [...from.fees, ...to.fees].filter((f) => feeCents(f, loan) == null).length;
  const charge = (f: F) => (f as { key?: string }).key ?? `${f.type}|${f.leSection ?? ""}`;
  const zeroBy = (q: Q) => { const m = new Map<string, number>(); for (const f of oneTime(q)) if (feeTolerance(f) === "zero") m.set(charge(f), (m.get(charge(f)) ?? 0) + (feeCents(f, loan) ?? 0)); return m; };
  const za = zeroBy(from), zb = zeroBy(to);
  const zeroToleranceIncreaseCents = [...zb].reduce((s, [k, v]) => s + Math.max(0, v - (za.get(k) ?? 0)), 0);
  const feeBreaches = [
    zeroToleranceIncreaseCents > 0 || (deltas.lenderCredit != null && deltas.lenderCredit < 0) ? "zero" : null,
    deltas.feesByToleranceCents.ten_percent > Math.round(byTol(from, "ten_percent") * 0.1) ? "ten_percent" : null,
    deltas.feesByToleranceCents.unclassified > tol.feesCents ? "unclassified" : null,
  ].filter(Boolean) as FeeTolerance[];
  const worse = [
    deltas.noteRate != null && deltas.noteRate > tol.noteRate ? "noteRate" : null,
    deltas.apr != null && deltas.apr > tol.apr ? "apr" : null,
    deltas.discountPoints != null && deltas.discountPoints > tol.discountPoints ? "discountPoints" : null,
    // a lender credit taken away costs the borrower as much as points added: compared on the same tolerance
    deltas.lenderCredit != null && -deltas.lenderCredit > tol.discountPoints ? "lenderCredit" : null,
    feeBreaches.length ? "fees" : null,
  ].filter(Boolean) as string[];
  const reasons = to.varianceReasons ?? [];
  const outcome = worse.length === 0 ? "within_tolerance" : reasons.some((r) => r !== "other") ? "explained" : "unexplained";
  return { fromQuoteId: from.id, toQuoteId: to.id, deltas: { ...deltas, zeroToleranceIncreaseCents }, worseThanTolerance: worse, feeToleranceBreaches: feeBreaches, unpricedPctFees, reasons, outcome } as const;
}

/** Share of a provider's follow-up quotes that were within tolerance, explained, or unexplained. */
export function quoteFidelity(variances: ReturnType<typeof quoteVariance>[]) {
  const n = variances.length, count = (o: string) => variances.filter((v) => v.outcome === o).length;
  return n ? { quotes: n, withinTolerance: count("within_tolerance") / n, explained: count("explained") / n, unexplained: count("unexplained") / n } : { quotes: 0 };
}
