/**
 * Screens an insurance product: the line and state, the carrier's risk appetite (property types, construction, roof
 * age, claims), its rules, and its risk questions as asked in the shopper's state (its question set, the state's
 * differences, what it omits and adds). An unanswered required question asks for it (attr:<id>); a question the state
 * prohibits is never asked and is listed in `questions.notPermitted`.
 *
 * Answers are caller inputs keyed attr:<id>, one per question: enough for a home, or one driver and one vehicle.
 * Several drivers or vehicles are planned per subject with planQuestions.
 */
import type { z } from "zod";
import type { InsuranceProduct } from "../extensions/insurance";
import { msg, type MessageT } from "../core/messages";
import { evaluateRules, getField, type Evaluation, type FieldUse } from "./evaluate";
import type { Context } from "./resolve";
import { resolveQuestionnaire, type QuestionSetT } from "../extensions/questionSets";

type Product = z.infer<typeof InsuranceProduct>;
export type InsuranceScreening = Evaluation & { questions: { asked: string[]; notPermitted: { attributeId: string; source: string }[]; issues: string[] } };

/** Whether a question's condition holds on the answers given (attr: fields only). Unknown counts as not holding. */
function holds(when: unknown, answers: Record<string, unknown>): boolean {
  const w = when as { field?: string; join?: "and" | "or"; conditions?: unknown[]; checks?: { op: string; value: unknown }[] };
  if (w.conditions) return w.join === "or" ? w.conditions.some((c) => holds(c, answers)) : w.conditions.every((c) => holds(c, answers));
  const v = answers[w.field!];
  if (v === undefined || v === null) return false;
  return (w.checks ?? []).every((c) => (c.op === "eq" ? v === c.value : c.op === "ne" ? v !== c.value : c.op === "gt" ? (v as number) > (c.value as number) : c.op === "lt" ? (v as number) < (c.value as number) : true));
}

export function screenInsuranceProduct(p: Product, ctx: Context, sets: QuestionSetT[] = []): InsuranceScreening {
  const cache = new Map<string, FieldUse>(), messages: MessageT[] = [], used: FieldUse[] = [];
  const get = (f: string) => { const u = getField(ctx, f, cache); used.push(u); return u; };
  const need = (u: FieldUse) => messages.push(msg("eligibility.needs_field", { content: `Need ${u.field}.`, field: u.field, severity: "advisory", type: "warning" }));
  const block = (code: Parameters<typeof msg>[0], u: FieldUse, content: string) => messages.push(msg(code, { content, field: u.field, path: u.from }));

  const wanted = (ctx.scenario as { vertical?: string } | undefined)?.vertical;
  if (wanted && wanted !== p.line) block("eligibility.line_not_offered", { field: "vertical", value: wanted, from: "scenario.vertical" }, `This is a ${p.line} policy, not ${wanted}.`);

  const state = get("state");
  if (state.value === undefined) need(state);
  else {
    const inc = p.geo.include, exc = p.geo.exclude ?? [];
    const match = (g: { kind: string; code?: string }) => (g.kind === "state" && g.code === state.value) || (g.kind === "subdivision" && g.code === `US-${state.value}`) || (g.kind === "country" && g.code === "US");
    if ((inc?.some((g) => ["state", "subdivision", "country"].includes(g.kind)) && !inc.some(match)) || exc.some(match)) block("eligibility.state_not_offered", state, `Not offered in ${state.value}.`);
  }

  // risk appetite
  const risk = p.risk;
  if (risk?.propertyTypes) {
    const u = get("propertyType");
    if (u.value === undefined) need(u);
    else if (!risk.propertyTypes.includes(String(u.value))) block("eligibility.risk_not_accepted", u, `The carrier doesn't write ${String(u.value).replace(/_/g, " ")} properties.`);
  }
  const most = (attr: string, max: number | undefined, what: string, unit = "") => {
    if (max == null) return;
    const u = get(`attr:${attr}`);
    if (u.value === undefined) return need(u);
    if ((u.value as number) > max) block("eligibility.risk_not_accepted", u, `${what} ${u.value}${unit} is above the carrier's ${max}${unit} limit.`);
  };
  most("roof_age_years", risk?.maxRoofAgeYears, "Roof age", " years");
  most("claims_5y", risk?.maxClaims5y, "Claims in the last 5 years");
  if (risk?.constructionTypes) {
    const u = get("attr:construction_type");
    if (u.value === undefined) need(u);
    else if (!risk.constructionTypes.includes(String(u.value))) block("eligibility.risk_not_accepted", u, `The carrier doesn't write ${String(u.value).replace(/_/g, " ")} construction.`);
  }

  // the risk questions as asked in this state
  const st = typeof state.value === "string" ? state.value : "";
  const r = resolveQuestionnaire(p.questionnaire, sets, st);
  const answers = Object.fromEntries(Object.entries(ctx.inputs ?? {}).filter(([k]) => k.startsWith("attr:")));
  for (const item of r.items) {
    if (!item.required || (item.when && !holds(item.when, answers))) continue;
    const u = get(`attr:${item.attributeId}`);
    if (u.value === undefined && !messages.some((m) => m.field === u.field && m.code === "eligibility.needs_field")) need(u);
  }

  const rules = evaluateRules(p.rules, ctx, cache);
  messages.push(...rules.messages); used.push(...rules.fieldsUsed);
  const decision = messages.some((m) => m.type === "error" && m.severity === "blocking") ? "ineligible"
    : messages.some((m) => m.code === "eligibility.needs_field") ? "needs_info" : "eligible";
  const dedup = [...new Map(used.map((u) => [u.field, u])).values()];
  return { decision, messages, fieldsUsed: dedup, caps: rules.caps,
    questions: { asked: r.items.map((i) => i.attributeId), notPermitted: r.dropped.map(({ attributeId, source }) => ({ attributeId, source })), issues: r.issues } };
}
