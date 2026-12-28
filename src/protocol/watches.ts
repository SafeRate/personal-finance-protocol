/**
 * Watches: "tell me when a 30-year fixed is 6% or less", "when a 12-month CD pays 4.5% or more", "when my homeowners
 * premium could be under $1,800", "when I qualify for something". Any product family the protocol describes.
 *
 * A watch holds an anonymous scenario, what to watch for, and the shopper's channels. Rates live with whoever prices:
 * a publisher's estimates, providers' quotes, published rate sheets. They feed observations in; each is checked against
 * the active watches whose scenario it priced. An eligibility watch is re-checked whenever the products change.
 * Alerts say what was seen, from whom (by NMLS id where there is one), as of when, that an estimate is not a quote,
 * and whether the provider is affiliated with the publisher.
 */
import { z } from "zod";
import { Cents, IsoDateTime, RecordId, SchemaVersion, dollars } from "../core/primitives";
import { Scenario } from "../core/shopper";
import { ShopperChannel, validTimeZone } from "./shopper";
export * from "./watchesSchema";
import { WATCH_METRICS, type RateObservationT, type RateWatchT, type WatchMetric } from "./watchesSchema";

const valueOf = (o: RateObservationT, m: WatchMetric): number | undefined =>
  ({ note_rate: o.noteRate, apr: o.apr, monthly_payment_cents: o.monthlyPaymentCents, points: o.points, apy: o.apy, premium_cents: o.premiumCents,
    monthly_savings_cents: o.monthlySavingsCents, upfront_cost_cents: o.upfrontCostCents })[m];

/** The metric a watch compares by: its own, or for a digest without one, the family's usual figure (0.103.0). */
export const watchMetric = (w: RateWatchT): WatchMetric | undefined =>
  w.watch.kind === "threshold" ? w.watch.metric : w.watch.kind === "digest" ? w.watch.metric ?? (w.scenario?.family === "deposit" ? "apy" : w.scenario?.family === "insurance" ? "premium_cents" : "note_rate") : undefined;

/** Whether an observation meets a threshold watch: its scenario, the narrowing filters, and the threshold. */
export function observationMeets(w: RateWatchT, o: RateObservationT): boolean {
  if (w.watch.kind === "digest") { const m = watchMetric(w); return o.watchIds.includes(w.id) && m != null && valueOf(o, m) != null; }   // 0.103.0: every price with the figure
  if (w.watch.kind !== "threshold" || !o.watchIds.includes(w.id)) return false;
  const t = w.watch, v = valueOf(o, t.metric);
  if (v == null) return false;
  if (t.productIds && !t.productIds.includes(o.productId)) return false;
  if (t.institutionIds && !t.institutionIds.includes(o.institutionId)) return false;
  if (t.program && o.program?.toLowerCase() !== t.program.toLowerCase()) return false;
  return t.direction === "below" ? v <= t.threshold : v >= t.threshold;
}

/** Which of two observations is better for a watch's metric. */
export function better(w: RateWatchT, a: RateObservationT, b: RateObservationT): RateObservationT {
  const m = watchMetric(w);
  if (!m) return a;
  const va = valueOf(a, m), vb = valueOf(b, m);
  if (va == null || vb == null) return va == null ? b : a;   // one with the figure beats one without
  return (WATCH_METRICS[m] === "below" ? va <= vb : va >= vb) ? a : b;
}

/** Whole dollars when the amount is whole, otherwise to the cent: $2,499.50 isn't rounded up past a $2,500 threshold. */
const money = (cents: number) => dollars(cents);

/** The alert for an observation: what was seen, from whom, as of when, and what it is (and isn't). */
export function watchAlert(w: RateWatchT, o: RateObservationT, link: string): { subject: string; body: string } {
  const figure = o.apy != null && w.scenario?.family === "deposit" ? `${o.apy}% APY`
    : o.premiumCents != null && w.scenario?.family === "insurance" ? `${money(o.premiumCents)} a year`
    : [o.noteRate != null ? `${o.noteRate}%` : "", o.apr != null ? `(${o.apr}% APR)` : "", o.points != null ? `with ${o.points} points` : "", o.monthlyPaymentCents != null ? `${money(o.monthlyPaymentCents)} a month` : ""].filter(Boolean).join(" ") || "a new price";
  const who = `${o.provider.name}${o.provider.nmlsId ? ` (NMLS ${o.provider.nmlsId})` : ""}${o.provider.affiliated ? ", which is affiliated with us" : ""}`;
  const what = o.source === "quote" ? "a quote" : o.source === "estimate" ? "an estimate, not a quote" : "a published rate, not a quote";
  return { subject: `Your watch: ${o.program ?? "a product"} at ${figure}`, body: `${o.program ?? "A product"} at ${figure} from ${who}, as of ${o.asOf.slice(0, 10)}. This is ${what}. See it or stop this watch: ${link}` };
}

export * from "./instrumentWatch";   // 0.114.0
