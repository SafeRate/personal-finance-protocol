/**
 * Limit tables: published loan limits that products refer to by name (LimitRef), such as FHFA's conforming and
 * high-balance limits, HUD's FHA limits, or area median income. One table is one limit, from one publisher, for one
 * period. County loan limits are keyed "<county FIPS>-<units>", e.g. "17031-1" for a one-unit property in Cook County,
 * Illinois; area median income by county ("17031") or census tract ("17031010100"). HUD's income limits are by HUD
 * area, a county or (in New England) a town: keyed by the ten-digit state, county, and county subdivision FIPS
 * ("1703199999", 99999 where the area is the whole county), and by household size for the limits ("1703199999-4").
 * VA's residual income, a monthly minimum rather than a limit, is keyed by state, family size (1 to 7), and loan band
 * ("IL-4-80kplus"). USDA's guaranteed loan income limit (0.99.0) is keyed like HUD's limits, by HUD area and household
 * size. It isn't one of INCOME_LIMITS: USDA compares it with the household's adjusted annual income (every adult
 * member's, less USDA's deductions), which no field holds, so a product can't screen against it yet.
 */
import { z } from "zod";
import { Cents, IsoDate, RecordId, SchemaVersion, PlainText } from "./primitives";

/**
 * Keys, by how a table is keyed: county FIPS and units (17031-1), county FIPS (17031), census tract (17031010100),
 * HUD area (1703199999: state, county, and county subdivision FIPS, 99999 for a whole county), or HUD area and
 * household size from 1 to 8 (1703199999-4).
 */
export const KEY_PATTERNS = { county_units: /^\d{5}-[1-4]$/, county: /^\d{5}$/, census_tract: /^\d{11}$/, area: /^\d{10}$/, area_household: /^\d{10}-[1-8]$/,
  state_household_loan_band: /^[A-Z]{2}-[1-7]-(under80k|80kplus)$/ } as const;
/** VA's residual income tables split loans at $80,000: "$79,999 and below" and "$80,000 and above". */
export const loanBand = (amountCents: number) => amountCents < 8_000_000 ? "under80k" : "80kplus";
/** Income limits by household size: low (80% of median), very low (50%), extremely low (30%), as HUD names them. */
export const INCOME_LIMITS = ["income_limit_low", "income_limit_very_low", "income_limit_extremely_low"] as const;
/** The subdivision code a HUD area key uses for a whole county. */
export const WHOLE_COUNTY = "99999";

export const LimitTable = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  /** The limit this table resolves. */
  limit: z.enum(["conforming_baseline", "county_conforming", "county_fha", "hecm_national_limit", "area_median_income", ...INCOME_LIMITS, "va_residual_income", "usda_guaranteed_income"]),
  /**
   * How amounts are keyed: by county and units (loan limits); by county, census tract, or HUD area (area median income);
   * or by HUD area and household size (income limits).
   */
  keyedBy: z.enum(["county_units", "county", "census_tract", "area", "area_household", "state_household_loan_band"]).default("county_units"),
  /** Who sets the limit, e.g. FHFA for conforming and high-balance limits, HUD for FHA limits. */
  publisher: z.string().min(1),
  effectiveFrom: IsoDate,
  effectiveTo: IsoDate.optional(),
  source: z.object({ document: z.string().min(1), section: z.string().optional(), url: z.url().optional() }),
  checkedAt: IsoDate,
  note: PlainText(1000).optional(),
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
  const want = t.limit === "area_median_income" ? ["county", "census_tract", "area"] : [...INCOME_LIMITS, "usda_guaranteed_income"].includes(t.limit) ? ["area_household"]
    : t.limit === "va_residual_income" ? ["state_household_loan_band"] : ["county_units"];
  if (!want.includes(t.keyedBy)) issue(["keyedBy"], `${t.limit} is keyed by ${want.join(" or ")}`);
});
export type LimitTable = z.infer<typeof LimitTable>;

export type LimitTableT = z.infer<typeof LimitTable>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type LimitTableInput = z.input<typeof LimitTable>;
