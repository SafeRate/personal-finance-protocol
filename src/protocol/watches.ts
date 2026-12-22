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

/** What can be watched, and which way is better. */
export const WATCH_METRICS = {
  note_rate: "below", apr: "below", monthly_payment_cents: "below", points: "below",   // financing
  apy: "above",                                                                         // deposits
  premium_cents: "below",                                                               // insurance
} as const;
export type WatchMetric = keyof typeof WATCH_METRICS;

export const RateWatch = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  scenario: Scenario,                                   // anonymous; what's priced or screened
  watch: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("threshold"), metric: z.enum(Object.keys(WATCH_METRICS) as [WatchMetric, ...WatchMetric[]]), direction: z.enum(["below", "above"]), threshold: z.number(),
      /** Narrow it: particular products, providers, or a program label as observations name it (e.g. "30-year fixed", "12-month CD"). */
      productIds: z.array(RecordId).optional(), institutionIds: z.array(RecordId).optional(), program: z.string().min(1).optional() }),
    z.object({ kind: z.literal("eligibility") }),       // when a product the scenario was ruled out of no longer rules it out
  ]),
  channels: z.array(ShopperChannel).min(1),
  /** immediate: when it happens (texts still respect quiet hours and STOP). daily: one digest a day with the best seen. */
  frequency: z.enum(["immediate", "daily"]).default("immediate"),
  /** Texts wait until the end of quiet hours in the person's time zone. */
  quietHours: z.object({ from: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), to: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), timeZone: z.string().min(1).refine(validTimeZone, { message: "an IANA time zone, such as America/Chicago" }) }).optional(),
  /** Stop after the first alert, or keep watching until it expires. */
  once: z.boolean().default(true),
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
  status: z.enum(["active", "paused", "triggered", "expired", "cancelled"]).default("active"),
}).superRefine((w, ctx) => {
  if (w.watch.kind === "threshold" && WATCH_METRICS[w.watch.metric] !== w.watch.direction)
    ctx.addIssue({ code: "custom", path: ["watch", "direction"], message: `${w.watch.metric} is watched ${WATCH_METRICS[w.watch.metric]} a threshold` });
  if (w.watch.kind === "threshold") {
    const family = w.scenario.family, m = w.watch.metric;
    const fits = family === "deposit" ? m === "apy" : family === "insurance" ? m === "premium_cents" : !["apy", "premium_cents"].includes(m);
    if (!fits) ctx.addIssue({ code: "custom", path: ["watch", "metric"], message: `${m} isn't a metric for a ${family} scenario` });
  }
  if (Date.parse(w.expiresAt) <= Date.parse(w.createdAt)) ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "expires after it's created" });
  if (Date.parse(w.expiresAt) - Date.parse(w.createdAt) > 366 * 86400_000) ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "a watch lasts at most a year; renew it" });
});
export type RateWatch = z.infer<typeof RateWatch>;
export type RateWatchT = z.infer<typeof RateWatch>;

/** A price someone saw for a product, for the scenario of one or more watches. */
export const RateObservation = z.object({
  watchIds: z.array(RecordId).min(1),                   // the watches whose scenario this priced
  productId: RecordId,
  institutionId: RecordId,
  provider: z.object({ name: z.string().min(1), nmlsId: z.string().optional(), affiliated: z.boolean().default(false) }),
  program: z.string().min(1).optional(),                // e.g. "30-year fixed", "12-month CD"
  source: z.enum(["estimate", "quote", "rate_sheet"]),
  asOf: IsoDateTime,
  noteRate: z.number().optional(),
  apr: z.number().optional(),
  points: z.number().optional(),
  monthlyPaymentCents: Cents.optional(),
  apy: z.number().optional(),
  premiumCents: Cents.optional(),
});
export type RateObservation = z.infer<typeof RateObservation>;
export type RateObservationT = z.infer<typeof RateObservation>;

const valueOf = (o: RateObservationT, m: WatchMetric): number | undefined =>
  ({ note_rate: o.noteRate, apr: o.apr, monthly_payment_cents: o.monthlyPaymentCents, points: o.points, apy: o.apy, premium_cents: o.premiumCents })[m];

/** Whether an observation meets a threshold watch: its scenario, the narrowing filters, and the threshold. */
export function observationMeets(w: RateWatchT, o: RateObservationT): boolean {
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
  if (w.watch.kind !== "threshold") return a;
  const m = w.watch.metric, va = valueOf(a, m), vb = valueOf(b, m);
  if (va == null || vb == null) return va == null ? b : a;   // one with the figure beats one without
  return (WATCH_METRICS[m] === "below" ? va <= vb : va >= vb) ? a : b;
}

/** Whole dollars when the amount is whole, otherwise to the cent: $2,499.50 isn't rounded up past a $2,500 threshold. */
const money = (cents: number) => dollars(cents);

/** The alert for an observation: what was seen, from whom, as of when, and what it is (and isn't). */
export function watchAlert(w: RateWatchT, o: RateObservationT, link: string): { subject: string; body: string } {
  const figure = o.apy != null && w.scenario.family === "deposit" ? `${o.apy}% APY`
    : o.premiumCents != null && w.scenario.family === "insurance" ? `${money(o.premiumCents)} a year`
    : [o.noteRate != null ? `${o.noteRate}%` : "", o.apr != null ? `(${o.apr}% APR)` : "", o.points != null ? `with ${o.points} points` : "", o.monthlyPaymentCents != null ? `${money(o.monthlyPaymentCents)} a month` : ""].filter(Boolean).join(" ") || "a new price";
  const who = `${o.provider.name}${o.provider.nmlsId ? ` (NMLS ${o.provider.nmlsId})` : ""}${o.provider.affiliated ? ", which is affiliated with us" : ""}`;
  const what = o.source === "quote" ? "a quote" : o.source === "estimate" ? "an estimate, not a quote" : "a published rate, not a quote";
  return { subject: `Your watch: ${o.program ?? "a product"} at ${figure}`, body: `${o.program ?? "A product"} at ${figure} from ${who}, as of ${o.asOf.slice(0, 10)}. This is ${what}. See it or stop this watch: ${link}` };
}
