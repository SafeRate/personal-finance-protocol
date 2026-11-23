/**
 * Limit tables: published loan limits that products refer to by name (LimitRef), such as FHFA's conforming and
 * high-balance limits or HUD's FHA limits. One table is one limit, from one publisher, for one period. County limits
 * are keyed "<county FIPS>-<units>", e.g. "17031-1" for a one-unit property in Cook County, Illinois.
 */
import { z } from "zod";
import { Cents, IsoDate, RecordId, SchemaVersion } from "./primitives";

/** A five-digit county FIPS code and a unit count from 1 to 4. */
export const CountyUnitsKey = z.string().regex(/^\d{5}-[1-4]$/, "keys are <county FIPS>-<units>, e.g. 17031-1");

export const LimitTable = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  /** The limit this table resolves. */
  limit: z.enum(["county_conforming", "county_high_balance", "county_fha", "hecm_national_limit"]),
  /** Who sets the limit, e.g. FHFA for conforming and high-balance limits, HUD for FHA limits. */
  publisher: z.string().min(1),
  effectiveFrom: IsoDate,
  effectiveTo: IsoDate.optional(),
  source: z.object({ document: z.string().min(1), section: z.string().optional(), url: z.url().optional() }),
  checkedAt: IsoDate,
  note: z.string().optional(),
  /** County limits, in cents, by "<county FIPS>-<units>". */
  amountsCents: z.record(CountyUnitsKey, Cents.positive()).optional(),
  /** A single national limit, in cents (e.g. the HECM maximum claim amount). */
  nationalCents: Cents.positive().optional(),
}).superRefine((t, ctx) => {
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const national = t.limit === "hecm_national_limit";
  if (national && t.nationalCents == null) issue(["nationalCents"], "a national limit table states nationalCents");
  if (national && t.amountsCents) issue(["amountsCents"], "a national limit has no county amounts");
  if (!national && !Object.keys(t.amountsCents ?? {}).length) issue(["amountsCents"], "a county limit table has county amounts");
  if (!national && t.nationalCents != null) issue(["nationalCents"], "a county limit table has no national amount");
  if (t.effectiveTo && t.effectiveTo < t.effectiveFrom) issue(["effectiveTo"], "effectiveTo is on or after effectiveFrom");
});

export type LimitTableT = z.infer<typeof LimitTable>;
