/** Resolves a published limit (LimitRef) for a county, unit count, and date from limit tables. */
import type { LimitTableT } from "../core/limits";

export type ResolvedLimit = { valueCents: number; tableId: string; key?: string };
/** Limits that resolve through tables; county_va_none is no limit, and the others come from the shopper's figures. */
export const TABLE_LIMITS = ["county_conforming", "county_high_balance", "county_fha", "hecm_national_limit"] as const;

/** The limit in force on `date`, from the table with the latest effectiveFrom that covers it; undefined when none does. */
export function lookupLimit(tables: LimitTableT[], limit: string, date: string, countyFips?: string, units?: number): ResolvedLimit | undefined {
  const inForce = tables
    .filter((t) => t.limit === limit && t.effectiveFrom <= date && (!t.effectiveTo || date <= t.effectiveTo))
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  for (const t of inForce) {
    if (t.nationalCents != null) return { valueCents: t.nationalCents, tableId: t.id };
    if (!countyFips || units == null) return undefined;
    const key = `${countyFips}-${units}`;
    const v = t.amountsCents?.[key];
    if (v != null) return { valueCents: v, tableId: t.id, key };
  }
  return undefined;
}
