/** Resolves a published limit (LimitRef) for a county, unit count, and date from limit tables. */
import { WHOLE_COUNTY, loanBand, type LimitTableT } from "../core/limits";

export type ResolvedLimit = { valueCents: number; tableId: string; key?: string };
/** Limits that resolve through tables; county_va_none is no limit, and the others come from the shopper's figures. */
export const TABLE_LIMITS = ["conforming_baseline", "county_conforming", "county_fha", "hecm_national_limit"] as const;

/**
 * The limit in force on `date`, from the table with the latest effectiveFrom that covers it; undefined when none does.
 * where: the county and unit count for loan limits, the county or census tract for area median income (`keyedBy`
 * picks which kind of table), and for HUD areas the county subdivision (a New England town; a whole county without it)
 * and, for income limits, the household size; for VA's residual income, the state, family size, and loan amount.
 */
export function lookupLimit(tables: LimitTableT[], limit: string, date: string, countyFips?: string, units?: number,
  where: { keyedBy?: LimitTableT["keyedBy"]; tract?: string; publisher?: string; subdivision?: string; householdSize?: number; state?: string; loanAmountCents?: number } = {}): ResolvedLimit | undefined {
  const inForce = tables
    .filter((t) => t.limit === limit && (!where.keyedBy || t.keyedBy === where.keyedBy) && (!where.publisher || t.publisher === where.publisher)
      && t.effectiveFrom <= date && (!t.effectiveTo || date <= t.effectiveTo))
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  for (const t of inForce) {
    if (t.nationalCents != null) return { valueCents: t.nationalCents, tableId: t.id };
    // HUD keys New England towns by subdivision and every other county as a whole: a subdivision it doesn't list falls back.
    const listed = (a: string) => t.amountsCents?.[a] != null || [1, 2, 3, 4, 5, 6, 7, 8].some((n) => t.amountsCents?.[`${a}-${n}`] != null);   // area, or area by household size
    const sub = where.subdivision && countyFips && listed(`${countyFips}${where.subdivision}`) ? where.subdivision : WHOLE_COUNTY;
    const area = countyFips ? `${countyFips}${sub}` : undefined;
    const key = t.keyedBy === "county_units" ? (countyFips && units != null ? `${countyFips}-${units}` : undefined)
      : t.keyedBy === "county" ? countyFips : t.keyedBy === "census_tract" ? where.tract
      : t.keyedBy === "area" ? area
      : t.keyedBy === "state_household_loan_band" ? (where.state && where.householdSize != null && where.loanAmountCents != null ? `${where.state}-${where.householdSize}-${loanBand(where.loanAmountCents)}` : undefined)
      : area && where.householdSize != null ? `${area}-${where.householdSize}` : undefined;
    if (!key) return undefined;
    const v = t.amountsCents?.[key];
    if (v != null) return { valueCents: v, tableId: t.id, key };
  }
  return undefined;
}
