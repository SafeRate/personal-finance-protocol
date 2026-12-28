/**
 * The schemas from watches.ts (0.102.0), with nothing from node:, so personal-finance-protocol/schemas loads them in a
 * Worker or browser. watches.ts re-exports them.
 */
import { z } from "zod";
import { Cents, IsoDate, IsoDateTime, RecordId, SchemaVersion } from "../core/primitives";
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

/** 0.114.0: what an instrument watch watches. The level is the person's own: the protocol never suggests one. */
export const InstrumentWatchTarget = z.object({
  kind: z.literal("instrument"),
  /**
   * One instrument, a benchmark that rolls from one instrument to the next (an instrument-benchmark record's id, e.g.
   * "us-treasury:on-the-run:10y"), or (0.115.0) a reference index, such as one tenor of a publisher's fitted curve,
   * which has a constant maturity and so never rolls.
   */
  target: z.union([z.strictObject({ instrumentId: RecordId }), z.strictObject({ benchmarkId: RecordId }), z.strictObject({ indexId: z.string().min(1) })]),
  /** Whose signed records it reads (instrument-price and instrument-benchmark, or observation): one publisher, so every day compares like with like. */
  publisherId: RecordId,
  /**
   * yield: the yield to maturity computed from the end-of-day price, in percent. price: the end-of-day price, per 100 of
   * face. value (0.115.0, an index target only): the index's observed value for the day, as first published.
   */
  measure: z.enum(["yield", "price", "value"]),
  level: z.number(),
  /** Fires when the figure moves from one side of the level to at or past it: from below to at or above, or from above to at or below. */
  direction: z.enum(["crosses_above", "crosses_below"]),
});
export type InstrumentWatchTarget = z.infer<typeof InstrumentWatchTarget>;

export const RateWatch = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  /** Anonymous; what's priced or screened. Every watch has one but an instrument watch (0.114.0), which has none. */
  scenario: Scenario.optional(),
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
    /**
     * 0.114.0: an instrument's official end-of-day yield or price crossing a level, from one publisher's signed
     * instrument-price records: a Treasury today, any instrument with signed prices later. It fires once per crossing.
     */
    InstrumentWatchTarget,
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
  // 0.114.0: an instrument watch has no scenario (it watches a market figure, not a product priced for someone); every other watch has one
  if (w.watch.kind === "instrument") {
    if (w.scenario) ctx.addIssue({ code: "custom", path: ["scenario"], message: "an instrument watch has no scenario" });
    if (w.frequency !== "immediate") ctx.addIssue({ code: "custom", path: ["frequency"], message: "an instrument watch fires when a day's figure crosses its level (immediate)" });
    if (("indexId" in w.watch.target) !== (w.watch.measure === "value")) ctx.addIssue({ code: "custom", path: ["watch", "measure"], message: "an index is watched by its value, and only an index is" });
    if (w.watch.measure === "price" && !(w.watch.level > 0)) ctx.addIssue({ code: "custom", path: ["watch", "level"], message: "a price level is above 0" });
  } else if (!w.scenario) ctx.addIssue({ code: "custom", path: ["scenario"], message: "a watch on products has a scenario" });
  if (w.watch.kind === "threshold" && WATCH_METRICS[w.watch.metric] !== w.watch.direction)
    ctx.addIssue({ code: "custom", path: ["watch", "direction"], message: `${w.watch.metric} is watched ${WATCH_METRICS[w.watch.metric]} a threshold` });
  if (w.watch.kind === "digest" && w.frequency === "immediate") ctx.addIssue({ code: "custom", path: ["frequency"], message: "a digest comes daily, weekly or monthly" });
  if ((w.watch.kind === "threshold" || w.watch.kind === "digest") && w.watch.metric && w.scenario) {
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

/**
 * 0.114.0: an instrument watch's crossing: the day's official end-of-day figure that crossed the level, and the day
 * before it on the other side, each with the id of the publisher's signed instrument-price record it came from, so a
 * receiver can check both against the publisher's records (instrumentCrossingIssues).
 */
/**
 * One day: an instrument's, with its instrument-price record; or (0.115.0) an index's, with the observation it came
 * from and that observation's vintage (the value as first published that day: a later restatement changes nothing).
 */
const CrossingDay = z.object({
  asOf: IsoDate, value: z.number(),
  instrumentId: RecordId.optional(), priceRecordId: RecordId.optional(),
  indexId: z.string().min(1).optional(), observationId: RecordId.optional(), vintage: z.number().int().min(1).optional(),
}).superRefine((d, ctx) => {
  const instrument = d.instrumentId != null && d.priceRecordId != null, index = d.indexId != null && d.observationId != null && d.vintage != null;
  if (instrument === index || (instrument && (d.indexId != null || d.observationId != null || d.vintage != null)) || (index && (d.instrumentId != null || d.priceRecordId != null)))
    ctx.addIssue({ code: "custom", path: [], message: "a day is an instrument's (instrumentId, priceRecordId) or an index's (indexId, observationId, vintage)" });
});
export const InstrumentCrossing = z.object({
  watchIds: z.array(RecordId).min(1),
  publisherId: RecordId,
  benchmarkId: RecordId.optional(),
  measure: z.enum(["yield", "price", "value"]),
  level: z.number(),
  direction: z.enum(["crosses_above", "crosses_below"]),
  /** The day the figure crossed. */
  current: CrossingDay,
  /** The last day before it, on the other side of the level. */
  previous: CrossingDay,
}).superRefine((c, ctx) => {
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (!(c.previous.asOf < c.current.asOf)) issue(["previous", "asOf"], "the day before comes before the day it crossed");
  if (!crossed(c.direction, c.level, c.previous.value, c.current.value)) issue(["current", "value"], `the figure didn't cross ${c.level} ${c.direction === "crosses_above" ? "upward" : "downward"}`);
  if (c.measure === "value") {
    if (!c.current.indexId || c.previous.indexId !== c.current.indexId) issue(["previous", "indexId"], "an index's value: both days are the same index");
    if (c.benchmarkId) issue(["benchmarkId"], "an index doesn't roll: no benchmark");
  } else if (!c.current.instrumentId || !c.previous.instrumentId) issue(["current", "instrumentId"], "a yield or price is an instrument's");
  else if (!c.benchmarkId && c.previous.instrumentId !== c.current.instrumentId) issue(["previous", "instrumentId"], "without a benchmark, both days are the same instrument");
  if (c.measure === "price" && c.previous.instrumentId !== c.current.instrumentId) issue(["previous", "instrumentId"], "prices of two instruments aren't compared: a benchmark's roll starts the price over");
});
export type InstrumentCrossing = z.infer<typeof InstrumentCrossing>;

/** Whether a figure moved from one side of a level to at or past it, the way a direction says. */
export const crossed = (direction: "crosses_above" | "crosses_below", level: number, previous: number, current: number) =>
  direction === "crosses_above" ? previous < level && current >= level : previous > level && current <= level;
