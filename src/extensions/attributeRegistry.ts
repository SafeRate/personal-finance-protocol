/**
 * Starter attribute registry and the checks that need it.
 * Zod validates shapes; these functions validate values and references against the registry,
 * which is data (versioned), not code.
 */
import { z } from "zod";
import { Attribute, AttributeValue, Questionnaire, EligibilityRule, ConditionGroupT } from "../core/primitives";

type AttributeT = z.infer<typeof Attribute>;
const derived = ["publisher_derived", "public_record", "self_reported"] as const;
const attr = (a: Omit<AttributeT, "version" | "status" | "schemaVersion"> & Partial<Pick<AttributeT, "version" | "status">>): AttributeT =>
  Attribute.parse({ version: 1, status: "registered", ...a });

export const REGISTRY: AttributeT[] = [
  // property: mostly derivable from a publisher's property data
  attr({ id: "distance_to_hydrant_ft", label: "Distance to nearest fire hydrant", subject: "property", type: "number", unit: "ft",
         preferredSources: [...derived], sensitivity: "public", usableIn: ["insurance"], status: "core" }),
  attr({ id: "distance_to_fire_station_mi", label: "Distance to nearest fire station", subject: "property", type: "number", unit: "mi",
         preferredSources: [...derived], sensitivity: "public", usableIn: ["insurance"], status: "core" }),
  attr({ id: "distance_to_coast_mi", label: "Distance to coast", subject: "property", type: "number", unit: "mi",
         preferredSources: [...derived], sensitivity: "public", usableIn: ["insurance", "financing"] }),
  attr({ id: "flood_zone", label: "FEMA flood zone", subject: "property", type: "enum",
         values: ["A", "AE", "AH", "AO", "AR", "A99", "V", "VE", "X", "D"],
         preferredSources: ["public_record", "publisher_derived"], sensitivity: "public", usableIn: ["insurance", "financing"], status: "core" }),
  attr({ id: "wildfire_risk_score", label: "Wildfire risk score", subject: "property", type: "number", unit: "score", range: { min: 0, max: 100 },
         preferredSources: ["publisher_derived"], sensitivity: "public", usableIn: ["insurance"] }),
  attr({ id: "roof_material", label: "Roof material", subject: "property", type: "enum",
         values: ["asphalt_shingle", "metal", "tile", "slate", "wood_shake", "flat_membrane"],
         preferredSources: ["publisher_derived", "self_reported"], sensitivity: "public", usableIn: ["insurance"], status: "core" }),
  attr({ id: "roof_age_years", label: "Roof age", subject: "property", type: "number", unit: "years", range: { min: 0, max: 150 },
         preferredSources: ["self_reported", "document", "publisher_derived"], sensitivity: "public", usableIn: ["insurance"], status: "core" }),
  attr({ id: "roof_impact_rating", label: "Roof impact resistance (UL 2218 class)", subject: "property", type: "enum",
         values: ["none", "class_1", "class_2", "class_3", "class_4"],
         preferredSources: ["document", "self_reported"], sensitivity: "public", usableIn: ["insurance"] }),
  attr({ id: "construction_type", label: "Construction type", subject: "property", type: "enum",
         values: ["frame", "masonry", "masonry_veneer", "steel", "icf"],
         preferredSources: ["public_record", "self_reported"], sensitivity: "public", usableIn: ["insurance"], status: "core" }),
  attr({ id: "year_built", label: "Year built", subject: "property", type: "number", range: { min: 1700, max: 2100 },
         preferredSources: ["public_record"], sensitivity: "public", usableIn: ["insurance", "financing"], status: "core" }),
  attr({ id: "has_pool", label: "Swimming pool on premises", subject: "property", type: "boolean",
         preferredSources: ["publisher_derived", "self_reported"], sensitivity: "public", usableIn: ["insurance"] }),
  attr({ id: "pool_fenced", label: "Pool fenced with self-latching gate", subject: "property", type: "boolean",
         preferredSources: ["self_reported"], sensitivity: "public", usableIn: ["insurance"] }),
  attr({ id: "monitored_alarm", label: "Centrally monitored alarm", subject: "property", type: "boolean",
         preferredSources: ["self_reported", "document"], sensitivity: "public", usableIn: ["insurance"] }),
  attr({ id: "x_prairie:trampoline_on_premises", label: "Trampoline on premises", subject: "property", type: "boolean",
         preferredSources: ["self_reported"], sensitivity: "public", usableIn: ["insurance"], status: "carrier_specific" }),
  // vehicles
  attr({ id: "annual_mileage", label: "Annual miles driven", subject: "vehicle", type: "number", unit: "mi", range: { min: 0, max: 100000 },
         preferredSources: ["self_reported"], sensitivity: "personal", usableIn: ["insurance"], status: "core" }),
  attr({ id: "primary_use", label: "Primary use", subject: "vehicle", type: "enum", values: ["commute", "pleasure", "business", "rideshare"],
         preferredSources: ["self_reported"], sensitivity: "personal", usableIn: ["insurance"], status: "core" }),
  attr({ id: "anti_theft_device", label: "Anti-theft device", subject: "vehicle", type: "boolean",
         preferredSources: ["self_reported", "public_record"], sensitivity: "public", usableIn: ["insurance"] }),
  // drivers
  attr({ id: "years_licensed", label: "Years licensed", subject: "person", type: "number", unit: "years", range: { min: 0, max: 90 },
         preferredSources: ["self_reported", "public_record"], sensitivity: "personal", usableIn: ["insurance"], status: "core" }),
  attr({ id: "violations_3y", label: "Moving violations, last 3 years", subject: "person", type: "number", unit: "count", range: { min: 0 },
         preferredSources: ["public_record", "self_reported"], sensitivity: "sensitive", usableIn: ["insurance"], status: "core" }),
  // restricted: insurance-only and sensitive. Per-state prohibitions are jurisdiction data a publisher adds after
  // legal review (see Attribute.jurisdictions); none are asserted here.
  attr({ id: "marital_status", label: "Marital status", subject: "person", type: "enum",
         values: ["single", "married", "domestic_partner", "divorced", "widowed"],
         preferredSources: ["self_reported"], sensitivity: "sensitive", usableIn: ["insurance"] }),
  attr({ id: "sex", label: "Sex (as listed on driver's license)", subject: "person", type: "enum", values: ["female", "male", "x"],
         preferredSources: ["self_reported", "document"], sensitivity: "sensitive", usableIn: ["insurance"] }),
  attr({ id: "at_fault_accidents_5y", label: "At-fault accidents, last 5 years", subject: "person", type: "number", unit: "count", range: { min: 0 },
         preferredSources: ["public_record", "self_reported"], sensitivity: "sensitive", usableIn: ["insurance"], status: "core" }),
];

const byId = (registry: AttributeT[]) => new Map(registry.map((a) => [a.id, a]));
export type Issue = { path: string; message: string };

/** A value must match its attribute's type, enum values, and range. */
export function checkAttributeValue(registry: AttributeT[], av: z.infer<typeof AttributeValue>, path = "attributes"): Issue[] {
  const a = byId(registry).get(av.value.attributeId);
  if (!a) return [{ path, message: `unknown attribute ${av.value.attributeId}` }];
  const v = av.value.value;
  const issues: Issue[] = [];
  const typeOk = a.type === "number" ? typeof v === "number" : a.type === "boolean" ? typeof v === "boolean"
    : a.type === "date" ? typeof v === "string" && !Number.isNaN(Date.parse(v)) : typeof v === "string";
  if (!typeOk) issues.push({ path, message: `${a.id} expects ${a.type}` });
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

function holds(when: unknown, known: Map<string, unknown>): boolean {
  const w = when as { field?: string; join?: "and" | "or"; conditions?: unknown[]; checks?: { op: string; value: unknown }[] };
  if (w.conditions) return w.join === "or" ? w.conditions.some((c) => holds(c, known)) : w.conditions.every((c) => holds(c, known));
  const v = known.get(w.field!.slice(5));
  return (w.checks ?? []).every((c) => (c.op === "eq" ? v === c.value : c.op === "ne" ? v !== c.value : v !== undefined));
}

/**
 * Ask once, per subject: merge every product's questionnaire, apply each item to the subjects it is about
 * (each driver, each car, the home), evaluate conditions on that subject, skip attributes not permitted in the
 * shopper's state, and split the rest into known, prefillable from publisher data, and asked of the shopper.
 */
export function planQuestions(
  registry: AttributeT[], questionnaires: z.infer<typeof Questionnaire>[], subjects: Subject[], state: string,
): PlannedQuestion[] {
  const reg = byId(registry);
  const plan = new Map<string, PlannedQuestion>();
  for (const q of questionnaires) for (const item of q.items) {
    const a = reg.get(item.attributeId);
    if (!a || !item.required) continue;
    const roles = item.subjectRoles ?? (a.subject === "person" ? ["driver"] : undefined);
    for (const s of subjects) {
      if (s.kind !== a.subject) continue;
      if (roles && !roles.some((r) => s.roles?.includes(r))) continue;
      if (item.when && !holds(item.when, s.known)) continue;
      const key = `${s.ref}|${a.id}`;
      if (plan.has(key)) continue;
      const action: PlannedQuestion["action"] = a.jurisdictions?.prohibitedIn.includes(state) ? "not_permitted_in_state"
        : s.known.has(a.id) ? "known"
        : a.preferredSources.some((x) => x === "publisher_derived" || x === "public_record") ? "prefill" : "ask";
      plan.set(key, { subjectRef: s.ref, attributeId: a.id, action });
    }
  }
  return [...plan.values()].sort((x, y) => (x.subjectRef + x.attributeId).localeCompare(y.subjectRef + y.attributeId));
}

/** A product may not ask for or rate on an attribute in a state where it is prohibited. */
export function checkStateUse(
  registry: AttributeT[], productStates: string[],
  rules: z.infer<typeof EligibilityRule>[] = [], questionnaire?: z.infer<typeof Questionnaire>,
): Issue[] {
  const reg = byId(registry);
  const used = new Set([...rules.flatMap((r) => attrRefsIn(r.when)), ...(questionnaire?.items ?? []).map((i) => i.attributeId)]);
  return [...used].flatMap((id) => {
    const banned = reg.get(id)?.jurisdictions?.prohibitedIn.filter((st) => productStates.includes(st)) ?? [];
    return banned.length ? [{ path: "questionnaire", message: `${id} is not permitted in ${banned.join(", ")}` }] : [];
  });
}

/** Never collected, in any family. */
export const NOT_COLLECTED = /race|color|religion|national_origin|ethnic|familial|disabilit|public_assistance/i;
/** ECOA / Reg B prohibited bases: no attribute usable in financing may name one. Insurance use is state-gated instead. */
export const LENDING_PROHIBITED = /race|color|religion|national_origin|ethnic|sex|gender|marital|familial|disabilit|public_assistance|age\b/i;
