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

/** What the check reads of an attribute: as registry/attributes.json writes it. */
export type AttributeDef = { id: string; type: string; values?: readonly string[]; range?: { min?: number | null; max?: number | null }; specialValues?: readonly { value: string }[] };
/** The package's attribute registry, as it shipped. */
export const REGISTERED_ATTRIBUTES: readonly AttributeDef[] = ATTRIBUTES_DATA as AttributeDef[];

const isCalendarDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** Problems with facts' attributes, as "facts.<i>...: message" lines; none when every fact names a registered attribute with a value it allows. */
export function propertyFactAttributeIssues(facts: readonly { attributeId?: unknown; value?: unknown }[], attributes: readonly AttributeDef[] = REGISTERED_ATTRIBUTES): string[] {
  const byId = new Map(attributes.map((a) => [a.id, a]));
  const out: string[] = [];
  (Array.isArray(facts) ? facts : []).forEach((f, i) => {
    const id = String(f?.attributeId ?? ""), a = byId.get(id), v = f?.value;
    if (!a) { out.push(`facts.${i}.attributeId: ${id.slice(0, 80)} isn't a registered attribute (registry/attributes.json)`); return; }
    const special = a.type === "number" && typeof v === "string" && !!a.specialValues?.some((x) => x.value === v);
    const typeOk = a.type === "number" ? (typeof v === "number" && Number.isFinite(v)) || special : a.type === "boolean" ? typeof v === "boolean"
      : a.type === "date" ? typeof v === "string" && isCalendarDate(v) : typeof v === "string";
    if (!typeOk) { out.push(`facts.${i}.value: ${id} is a ${a.type}`); return; }
    if (a.type === "enum" && !(a.values ?? []).includes(v as string)) out.push(`facts.${i}.value: ${id} is one of ${(a.values ?? []).join(", ")}`);
    if (typeof v === "number" && a.range && ((a.range.min != null && v < a.range.min) || (a.range.max != null && v > a.range.max))) out.push(`facts.${i}.value: ${id} is outside its range`);
  });
  return out;
}
