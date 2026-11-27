/** Resolves a published limit (LimitRef) for a county, unit count, and date from limit tables. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LimitTable, type LimitTableT } from "../core/limits";

/**
 * The protocol's published limit tables, from registry/limits/: FHFA's conforming loan limits and HUD's FHA limits by
 * county, built from the agencies' own files by scripts/build-limit-tables.ts. Pass them as a context's `limits`.
 */
export const REGISTRY_LIMITS: LimitTableT[] = readdirSync(join(__dirname, "..", "..", "registry", "limits")).filter((f) => f.endsWith(".json")).sort()
  .map((f) => LimitTable.parse(JSON.parse(readFileSync(join(__dirname, "..", "..", "registry", "limits", f), "utf8"))));

export type ResolvedLimit = { valueCents: number; tableId: string; key?: string };
/** Limits that resolve through tables; county_va_none is no limit, and the others come from the shopper's figures. */
export const TABLE_LIMITS = ["conforming_baseline", "county_conforming", "county_fha", "hecm_national_limit"] as const;

/**
 * The limit in force on `date`, from the table with the latest effectiveFrom that covers it; undefined when none does.
 * where: the county and unit count for loan limits, or the county or census tract for area median income (`keyedBy`
 * picks which kind of table).
 */
export function lookupLimit(tables: LimitTableT[], limit: string, date: string, countyFips?: string, units?: number,
  where: { keyedBy?: LimitTableT["keyedBy"]; tract?: string; publisher?: string } = {}): ResolvedLimit | undefined {
  const inForce = tables
    .filter((t) => t.limit === limit && (!where.keyedBy || t.keyedBy === where.keyedBy) && (!where.publisher || t.publisher === where.publisher)
      && t.effectiveFrom <= date && (!t.effectiveTo || date <= t.effectiveTo))
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  for (const t of inForce) {
    if (t.nationalCents != null) return { valueCents: t.nationalCents, tableId: t.id };
    const key = t.keyedBy === "county_units" ? (countyFips && units != null ? `${countyFips}-${units}` : undefined)
      : t.keyedBy === "county" ? countyFips : where.tract;
    if (!key) return undefined;
    const v = t.amountsCents?.[key];
    if (v != null) return { valueCents: v, tableId: t.id, key };
  }
  return undefined;
}
