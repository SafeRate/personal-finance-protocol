/**
 * The schemas from watches.ts (0.102.0), with nothing from node:, so personal-finance-protocol/schemas loads them in a
 * Worker or browser. watches.ts re-exports them.
 */
import { z } from "zod";
import { Cents, IsoDateTime, RecordId, SchemaVersion } from "../core/primitives";
import { Scenario } from "../core/shopper";
import { ShopperChannel, validTimeZone } from "./shopperSchema";
/** What can be watched, and which way is better. */
export const WATCH_METRICS = {
  note_rate: "below", apr: "below", monthly_payment_cents: "below", points: "below",   // financing
  apy: "above",                                                                         // deposits
  premium_cents: "below",                                                               // insurance
  /** 0.103.0, financing: what a refinance saves a month against the current payment, and what it costs up front. */
  monthly_savings_cents: "above", upfront_cost_cents: "below",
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
    /**
     * 0.103.0: no threshold, only a cadence: the best seen for the scenario each day, week or month, by `metric` (the
     * family's usual figure when absent: note rate, APY or premium). It keeps going until it expires or is stopped.
     */
    z.object({ kind: z.literal("digest"), metric: z.enum(Object.keys(WATCH_METRICS) as [WatchMetric, ...WatchMetric[]]).optional() }),
  ]),
  channels: z.array(ShopperChannel).min(1),
  /** immediate: when it happens (texts still respect quiet hours and STOP). daily, weekly (0.103.0), monthly (0.103.0): one digest each period with the best seen. */
  frequency: z.enum(["immediate", "daily", "weekly", "monthly"]).default("immediate"),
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
  if (w.watch.kind === "digest" && w.frequency === "immediate") ctx.addIssue({ code: "custom", path: ["frequency"], message: "a digest comes daily, weekly or monthly" });
  if ((w.watch.kind === "threshold" || w.watch.kind === "digest") && w.watch.metric) {
    const family = w.scenario.family, m = w.watch.metric;
    const fits = family === "deposit" ? m === "apy" : family === "insurance" ? m === "premium_cents" : !["apy", "premium_cents"].includes(m);
    if (fits && ["monthly_savings_cents", "upfront_cost_cents"].includes(m) && w.scenario.family !== "financing") ctx.addIssue({ code: "custom", path: ["watch", "metric"], message: `${m} is a financing metric` });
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
  /** 0.103.0: a refinance's monthly saving against the scenario's current payment, and its cost up front (points and fees). */
  monthlySavingsCents: Cents.optional(),
  upfrontCostCents: Cents.optional(),
  /** 0.103.0: for a rate sheet, the time the sheet itself is dated, which can be earlier than asOf (when it was read). */
  rateSheetAsOf: IsoDateTime.optional(),
});
export type RateObservation = z.infer<typeof RateObservation>;
export type RateObservationT = z.infer<typeof RateObservation>;
