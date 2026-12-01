/**
 * Honoring a quote response: how a later quote (a revision, or the Loan Estimate) differs from the quote it's based on,
 * and whether a provider's deviations are within tolerance or explained. Indicative quotes stay non-binding; this makes
 * deviations visible and measurable rather than forbidden.
 */
import type { z } from "zod";
import type { Quote } from "../core/quote";

type Q = z.infer<typeof Quote>;
type Fin = Extract<Q["detail"], { family: "financing" }>;

export type Tolerance = { noteRate: number; apr: number; discountPoints: number; feesCents: number };
export const DEFAULT_TOLERANCE: Tolerance = { noteRate: 0.125, apr: 0.125, discountPoints: 0.25, feesCents: 50000 };

const feeTotal = (q: Q, section?: string) => q.fees.filter((f) => !section || f.leSection === section).reduce((s, f) => s + (f.amountCents ?? 0), 0);

export function quoteVariance(from: Q, to: Q, tol: Tolerance = DEFAULT_TOLERANCE) {
  if (from.detail.family !== "financing" || to.detail.family !== "financing") throw new Error("variance compares financing quotes");
  const a = from.detail as Fin, b = to.detail as Fin;
  const d = (x?: number, y?: number) => (x == null || y == null ? undefined : Math.round((y - x) * 1e6) / 1e6);
  const sections = [...new Set([...from.fees, ...to.fees].map((f) => f.leSection).filter(Boolean))] as string[];
  const deltas = {
    noteRate: d(a.noteRate, b.noteRate), apr: d(a.apr, b.apr), discountPoints: d(a.discountPoints ?? 0, b.discountPoints ?? 0), lenderCredit: d(a.lenderCredit ?? 0, b.lenderCredit ?? 0),
    feesCents: feeTotal(to) - feeTotal(from),
    feesBySectionCents: Object.fromEntries(sections.map((s) => [s, feeTotal(to, s) - feeTotal(from, s)])),
    totalLoanCostsCents: d(a.totalLoanCostsCents, b.totalLoanCostsCents),
  };
  const worse = [
    deltas.noteRate != null && deltas.noteRate > tol.noteRate ? "noteRate" : null,
    deltas.apr != null && deltas.apr > tol.apr ? "apr" : null,
    deltas.discountPoints != null && deltas.discountPoints > tol.discountPoints ? "discountPoints" : null,
    // a lender credit taken away costs the borrower as much as points added: compared on the same tolerance
    deltas.lenderCredit != null && -deltas.lenderCredit > tol.discountPoints ? "lenderCredit" : null,
    deltas.feesCents > tol.feesCents ? "fees" : null,
  ].filter(Boolean) as string[];
  const reasons = to.varianceReasons ?? [];
  const outcome = worse.length === 0 ? "within_tolerance" : reasons.some((r) => r !== "other") ? "explained" : "unexplained";
  return { fromQuoteId: from.id, toQuoteId: to.id, deltas, worseThanTolerance: worse, reasons, outcome } as const;
}

/** Share of a provider's follow-up quotes that were within tolerance, explained, or unexplained. */
export function quoteFidelity(variances: ReturnType<typeof quoteVariance>[]) {
  const n = variances.length, count = (o: string) => variances.filter((v) => v.outcome === o).length;
  return n ? { quotes: n, withinTolerance: count("within_tolerance") / n, explained: count("explained") / n, unexplained: count("unexplained") / n } : { quotes: 0 };
}
