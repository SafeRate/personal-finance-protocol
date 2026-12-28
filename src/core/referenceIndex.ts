/**
 * Reference indices (SOFR, prime, CMT, 13-week bill, CPI-U, a publisher's own indices),
 * their point-in-time observations, and how products reference them.
 * Products reference an index only by its stable id.
 */
import { writtenFor, SINCE_0_50, referenceShapeIssues, digestsNameAlgorithm } from "./primitives";
import { z } from "zod";
import { IsoDate, IsoDateTime, Months, Range, RecordId, SchemaVersion } from "./primitives";

export const ReferenceIndex = z.object({
  schemaVersion: SchemaVersion,
  /**
   * A public index's stable id ("sofr_30d_avg", "prime", "cpi_u_nsa"), or from 0.115.0 a publisher's own index under a
   * record id in its namespace ("example:fitted-curve-10y"), so a registry can file it under its publisher.
   */
  id: z.union([z.string().regex(/^[a-z0-9_]+$/), RecordId]),
  name: z.string(),
  description: z.string().optional(),
  publisherId: z.string(),                              // institution layer: NY Fed, BLS, Treasury, Fed Board, or a publisher
  methodologyUrl: z.url(),
  unit: z.enum(["percent", "index_level"]),
  frequency: z.enum(["business_daily", "weekly", "monthly", "quarterly", "semiannual", "event"]),
  calendar: z.enum(["us_govt_securities", "bls_release_schedule", "fomc", "treasury_auctions", "treasury_direct", "sba"]),
  expectedPublication: z.string().optional(),           // e.g. "08:00 America/New_York"
  revisable: z.boolean(),
  identifiers: z.array(z.object({ scheme: z.enum(["fred", "bls", "nyfed", "treasury", "h15"]), value: z.string() })),
  sources: z.array(z.object({
    role: z.enum(["primary", "mirror"]),
    url: z.url(),
    format: z.enum(["json", "csv", "xml"]),
    seriesKey: z.string().optional(),
  })).min(1),
  license: z.object({
    termsUrl: z.url(),
    attribution: z.string(),
    redistribution: z.enum(["allowed", "attribution_required", "restricted"]),
  }),
  fallback: z.object({ indexId: z.string(), spreadAdjustment: z.number().optional(), trigger: z.string() }).optional(),
  status: z.enum(["active", "discontinued"]),
  discontinuedAt: IsoDate.optional(),
}).refine((i) => i.sources.some((s) => s.role === "primary"), { message: "an index needs a primary source" })
  // 0.50.0: its publisher is a record id (records written for an earlier version keep its rules)
  .superRefine((i, ctx) => {
    if (!writtenFor(i.schemaVersion, SINCE_0_50)) return;
    referenceShapeIssues(i, ["publisherId"], (path, message) => ctx.addIssue({ code: "custom", path, message }));
    if (i.status === "discontinued" && !i.discontinuedAt) ctx.addIssue({ code: "custom", path: ["discontinuedAt"], message: "a discontinued index says when" });
  });
export type ReferenceIndex = z.infer<typeof ReferenceIndex>;

export const Observation = z.object({
  /** 0.115.0: its own id, in the publisher's namespace, so a published observation can be filed and cited (one id per vintage). */
  id: RecordId.optional(),
  schemaVersion: SchemaVersion,
  indexId: z.string(),
  observationDate: IsoDate,                             // valid time
  value: z.number(),
  publishedAt: IsoDateTime.optional(),                  // knowledge time
  retrievedAt: IsoDateTime,
  sourceRole: z.enum(["primary", "mirror"]),
  vintage: z.number().int().min(1).default(1),
  /** The source file's digest. From 0.61.0 a digest naming its algorithm ("sha256:<hex>"); before, any text. */
  sourceHash: z.string().optional(),
}).superRefine((o, ctx) => digestsNameAlgorithm(o, ["sourceHash"], ctx));   // 0.61.0: a digest names its algorithm
export type Observation = z.infer<typeof Observation>;

/** Caps and floors, per adjustment and over the life of the loan. Down defaults to up. */
export const RateLimits = z.object({
  initial: z.object({ up: z.number(), down: z.number().optional() }).optional(),
  periodic: z.object({ up: z.number(), down: z.number().optional() }).optional(),
  ceiling: z.object({ basis: z.enum(["absolute", "relative_to_initial"]), value: z.number() }).optional(),
  floor: z.object({ basis: z.enum(["absolute", "relative_to_initial", "margin"]), value: z.number().optional() }).optional(),
  /**
   * Deprecated and ignored. Each reset recomputes the rate from the index plus the margin, then applies the caps, so an
   * increase a cap held back at one reset is recovered at the next when the index stays up: carryover is already how
   * the rate behaves. Kept so records that set it stay valid.
   */
  carryover: z.boolean().optional(),
  paymentCap: z.object({ pct: z.number(), negativeAmortization: z.boolean() }).optional(),
});

/** A variable rate is a formula, never a stored number. */
export const VariableRate = z.object({
  indexId: z.string(),
  indexAsWritten: z.string().optional(),                // the contract's exact definition
  margin: Range,
  lookbackDays: z.number().int().min(0).optional(),
  rounding: z.object({ increment: z.number().positive(), method: z.enum(["nearest", "up", "down"]) }).optional(),
  firstResetMonths: Months.optional(),                  // ARMs: the fixed period
  resetMonths: Months,                                  // 0 = changes whenever the index does (cards, HELOCs)
  limits: RateLimits.optional(),
  applyOrder: z.array(z.enum(["lookback", "margin", "rounding", "per_adjustment_limit", "lifetime_limit"])).optional(),
});

/** Every rate on a product: fixed, or index + margin with conventions. */
export const RateSpec = z.object({
  type: z.enum(["fixed", "arm", "variable"]),
  variable: VariableRate.optional(),
}).refine((r) => (r.type === "fixed") === (r.variable == null), {
  message: "fixed rates have no variable block; arm and variable rates need one",
}).refine((r) => r.type !== "arm" || r.variable?.firstResetMonths != null, {
  message: "ARMs need firstResetMonths",
});

/**
 * Rate at a reset: Observation(indexId, t - lookbackDays) + margin, rounded,
 * clamped by the per-adjustment limit vs the prior rate, then by floor and ceiling.
 * applyOrder overrides the order when a note says otherwise.
 */
export function rateAtReset(
  spec: z.infer<typeof VariableRate>,
  indexValue: number,
  margin: number,
  priorRate: number | null,
  initialRate: number,
  isFirstReset: boolean,
): number {
  let r = indexValue + margin;
  const lim = spec.limits, inc = spec.rounding?.increment;
  // Rates are decimals, so 7.125 / 0.125 can come out a hair above 57: snap the quotient before rounding it up or down,
  // or an exact multiple would round up a whole increment.
  const rounding = () => {
    if (!inc) return;
    const f = spec.rounding!.method === "up" ? Math.ceil : spec.rounding!.method === "down" ? Math.floor : Math.round;
    r = Math.round(f(Math.round((r / inc) * 1e9) / 1e9) * inc * 1e9) / 1e9;
  };
  const perAdjustment = () => {
    if (priorRate == null || !lim) return;
    const step = isFirstReset ? lim.initial ?? lim.periodic : lim.periodic;
    if (step) r = Math.min(priorRate + step.up, Math.max(priorRate - (step.down ?? step.up), r));
  };
  const lifetime = () => {
    if (lim?.ceiling) r = Math.min(r, lim.ceiling.basis === "absolute" ? lim.ceiling.value : initialRate + lim.ceiling.value);
    if (lim?.floor) {
      const fl = lim.floor.basis === "absolute" ? lim.floor.value ?? 0
        : lim.floor.basis === "margin" ? margin : initialRate - (lim.floor.value ?? 0);
      r = Math.max(r, fl);
    }
  };
  // the note's order when it states one (lookback and margin are already in indexValue and margin), else the usual one
  const steps = { rounding, per_adjustment_limit: perAdjustment, lifetime_limit: lifetime } as const;
  const order = (spec.applyOrder?.filter((s) => s in steps) ?? ["rounding", "per_adjustment_limit", "lifetime_limit"]) as (keyof typeof steps)[];
  for (const s of new Set([...order, ...(["rounding", "per_adjustment_limit", "lifetime_limit"] as const).filter((x) => !order.includes(x))])) steps[s]();
  return Math.round(r * 1e6) / 1e6;
}

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type ReferenceIndexInput = z.input<typeof ReferenceIndex>;
export type ObservationInput = z.input<typeof Observation>;
export type RateLimits = z.infer<typeof RateLimits>;
export type VariableRate = z.infer<typeof VariableRate>;
export type RateSpec = z.infer<typeof RateSpec>;
