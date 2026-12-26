/**
 * Property facts against the attribute registry (0.95.0): each fact's attributeId is a registered attribute, and its
 * value is that attribute's type, one of its values (an enum) and within its range. The registry is compiled in
 * (registry/attributes.json, as attributes.data.ts), so this reads nothing from disk and runs in a Worker.
 *
 * The signers check it by default, so a typo (flod_zone) fails where the record is made. A verifier checks it only when
 * asked (propertyFactsIssues' `attributes` option): an attribute registered after the verifier's release would
 * otherwise be refused by it. Pass a newer registry's attributes to accept those.
 */
import { ATTRIBUTES_DATA } from "../extensions/attributes.data";
import { SINCE_0_106 } from "../core/fields";
import { writtenFor } from "../core/primitives";

/** What the check reads of an attribute: as registry/attributes.json writes it. */
export type AttributeDef = { id: string; type: string; unit?: string; values?: readonly string[]; range?: { min?: number | null; max?: number | null }; specialValues?: readonly { value: string }[] };
/** The package's attribute registry, as it shipped. */
export const REGISTERED_ATTRIBUTES: readonly AttributeDef[] = ATTRIBUTES_DATA as AttributeDef[];

const isCalendarDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/**
 * What's wrong with facts' attributes, each with its kind (0.96.0): `unknown-attribute` (not in the registry: often a
 * typo), `wrong-type` (a string for a number, say), or `unregistered-value`, a registered attribute with a value
 * outside its listed values or range. The last may mean the registry is behind the authority the attribute mirrors
 * (FEMA adding a flood zone code, say), not that the fact is wrong.
 *
 * 0.106.0: a count (an attribute with unit `count`: claims, stories, roof faces) is a whole number, `wrong-type`
 * otherwise. `schemaVersion` is the record's: a record written before 0.106.0 is judged by the earlier rule. Left out,
 * the facts are judged as a record written now.
 */
export type AttributeProblem = { index: number; kind: "unknown-attribute" | "wrong-type" | "unregistered-value"; message: string };
export function propertyFactAttributeProblems(facts: readonly { attributeId?: unknown; value?: unknown }[], attributes: readonly AttributeDef[] = REGISTERED_ATTRIBUTES, schemaVersion?: string): AttributeProblem[] {
  const wholeCounts = schemaVersion === undefined || writtenFor(schemaVersion, SINCE_0_106);
  const byId = new Map(attributes.map((a) => [a.id, a]));
  const out: AttributeProblem[] = [];
  (Array.isArray(facts) ? facts : []).forEach((f, i) => {
    const id = String(f?.attributeId ?? ""), a = byId.get(id), v = f?.value;
    if (!a) { out.push({ index: i, kind: "unknown-attribute", message: `facts.${i}.attributeId: ${id.slice(0, 80)} isn't a registered attribute (registry/attributes.json)` }); return; }
    const special = a.type === "number" && typeof v === "string" && !!a.specialValues?.some((x) => x.value === v);
    const typeOk = a.type === "number" ? (typeof v === "number" && Number.isFinite(v)) || special : a.type === "boolean" ? typeof v === "boolean"
      : a.type === "date" ? typeof v === "string" && isCalendarDate(v) : typeof v === "string";
    if (!typeOk) { out.push({ index: i, kind: "wrong-type", message: `facts.${i}.value: ${id} is a ${a.type}` }); return; }
    if (wholeCounts && a.unit === "count" && typeof v === "number" && !Number.isInteger(v)) { out.push({ index: i, kind: "wrong-type", message: `facts.${i}.value: ${id} is a count, a whole number` }); return; }
    if (a.type === "enum" && !(a.values ?? []).includes(v as string)) out.push({ index: i, kind: "unregistered-value", message: `facts.${i}.value: ${String(v).slice(0, 80)} isn't one of ${id}'s registered values (${(a.values ?? []).join(", ")})` });
    if (typeof v === "number" && a.range && ((a.range.min != null && v < a.range.min) || (a.range.max != null && v > a.range.max))) out.push({ index: i, kind: "unregistered-value", message: `facts.${i}.value: ${id} is outside its registered range` });
  });
  return out;
}

/** Problems with facts' attributes, as "facts.<i>...: message" lines; none when every fact names a registered attribute with a value it allows. */
export function propertyFactAttributeIssues(facts: readonly { attributeId?: unknown; value?: unknown }[], attributes: readonly AttributeDef[] = REGISTERED_ATTRIBUTES, schemaVersion?: string): string[] {
  return propertyFactAttributeProblems(facts, attributes, schemaVersion).map((p) => p.message);
}
