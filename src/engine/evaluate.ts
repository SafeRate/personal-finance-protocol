/**
 * The evaluator: screens a product against a shopper's context and explains every decision.
 * Unknown values never pass or fail silently: they produce "needs_info" with the missing field named.
 */
import { currencyMismatch } from "./caps";
import type { z } from "zod";
import { FIELDS, type FieldDef, type FieldId } from "../core/fields";
import { capExclusive, capValue, type ConditionGroupT, type ConditionT, type EligibilityRule, type PriceAdjustmentRuleT, type PriceAdjustmentT, dollars } from "../core/primitives";
import type { FinancingProduct } from "../core/financingProduct";
import { msg, type MessageT } from "../core/messages";
import { resolvePath, type Context } from "./resolve";
import { DERIVATIONS } from "./derivations";
import { loanCreditScore, minimumRange } from "./credit";
import { lookupLimit, TABLE_LIMITS } from "./limits";
import { productChecks, collateralChecks, ltvFieldFor, SCENARIO_KIND, type CheckKit } from "./productChecks";
import { checkGeography } from "./geo";

export type FieldUse = { field: string; value: unknown; from: string; estimate?: boolean };
type Cache = Map<string, FieldUse>;

/**
 * A household's only property is taken as the subject when the scenario doesn't name one (subjectAssetId). But a scenario
 * that states its subject's own price, appraisal or estimate is describing a property itself (a purchase of a new home):
 * then none of the household property's facts are mixed into it.
 */
const HOUSEHOLD_ONLY_PROPERTY = "household.assets[kind=property][only].";
const scenarioStatesSubjectValue = (ctx: Context) => {
  const subject = resolvePath(ctx, "scenario.collateral[kind=property][role=subject|_][only]") as Record<string, unknown> | undefined;
  return !!subject && ["purchasePriceCents", "appraisedValueCents", "estimatedValueCents"].some((k) => subject[k] != null);
};

/** Looks up a field's value and records where it came from. null counts as missing, never as zero. */
export function getField(ctx: Context, id: string, cache: Cache = new Map()): FieldUse {
  const hit = cache.get(id); if (hit) return hit;
  let use: FieldUse = { field: id, value: undefined, from: "missing" };
  if (id.startsWith("attr:")) {
    const v = ctx.inputs?.[id];
    if (v != null) use = { field: id, value: v, from: "inputs" };
    else {   // 0.101.0: or a value the scenario carries, without saying whose
      const attrs = resolvePath(ctx, "scenario.attributes") as { attributeId: string; value: unknown }[] | undefined;
      const hit = Array.isArray(attrs) ? attrs.find((a) => a.attributeId === id.slice(5)) : undefined;
      if (hit?.value != null) use = { field: id, value: hit.value, from: `scenario.attributes[attributeId=${hit.attributeId}]` };
    }
  } else {
    const def = (FIELDS as Record<string, FieldDef>)[id];
    if (!def) throw new Error(`unknown field ${id}`);
    for (const p of def.resolve ?? []) {
      if (p.startsWith(HOUSEHOLD_ONLY_PROPERTY) && scenarioStatesSubjectValue(ctx)) continue;
      const v = resolvePath(ctx, p); if (v !== undefined && v !== null) { use = { field: id, value: v, from: p }; break; }
    }
    if (use.from === "missing" && def.derive) {
      const d = DERIVATIONS[def.derive]((f) => getField(ctx, f, cache), ctx, def.inputs ?? []);
      if (d) {
        const upstreamEstimate = (def.inputs ?? []).some((f) => cache.get(f)?.estimate);
        use = { field: id, value: d.value, from: `derived(${(def.inputs ?? []).join(", ")})`, estimate: d.estimate || upstreamEstimate };
      }
    }
    if (use.from === "missing" && ctx.inputs?.[id] != null) use = { field: id, value: ctx.inputs[id], from: "inputs" };
  }
  cache.set(id, use);
  return use;
}

function test(def: FieldDef | undefined, op: string, actual: unknown, expected: unknown): boolean {
  const set = Array.isArray(actual) ? actual.map(String) : null;
  const exp = Array.isArray(expected) ? expected.map(String) : [String(expected)];
  if (set) {   // enum_set
    if (op === "eq" || op === "in") return exp.some((e) => set.includes(e));
    if (op === "ne" || op === "not_in") return !exp.some((e) => set.includes(e));
    return false;
  }
  const a = actual as number, e = expected as number;
  switch (op) {
    case "eq": return actual === expected;
    case "ne": return actual !== expected;
    case "lt": return a < e; case "lte": return a <= e; case "gt": return a > e; case "gte": return a >= e;
    case "in": return exp.includes(String(actual));
    case "not_in": return !exp.includes(String(actual));
    case "between": return a >= (expected as number[])[0] && a <= (expected as number[])[1];
  }
  return false;
}

type Tri = true | false | "unknown";
/** A self-reported band ({ range: [low, high] }): a check is decided only when both ends agree. */
const isBand = (v: unknown): v is { range: [number, number] } => !!v && typeof v === "object" && Array.isArray((v as { range?: unknown }).range);
function bandTest(def: FieldDef | undefined, op: string, band: { range: [number, number] }, expected: unknown): Tri {
  if (!["lt", "lte", "gt", "gte", "between"].includes(op) && band.range[0] !== band.range[1]) return "unknown";
  const lo = test(def, op, band.range[0], expected), hi = test(def, op, band.range[1], expected);
  return lo === hi ? lo : "unknown";
}
function evalWhen(when: unknown, ctx: Context, cache: Cache, used: FieldUse[]): Tri {
  const w = when as { field?: string; checks?: { op: string; value: unknown }[]; join?: "and" | "or"; conditions?: unknown[] };
  if (w.conditions) {
    const rs = w.conditions.map((c) => evalWhen(c, ctx, cache, used));
    if (w.join === "or") return rs.includes(true) ? true : rs.includes("unknown") ? "unknown" : false;
    return rs.includes(false) ? false : rs.includes("unknown") ? "unknown" : true;
  }
  const u = getField(ctx, w.field!, cache); used.push(u);
  if (u.value === undefined) return "unknown";
  const def = (FIELDS as Record<string, FieldDef>)[w.field!];
  if (isBand(u.value)) {
    const rs = w.checks!.map((c) => bandTest(def, c.op, u.value as { range: [number, number] }, c.value));
    return rs.includes(false) ? false : rs.includes("unknown") ? "unknown" : true;
  }
  return w.checks!.every((c) => test(def, c.op, u.value, c.value));
}

/**
 * Evaluates one condition or condition group against a context (0.100.0), the way rules are: true, false, or "unknown"
 * when a value it tests is missing (or a self-reported band spans a check). fieldsUsed says what it read and from where.
 * Pass one cache to evaluate a whole table of conditions against the same context, so each field resolves once.
 */
export function evaluateCondition(when: ConditionT | ConditionGroupT, ctx: Context, cache: Cache = new Map()): { result: true | false | "unknown"; fieldsUsed: FieldUse[] } {
  const fieldsUsed: FieldUse[] = [];
  return { result: evalWhen(when, ctx, cache, fieldsUsed), fieldsUsed };
}

/**
 * The price adjustments that apply to a scenario (0.100.0, experimental), as a quote would list them. A matching waiver
 * takes off the adjustments it names, or every agency adjustment for "agency" (not other waivers); the totals leave
 * waived ones out. An adjustment whose condition can't be decided is in `unknown`, with the fields to ask for.
 */
export function priceAdjustmentsFor(rules: PriceAdjustmentRuleT[] = [], ctx: Context, cache: Cache = new Map()):
  { applied: PriceAdjustmentT[]; unknown: { key: string; needs: string[] }[]; pointsDelta: number; rateDelta: number } {
  const matched: PriceAdjustmentRuleT[] = [], unknown: { key: string; needs: string[] }[] = [];
  for (const r of rules) {
    const { result, fieldsUsed } = evaluateCondition(r.when, ctx, cache);
    if (result === true) matched.push(r);
    else if (result === "unknown") unknown.push({ key: r.key, needs: [...new Set(fieldsUsed.filter((u) => u.value === undefined || isBand(u.value)).flatMap((u) => toAsk(ctx, u.field, cache)))] });
  }
  const waiverOf = (r: PriceAdjustmentRuleT) => matched.find((w) => w !== r && w.waives && !r.waives
    && (w.waives === "agency" ? r.source === "agency" : w.waives.includes(r.key)));
  let pointsDelta = 0, rateDelta = 0;
  const applied = matched.map((r): PriceAdjustmentT => {
    const by = waiverOf(r);
    if (!by) { pointsDelta += r.pointsDelta ?? 0; rateDelta += r.rateDelta ?? 0; }
    return { key: r.key, label: r.label ?? r.key, source: r.source, ...(r.pointsDelta != null && { pointsDelta: r.pointsDelta }), ...(r.rateDelta != null && { rateDelta: r.rateDelta }),
      ...(r.waives && { waives: r.waives }), ...(by && { waived: true, waivedBy: by.key }) };
  });
  // three decimals, so 0.25 + 0.125 doesn't print as 0.37500000000000006
  return { applied, unknown, pointsDelta: Math.round(pointsDelta * 1000) / 1000, rateDelta: Math.round(rateDelta * 1000) / 1000 };
}

const fmt = (field: string, v: unknown) => {
  const t = (FIELDS as Record<string, FieldDef>)[field]?.type;
  if (t === "cents" && typeof v === "number") return dollars(v);
  if (t === "pct" && typeof v === "number") return `${v}%`;
  if (isBand(v)) return `${v.range[0]}–${v.range[1]} (a band)`;
  return String(v);
};

/** The fields to ask for when a field is missing: a derived field's askFor inputs that are missing too, or the field. */
function toAsk(ctx: Context, field: string, cache: Cache): string[] {
  const ask = (FIELDS as Record<string, FieldDef>)[field]?.askFor;
  const missing = (ask ?? []).filter((f) => getField(ctx, f, cache).value === undefined);
  return missing.length ? missing : [field];
}

export type Decision = "eligible" | "ineligible" | "needs_info";
/** caps: the tightest limit per cap; exclusiveCaps: the caps whose tightest limit must not be reached. */
export type Evaluation = { decision: Decision; messages: MessageT[]; fieldsUsed: FieldUse[]; caps: Record<string, number>; exclusiveCaps?: string[];
  /** Percentage points matching adjust rules move a limit by (summed), e.g. { maxLtv: -15 }. */
  adjustments?: Record<string, number> };

/** Rules only: ineligible matches, caps (tightest wins), and unknowns. */
export function evaluateRules(rules: z.infer<typeof EligibilityRule>[] = [], ctx: Context, cache: Cache = new Map()): Evaluation {
  const messages: MessageT[] = [], used: FieldUse[] = [], caps: Record<string, number> = {}, exclusive = new Set<string>(), adjustments: Record<string, number> = {};
  rules.forEach((r, i) => {
    const before = used.length;
    const res = evalWhen(r.when, ctx, cache, used);
    const these = used.slice(before);
    const detail = these.map((u) => `${u.field} = ${fmt(u.field, u.value)}`).join(", ");
    if (res === "unknown") {
      // a missing value, or a self-reported band that spans the check: either way the rule needs the value itself
      for (const u of these.filter((x) => x.value === undefined || isBand(x.value))) for (const f of toAsk(ctx, u.field, cache))
        messages.push(msg("eligibility.needs_field", { content: `Need ${f} to apply rule ${r.key}.`, field: f, path: `rules[key=${r.key}]`, severity: "advisory", type: "warning" }));
    } else if (res && r.effect === "ineligible") {
      messages.push(msg("eligibility.rule_ineligible", { content: `${r.note ?? `Rule ${r.key}`}: ${detail}.`, path: `rules[key=${r.key}]` }));
    } else if (res && r.effect === "cap") {
      for (const [k, c] of Object.entries(r.caps ?? {})) {
        const v = capValue(c), x = capExclusive(c), cur = caps[k];
        // Tighter wins; at the same number, a limit the value must stay short of is tighter.
        const tighter = cur === undefined || (k.startsWith("min") ? v > cur : v < cur) || (v === cur && x);
        if (tighter) { caps[k] = v; if (x) exclusive.add(k); else exclusive.delete(k); }
      }
      messages.push(msg("eligibility.rule_cap", { content: `${r.note ?? `Rule ${r.key}`} applies (${detail}): ${JSON.stringify(r.caps)}.`, path: `rules[key=${r.key}]`, type: "info", severity: "advisory" }));
    } else if (res && r.effect === "adjust") {
      for (const [k, v] of Object.entries(r.adjust ?? {})) adjustments[k] = (adjustments[k] ?? 0) + (v as number);
      messages.push(msg("eligibility.rule_cap", { content: `${r.note ?? `Rule ${r.key}`} applies (${detail}): ${JSON.stringify(r.adjust)} percentage points.`, path: `rules[key=${r.key}]`, type: "info", severity: "advisory" }));
    }
  });
  return { decision: decide(messages), messages, fieldsUsed: used, caps, ...(exclusive.size ? { exclusiveCaps: [...exclusive] } : {}),
    ...(Object.keys(adjustments).length ? { adjustments } : {}) };
}

/** A screening's decision from its messages: a blocking error is ineligible, a missing value or limit needs information. */
export function decide(messages: MessageT[]): Decision {
  if (messages.some((m) => m.type === "error" && m.severity === "blocking")) return "ineligible";
  if (messages.some((m) => m.code === "eligibility.needs_field" || m.code === "eligibility.limit_unknown")) return "needs_info";
  return "eligible";
}

/**
 * Excess interested-party contributions (an inducement to purchase) come off the price before LTV is measured. The limit
 * is the product's maxConcessionPct, narrowed by rules (which may test the LTV before the reduction, as tiers by LTV do);
 * the reduced value basis then goes in the cache, so every later LTV and CLTV, in base checks and rules, uses it.
 */
function applyConcessions(p: z.infer<typeof FinancingProduct>, rp: Extract<z.infer<typeof FinancingProduct>["collateral"][number], { kind: "real_property" }>,
  ctx: Context, cache: Cache, messages: MessageT[]) {
  const hasRule = p.rules?.some((r) => r.caps?.maxConcessionPct !== undefined);
  if (rp.maxConcessionPct == null && !hasRule) return;
  const purpose = getField(ctx, "purpose", cache).value;
  if (purpose !== "purchase" && purpose !== "purchase_piggyback") return;
  const pct = getField(ctx, "sellerConcessionPct", cache).value as number | undefined;
  const price = getField(ctx, "purchasePriceCents", cache).value as number | undefined;
  const basis = getField(ctx, "ltvValueBasisCents", cache);
  if (pct == null || !pct || price == null || typeof basis.value !== "number") return;
  // The tier: rules evaluated on the LTV before any reduction, in a cache of their own.
  const tier = evaluateRules(p.rules, ctx, new Map(cache));
  const limits = [rp.maxConcessionPct ?? Infinity, tier.caps.maxConcessionPct ?? Infinity];
  const limit = Math.min(...limits);
  if (!Number.isFinite(limit)) return;
  const of = rp.concessionBasis === "purchase_price" ? price : basis.value;
  const excess = Math.round((pct / 100) * price - (limit / 100) * of);
  if (excess <= 0) return;
  // Excess concessions come off the sales price, and LTV uses the lower of that reduced price or the appraisal, so an
  // appraisal already below the reduced price is unchanged. Fannie Mae Selling Guide B3-4.1-02 (section dated
  // 2025-05-07, checked 2026-12-01): sales concessions "must be deducted from the property's sales price and the lower
  // of the reduced sales price or appraised value must be used to calculate LTV/CLTV ratios".
  const reduced = Math.min(price - excess, basis.value);
  cache.set("ltvValueBasisCents", { field: "ltvValueBasisCents", value: reduced, from: `${basis.from}, less ${fmt("loanAmountCents", excess)} of excess concessions`, estimate: basis.estimate });
  messages.push(msg("eligibility.concessions_reduce_price", { field: "sellerConcessionPct", type: "warning", severity: "advisory",
    content: `Seller concessions of ${pct}% are above the ${limit}% limit: the excess, ${fmt("loanAmountCents", excess)}, comes off the price, and LTV is measured against ${fmt("loanAmountCents", reduced)}.` }));
}

/** Screens a financing product: base eligibility (geography, occupancy, property, purpose, residency, score, DTI, LTV, amount) plus its rules. */
export function screenFinancingProduct(p: z.infer<typeof FinancingProduct>, context: Context): Evaluation {
  // A mortgage product says which lien it would be, which decides what its CLTV adds up.
  const ctx: Context = p.extension.vertical === "mortgage" ? { ...context, lienPosition: p.extension.lienPosition } : context;
  // Every amount in a product is in its currency, and every amount in a scenario in the scenario's: across two
  // currencies no amount is compared, cent for cent or otherwise.
  // the same currency rule as deposits and insurance: an omitted currency is USD, on either side
  const wrongCurrency = currencyMismatch(p.currency, ctx);
  if (wrongCurrency) { const messages = [wrongCurrency]; return { decision: decide(messages), messages, fieldsUsed: [], caps: {} }; }
  const cache: Cache = new Map(), messages: MessageT[] = [], used: FieldUse[] = [];
  const get = (f: FieldId) => { const u = getField(ctx, f, cache); used.push(u); return u; };
  const needInto = (sink: MessageT[], u: FieldUse) => { for (const f of toAsk(ctx, u.field, cache)) sink.push(msg("eligibility.needs_field", { content: `Need ${f}.`, field: f, severity: "advisory", type: "warning" })); };
  const need = (u: FieldUse) => needInto(messages, u);
  const block = (code: Parameters<typeof msg>[0], u: FieldUse, content: string) => messages.push(msg(code, { content, field: u.field, path: u.from }));
  /** False only when the product accepts every value the field can take, so the value can't change the decision. */
  const restricts = (f: FieldId, allowed: readonly string[]) => { const all = (FIELDS as Record<string, FieldDef>)[f].values; return !all || all.some((v) => !allowed.includes(v)); };
  const asOfDate = ctx.asOf ?? (resolvePath(ctx, "scenario.asOf") as string | undefined) ?? new Date().toISOString().slice(0, 10);
  /** The checks' kit, writing to a set of messages and fields used: the screening's own, or a trial's (one collateral). */
  const kitFor = (sink: MessageT[], usedSink: FieldUse[]): CheckKit => ({
    get: (f) => { const u = getField(ctx, f, cache); usedSink.push(u); return u; },
    need: (u) => needInto(sink, u), block: (code, u, content) => sink.push(msg(code, { content, field: u.field, path: u.from })),
    blockAt: (code, path, content) => sink.push(msg(code, { content, path })),
    note: (code, content) => sink.push(msg(code, { content, type: "warning", severity: "advisory" })),
    flag: (code, content) => sink.push(msg(code, { content, type: "warning", severity: "advisory" })),
    estimate: (field, content) => sink.push(msg("eligibility.value_is_estimate", { content, field, type: "warning", severity: "advisory" })),
    limits: ctx.limits ?? [], asOf: asOfDate, ctx });

  // The loan's score under this product's credit policy (models, bureaus, merge), which rules and caps then use too.
  const credit = p.borrower.credit;
  const noCreditCheck = p.extension.vertical === "student" && p.extension.source === "federal";   // federal student loans don't check credit
  const ls = noCreditCheck ? { kind: "missing" as const, content: "" } : loanCreditScore(credit, ctx);
  // The minimum a score (or a band, low to high) must meet: the model's own when the model is known; otherwise it fails
  // only below every accepted model's minimum, passes only at or above all of them, and in between the model decides.
  const checkFloor = (u: FieldUse, low: number, high: number, model: string | undefined, what: string) => {
    const { lowest, highest } = minimumRange(credit, model);
    const forModel = model && credit.modelMinimums?.some((m) => m.model === model) ? ` for ${model}` : "";
    if (lowest != null && high < lowest) block("eligibility.score_below_min", u, `${what} is below the ${lowest} minimum${forModel}${!model && lowest !== highest ? " for every accepted model" : ""}.`);
    else if (highest != null && low < highest) messages.push(msg("eligibility.needs_field", { field: "creditScore", severity: "advisory", type: "warning",
      content: low !== high ? `The score band ${low}–${high} spans the ${lowest === highest ? highest : `${lowest ?? "no"} to ${highest}`} minimum: need the score${lowest === highest ? "" : " and its model"}.`
        : `Score ${low} meets some accepted models' minimums (${lowest ?? "none"} to ${highest}) but not others: need the score's model.` }));
  };
  if (noCreditCheck) { /* nothing to check */ }
  else if (ls.kind === "band") {
    const band: FieldUse = { field: "creditScore", value: { range: [ls.low, ls.high] }, from: ls.from };
    cache.set("creditScore", band); used.push(band);
    checkFloor(band, ls.low, ls.high, ls.model, `A score of ${ls.low}–${ls.high}`);
  } else if (ls.kind === "score") {
    const score: FieldUse = { field: "creditScore", value: ls.value, from: ls.from };
    cache.set("creditScore", score); used.push(score);
    // An average the product doesn't say how to round, just under the minimum: rounding would decide it, so it's asked
    // about (needs_info), never failed on the exact average.
    const floor = minimumRange(credit, ls.model).lowest;
    if (ls.unstatedRounding && floor != null && ls.value < floor && Math.ceil(ls.value) >= floor)
      messages.push(msg("eligibility.needs_field", { field: "creditScore", severity: "advisory", type: "warning",
        content: `The borrowers' average score is ${ls.value}, just under the ${floor} minimum; rounded up it would meet it. The product doesn't say how its average is rounded (loanScore.averageRounding), so that decides it.` }));
    else checkFloor(score, ls.value, ls.value, ls.model, `Score ${ls.value}`);
    for (const r of ls.roleChecks) if (r.minScore != null && r.score < r.minScore)
      block("eligibility.score_below_min", { field: "creditScore", value: r.score, from: `household.people[id=${r.personId}].creditScores` },
        `The ${r.role.replace(/_/g, " ")}'s score ${r.score} is below the ${r.minScore} minimum for that role.`);
  } else if (ls.kind === "no_score") {
    // Confirmed no score, not unknown: refused when the product needs one, otherwise eligible on the product's conditions.
    const none: FieldUse = { field: "creditScore", value: undefined, from: "no_score" };
    cache.set("creditScore", none); used.push(none);
    if (ls.allowed === "no") block("eligibility.no_score_not_accepted", none, ls.content);
    else messages.push(msg("eligibility.no_score_conditions", { content: ls.content, field: "creditScore", type: "warning", severity: "advisory" }));
  } else {
    // No score this policy accepts: rules and caps see it as missing too, never a score the policy rejects.
    const missing: FieldUse = { field: "creditScore", value: undefined, from: "missing" };
    cache.set("creditScore", missing);
    if (ls.kind === "model_not_accepted")
      messages.push(msg("eligibility.score_model_not_accepted", { content: ls.content, field: "creditScore", type: "warning", severity: "advisory" }));
    if (credit.minScore != null || credit.modelMinimums?.length) {
      used.push(missing);
      messages.push(msg("eligibility.needs_field", { content: ls.content, field: "creditScore", severity: "advisory", type: "warning" }));
    }
  }

  // The collateral that applies. A product's collateral list is a choice: it lends against any one of them. So the
  // scenario's own collateral picks the entries to screen (plus any unsecured option); when it offers none of them, each
  // is tried. With several to try, the first that passes is used, else the first that only needs information.
  const offered = new Set(((ctx.scenario as { collateral?: { kind: string; role?: string }[] } | undefined)?.collateral ?? [])
    .filter((c) => c.role !== "existing").map((c) => c.kind));
  const matching = p.collateral.filter((c) => offered.has(SCENARIO_KIND[c.kind]));
  const candidates = matching.length ? [...matching, ...p.collateral.filter((c) => c.kind === "none")] : p.collateral;
  // Concessions reduce the value LTV is measured on, after the score is known (rules that set the limit may test it).
  const rp = candidates.find((c) => c.kind === "real_property");
  if (rp?.kind === "real_property") applyConcessions(p, rp, ctx, cache, messages);

  const state = get("state");
  if (state.value === undefined) need(state);
  const geo = checkGeography(p.geo, get, ctx);
  if (geo.blocked) block("eligibility.state_not_offered", geo.blocked.use, geo.blocked.content);
  for (const u of geo.needs) need(u);
  // Purpose for every vertical, qualifiers, revolving limits, and the collateral's own terms: see productChecks.ts.
  productChecks(p, kitFor(messages, used));
  let collateral = candidates[0];
  if (candidates.length === 1) collateralChecks(p, collateral, kitFor(messages, used));
  else {
    const trials = candidates.map((c) => { const m: MessageT[] = [], u: FieldUse[] = []; collateralChecks(p, c, kitFor(m, u)); return { c, m, u, d: decide(m) }; });
    const pick = trials.find((t) => t.d === "eligible") ?? trials.find((t) => t.d === "needs_info") ?? trials[0];
    collateral = pick.c; messages.push(...pick.m); used.push(...pick.u);
  }
  const res = get("residency");
  if (res.value === undefined) { if (restricts("residency", p.borrower.residencies)) need(res); }
  else if (!p.borrower.residencies.includes(res.value as never)) block("eligibility.residency_not_allowed", res, `${res.value} borrowers aren't eligible.`);
  if (p.borrower.dti?.max != null) {
    const dti = get("dti");
    if (dti.value === undefined) need(dti);
    else if ((dti.value as number) > p.borrower.dti.max) block("eligibility.dti_above_max", dti, `DTI ${dti.value}% is above the ${p.borrower.dti.max}% maximum.`);
  }
  if (p.terms.structure === "installment") {
    // Each end of the range is cents or a published limit, resolved from limit tables by county and unit count.
    type End = { cents: number; exclusive: boolean; label: string } | null | "unresolved";
    const r = p.terms.amountCents;
    const asOf = ctx.asOf ?? (resolvePath(ctx, "scenario.asOf") as string | undefined) ?? new Date().toISOString().slice(0, 10);
    const resolveEnd = (b: typeof r.min): End => {
      if (b == null) return null;
      if (typeof b === "number") return { cents: b, exclusive: false, label: fmt("loanAmountCents", b) };
      if (b.ref === "county_va_none") return null;
      if (!(TABLE_LIMITS as readonly string[]).includes(b.ref)) return null;   // a shopper-specific figure: not checked here
      const county = b.ref === "hecm_national_limit" ? undefined : get("countyFips"), units = b.ref === "hecm_national_limit" ? undefined : get("units");
      if (county && county.value === undefined) { need(county); return "unresolved"; }
      if (units && units.value === undefined) { need(units); return "unresolved"; }
      const hit = lookupLimit(ctx.limits ?? [], b.ref, asOf, county?.value as string | undefined, units?.value as number | undefined);
      if (!hit) {
        messages.push(msg("eligibility.limit_unknown", { content: `No ${b.ref} table covers ${county ? `county ${county.value}, ${units!.value} unit(s), ` : ""}on ${asOf}.`, field: "loanAmountCents", type: "warning", severity: "advisory" }));
        return "unresolved";
      }
      return { cents: hit.valueCents, exclusive: !!b.exclusive, label: `the ${b.ref.replace(/_/g, " ")} limit of ${fmt("loanAmountCents", hit.valueCents)}${hit.key ? ` (${hit.key}, ${hit.tableId})` : ` (${hit.tableId})`}` };
    };
    const lo = resolveEnd(r.min), hi = resolveEnd(r.max);
    if (lo !== null || hi !== null) {
      const amt = get("loanAmountCents");
      if (amt.value === undefined) need(amt);
      else {
        // Each end that resolved is checked on its own: an amount below a stated minimum fails whatever the maximum turns out to be.
        const a = amt.value as number;
        if (lo && lo !== "unresolved" && (lo.exclusive ? a <= lo.cents : a < lo.cents))
          block("eligibility.amount_out_of_range", amt, `Loan amount ${fmt("loanAmountCents", a)} is not ${lo.exclusive ? "above" : "at least"} ${lo.label}.`);
        if (hi && hi !== "unresolved" && (hi.exclusive ? a >= hi.cents : a > hi.cents))
          block("eligibility.amount_out_of_range", amt, `Loan amount ${fmt("loanAmountCents", a)} is above ${hi.label}.`);
      }
    }
  }
  const rules = evaluateRules(p.rules, ctx, cache);
  messages.push(...rules.messages); used.push(...rules.fieldsUsed);
  // An adjustment moves the limit that would otherwise apply: the tightest cap, or the product's own maximum.
  const base = { maxLtv: "ltv" in collateral ? collateral.ltv.max : undefined, maxCltv: collateral.kind === "real_property" ? collateral.cltv?.max : undefined } as Record<string, number | null | undefined>;
  for (const [cap, adj] of Object.entries(rules.adjustments ?? {})) {
    const rule = rules.caps[cap] ?? Infinity, own = base[cap] ?? Infinity, from = Math.min(rule, own);
    if (!Number.isFinite(from)) continue;
    // The limit moved keeps the exclusivity of whichever limit won: the product's own maximum is inclusive.
    if (own < rule && rules.exclusiveCaps?.includes(cap)) {
      const rest = rules.exclusiveCaps.filter((c) => c !== cap);
      rules.exclusiveCaps = rest.length ? rest : undefined;
    }
    rules.caps[cap] = from + adj;
  }
  for (const [cap, limit] of Object.entries(rules.caps)) {
    // An LTV cap applies to the LTV of the collateral that applies: a home, a vehicle, a vessel, a manufactured home, a deposit.
    const ltvField: FieldId = ltvFieldFor(collateral) ?? "ltv";
    const field = ({ maxLtv: ltvField, maxCltv: "cltv", maxDti: "dti", maxLoanAmountCents: "loanAmountCents", minCreditScore: "creditScore",
      minReservesMonths: "reservesMonths", maxCashOutCents: "cashOutCents" } as Record<string, FieldId>)[cap];
    const u = field && getField(ctx, field, cache);
    if (!u) continue;
    const strict = rules.exclusiveCaps?.includes(cap);
    const fails = (v: number) => cap.startsWith("min") ? (strict ? v <= limit : v < limit) : (strict ? v >= limit : v > limit);
    // A cap on a value that's missing is unknown, never a pass; a band decides only when both ends agree.
    if (u.value === undefined) { need(u); continue; }
    if (isBand(u.value)) {
      const [lo, hi] = u.value.range;
      if (fails(lo) && fails(hi)) block("eligibility.cap_exceeded", u, `${field} ${fmt(field, u.value)} is outside a rule's cap of ${fmt(field, limit)}.`);
      else if (fails(lo) || fails(hi)) messages.push(msg("eligibility.needs_field", { content: `${field} ${fmt(field, u.value)} spans a rule's cap of ${fmt(field, limit)}: need the value.`, field, severity: "advisory", type: "warning" }));
      continue;
    }
    if (fails(u.value as number))
      block("eligibility.cap_exceeded", u, `${field} ${fmt(field, u.value)} ${strict ? `isn't ${cap.startsWith("min") ? "above" : "below"}` : "exceeds"} a rule's cap of ${fmt(field, limit)}.`);
  }
  const dedup = [...new Map(used.map((u) => [u.field, u])).values()];
  return { decision: decide(messages), messages, fieldsUsed: dedup, caps: rules.caps, ...(rules.exclusiveCaps ? { exclusiveCaps: rules.exclusiveCaps } : {}),
    ...(rules.adjustments ? { adjustments: rules.adjustments } : {}) };
}
