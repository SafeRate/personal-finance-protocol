/**
 * Where a product is offered, against the scenario's location: one check for financing, deposit and insurance
 * screening. A product's include list is the places it's offered (any match is enough); its exclude list the places it
 * isn't (any match rules it out). Countries, states and subdivisions are decided by the state; counties, census tracts
 * and ZIP codes by those fields, asked for when the decision turns on them. CBSAs and designations need a lookup the
 * screener doesn't have, so they're left to the caller, as before.
 */
import type { z } from "zod";
import type { GeoEligibility } from "../core/primitives";
import { resolvePath, type Context } from "./resolve";

type Use = { field: string; value: unknown; from: string };
type Ref = NonNullable<z.infer<typeof GeoEligibility>["include"]>[number];
export type GeoResult = { blocked?: { use: Use; content: string }; needs: Use[] };

/**
 * Checks a product's geography. `get` resolves a dictionary field (state, countyFips, censusTract, zip); the scenario's
 * country (default US) comes from the context. The caller has already asked for the state if it's missing.
 */
export function checkGeography(geo: z.infer<typeof GeoEligibility>, get: (field: "state" | "countyFips" | "censusTract" | "zip") => Use, ctx: Context): GeoResult {
  const country = (resolvePath(ctx, "scenario.country") as string | undefined) ?? "US";
  const state = get("state");
  /** Whether a place matches: true, false, or the field whose value is missing; undefined when it can't be decided here. */
  const matches = (g: Ref): boolean | Use | undefined => {
    const by = (u: Use, want: unknown) => (u.value === undefined ? u : u.value === want);
    switch (g.kind) {
      case "country": return g.code === country;
      case "state": return country === "US" ? by(state, g.code) : false;   // "state" is US shorthand: IL = US-IL
      case "subdivision": return state.value === undefined ? state : g.code === `${country}-${state.value}`;
      case "county": return by(get("countyFips"), g.fips);
      case "census_tract": return by(get("censusTract"), g.geoid);
      case "zip": return by(get("zip"), g.code);
      default: return undefined;   // cbsa, designation
    }
  };
  const where = (g: Ref) => g.kind === "county" ? `county ${g.fips}` : g.kind === "census_tract" ? `census tract ${g.geoid}` : g.kind === "zip" ? `ZIP ${g.code}`
    : g.kind === "designation" ? g.set : String((g as { code?: string }).code);
  const useFor = (g: Ref): Use => g.kind === "county" ? get("countyFips") : g.kind === "census_tract" ? get("censusTract") : g.kind === "zip" ? get("zip") : state;
  const needs: Use[] = [];
  for (const g of geo.exclude ?? []) {
    const m = matches(g);
    if (m === true) return { blocked: { use: useFor(g), content: `Not offered in ${where(g)}.` }, needs: [] };
    if (m && typeof m === "object") needs.push(m);
  }
  const decidable = (geo.include ?? []).map((g) => ({ g, m: matches(g) })).filter((x) => x.m !== undefined);
  if (decidable.length && !decidable.some((x) => x.m === true)) {
    const unknown = decidable.filter((x) => typeof x.m === "object").map((x) => x.m as Use);
    if (!unknown.length) {
      const first = decidable[0].g, stateLevel = first.kind === "country" || first.kind === "state" || first.kind === "subdivision";
      return { blocked: { use: useFor(first), content: stateLevel ? `Not offered in ${state.value ?? "this location"}.` : `Offered only in ${decidable.map((x) => where(x.g)).join(", ")}.` }, needs: [] };
    }
    needs.push(...unknown);
  }
  return { needs: [...new Map(needs.map((u) => [u.field, u])).values()].filter((u) => u.field !== "state") };
}
