/** Static checks on rules: fields exist and check values match the field's type and unit. */
import { FIELDS, type FieldDef } from "../core/fields";
import { writtenFor } from "../core/primitives";

const NUMERIC = ["cents", "pct", "ratio", "integer", "number"];

/** A field that gained its values in a minor version (valuesSince), as it was before: an enum was a plain string, a set had no values. */
const beforeValues = (def: FieldDef): FieldDef => ({ ...def, type: def.type === "enum" ? "string" : def.type, values: undefined });
/**
 * The field as a record written for `version` knows it. No version (a direct call, with no record) means the newest
 * rules; a record that omits its schemaVersion is passed as "", which writtenFor reads as the earliest.
 */
const asOf = (def: FieldDef, version: string | undefined): FieldDef =>
  def.valuesSince && version !== undefined && !writtenFor(version, def.valuesSince) ? beforeValues(def) : def;

function valueIssues(def: FieldDef, op: string, v: unknown, strict = true): string | null {
  const vals = Array.isArray(v) ? v : [v];
  if (op === "between" && (!Array.isArray(v) || v.length !== 2)) return "between takes [min, max]";
  // 0.50.0 (strict): the operator fits its value
  if (strict && op === "between" && typeof vals[0] === typeof vals[1] && (vals[0] as number | string) > (vals[1] as number | string)) return "between runs [min, max], low to high";
  // a list belongs to in, not_in and between (and to a set field); any other operator compares one value
  if (strict && Array.isArray(v) && !["in", "not_in", "between"].includes(op) && def.type !== "enum_set") return `${op} takes one value, not a list (in or not_in take a list)`;
  if (["lt", "lte", "gt", "gte", "between"].includes(op) && !NUMERIC.includes(def.type) && def.type !== "date") return `${op} needs a numeric or date field`;
  for (const x of vals) {
    if (NUMERIC.includes(def.type) && typeof x !== "number") return "expects a number";
    if ((def.type === "cents" || def.type === "integer") && !Number.isInteger(x)) return def.type === "cents" ? "money is integer cents" : "expects an integer";
    if (def.type === "pct" && typeof x === "number" && (x < 0 || x > 1000)) return "percent out of range";
    if (def.type === "boolean" && typeof x !== "boolean") return "expects true or false";
    if ((def.type === "enum" || def.type === "enum_set") && def.values && !def.values.includes(String(x))) return `not one of ${def.values.join(", ")}`;
    if ((def.type === "string" || def.type === "date") && typeof x !== "string") return "expects a string";
  }
  return null;
}

/**
 * Problems with one value given for a field, or null: it has the field's type, and a plain string is a short code
 * (a state, a county, a property type), never free text, so nothing else can ride along in it.
 */
export function fieldValueIssue(def: FieldDef, v: unknown): string | null {
  if (v === undefined || v === null) return "a value is needed";
  if (Array.isArray(v) && def.type !== "enum_set") return "one value, not a list";
  // an answer to a request carries no schemaVersion: a field that gained its values in a minor version takes any short
  // code, as before (a value outside the list still fails the product check that reads it)
  if (def.valuesSince) def = beforeValues(def);
  const issue = valueIssues(def, "eq", v);
  if (issue) return issue;
  if (def.type === "string" && !/^[A-Za-z0-9_.:-]{1,40}$/.test(String(v))) return "a short code, not free text";
  return null;
}

/**
 * Returns "where: problem" strings for every rule condition that can't be right.
 * `strict` adds the checks from 0.50.0 (an operator that fits its value, an ineligible rule that carries no caps): a root
 * passes writtenFor(its schemaVersion, "0.50.0"), so records written for an earlier version keep its rules. `version` is
 * the root's schemaVersion: a field's values are enforced only on records written for its valuesSince or later, so an
 * earlier record keeps the plain-string check it had (omitted: the newest rules).
 */
/**
 * 0.90.0: fields a credit product's rules can't test. Age is a prohibited basis under ECOA (15 U.S.C. 1691(a)(1)) except
 * as Regulation B allows (12 CFR 1002.6(b)(2): capacity to contract, an empirically derived system, favoring applicants
 * 62 or older); household size can stand in for familial status (Fair Housing Act, 42 U.S.C. 3605). A product states a
 * minimum age with its minBorrowerAge qualifier, and household size enters only through an income limit.
 */
export const CREDIT_RULE_FORBIDDEN: Record<string, string> = {
  youngestBorrowerAge: "age is a prohibited basis under ECOA; state a minimum age with the minBorrowerAge qualifier",
  householdSize: "household size can stand in for familial status; it enters only through an income limit",
};

export function ruleIssues(rules: unknown[] | undefined, at = "rules", strict = true, version?: string, credit = false): string[] {
  const out: string[] = [];
  const walk = (when: unknown, path: string) => {
    const w = when as { field?: string; checks?: { op: string; value: unknown }[]; conditions?: unknown[] };
    if (w.conditions) return w.conditions.forEach((c, i) => walk(c, `${path}.conditions[${i}]`));
    if (!w.field || w.field.startsWith("attr:")) return;   // attributes are checked against their registry
    const known = (FIELDS as Record<string, FieldDef>)[w.field];
    if (!known) return out.push(`${path}: unknown field ${w.field}`);
    if (credit && CREDIT_RULE_FORBIDDEN[w.field]) return out.push(`${path}: a credit product's rule can't test ${w.field}: ${CREDIT_RULE_FORBIDDEN[w.field]}`);
    const def = asOf(known, version);
    if (def.type === "cents_map") return out.push(`${path}: ${w.field} is a map for calculators and can't be compared in a rule`);
    w.checks?.forEach((c, i) => { const p = valueIssues(def, c.op, c.value, strict); if (p) out.push(`${path}.checks[${i}] (${w.field}): ${p}`); });
  };
  (rules ?? []).forEach((r, i) => {
    const k = (r as { key?: string }).key, where = `${at}[${k ? `key=${k}` : i}]`;
    walk((r as { when: unknown }).when, `${where}.when`);
    const rule = r as { effect?: string; caps?: object };
    if (strict && rule.effect === "ineligible" && rule.caps && Object.keys(rule.caps).length) out.push(`${where}: an ineligible rule rules a scenario out; it carries no caps`);
  });
  return out;
}
