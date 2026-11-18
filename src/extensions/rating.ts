/**
 * Ratings: the open schema defines the shape; each publisher's methodology defines the dimensions.
 * A publisher's own methodologies live in its own code, not here.
 */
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
    scale: z.object({ min: z.number(), max: z.number() }),
    inputs: z.array(z.string()),                // where the score comes from
  })).min(1),
  documentationUrl: z.url().optional(),
}).refine((m) => new Set(m.dimensions.map((d) => d.id)).size === m.dimensions.length, { message: "dimension ids are unique" });

export const Rating = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  institutionId: z.string(),
  methodologyId: z.string(),
  methodologyVersion: z.string(),
  vertical: z.string(),
  market: z.union([z.literal("national"), GeoRef]),
  dimension: z.string(),                        // a dimension id from the methodology, or "overall"
  score: z.number(),
  asOf: IsoDate,
  sampleSize: z.number().int().nonnegative().optional(),
  inputsRef: z.string(),
  publishable: z.boolean(),
  computedAt: IsoDateTime,
}).refine((r) => !r.publishable || (r.sampleSize ?? 0) > 0, { message: "published ratings state their sample size" });

/** A rating must use a dimension its methodology defines, sit on that dimension's scale, and match its vertical. */
export function ratingIssues(r: z.infer<typeof Rating>, methodologies: z.infer<typeof RatingMethodology>[]): string[] {
  const m = methodologies.find((x) => x.id === r.methodologyId && x.version === r.methodologyVersion);
  if (!m) return [`unknown methodology ${r.methodologyId}@${r.methodologyVersion}`];
  const out: string[] = [];
  if (m.vertical !== r.vertical) out.push(`methodology ${m.id} rates ${m.vertical}, not ${r.vertical}`);
  if (r.dimension === "overall") return out;
  const d = m.dimensions.find((x) => x.id === r.dimension);
  if (!d) return [...out, `${m.id} has no dimension ${r.dimension}`];
  if (r.score < d.scale.min || r.score > d.scale.max) out.push(`score outside ${d.id}'s scale`);
  return out;
}
