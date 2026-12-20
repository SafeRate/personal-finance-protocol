/**
 * Compares a product with the guideline it says it's based on. The product carries its full terms; this reports,
 * term by term, where it's the same as the guideline, stricter (an overlay), or looser (e.g. a jumbo product that
 * follows conventional guidelines but allows larger loans).
 */
import type { z } from "zod";
import type { FinancingProduct } from "../core/financingProduct";
import type { GuidelineT } from "../core/guideline";
import { resolvePath } from "./resolve";
import { evaluateRules } from "./evaluate";
import { FIELDS, type FieldDef } from "../core/fields";

export type GuidelineDifference = {
  key: string;
  path: string;
  relation: "same" | "stricter" | "looser" | "different" | "not_stated";
  guideline: unknown;
  product: unknown;
};

/** Published limits in the order they rise, where it holds in every county: the conforming baseline never exceeds the county's limit. */
const LIMIT_ORDER: Record<string, number> = { conforming_baseline: 1, county_conforming: 2 };

const same = (a: unknown, b: unknown) =>
  Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x) => b.includes(x)) : JSON.stringify(a) === JSON.stringify(b);

function relate(direction: string, g: unknown, p: unknown): GuidelineDifference["relation"] {
  if (p === undefined) return "not_stated";
  if (same(g, p)) return "same";
  if (direction === "subset" && Array.isArray(g) && !Array.isArray(p) && same(g, [p])) return "same";   // "fixed" against ["fixed"]
  if (direction === "min" || direction === "max") {
    if (g === null) return "stricter";                 // the guideline sets no limit; the product sets one
    if (p === null) return "looser";                   // the product drops the guideline's limit
    const order = (x: unknown) => typeof x === "number" ? x : LIMIT_ORDER[(x as { ref?: string })?.ref ?? ""];
    // Two numbers, or two published limits with a known order, compare; a number against a limit depends on the county.
    if ((typeof g === "number") !== (typeof p === "number")) return "different";
    const go = order(g), po = order(p);
    if (go === undefined || po === undefined) return "different";
    if (go === po) return "same";
    return (direction === "min" ? po > go : po < go) ? "stricter" : "looser";
  }
  // A product offering one value (a fixed-rate product's terms.rate.type) is a one-item subset.
  if (direction === "subset" && Array.isArray(g)) { const ps = Array.isArray(p) ? p : [p]; return ps.every((x) => g.includes(x)) ? "stricter" : "looser"; }
  return "different";
}

/** The value at a product path. Selectors pick within lists on the way; a list at the end is returned whole. */
function valueAt(product: unknown, path: string): unknown {
  const segs = path.split(/\.(?![^\[]*\])/), last = segs.pop()!;
  if (last.includes("[")) return resolvePath({ product } as never, `product.${path}`);
  const parent = segs.length ? resolvePath({ product } as never, `product.${segs.join(".")}`) : product;
  return parent && typeof parent === "object" ? (parent as Record<string, unknown>)[last] : undefined;
}

/** Every guideline term, with the product's value and how it relates. */
export function compareToGuideline(product: z.infer<typeof FinancingProduct>, guideline: GuidelineT): GuidelineDifference[] {
  return guideline.terms.map((t) => {
    const p = valueAt(product, t.path);
    return { key: t.key, path: t.path, relation: relate(t.direction, t.value, p), guideline: t.value, product: p };
  });
}

/** The terms where the product departs from its guideline: its overlays, and anything it loosens. */
export const overlays = (product: z.infer<typeof FinancingProduct>, guideline: GuidelineT) =>
  compareToGuideline(product, guideline).filter((d) => d.relation === "stricter" || d.relation === "looser" || d.relation === "different");

/** Problems with a product's claim to follow a guideline. */
export function guidelineIssues(product: z.infer<typeof FinancingProduct>, guideline: GuidelineT): string[] {
  const out: string[] = [];
  if (!product.basedOn) return ["the product doesn't name a guideline"];
  if (product.basedOn.guidelineId !== guideline.id) out.push(`the product follows ${product.basedOn.guidelineId}, not ${guideline.id}`);
  else if (product.basedOn.version !== guideline.version) out.push(`the product follows version ${product.basedOn.version}; this guideline is version ${guideline.version}`);
  if (product.extension.vertical !== guideline.vertical) out.push(`a ${guideline.vertical} guideline can't cover a ${product.extension.vertical} product`);
  return out;
}

// ---------------------------------------------------------------- rules, cell by cell

type CapName = "maxLtv" | "maxCltv" | "maxDti" | "minCreditScore" | "maxLoanAmountCents" | "minReservesMonths" | "maxCashOutCents" | "maxConcessionPct";
/** A limit in one cell: a number it may reach, { value, exclusive: true } for one it must stay short of, or null for none. */
export type CellCap = number | { value: number; exclusive: true } | null;
type Caps = Partial<Record<CapName, CellCap>>;
type When = { field?: string; checks?: { op: string; value: unknown }[]; conditions?: When[] };
type RuleLike = { when: unknown; effect: "ineligible" | "cap" | "adjust"; caps?: Partial<Record<CapName, CellCap>>; adjust?: Partial<Record<CapName, number>> };

/**
 * What a comparison takes from the kind of lending: where each cap's widest value sits in a product and a guideline's
 * terms, the field each cap limits, the fields with a fixed set of values, and a condition that always holds.
 */
type Profile = { capPaths: Partial<Record<CapName, string>>; capFields: Record<CapName, string>; domains: Record<string, unknown[]>; always: When };
/** The LTV field for each kind of collateral with an LTV. */
const LTV_FIELD: Record<string, string> = { real_property: "ltv", vehicle: "vehicleLtv", vessel: "vesselLtv", manufactured_home: "homeLtv", deposit: "depositLtv" };   // as productChecks.ltvFieldFor

/**
 * A mortgage guideline compares real-property limits (LTV, CLTV, concessions) over one to four units, residential
 * mortgages' range (five or more is commercial lending). Any other vertical compares the LTV of the collateral the
 * product lends against, with no unit dimension. A cash-out cap has no term in a product (only rules set one), so it's
 * compared only where rules set it.
 */
function profileFor(product: z.infer<typeof FinancingProduct>, guideline: GuidelineT): Profile {
  const mortgage = guideline.vertical === "mortgage";
  const kind = mortgage ? "real_property" : product.collateral.find((c) => c.kind in LTV_FIELD)?.kind;
  const rp = kind === "real_property";
  return {
    capPaths: {
      ...(kind ? { maxLtv: `collateral[kind=${kind}].ltv.max` } : {}),
      ...(rp ? { maxCltv: "collateral[kind=real_property].cltv.max", maxConcessionPct: "collateral[kind=real_property].maxConcessionPct" } : {}),
      maxDti: "borrower.dti.max", minCreditScore: "borrower.credit.minScore", maxLoanAmountCents: "terms.amountCents.max",
      minReservesMonths: "borrower.reservesMonths",
    },
    capFields: { ...CAP_FIELDS, maxLtv: (kind && LTV_FIELD[kind]) || "ltv" },
    domains: mortgage ? { units: [1, 2, 3, 4] } : {},
    // units, always 1 to 4 in a mortgage comparison, stand in for "always" there (as they always have); elsewhere an empty "and"
    always: mortgage ? { field: "units", checks: [{ op: "gte", value: 1 }] } : ({ join: "and", conditions: [] } as When),
  };
}

export type CellComparison = {
  /** The values that pick out this cell, e.g. { occupancy: "primary", units: 2, purpose: "purchase", rateType: "fixed" }. */
  cell: Record<string, unknown>;
  guideline: Caps | "ineligible";
  product: Caps | "not_offered";
  /** Per cap: stricter (the product's overlay), looser, or the cell is offered by only one side. */
  differences: { cap: CapName | "offered"; relation: "stricter" | "looser"; guideline: unknown; product: unknown }[];
};

/** Cells that differ the same way, described by the values that pick them out. A dimension left out takes every value. */
export type Region = {
  where: Record<string, unknown[]>;
  cells: number;
  differences: CellComparison["differences"];
  /** One line, e.g. "occupancy primary; units 2 to 4: maxLtv 85 (product) vs 95 (guideline), stricter". */
  summary: string;
};

function fieldsIn(w: When, out: Map<string, unknown[]>) {
  if (w.conditions) { for (const c of w.conditions) fieldsIn(c, out); return; }
  const vals = out.get(w.field!) ?? [];
  for (const c of w.checks ?? []) {
    const vs = Array.isArray(c.value) ? c.value : [c.value];
    vals.push(...vs);
    // On a field with no fixed list of values (purpose as text, a state, a lien type), a rule names some of them: try one
    // it doesn't name too, so "cash-out capped at 80" is compared for every other purpose, not only for cash-out.
    if (vs.length && vs.every((v) => typeof v === "string") && !(FIELDS as Record<string, FieldDef>)[w.field!]?.values) vals.push(OTHER);
  }
  out.set(w.field!, vals);
}

/** The values to try for a field: its enum values, both booleans, or each number a check names and its neighbours. */
function candidates(field: string, named: unknown[], domains: Profile["domains"]): unknown[] {
  if (domains[field]) return domains[field];
  const def = (FIELDS as Record<string, FieldDef>)[field];
  if (def?.values) return [...def.values];
  if (def?.type === "boolean") return [true, false];
  if (named.every((v) => typeof v === "number")) {
    const step = def?.type === "integer" ? 1 : 0.01;
    return [...new Set((named as number[]).flatMap((v) => [v - step, v, v + step]))].filter((v) => v >= 0).sort((a, b) => a - b);
  }
  return [...new Set(named)];
}
/** The value standing for every value of a free-text field that the rules don't name. */
export const OTHER = "(other)";

/** Values a product or guideline offers for a dimension; undefined when it doesn't restrict it. */
function offered(src: Record<string, unknown>, field: string, kind: "product" | "guideline", terms: GuidelineT["terms"], named: unknown[] = []): ((v: unknown) => boolean) | undefined {
  // a list of values a side offers; OTHER (a value no rule names) is offered when the list has one the rules don't name
  const fromList = (list: unknown[]) => (v: unknown) => v === OTHER ? list.some((x) => !named.includes(x)) : list.includes(v);
  if (kind === "guideline") {
    if (field === "units") {
      const term = (end: string) => terms.find((x) => x.path === `collateral[kind=real_property].units.${end}`)?.value;
      const lo = term("min"), hi = term("max");
      if (typeof lo !== "number" && typeof hi !== "number") return undefined;
      return (v) => (typeof lo === "number" ? lo : -Infinity) <= (v as number) && (v as number) <= (typeof hi === "number" ? hi : Infinity);
    }
    const path = { occupancy: "collateral[kind=real_property].occupancies", purpose: "extension.purposes", rateType: "terms.rate.type" }[field];
    const t = path && terms.find((x) => x.path === path);
    if (!t) return undefined;
    return fromList(Array.isArray(t.value) ? t.value : [t.value]);
  }
  const p = src as { collateral?: { kind: string; occupancies?: string[]; units?: { min?: number; max?: number } }[]; extension?: { purposes?: string[] }; terms?: { rate?: { type?: string } } };
  const rp = p.collateral?.find((c) => c.kind === "real_property");
  if (field === "occupancy" && rp?.occupancies) return fromList(rp.occupancies);
  if (field === "units" && rp?.units) return (v) => (rp.units!.min ?? -Infinity) <= (v as number) && (v as number) <= (rp.units!.max ?? Infinity);
  if (field === "purpose" && p.extension?.purposes) return fromList(p.extension.purposes);
  if (field === "rateType" && p.terms?.rate?.type) return fromList([p.terms.rate.type]);
  if (field === "loanLimitClass") {
    // Loan sizes a product's amount limits allow, where they're the published limits (a fixed amount depends on the county).
    const amt = (p.terms as { amountCents?: { min?: unknown; max?: unknown } } | undefined)?.amountCents;
    const ref = (b: unknown) => (b as { ref?: string; exclusive?: boolean } | null | undefined);
    const order = ["conforming", "high_balance", "jumbo"], at = { conforming_baseline: 0, county_conforming: 1 } as Record<string, number>;
    const lo = ref(amt?.min), hi = ref(amt?.max);
    const from = lo?.ref && lo.ref in at ? at[lo.ref] + (lo.exclusive ? 1 : 0) : 0;
    const to = hi?.ref && hi.ref in at ? at[hi.ref] : order.length - 1;
    if (from === 0 && to === order.length - 1) return undefined;
    return (v) => { const i = order.indexOf(v as string); return i >= from && i <= to; };
  }
  return undefined;
}

const val = (c: CellCap) => c === null ? null : typeof c === "number" ? c : c.value;
const excl = (c: CellCap) => c !== null && typeof c !== "number";
/** Whether limit a is tighter than b for this cap. No limit is the loosest; at the same number, exclusive is tighter. */
function tighterThan(cap: CapName, a: CellCap, b: CellCap): boolean {
  if (a === null) return false;
  if (b === null) return true;
  if (val(a) === val(b)) return excl(a) && !excl(b);
  return cap.startsWith("min") ? val(a)! > val(b)! : val(a)! < val(b)!;
}
const sameCap = (a: CellCap, b: CellCap) => val(a) === val(b) && excl(a) === excl(b);

/** The caps in one cell: the widest values, narrowed by every rule that matches; or null when a rule rules it out. */
/** The field each cap limits, so a cell that names the field (an LTV a rule tests) can be checked against the cap. */
const CAP_FIELDS: Record<CapName, string> = { maxLtv: "ltv", maxCltv: "cltv", maxDti: "dti", minCreditScore: "creditScore", maxLoanAmountCents: "loanAmountCents",
  minReservesMonths: "reservesMonths", maxCashOutCents: "cashOutCents", maxConcessionPct: "sellerConcessionPct" };
/** Caps that never rule a loan out: concessions above the limit reduce the price instead. */
const SOFT_CAPS = new Set<CapName>(["maxConcessionPct"]);

/**
 * The caps in one cell: the widest values, narrowed by every rule that matches; or null when a rule rules it out, or
 * when the cell's own value breaks a cap (a cell at 96% LTV under a 95% cap). So "ineligible above 95% unless a
 * first-time buyer" and "capped at 95% unless a first-time buyer" compare as the same.
 */
function capsIn(base: Caps, rules: RuleLike[], cell: Record<string, unknown>, names: CapName[], capFields: Profile["capFields"]): Caps | null {
  const ev = evaluateRules(rules as never, { inputs: cell } as never);
  if (ev.decision === "ineligible") return null;
  const caps: Caps = Object.fromEntries(names.map((n) => {
    const r: CellCap = ev.caps[n] === undefined ? null : ev.exclusiveCaps?.includes(n) ? { value: ev.caps[n], exclusive: true } : ev.caps[n];
    const b = base[n] ?? null;
    let c = tighterThan(n, r, b) ? r : b;
    // An adjustment moves whatever limit is in force (and needs one to move).
    const adj = ev.adjustments?.[n];
    if (adj && c !== null) c = typeof c === "number" ? c + adj : { value: c.value + adj, exclusive: true };
    return [n, c];
  }));
  for (const n of names) {
    if (SOFT_CAPS.has(n)) continue;
    const v = cell[capFields[n]], c = caps[n] ?? null;
    if (typeof v !== "number" || c === null) continue;
    const lim = val(c)!, x = excl(c);
    if (n.startsWith("min") ? (x ? v <= lim : v < lim) : (x ? v >= lim : v > lim)) return null;
  }
  return caps;
}

/**
 * Rewrites "ineligible when … and LTV over 95" as "cap LTV at 95 when …", the form a guideline's matrix takes, so the two
 * compare as the same rule. Applies to an ineligible rule with one condition on a capped field (ltv, cltv, dti,
 * creditScore, loanAmountCents) whose only check is a bound in the cap's direction; anything else is kept as it is.
 */
function asCaps(rules: RuleLike[], prof: Profile): RuleLike[] {
  const capOf = Object.fromEntries(Object.entries(prof.capFields).filter(([cap]) => !SOFT_CAPS.has(cap as CapName)).map(([cap, f]) => [f, cap as CapName]));
  return rules.map((r) => {
    if (r.effect !== "ineligible") return r;
    const w = r.when as When, conds = w.conditions && (w as { join?: string }).join !== "or" ? w.conditions : w.field ? [w] : undefined;
    if (!conds || conds.some((c) => c.conditions)) return r;
    const bound = conds.filter((c) => capOf[c.field!] && c.checks?.length === 1 && ["gt", "gte", "lt", "lte"].includes(c.checks[0].op) && typeof c.checks[0].value === "number");
    if (bound.length !== 1) return r;
    const b = bound[0], cap = capOf[b.field!], { op, value } = b.checks![0] as { op: string; value: number };
    if (cap.startsWith("min") ? !op.startsWith("l") : !op.startsWith("g")) return r;
    // Ineligible above X: the limit is X. Ineligible at or above X: the limit is just short of X.
    const limit: CellCap = op === "gt" || op === "lt" ? value : { value, exclusive: true };
    const rest = conds.filter((c) => c !== b);
    // With no other condition the cap always applies.
    if (!rest.length) return { when: prof.always, effect: "cap", caps: { [cap]: limit } } as RuleLike;
    return { when: rest.length === 1 ? rest[0] : { join: "and", conditions: rest }, effect: "cap", caps: { [cap]: limit } } as RuleLike;
  });
}

const show = (c: unknown) => c === null ? "no limit" : typeof c === "object" && c && "value" in c ? `under ${(c as { value: number }).value}` : String(c);

/**
 * Values in a region, as a reader wants them. Numbers tried are sample points around each limit, so a run of them is a
 * range: "640 and up", "500 to 639". Units, always 1 to 4 in a mortgage comparison, read as themselves: "2 to 4".
 */
function describe(field: string, vs: unknown[], all: unknown[], domains: Profile["domains"]): string {
  if (vs.includes(OTHER)) {   // every value but the ones named elsewhere
    const named = all.filter((v) => v !== OTHER && !vs.includes(v)), listed = vs.filter((v) => v !== OTHER);
    return [...listed, named.length ? `anything but ${named.join(", ")}` : "any"].join(", ");
  }
  if (!vs.every((v) => typeof v === "number") || vs.length < 2) return vs.join(", ");
  const idx = vs.map((v) => all.indexOf(v)).sort((a, b) => a - b);
  if (idx.some((x, i) => i > 0 && x !== idx[i - 1] + 1)) return vs.join(", ");
  const lo = all[idx[0]], hi = all[idx[idx.length - 1]];
  if (domains[field]) return `${lo} to ${hi}`;
  if (idx[idx.length - 1] === all.length - 1) return `${lo} and up`;
  if (idx[0] === 0) return `up to ${hi}`;
  return `${lo} to ${hi}`;
}

/** Groups cells that differ the same way into regions, merging along one dimension at a time. */
function regionsOf(differences: CellComparison[], dims: (readonly [string, unknown[]])[], compared: Record<string, unknown>[], domains: Profile["domains"]): Region[] {
  const lendsAtOther = (f: string) => compared.some((c) => c[f] === OTHER);   // some side lends at a value no rule names
  // Each difference is grouped on its own, so a cell where both LTV and DTI differ joins the DTI region and the LTV one.
  const groups = new Map<string, CellComparison[]>();
  for (const d of differences) for (const x of d.differences) {
    const sig = JSON.stringify(x), g = groups.get(sig), item = { ...d, differences: [x] };
    if (g) g.push(item); else groups.set(sig, [item]);   // appended in place: copying the group per cell was quadratic
  }
  const out: Region[] = [];
  for (const cells of groups.values()) {
    // Start with one box per cell, then merge boxes that match on every dimension but one.
    let boxes = cells.map((c) => Object.fromEntries(dims.map(([f]) => [f, [c.cell[f]]])) as Record<string, unknown[]>);
    for (let before = Infinity; boxes.length < before;) {
      before = boxes.length;
      for (const [f] of dims) {  // merge boxes that match on every dimension but f
        const merged = new Map<string, Record<string, unknown[]>>();
        const seen = new Map<Record<string, unknown[]>, Set<unknown>>();
        for (const b of boxes) {
          const key = JSON.stringify(dims.filter(([g]) => g !== f).map(([g]) => b[g]));
          const m = merged.get(key);
          if (m) { const have = seen.get(m)!; for (const v of b[f]) if (!have.has(v)) { have.add(v); m[f].push(v); } }
          else { const nb = { ...b, [f]: [...b[f]] }; merged.set(key, nb); seen.set(nb, new Set(nb[f])); }
        }
        boxes = [...merged.values()];
      }
    }
    const first = cells[0];
    for (const b of boxes) {
      // a value no rule names counts toward a region's span only where some side lends at it
      const span = (f: string, all: unknown[]) => all.filter((v) => v !== OTHER || lendsAtOther(f));
      const where = Object.fromEntries(dims.filter(([f, all]) => b[f].length < span(f, all).length).map(([f, all]) => [f, all.filter((v) => b[f].includes(v))]));
      const n = Object.values(b).reduce((x, v) => x * v.length, 1);
      const place = Object.entries(where).map(([f, vs]) => `${f} ${describe(f, vs, dims.find(([g]) => g === f)![1], domains)}`).join("; ") || "every case";
      const what = first.differences.map((x) => x.cap === "offered"
        ? (x.relation === "stricter" ? "the product doesn't lend here" : "the guideline doesn't allow it")
        : `${x.cap} ${show(x.product)} (product) vs ${show(x.guideline)} (guideline), ${x.relation}`).join("; ");
      out.push({ where, cells: n, differences: first.differences, summary: `${place}: ${what}` });
    }
  }
  return out.sort((a, b) => b.cells - a.cells);
}

/** Thrown when a comparison would test more combinations than allowed: rules over many fields multiply the cells. */
export class ComparisonTooLarge extends Error {
  constructor(readonly cells: number, readonly work: number, readonly maxWork: number) {
    super(`comparing would check ${cells} combinations against the rules (${work} rule checks; the limit is ${maxWork}): the rules test too many fields or values`);
  }
}
/** Rule checks a comparison may run (combinations × rules). The Fannie Mae DU guideline against a product with its matrix is about 22,000. */
export const MAX_COMPARISON_WORK = 250_000;
/** 0.90.0: the most combinations a comparison builds at all, however few rules test them: each is an object in memory. */
export const MAX_COMPARISON_CELLS = 20_000;
/** A rule's cost to check against one combination: its leaf checks, so a rule with many conditions counts for them. */
const ruleCost = (r: { when?: unknown }): number => {
  const leaves = (w: unknown): number => { const x = w as { conditions?: unknown[]; checks?: unknown[] } | undefined; return x?.conditions ? x.conditions.reduce((n: number, c) => n + leaves(c), 0) : Math.max(1, x?.checks?.length ?? 1); };
  return leaves(r.when);
};

/**
 * Compares a product's limits with a guideline's in every combination of the values their rules test (units,
 * occupancy, purpose, rate type, loan size...). Returns the cells that differ, where the product's limit is lower (an
 * overlay), higher, or where only one of them lends, and the same differences grouped into regions with a one-line
 * summary each. Caps compared are those either side's rules name.
 */
export function compareRules(product: z.infer<typeof FinancingProduct>, guideline: GuidelineT, opts: { maxWork?: number } = {}): { cellsCompared: number; differences: CellComparison[]; regions: Region[] } {
  const prof = profileFor(product, guideline);
  const prules = asCaps((product.rules ?? []) as RuleLike[], prof), grules = asCaps((guideline.rules ?? []) as RuleLike[], prof);
  // Rules that share no field and no cap can't affect each other, so each group is compared on its own: a waiting period
  // after foreclosure doesn't multiply the LTV matrix's combinations.
  const all = [...prules.map((r) => ({ r, side: "p" as const })), ...grules.map((r) => ({ r, side: "g" as const }))];
  // Cap rules are compared together when they limit the same thing (caps combine, the tightest winning); rules that rule
  // a loan out are compared with the others that test the same fields. A shared field like purpose doesn't join a
  // waiting period to the LTV matrix: each is compared with everything else equal.
  const keysOf = (r: RuleLike) => {
    if (r.effect === "cap" || r.effect === "adjust") return Object.keys({ ...r.caps, ...r.adjust }).flatMap((c) => [`cap:${c}`, `field:${prof.capFields[c as CapName]}`]);
    const m = new Map<string, unknown[]>(); fieldsIn(r.when as When, m);
    return [...m.keys()].map((f) => `in:${f}`);
  };
  const parent = all.map((_, i) => i), find = (i: number): number => parent[i] === i ? i : (parent[i] = find(parent[i]));
  const owner = new Map<string, number>();
  all.forEach((x, i) => { for (const k of keysOf(x.r)) { const o = owner.get(k); if (o === undefined) owner.set(k, i); else parent[find(i)] = find(o); } });
  const groups = new Map<number, typeof all>();
  all.forEach((x, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), x]));
  if (!groups.size) groups.set(-1, []);
  // Within a group, a side's ineligible rules that test only fields the group already tests apply too, so a cell one side
  // rules out elsewhere (a jumbo loan) isn't compared as if it lent there.
  const fieldsOf = (r: RuleLike) => { const m = new Map<string, unknown[]>(); fieldsIn(r.when as When, m); return [...m.keys()]; };
  const prepared = [...groups.values()].map((g) => {
    const own = { p: g.filter((x) => x.side === "p").map((x) => x.r), g: g.filter((x) => x.side === "g").map((x) => x.r) };
    const dimFields = new Set([...own.p, ...own.g].flatMap(fieldsOf));
    const scoped = (rules: RuleLike[], mine: RuleLike[]) => [...mine, ...rules.filter((r) => r.effect === "ineligible" && !mine.includes(r) && fieldsOf(r).every((f) => dimFields.has(f)))];
    return prepareGroup(product, guideline, scoped(prules, own.p), scoped(grules, own.g), prof);
  });
  // Count before building anything: the cells multiply with every field a group's rules test.
  const maxWork = opts.maxWork ?? MAX_COMPARISON_WORK;
  const count = prepared.reduce((n, g) => n + g.count, 0), work = prepared.reduce((n, g) => n + g.work, 0);
  if (work > maxWork || prepared.some((g) => g.count > MAX_COMPARISON_CELLS)) throw new ComparisonTooLarge(count, work, maxWork);
  const results = prepared.map((g) => g.run());
  // Groups that test the same field (a score floor) can report the same region; keep one.
  const regions = [...new Map(results.flatMap((r) => r.regions).map((r) => [r.summary, r])).values()].sort((a, b) => b.cells - a.cells);
  return { cellsCompared: count, differences: results.flatMap((r) => r.differences), regions };
}

/** One group of related rules: the combinations to try, and a function that compares them. */
function prepareGroup(product: z.infer<typeof FinancingProduct>, guideline: GuidelineT, prules: RuleLike[], grules: RuleLike[], prof: Profile) {
  const named = new Map<string, unknown[]>();
  for (const r of [...prules, ...grules]) fieldsIn(r.when as When, named);
  // Caps either side's rules name, and any cap on a field the rules test (a score floor, when rules test the score).
  const names = [...new Set([...[...prules, ...grules].flatMap((r) => Object.keys({ ...r.caps, ...r.adjust })),
    ...(Object.keys(prof.capFields) as CapName[]).filter((n) => named.has(prof.capFields[n]))])] as CapName[];
  const num = (v: unknown) => typeof v === "number" ? v : null;
  const path = (n: CapName) => prof.capPaths[n];
  const gBase: Caps = Object.fromEntries(names.map((n) => [n, num(path(n) && guideline.terms.find((t) => t.path === path(n))?.value)]));
  // A cap the guideline has no term for is unstated, not unlimited: compared only where its rules set it.
  const gStates = new Set(names.filter((n) => path(n) && guideline.terms.some((t) => t.path === path(n))));
  const pBase: Caps = Object.fromEntries(names.map((n) => [n, num(path(n) && valueAt(product, path(n)!))]));
  // Try each side's own limit on a field the rules test too (the product's 640 floor beside the rules' 580), where the
  // guideline states that limit: past a product's 97% CLTV, a guideline with no CLTV term has nothing to compare.
  for (const n of names) if (named.has(prof.capFields[n]) && gStates.has(n)) for (const b of [gBase[n], pBase[n]]) if (typeof b === "number") named.get(prof.capFields[n])!.push(b);
  const dims = [...named].map(([f, vals]) => [f, candidates(f, vals, prof.domains)] as const);
  // 0.90.0: weighted by each rule's leaf checks, not counted one per rule
  const count = dims.reduce((n, [, vals]) => n * vals.length, 1), work = count * Math.max(1, [...prules, ...grules].reduce((n, r) => n + ruleCost(r), 0));
  const run = () => {
    let cells: Record<string, unknown>[] = [{}];
    for (const [f, vals] of dims) { const next: Record<string, unknown>[] = []; for (const c of cells) for (const v of vals) next.push({ ...c, [f]: v }); cells = next; }
    const differences: CellComparison[] = [], comparedCells: Record<string, unknown>[] = [];
    for (const cell of cells) {
      const pred = (kind: "product" | "guideline", f: string, vals: unknown[]) => offered(kind === "product" ? product as never : {}, f, kind, guideline.terms, vals);
      // A value no rule names, where one side doesn't restrict the field and the other offers only the named values,
      // is a value outside that side's scope (the term comparison reports scope), not a difference in the rules.
      if (dims.some(([f, vals]) => cell[f] === OTHER && (() => { const ps = [pred("product", f, vals), pred("guideline", f, vals)]; return ps.some((x) => !x) && ps.some((x) => x && !x(OTHER)); })())) continue;
      const inScope = (kind: "product" | "guideline") => dims.every(([f, vals]) => pred(kind, f, vals)?.(cell[f]) ?? true);
      const g = inScope("guideline") ? capsIn(gBase, grules, cell, names, prof.capFields) : null;
      const p = inScope("product") ? capsIn(pBase, prules, cell, names, prof.capFields) : null;
      if (!g && !p) continue;
      comparedCells.push(cell);   // a cell at least one side lends in
      const diffs: CellComparison["differences"] = [];
      if (!g || !p) diffs.push({ cap: "offered", relation: p ? "looser" : "stricter", guideline: !!g, product: !!p });
      else for (const n of names) {
        if (prof.capFields[n] in cell && !SOFT_CAPS.has(n)) continue;   // the cell names the value itself, and both sides allow it
        const gv = g[n] ?? null, pv = p[n] ?? null;
        if (gv === null && !gStates.has(n)) continue;
        if (sameCap(gv, pv)) continue;
        diffs.push({ cap: n, relation: tighterThan(n, pv, gv) ? "stricter" : "looser", guideline: gv, product: pv });
      }
      if (diffs.length) differences.push({ cell, guideline: g ?? "ineligible", product: p ?? "not_offered", differences: diffs });
    }
    return { differences, regions: regionsOf(differences, dims, comparedCells, prof.domains) };
  };
  return { count, work, run };
}
