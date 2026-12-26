/**
 * Starter attribute registry and the checks that need it.
 * Zod validates shapes; these functions validate values and references against the registry,
 * which is data (versioned), not code.
 */
import { z } from "zod";
import { ATTRIBUTES_DATA } from "./attributes.data";
import { Attribute, AttributeValue, Questionnaire, EligibilityRule, ConditionGroupT } from "../core/primitives";
import { prohibitedIn, resolveQuestionnaire, type QuestionSetT } from "./questionSets";

type AttributeT = z.infer<typeof Attribute>;

/**
 * The shared attribute registry: every question a product can ask, as data in registry/attributes.json (published and
 * versioned with the protocol). Carrier-specific attributes use the x_<carrier>: namespace. Which states prohibit an
 * attribute lives in state question sets (questionSets.ts), each with its source, not on the attribute. It's compiled in
 * (attributes.data.ts, generated from the JSON), so importing the package reads nothing from disk.
 */
export const REGISTRY: AttributeT[] = ATTRIBUTES_DATA.map((a) => Attribute.parse(a));

const byId = (registry: AttributeT[]) => new Map(registry.map((a) => [a.id, a]));
export type Issue = { path: string; message: string };

/** A real calendar date as YYYY-MM-DD: not "2026-02-30", not "12", not whatever Date.parse happens to accept. */
const isCalendarDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** A value must match its attribute's type, enum values, and range. */
export function checkAttributeValue(registry: AttributeT[], av: z.infer<typeof AttributeValue>, path = "attributes"): Issue[] {
  const a = byId(registry).get(av.value.attributeId);
  if (!a) return [{ path, message: `unknown attribute ${av.value.attributeId}` }];
  const v = av.value.value;
  const issues: Issue[] = [];
  // 0.77.0: a number attribute may answer with one of its special values ("flat" for a roof's bearing)
  const special = a.type === "number" && typeof v === "string" && !!a.specialValues?.some((x) => x.value === v);
  const typeOk = a.type === "number" ? typeof v === "number" || special : a.type === "boolean" ? typeof v === "boolean"
    : a.type === "date" ? typeof v === "string" && isCalendarDate(v) : typeof v === "string";
  if (!typeOk) issues.push({ path, message: `${a.id} expects ${a.type}` });
  // 0.106.0: a count (claims, stories, roof faces) is a whole number
  if (a.unit === "count" && typeof v === "number" && !Number.isInteger(v)) issues.push({ path, message: `${a.id} is a count, a whole number` });
  if (a.type === "enum" && typeof v === "string" && !a.values!.includes(v)) issues.push({ path, message: `${a.id} must be one of ${a.values!.join(", ")}` });
  if (typeof v === "number" && a.range && ((a.range.min != null && v < a.range.min) || (a.range.max != null && v > a.range.max)))
    issues.push({ path, message: `${a.id} out of range` });
  if (!a.preferredSources.includes(av.source.kind)) issues.push({ path, message: `${a.id} from an unexpected source (${av.source.kind})` });
  return issues;
}

function attrRefsIn(when: unknown, out: string[] = []): string[] {
  const w = when as { field?: string; conditions?: ConditionGroupT["conditions"] };
  if (w.field?.startsWith("attr:")) out.push(w.field.slice(5));
  w.conditions?.forEach((c) => attrRefsIn(c, out));
  return out;
}

/** Rules and questionnaires may only reference registered attributes usable in their family. */
export function checkReferences(
  registry: AttributeT[], family: "financing" | "insurance" | "deposit",
  rules: z.infer<typeof EligibilityRule>[] = [], questionnaire?: z.infer<typeof Questionnaire>,
): Issue[] {
  const reg = byId(registry);
  const ids = [
    ...rules.flatMap((r, i) => attrRefsIn(r.when).map((id) => ({ id, path: `rules.${i}` }))),
    ...(questionnaire?.items ?? []).flatMap((q, i) => [
      { id: q.attributeId, path: `questionnaire.items.${i}` },
      ...(q.when ? attrRefsIn(q.when).map((id) => ({ id, path: `questionnaire.items.${i}.when` })) : []),
    ]),
  ];
  return ids.flatMap(({ id, path }) => {
    const a = reg.get(id);
    if (!a) return [{ path, message: `unknown attribute ${id}` }];
    if (!a.usableIn.includes(family)) return [{ path, message: `${id} is not usable in ${family}` }];
    return [];
  });
}

/** A thing questions are asked about: a property, a vehicle, or a person, with what is already known about it. */
export type Subject = { ref: string; kind: AttributeT["subject"]; roles?: string[]; known: Map<string, unknown> };
export type PlannedQuestion = { subjectRef: string; attributeId: string; action: "known" | "prefill" | "ask" | "not_permitted_in_state" };

/**
 * Whether a question's condition holds on what's known about a subject: the one evaluator for questionnaire conditions,
 * used here and by insurance screening. `valueOf` gives a condition's field's value (undefined when unknown). An
 * unknown value never satisfies eq, in or a comparison; it does satisfy ne and not_in (it isn't known to be the value),
 * so a question asked "unless X" is asked until X is known.
 */
export function questionConditionHolds(when: unknown, valueOf: (field: string) => unknown): boolean {
  const w = when as { field?: string; join?: "and" | "or"; conditions?: unknown[]; checks?: { op: string; value: unknown }[] };
  if (w.conditions) return w.join === "or" ? w.conditions.some((c) => questionConditionHolds(c, valueOf)) : w.conditions.every((c) => questionConditionHolds(c, valueOf));
  const raw = valueOf(w.field!), v = raw === null ? undefined : raw;
  return (w.checks ?? []).every((c) => {
    const list = Array.isArray(c.value) ? c.value : [c.value];
    if (c.op === "ne") return v !== c.value;
    if (c.op === "not_in") return !list.includes(v as never);
    if (v === undefined) return false;   // anything else needs the value
    if (c.op === "eq") return v === c.value;
    if (c.op === "in") return list.includes(v as never);
    const n = v as number, [lo, hi] = list as number[];
    return c.op === "lt" ? n < (c.value as number) : c.op === "lte" ? n <= (c.value as number) : c.op === "gt" ? n > (c.value as number) : c.op === "gte" ? n >= (c.value as number)
      : c.op === "between" ? n >= lo && n <= hi : false;
  });
}
/** An attribute ("attr:roof_age_years") or a dictionary field ("occupancy"), as the subject knows it. */
const holds = (when: unknown, known: Map<string, unknown>) => questionConditionHolds(when, (f) => known.get(f.startsWith("attr:") ? f.slice(5) : f));

/**
 * Ask once, per subject: resolve every product's questionnaire for the shopper's state (its question set, the state's
 * differences, what it omits and adds), apply each item to the subjects it is about (each driver, each car, the home),
 * evaluate conditions on that subject, and split the rest into known, prefillable from publisher data, and asked of the
 * shopper. A question the state prohibits is listed as not_permitted_in_state and never asked.
 */
export function planQuestions(
  registry: AttributeT[], questionnaires: z.infer<typeof Questionnaire>[], subjects: Subject[], state: string, sets: QuestionSetT[] = [],
): PlannedQuestion[] {
  const reg = byId(registry);
  const plan = new Map<string, PlannedQuestion>();
  for (const q of questionnaires) {
    const r = resolveQuestionnaire(q, sets, state);
    const dropped = new Set(r.dropped.map((d) => d.attributeId));
    for (const item of [...r.items, ...r.dropped.map((d) => d.item)]) {
      const a = reg.get(item.attributeId);
      if (!a || !item.required) continue;
      const roles = item.subjectRoles ?? (a.subject === "person" ? ["driver"] : undefined);
      for (const s of subjects) {
        if (s.kind !== a.subject) continue;
        if (roles && !roles.some((x) => s.roles?.includes(x))) continue;
        if (item.when && !holds(item.when, s.known)) continue;
        const key = `${s.ref}|${a.id}`;
        if (plan.has(key) && !dropped.has(a.id)) continue;
        const action: PlannedQuestion["action"] = dropped.has(a.id) ? "not_permitted_in_state"
          : s.known.has(a.id) ? "known"
          : a.preferredSources.some((x) => x === "publisher_derived" || x === "public_record") ? "prefill" : "ask";
        plan.set(key, { subjectRef: s.ref, attributeId: a.id, action });
      }
    }
  }
  return [...plan.values()].sort((x, y) => (x.subjectRef + x.attributeId).localeCompare(y.subjectRef + y.attributeId));
}

/** A product may not ask for, or rate on, an attribute a state it's offered in prohibits (per that state's question set). */
export function checkStateUse(
  sets: QuestionSetT[], productStates: string[],
  rules: z.infer<typeof EligibilityRule>[] = [], questionnaire?: z.infer<typeof Questionnaire>,
): Issue[] {
  const out: Issue[] = [];
  for (const st of productStates) {
    const banned = prohibitedIn(sets, st);
    const asked = new Set([...rules.flatMap((r) => attrRefsIn(r.when)), ...(questionnaire?.items ?? []).map((i) => i.attributeId)]);
    for (const id of asked) if (banned.has(id)) {
      const b = banned.get(id)!;
      out.push({ path: "questionnaire", message: `${id} is not permitted in ${st} (${b.source.document}, ${b.source.section}${b.reviewStatus === "needs_counsel_review" ? "; needs counsel review" : ""})` });
    }
  }
  return out;
}

/** Never collected, in any family. */
export const NOT_COLLECTED = /race|color|religion|national_origin|ethnic|familial|disabilit|public_assistance/i;
/** ECOA / Reg B prohibited bases: no attribute usable in financing may name one. Insurance use is state-gated instead. */
export const LENDING_PROHIBITED = /race|color|religion|national_origin|ethnic|sex|gender|marital|familial|disabilit|public_assistance|age\b/i;
