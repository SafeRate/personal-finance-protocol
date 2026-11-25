/**
 * Limit tables: published loan limits that products refer to by name (LimitRef), such as FHFA's conforming and
 * high-balance limits, HUD's FHA limits, or area median income. One table is one limit, from one publisher, for one
 * period. County loan limits are keyed "<county FIPS>-<units>", e.g. "17031-1" for a one-unit property in Cook County,
 * Illinois; area median income by county ("17031") or census tract ("17031010100").
 */
import { z } from "zod";
import { Cents, IsoDate, RecordId, SchemaVersion } from "./primitives";

/** Keys, by how a table is keyed: county FIPS and units (17031-1), county FIPS (17031), or census tract (17031010100). */
export const KEY_PATTERNS = { county_units: /^\d{5}-[1-4]$/, county: /^\d{5}$/, census_tract: /^\d{11}$/ } as const;
export const CountyUnitsKey = z.string().regex(KEY_PATTERNS.county_units, "keys are <county FIPS>-<units>, e.g. 17031-1");

export const LimitTable = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  /** The limit this table resolves. */
  limit: z.enum(["county_conforming", "county_high_balance", "county_fha", "hecm_national_limit", "area_median_income"]),
  /** How amounts are keyed: by county and units (loan limits), by county, or by census tract (area median income). */
  keyedBy: z.enum(["county_units", "county", "census_tract"]).default("county_units"),
  /** Who sets the limit, e.g. FHFA for conforming and high-balance limits, HUD for FHA limits. */
  publisher: z.string().min(1),
  effectiveFrom: IsoDate,
  effectiveTo: IsoDate.optional(),
  source: z.object({ document: z.string().min(1), section: z.string().optional(), url: z.url().optional() }),
  checkedAt: IsoDate,
  note: z.string().optional(),
  /** Amounts in cents, keyed as keyedBy says. */
  amountsCents: z.record(z.string(), Cents.positive()).optional(),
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
  const bad = Object.keys(t.amountsCents ?? {}).filter((k) => !KEY_PATTERNS[t.keyedBy].test(k));
  if (bad.length) issue(["amountsCents"], `keys don't match ${t.keyedBy}: ${bad.slice(0, 3).join(", ")}`);
  if ((t.limit === "area_median_income") === (t.keyedBy === "county_units")) issue(["keyedBy"], "area median income is keyed by county or census tract; loan limits by county and units");
});

export type LimitTableT = z.infer<typeof LimitTable>;
