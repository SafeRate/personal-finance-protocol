/**
 * Screens an insurance product: the line and state, the carrier's risk appetite (property types, construction, roof
 * age, claims), how many drivers and vehicles it covers, the coverages wanted, its rules, and its risk questions as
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
import { evaluateRules, getField, type Evaluation, type FieldUse } from "./evaluate";
import type { Context } from "./resolve";
import { resolveQuestionnaire, type QuestionSetT } from "../extensions/questionSets";
import { REGISTRY } from "../extensions/attributeRegistry";
import { checkGeography } from "./geo";

type Product = z.infer<typeof InsuranceProduct>;
type AttributeT = z.infer<typeof Attribute>;
export type InsuranceScreening = Evaluation & { questions: { asked: string[]; notPermitted: { attributeId: string; source: string }[]; issues: string[] } };
type Subject = { ref: string; kind: AttributeT["subject"]; roles: string[]; answers: Record<string, unknown> };

/** Whether a question's condition holds on a subject's answers (attr: fields only). Unknown counts as not holding. */
function holds(when: unknown, answers: Record<string, unknown>): boolean {
  const w = when as { field?: string; join?: "and" | "or"; conditions?: unknown[]; checks?: { op: string; value: unknown }[] };
  if (w.conditions) return w.join === "or" ? w.conditions.some((c) => holds(c, answers)) : w.conditions.every((c) => holds(c, answers));
  const v = answers[w.field!];
  if (v === undefined || v === null) return false;
  return (w.checks ?? []).every((c) => {
    const n = v as number, x = c.value as number, list = Array.isArray(c.value) ? c.value : [c.value];
    switch (c.op) {
      case "eq": return v === c.value;
      case "ne": return v !== c.value;
      case "gt": return n > x; case "gte": return n >= x; case "lt": return n < x; case "lte": return n <= x;
      case "in": return list.includes(v);
      case "not_in": return !list.includes(v);
      case "between": { const [lo, hi] = c.value as number[]; return n >= lo && n <= hi; }
      default: return false;   // an operator this doesn't know never makes a question apply
    }
  });
}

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
  /** The subjects a question is about: of its attribute's kind, with the roles it names (drivers, for person questions). */
  const subjectsFor = (attributeId: string, roles?: string[]) => {
    const a = reg.get(attributeId);
    if (!a) return [];
    const want = roles ?? (a.subject === "person" ? ["driver"] : undefined);
    return subjects.filter((s) => s.kind === a.subject && (!want || want.some((r) => s.roles.includes(r))));
  };
  /** One answer for a question: from its subject when there's exactly one, else from the inputs. */
  const answer = (attributeId: string): FieldUse => {
    const ss = subjectsFor(attributeId);
    const v = ss.length === 1 ? ss[0].answers[`attr:${attributeId}`] : undefined;
    if (v !== undefined) { const u = { field: `attr:${attributeId}`, value: v, from: `household subject ${ss[0].ref}` }; used.push(u); return u; }
    return get(`attr:${attributeId}`);
  };

  const sc = ctx.scenario as { vertical?: string; coverages?: { kind: string; limitCents?: number; deductibleCents?: number }[] } | undefined;
  if (sc?.vertical && sc.vertical !== p.line) block("eligibility.line_not_offered", { field: "vertical", value: sc.vertical, from: "scenario.vertical" }, `This is a ${p.line} policy, not ${sc.vertical}.`);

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
  const dollars = (c: number) => `$${(c / 100).toLocaleString("en-US")}`;
  for (const want of sc?.coverages ?? []) {
    const offer = p.coverages.find((c) => c.kind === want.kind);
    const u = { field: `coverage:${want.kind}`, value: want, from: "scenario.coverages" };
    if (!offer) { block("eligibility.coverage_not_offered", u, `The policy doesn't offer ${want.kind.replace(/_/g, " ")} coverage.`); continue; }
    let range: { min?: number | null; max?: number | null } | undefined;
    if ("ref" in offer.limitCents) {
      // A share of the dwelling limit resolves against the dwelling coverage wanted; replacement cost and loan amount aren't checked here.
      const dwelling = sc?.coverages?.find((c) => c.kind === "dwelling")?.limitCents;
      if (offer.limitCents.ref === "pct_of_dwelling" && offer.limitCents.pct != null && dwelling != null) range = { max: Math.round(dwelling * offer.limitCents.pct / 100) };
    } else range = offer.limitCents;
    const out = (v: number | undefined, r?: { min?: number | null; max?: number | null }) => v != null && !!r && ((r.min != null && v < r.min) || (r.max != null && v > r.max));
    if (out(want.limitCents, range))
      block("eligibility.coverage_out_of_range", u, `A ${want.kind.replace(/_/g, " ")} limit of ${dollars(want.limitCents!)} is outside ${dollars(range!.min ?? 0)}–${range!.max != null ? dollars(range!.max) : "no maximum"}.`);
    if (out(want.deductibleCents, offer.deductibleCents))
      block("eligibility.coverage_out_of_range", u, `A ${want.kind.replace(/_/g, " ")} deductible of ${dollars(want.deductibleCents!)} is outside ${dollars(offer.deductibleCents!.min ?? 0)}–${offer.deductibleCents!.max != null ? dollars(offer.deductibleCents!.max) : "no maximum"}.`);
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
  /** The rules decided per subject, by path, with the subjects each runs for. */
  const perSubject = new Map<string, Subject[]>();
  for (const rule of p.rules ?? []) {
    const kinds = new Set(ruleAttrs(rule.when).map((id) => reg.get(id)?.subject));
    if (kinds.size !== 1) continue;
    const ss = subjects.filter((s) => s.kind === [...kinds][0] && (s.kind !== "person" || s.roles.includes("driver")));
    if (ss.length) perSubject.set(`rules[key=${rule.key}]`, ss);
  }
  // Run once for the policy: its caps, its ineligible matches, and what it needs. A rule decided per subject needs its
  // answers from each subject (below), so its policy-wide request for them is left out; nothing else is.
  const policyRules = evaluateRules(p.rules, ctx, cache);
  messages.push(...policyRules.messages.filter((m) => m.code !== "eligibility.needs_field" || !perSubject.has(String(m.path)))); used.push(...policyRules.fieldsUsed);
  for (const rule of p.rules ?? []) {
    for (const s of perSubject.get(`rules[key=${rule.key}]`) ?? []) {
      const res = evaluateRules([rule], { ...ctx, inputs: { ...ctx.inputs, ...s.answers } });
      for (const m of res.messages) {
        if (m.code === "eligibility.rule_ineligible" && !messages.some((x) => x.code === m.code && x.content === `${m.content} (${s.ref})`))
          messages.push({ ...m, content: `${m.content} (${s.ref})` });
        // one subject's missing answer leaves the rule undecided for that subject: ask for it, naming them
        if (m.code === "eligibility.needs_field" && m.field) {
          const f = String(m.field);
          if (f.startsWith("attr:")) need(`${f}@${s.ref}`, `Need ${f.slice(5)} for ${s.ref} to apply rule ${rule.key}.`); else need(f);
        }
      }
    }
  }

  const decision = messages.some((m) => m.type === "error" && m.severity === "blocking") ? "ineligible"
    : messages.some((m) => m.code === "eligibility.needs_field") ? "needs_info" : "eligible";
  const dedup = [...new Map(used.map((u) => [u.field, u])).values()];
  return { decision, messages, fieldsUsed: dedup, caps: policyRules.caps,
    questions: { asked: r.items.map((i) => i.attributeId), notPermitted: r.dropped.map(({ attributeId, source }) => ({ attributeId, source })), issues: r.issues } };
}
