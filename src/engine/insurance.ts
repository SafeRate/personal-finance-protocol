/**
 * Screens an insurance product: the line and state, the carrier's risk appetite (property types, construction, roof
 * age, claims), how many drivers and vehicles it covers, the coverages wanted, the most the shopper will pay as a
 * deductible for each peril (a percentage deductible converted against the dwelling limit), its rules, and its risk questions as
 * asked in the shopper's state (its question set, the state's differences, what it omits and adds).
 *
 * Questions are asked of each subject they're about: each driver, each vehicle, the home. Answers come from the
 * household (each person's and asset's attributes); without a household, a single answer per question can be given as
 * an input keyed attr:<id>. A missing answer asks for it, naming the subject: attr:<id>@<subject id>. Rules about one
 * kind of subject run for each of them, so one driver's record is enough to decline. A question the state prohibits is
 * never asked and is listed in `questions.notPermitted`.
 */
import type { z } from "zod";
import type { InsuranceProduct } from "../extensions/insurance";
import { msg, type MessageT } from "../core/messages";
import type { Attribute } from "../core/primitives";
import { evaluateRules, getField, type Evaluation, type FieldUse, decide } from "./evaluate";
import type { Context } from "./resolve";
import { resolveQuestionnaire, type QuestionSetT } from "../extensions/questionSets";
import { REGISTRY, questionConditionHolds } from "../extensions/attributeRegistry";
import { checkGeography } from "./geo";
import { currencyMismatch, enforceCaps } from "./caps";
import { dollars } from "../core/primitives";
import { deductibleCents, type PerilT } from "../core/propertyInsurance";

/** The windstorm perils: a policy that lists no deductible for one applies its all-other-perils deductible. */
const WINDSTORM: PerilT[] = ["wind_hail", "named_storm", "hurricane"];

type Product = z.infer<typeof InsuranceProduct>;
type AttributeT = z.infer<typeof Attribute>;
export type InsuranceScreening = Evaluation & { questions: { asked: string[]; notPermitted: { attributeId: string; source: string }[]; issues: string[] } };
type Subject = { ref: string; kind: AttributeT["subject"]; roles: string[]; answers: Record<string, unknown> };

/** Whether a question's condition holds on a subject's answers (keyed attr:<id>), as planQuestions decides it. */
const holds = (when: unknown, answers: Record<string, unknown>) => questionConditionHolds(when, (f) => answers[f]);

/**
 * The people a line's person questions and rules are about, when a question doesn't name roles: the drivers for auto
 * and boat (whoever operates the vehicle), the insured for every other line (homeowners, renters, umbrella...).
 */
export const personRolesFor = (line: Product["line"]): string[] => line === "auto" || line === "boat" ? ["driver"] : ["insured"];

/**
 * The household's people and assets as subjects, each with its answers keyed attr:<id>. A policy insures one property:
 * the one the scenario names (subjectAssetId), or the household's only property. With several and none named, no
 * property is a subject, so its questions are asked rather than answered from the wrong home.
 */
function subjectsOf(ctx: Context): Subject[] {
  type Attr = { value: { attributeId: string; value: unknown } };
  const h = ctx.household as { people?: { id: string; roles: string[]; attributes?: Attr[] }[]; assets?: { id: string; kind: string; attributes?: Attr[] }[] } | undefined;
  const answers = (as?: Attr[]) => Object.fromEntries((as ?? []).map((a) => [`attr:${a.value.attributeId}`, a.value.value]));
  const named = (ctx.scenario as { subjectAssetId?: string } | undefined)?.subjectAssetId;
  const properties = (h?.assets ?? []).filter((a) => a.kind === "property");
  const insured = named ? properties.filter((a) => a.id === named) : properties.length === 1 ? properties : [];
  return [
    ...(h?.people ?? []).map((p) => ({ ref: p.id, kind: "person" as const, roles: p.roles, answers: answers(p.attributes) })),
    ...[...insured, ...(h?.assets ?? []).filter((a) => a.kind === "vehicle" || a.kind === "vessel")]
      .map((a) => ({ ref: a.id, kind: a.kind as Subject["kind"], roles: [], answers: answers(a.attributes) })),
  ];
}

export function screenInsuranceProduct(p: Product, ctx: Context, sets: QuestionSetT[] = [], registry: AttributeT[] = REGISTRY): InsuranceScreening {
  const cache = new Map<string, FieldUse>(), messages: MessageT[] = [], used: FieldUse[] = [];
  const get = (f: string) => { const u = getField(ctx, f, cache); used.push(u); return u; };
  const need = (field: string, content = `Need ${field}.`) => { if (!messages.some((m) => m.field === field && m.code === "eligibility.needs_field")) messages.push(msg("eligibility.needs_field", { content, field, severity: "advisory", type: "warning" })); };
  const block = (code: Parameters<typeof msg>[0], u: FieldUse, content: string) => messages.push(msg(code, { content, field: u.field, path: u.from }));
  const reg = new Map(registry.map((a) => [a.id, a]));
  const inputs = Object.fromEntries(Object.entries(ctx.inputs ?? {}).filter(([k]) => k.startsWith("attr:")));
  const subjects = subjectsOf(ctx);
  const personRoles = personRolesFor(p.line);
  /** The subjects of a kind the policy is about: people in the line's roles (or the roles given), every asset of the kind. */
  const subjectsOfKind = (kind: Subject["kind"] | undefined, roles?: string[]) => {
    const want = roles ?? (kind === "person" ? personRoles : undefined);
    return subjects.filter((s) => s.kind === kind && (!want || want.some((r) => s.roles.includes(r))));
  };
  /** The subjects a question is about: of its attribute's kind, with the roles it names (else the line's, for person questions). */
  const subjectsFor = (attributeId: string, roles?: string[]) => {
    const a = reg.get(attributeId);
    return a ? subjectsOfKind(a.subject, roles) : [];
  };
  /** One answer for a question: from its subject when there's exactly one, else from the inputs. */
  const answer = (attributeId: string): FieldUse => {
    const ss = subjectsFor(attributeId);
    const v = ss.length === 1 ? ss[0].answers[`attr:${attributeId}`] : undefined;
    if (v !== undefined) { const u = { field: `attr:${attributeId}`, value: v, from: `household subject ${ss[0].ref}` }; used.push(u); return u; }
    return get(`attr:${attributeId}`);
  };

  const sc = ctx.scenario as { vertical?: string; coverages?: { kind: string; limitCents?: number; deductibleCents?: number }[]; maxDeductibles?: { peril: PerilT; maxCents: number }[] } | undefined;
  // The line of insurance wanted: a scenario that doesn't say can't be matched to a line, so it's asked for.
  if (!sc?.vertical) need("vertical", "Need vertical: the line of insurance wanted.");
  else if (sc.vertical !== p.line) block("eligibility.line_not_offered", { field: "vertical", value: sc.vertical, from: "scenario.vertical" }, `This is a ${p.line} policy, not ${sc.vertical}.`);
  const currency = currencyMismatch(p.currency, ctx);
  if (currency) messages.push(currency);

  const state = get("state");
  if (state.value === undefined) need("state");
  const geo = checkGeography(p.geo, get, ctx);
  if (geo.blocked) block("eligibility.state_not_offered", geo.blocked.use, geo.blocked.content);
  for (const u of geo.needs) need(u.field);

  // ---- risk appetite
  const risk = p.risk;
  if (risk?.propertyTypes) {
    const u = get("propertyType");
    if (u.value === undefined) need("propertyType");
    else if (!risk.propertyTypes.includes(String(u.value))) block("eligibility.risk_not_accepted", u, `The carrier doesn't write ${String(u.value).replace(/_/g, " ")} properties.`);
  }
  const most = (attr: string, max: number | undefined, what: string, unit = "") => {
    if (max == null) return;
    const u = answer(attr);
    if (u.value === undefined) return need(u.field);
    if ((u.value as number) > max) block("eligibility.risk_not_accepted", u, `${what} ${u.value}${unit} is above the carrier's ${max}${unit} limit.`);
  };
  most("roof_age_years", risk?.maxRoofAgeYears, "Roof age", " years");
  most("claims_5y", risk?.maxClaims5y, "Claims in the last 5 years");
  if (risk?.constructionTypes) {
    const u = answer("construction_type");
    if (u.value === undefined) need(u.field);
    else if (!risk.constructionTypes.includes(String(u.value))) block("eligibility.risk_not_accepted", u, `The carrier doesn't write ${String(u.value).replace(/_/g, " ")} construction.`);
  }

  // ---- how many drivers and vehicles the policy covers
  const count = (label: string, n: number, r?: { min?: number | null; max?: number | null }) => {
    if (!r || !subjects.length) return;
    if ((r.min != null && n < r.min) || (r.max != null && n > r.max))
      block("eligibility.subject_count_out_of_range", { field: label, value: n, from: "household" }, `${n} ${label} is outside the policy's ${r.min ?? 0}–${r.max ?? "any"}.`);
  };
  count("drivers", subjects.filter((s) => s.kind === "person" && s.roles.includes("driver")).length, p.subjectsPerPolicy?.drivers);
  count("vehicles", subjects.filter((s) => s.kind === "vehicle").length, p.subjectsPerPolicy?.vehicles);

  // ---- the coverages wanted
  for (const want of sc?.coverages ?? []) {
    const offer = p.coverages.find((c) => c.kind === want.kind);
    const u = { field: `coverage:${want.kind}`, value: want, from: "scenario.coverages" };
    if (!offer) { block("eligibility.coverage_not_offered", u, `The policy doesn't offer ${want.kind.replace(/_/g, " ")} coverage.`); continue; }
    let range: { min?: number | null; max?: number | null } | undefined;
    if ("ref" in offer.limitCents) {
      // A limit set by reference is that amount (times pct, else all of it), so the limit wanted must be it exactly: a
      // share of the dwelling limit wanted, the home's replacement cost (an input, replacementCostCents, from the
      // carrier's or an estimator's figure), or the loan amount. Without the amount, it's asked for.
      const { ref, pct } = offer.limitCents;
      if (want.limitCents != null) {
        const base: FieldUse = ref === "pct_of_dwelling"
          ? { field: "coverage:dwelling", value: sc?.coverages?.find((c) => c.kind === "dwelling")?.limitCents, from: "scenario.coverages" }
          : ref === "loan_amount" ? get("loanAmountCents")
          : { field: "replacementCostCents", value: ctx.inputs?.replacementCostCents ?? undefined, from: "inputs" };
        if (typeof base.value !== "number") need(base.field, ref === "pct_of_dwelling" ? `Need the dwelling limit: the ${want.kind.replace(/_/g, " ")} limit is ${pct}% of it.` : `Need ${base.field}: the ${want.kind.replace(/_/g, " ")} limit is set by it.`);
        // Replacement cost and the loan amount are what the coverage must reach: a floor, so $400,000 on a $400,001
        // estimate is short by a dollar, but more is fine. A share of the dwelling limit is a ceiling. A coverage that
        // states its own min or max percentage would add the other side; none does yet.
        else if (ref !== "pct_of_dwelling" || pct != null) { const v = Math.round(base.value * (pct ?? 100) / 100); range = ref === "pct_of_dwelling" ? { max: v } : { min: v }; }
      }
    } else range = offer.limitCents;
    const out = (v: number | undefined, r?: { min?: number | null; max?: number | null }) => v != null && !!r && ((r.min != null && v < r.min) || (r.max != null && v > r.max));
    if (out(want.limitCents, range))
      block("eligibility.coverage_out_of_range", u, `A ${want.kind.replace(/_/g, " ")} limit of ${dollars(want.limitCents!)} is outside ${dollars(range!.min ?? 0)}–${range!.max != null ? dollars(range!.max) : "no maximum"}.`);
    if (out(want.deductibleCents, offer.deductibleCents))
      block("eligibility.coverage_out_of_range", u, `A ${want.kind.replace(/_/g, " ")} deductible of ${dollars(want.deductibleCents!)} is outside ${dollars(offer.deductibleCents!.min ?? 0)}–${offer.deductibleCents!.max != null ? dollars(offer.deductibleCents!.max) : "no maximum"}.`);
  }

  // ---- the most the shopper will pay as a deductible, by peril
  // A percentage deductible is converted against the dwelling limit wanted, in whole cents (deductibleCents). The
  // policy fits if any deductible it offers for the peril is within the maximum. A windstorm peril the policy lists no
  // deductible for takes its all-other-perils deductible; a peril with neither isn't compared (earthquake, which a
  // homeowners policy may not cover at all, never falls back).
  const dwellingWanted = sc?.coverages?.find((c) => c.kind === "dwelling")?.limitCents;
  const windExcluded = (p.exclusions ?? []).some((x) => /wind|hurricane|named[ _-]?storm/i.test(`${x.code} ${x.name}`));
  const k_note = (content: string) => { if (!messages.some((m) => m.content === content)) messages.push(msg("eligibility.not_checked", { content })); };
  for (const want of sc?.maxDeductibles ?? []) {
    const own = (p.deductibles ?? []).filter((d) => d.peril === want.peril);
    // 0.90.0: a policy that excludes windstorm (an "ex-wind" policy on the coast, where a wind pool or separate policy
    // covers it) has no windstorm deductible to fall back to: the peril isn't covered, and that's said, not compared
    if (!own.length && WINDSTORM.includes(want.peril) && windExcluded) {
      k_note(`The policy excludes windstorm, so it has no ${want.peril.replace(/_/g, " ")} deductible; windstorm needs separate coverage (a wind pool or wind policy).`);
      continue;
    }
    const options = own.length || !WINDSTORM.includes(want.peril) ? own : (p.deductibles ?? []).filter((d) => d.peril === "all_other_perils");
    if (!options.length) continue;
    const peril = want.peril.replace(/_/g, " ");
    const u: FieldUse = { field: `deductible:${want.peril}`, value: want.maxCents, from: "scenario.maxDeductibles" };
    used.push(u);
    const amounts = options.map((o) => deductibleCents(o, dwellingWanted));
    if (amounts.some((a) => a != null && a <= want.maxCents)) continue;
    // a percentage the dwelling limit isn't known for may still fit, unless its minimum is already above the maximum
    if (options.some((o, i) => amounts[i] == null && (o.minCents ?? 0) <= want.maxCents)) {
      used.push({ field: "coverage:dwelling", value: undefined, from: "scenario.coverages" });
      need("coverage:dwelling", `Need the dwelling limit: the ${peril} deductible is a percentage of it.`);
      continue;
    }
    const lowest = Math.min(...options.map((o, i) => amounts[i] ?? o.minCents ?? 0));
    block("eligibility.coverage_out_of_range", u, `The policy's lowest ${peril} deductible, ${dollars(lowest)}, is above the ${dollars(want.maxCents)} wanted.`);
  }

  // ---- the risk questions as asked in this state, of each subject they're about
  const st = typeof state.value === "string" ? state.value : "";
  const r = resolveQuestionnaire(p.questionnaire, sets, st);
  for (const item of r.items) {
    if (!item.required) continue;
    const ss = subjectsFor(item.attributeId, item.subjectRoles);
    if (!ss.length) {   // no household subjects of this kind: one answer, from the inputs
      if (item.when && !holds(item.when, inputs)) continue;
      if (inputs[`attr:${item.attributeId}`] === undefined) need(`attr:${item.attributeId}`);
      continue;
    }
    for (const s of ss) {
      const known = { ...s.answers, ...(ss.length === 1 ? inputs : {}) };
      if (item.when && !holds(item.when, known)) continue;
      if (known[`attr:${item.attributeId}`] === undefined) need(`attr:${item.attributeId}@${s.ref}`, `Need ${item.attributeId} for ${s.ref}.`);
    }
  }

  // ---- rules: once, and once per subject for rules about one kind of subject (each driver, each vehicle)
  const ruleAttrs = (when: unknown, out: string[] = []): string[] => {
    const w = when as { field?: string; conditions?: unknown[] };
    if (w.field?.startsWith("attr:")) out.push(w.field.slice(5));
    w.conditions?.forEach((c) => ruleAttrs(c, out));
    return out;
  };
  /**
   * The rules decided per subject, by path, with the combinations of subjects each runs for: one subject of each kind
   * its attributes are about (each driver; the home and each insured person, for a rule about both). A kind with no
   * subjects in the household is answered from the inputs.
   */
  // 0.90.0: a rule that tests an attribute the state prohibits (sex, marital status, where a state bars them) isn't
  // applied at all: not asking the question isn't enough if a rule still reads an answer from the household or inputs
  const prohibited = new Set(r.dropped.map((d) => d.attributeId));
  const rulesInForce = (p.rules ?? []).filter((rule) => {
    const bad = ruleAttrs(rule.when).find((a) => prohibited.has(a));
    if (bad) k_note(`Rule ${rule.key} uses ${bad}, which ${st ?? "this state"} doesn't permit insurers to use, so it isn't applied.`);
    return !bad;
  });
  const perSubject = new Map<string, Subject[][]>();
  for (const rule of rulesInForce) {
    const kinds = [...new Set(ruleAttrs(rule.when).map((id) => reg.get(id)?.subject).filter((k) => k !== undefined))];
    let combos: Subject[][] = [[]];
    for (const k of kinds) { const ss = subjectsOfKind(k); if (ss.length) combos = combos.flatMap((c) => ss.map((s) => [...c, s])); }
    if (combos[0].length) perSubject.set(`rules[key=${rule.key}]`, combos);
  }
  // Run once for the policy: its caps, its ineligible matches, and what it needs. A rule decided per subject needs its
  // answers from each subject (below), so its policy-wide request for them is left out; nothing else is.
  const policyRules = evaluateRules(rulesInForce, ctx, cache);
  messages.push(...policyRules.messages.filter((m) => m.code !== "eligibility.needs_field" || !perSubject.has(String(m.path)))); used.push(...policyRules.fieldsUsed);
  const subjectCaps: { res: ReturnType<typeof evaluateRules>; sctx: Context }[] = [];
  for (const rule of rulesInForce) {
    for (const combo of perSubject.get(`rules[key=${rule.key}]`) ?? []) {
      const answers = Object.assign({}, ...combo.map((s) => s.answers)) as Record<string, unknown>;
      const sctx: Context = { ...ctx, inputs: { ...ctx.inputs, ...answers } };
      const res = evaluateRules([rule], sctx);
      if (Object.keys(res.caps ?? {}).length) subjectCaps.push({ res, sctx });
      const refs = combo.map((s) => s.ref).join(", ");
      for (const m of res.messages) {
        if (m.code === "eligibility.rule_ineligible" && !messages.some((x) => x.code === m.code && x.content === `${m.content} (${refs})`))
          messages.push({ ...m, content: `${m.content} (${refs})` });
        // one subject's missing answer leaves the rule undecided for that subject: ask for it, naming them
        if (m.code === "eligibility.needs_field" && m.field) {
          const f = String(m.field), s = f.startsWith("attr:") ? combo.find((x) => x.kind === reg.get(f.slice(5))?.subject) : undefined;
          if (s) need(`${f}@${s.ref}`, `Need ${f.slice(5)} for ${s.ref} to apply rule ${rule.key}.`); else need(f);
        }
      }
    }
  }
  // The caps the rules set are limits the scenario must be within.
  // Caps a rule sets for one subject (a driver, the home) hold too, checked with that subject's answers.
  for (const c of [{ res: policyRules, sctx: ctx, own: true }, ...subjectCaps.map((x) => ({ ...x, own: false }))]) {
    const capped = enforceCaps(c.res, c.sctx, c.own ? cache : new Map());
    for (const m of capped.messages) if (m.code === "eligibility.needs_field") need(String(m.field), m.content); else if (!messages.some((x) => x.code === m.code && x.content === m.content)) messages.push(m);
    used.push(...capped.used);
  }

  const decision = decide(messages);
  const dedup = [...new Map(used.map((u) => [u.field, u])).values()];
  // the caps returned are the tightest of the policy's and those set for one subject: a max is lowered, a min raised
  const caps: Record<string, number> = { ...policyRules.caps };
  for (const { res } of subjectCaps) for (const [k, v] of Object.entries(res.caps ?? {})) caps[k] = caps[k] === undefined ? v : k.startsWith("min") ? Math.max(caps[k], v) : Math.min(caps[k], v);
  return { decision, messages, fieldsUsed: dedup, caps, ...(policyRules.exclusiveCaps ? { exclusiveCaps: policyRules.exclusiveCaps } : {}),
    questions: { asked: r.items.map((i) => i.attributeId), notPermitted: r.dropped.map(({ attributeId, source }) => ({ attributeId, source })), issues: r.issues } };
}
