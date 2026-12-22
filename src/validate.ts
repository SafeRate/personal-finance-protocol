/**
 * validateRecord (0.94.0): checks a record against its kind's schema by the kind's wire name ("financing-product",
 * "property-facts", "prequal-letter": a key of ROOTS), and says what's wrong as "path: message" lines, so an integrator
 * needn't map kinds to schemas or read ZodErrors. Exported by the main entry, personal-finance-protocol/verify and
 * personal-finance-protocol/verify/edge.
 *
 * It checks the record's shape and rules, not its signature: verifyRecord, verifyLetter and propertyFactsIssues do that.
 */
import { ROOTS } from "./roots";
import { unsignedFields } from "./protocol/signatures";

export type ValidateResult =
  /** `value` is the record as parsed, defaults filled in. `unknownFields` are paths the schema doesn't know, which parsing dropped: often a misspelt field. */
  | { ok: true; kind: string; value: unknown; unknownFields: string[] }
  | { ok: false; kind: string; issues: string[] };

/** The record kinds validateRecord knows, by wire name. */
export const RECORD_KINDS: readonly string[] = Object.freeze(Object.keys(ROOTS).sort());

/** Checks `input` against the schema of the record kind named `kind`. */
export function validateRecord(kind: string, input: unknown): ValidateResult {
  if (typeof kind !== "string" || !Object.hasOwn(ROOTS, kind)) {
    const shown = String(kind).slice(0, 60);
    return { ok: false, kind: shown, issues: [`"${shown}" isn't a record kind; RECORD_KINDS lists them (financing-product, quote, property-facts, …)`] };
  }
  const p = ROOTS[kind].schema.safeParse(input);
  if (!p.success) return { ok: false, kind, issues: p.error.issues.map((i) => `${i.path.length ? i.path.map(String).join(".") : "(record)"}: ${i.message}`) };
  return { ok: true, kind, value: p.data, unknownFields: unsignedFields(input, p.data) };
}
