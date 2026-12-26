/**
 * Ratings: the open schema defines the shape; each publisher's methodology defines the dimensions.
 * A publisher's own methodologies live in its own code, not here.
 */
import { writtenFor, SINCE_0_50 } from "../core/primitives";
import { z } from "zod";
import { GeoRef, IsoDate, IsoDateTime, SchemaVersion, RecordId } from "../core/primitives";

export const RatingMethodology = z.object({
  id: RecordId,                               // e.g. "acme:mortgage"
  schemaVersion: SchemaVersion,
  publisher: z.string(),
  version: z.string(),
  vertical: z.string(),
  dimensions: z.array(z.object({
    id: z.string().regex(/^[a-z0-9_]+$/),
    label: z.string(),
    definition: z.string(),
    /** A numeric scale, or named tiers (best first): everything in one tier counts as similar. */
    scale: z.object({ min: z.number(), max: z.number() }).optional(),
    tiers: z.array(z.object({ key: z.string().regex(/^[a-z0-9_]+$/), label: z.string().min(1), definition: z.string().min(1) })).min(2).optional(),
    inputs: z.array(z.string()),                // where the score comes from
  })).min(1),
  documentationUrl: z.url().optional(),
}).refine((m) => new Set(m.dimensions.map((d) => d.id)).size === m.dimensions.length, { message: "dimension ids are unique" })
  .refine((m) => m.dimensions.every((d) => !!d.scale !== !!d.tiers), { message: "each dimension has a numeric scale or tiers, not both" })
  // 0.50.0: a dimension's tiers are keyed uniquely (records written for an earlier version keep its rules)
  .refine((m) => !writtenFor(m.schemaVersion, SINCE_0_50) || m.dimensions.every((d) => new Set((d.tiers ?? []).map((t) => t.key)).size === (d.tiers ?? []).length), { message: "a dimension's tier keys are unique" });
export type RatingMethodology = z.infer<typeof RatingMethodology>;

export const Rating = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  institutionId: z.string(),
  methodologyId: z.string(),
  methodologyVersion: z.string(),
  vertical: z.string(),
  market: z.union([z.literal("national"), GeoRef]),
  dimension: z.string(),                        // a dimension id from the methodology, or "overall"
  /** A number on the dimension's scale, or a tier key from its tiers. */
  score: z.number().optional(),
  tier: z.string().regex(/^[a-z0-9_]+$/).optional(),
  asOf: IsoDate,
  sampleSize: z.number().int().nonnegative().optional(),
  inputsRef: z.string(),
  publishable: z.boolean(),
  computedAt: IsoDateTime,
}).refine((r) => !r.publishable || (r.sampleSize ?? 0) > 0, { message: "published ratings state their sample size" })
  .refine((r) => (r.score == null) !== (r.tier == null), { message: "a rating has a score or a tier, not both" });
export type Rating = z.infer<typeof Rating>;

/** A rating must use a dimension its methodology defines, sit on that dimension's scale, and match its vertical. */
export function ratingIssues(r: z.infer<typeof Rating>, methodologies: z.infer<typeof RatingMethodology>[]): string[] {
  const m = methodologies.find((x) => x.id === r.methodologyId && x.version === r.methodologyVersion);
  if (!m) return [`unknown methodology ${r.methodologyId}@${r.methodologyVersion}`];
  const out: string[] = [];
  if (m.vertical !== r.vertical) out.push(`methodology ${m.id} rates ${m.vertical}, not ${r.vertical}`);
  if (r.dimension === "overall") return out;
  const d = m.dimensions.find((x) => x.id === r.dimension);
  if (!d) return [...out, `${m.id} has no dimension ${r.dimension}`];
  if (d.tiers) { if (!r.tier || !d.tiers.some((t) => t.key === r.tier)) out.push(`${d.id} rates in tiers: give one of ${d.tiers.map((t) => t.key).join(", ")}`); }
  else if (r.score == null || !d.scale || r.score < d.scale.min || r.score > d.scale.max) out.push(`score outside ${d.id}'s scale`);
  return out;
}

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type RatingMethodologyInput = z.input<typeof RatingMethodology>;
export type RatingInput = z.input<typeof Rating>;
