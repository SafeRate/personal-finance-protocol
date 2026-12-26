/**
 * Where a product is offered, against the scenario's location: one check for financing, deposit and insurance
 * screening. A product's include list is the places it's offered (any match is enough); its exclude list the places it
 * isn't (any match rules it out). Countries, states and subdivisions are decided by the state; counties, census tracts
 * and ZIP codes by those fields, asked for when the decision turns on them. CBSAs and designations (a USDA rural area, a
 * FEMA disaster area, a lender's assessment area) need a lookup the screener doesn't make: the caller gives the result
 * as an input, `cbsa` (the five-digit code) or `designation:<set>` (`designation:<set>:<ref>` for one with a ref), true
 * or false. Until it does, an entry that could decide the result is asked for, never assumed to match or not to match.
 */
import type { z } from "zod";
import type { GeoEligibility } from "../core/primitives";
import { resolvePath, type Context } from "./resolve";

type Use = { field: string; value: unknown; from: string };
type Ref = NonNullable<z.infer<typeof GeoEligibility>["include"]>[number];
/** blocked: a place the product isn't offered; needs: what's missing to decide (dictionary fields, or a lookup the caller makes). */
export type GeoResult = { blocked?: { use: Use; content: string }; needs: Use[] };

/** The input a caller sets with the result of a designation lookup, e.g. designation:usda_rural. */
export const designationInput = (g: { set: string; ref?: string }) => `designation:${g.set}${g.ref ? `:${g.ref}` : ""}`;

/**
 * Checks a product's geography. `get` resolves a dictionary field (state, countyFips, censusTract, zip); the scenario's
 * country (default US) and any lookups (cbsa, designation:<set>) come from the context. The caller has already asked
 * for the state if it's missing.
 */
export function checkGeography(geo: z.infer<typeof GeoEligibility>, get: (field: "state" | "countyFips" | "censusTract" | "zip") => Use, ctx: Context): GeoResult {
  const country = (resolvePath(ctx, "scenario.country") as string | undefined) ?? "US";
  const state = get("state");
  const inputs = (ctx.inputs ?? {}) as Record<string, unknown>;
  /** A lookup the caller supplies as an input; missing until it does. */
  const lookup = (field: string): Use => {
    if (inputs[field] != null) return { field, value: inputs[field], from: "inputs" };
    // 0.101.0: a scenario may state its CBSA
    const cbsa = field === "cbsa" ? resolvePath(ctx, "scenario.geo.cbsa") : undefined;
    return cbsa != null ? { field, value: cbsa, from: "scenario.geo.cbsa" } : { field, value: undefined, from: "missing" };
  };
  /** Whether a place matches: true, false, or the field whose value is missing. */
  const matches = (g: Ref): boolean | Use => {
    const by = (u: Use, want: unknown) => (u.value === undefined ? u : u.value === want);
    switch (g.kind) {
      case "country": return g.code === country;
      case "state": return country === "US" ? by(state, g.code) : false;   // "state" is US shorthand: IL = US-IL
      case "subdivision": return state.value === undefined ? state : g.code === `${country}-${state.value}`;
      case "county": return by(get("countyFips"), g.fips);
      case "census_tract": return by(get("censusTract"), g.geoid);
      case "zip": return by(get("zip"), g.code);
      case "cbsa": return by(lookup("cbsa"), g.code);
      case "designation": return by(lookup(designationInput(g)), true);
    }
  };
  const where = (g: Ref) => g.kind === "county" ? `county ${g.fips}` : g.kind === "census_tract" ? `census tract ${g.geoid}` : g.kind === "zip" ? `ZIP ${g.code}`
    : g.kind === "cbsa" ? `CBSA ${g.code}` : g.kind === "designation" ? `a ${g.set.replace(/_/g, " ")}` : String((g as { code?: string }).code);
  const useFor = (g: Ref): Use => g.kind === "county" ? get("countyFips") : g.kind === "census_tract" ? get("censusTract") : g.kind === "zip" ? get("zip")
    : g.kind === "cbsa" ? lookup("cbsa") : g.kind === "designation" ? lookup(designationInput(g)) : state;
  const needs: Use[] = [];
  // Excluded: any match rules it out. An entry not yet decided might match, so it's asked for.
  for (const g of geo.exclude ?? []) {
    const m = matches(g);
    if (m === true) return { blocked: { use: useFor(g), content: `Not offered in ${where(g)}.` }, needs: [] };
    if (typeof m === "object") needs.push(m);
  }
  // Included: any match is enough. Ruled out only when every entry is decided and none matches; otherwise the entries
  // not yet decided are asked for, since any of them might match.
  const include = (geo.include ?? []).map((g) => ({ g, m: matches(g) }));
  if (include.length && !include.some((x) => x.m === true)) {
    const unknown = include.filter((x) => typeof x.m === "object").map((x) => x.m as Use);
    if (!unknown.length) {
      const first = include[0].g, stateLevel = first.kind === "country" || first.kind === "state" || first.kind === "subdivision";
      return { blocked: { use: useFor(first), content: stateLevel ? `Not offered in ${state.value ?? "this location"}.` : `Offered only in ${include.map((x) => where(x.g)).join(", ")}.` }, needs: [] };
    }
    needs.push(...unknown);
  }
  return { needs: [...new Map(needs.map((u) => [u.field, u])).values()].filter((u) => u.field !== "state") };
}
