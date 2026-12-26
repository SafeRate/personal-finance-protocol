/**
 * validateRecord (0.94.0): checks a record against its kind's schema by the kind's wire name ("financing-product",
 * "property-facts", "prequal-letter": a key of ROOTS), and says what's wrong as "path: message" lines, so an integrator
 * needn't map kinds to schemas or read ZodErrors. Exported by the main entry, personal-finance-protocol/verify and
 * personal-finance-protocol/verify/edge.
 *
 * It checks the record's shape and rules, not its signature: verifyRecord, verifyLetter and propertyFactsIssues do that.
 * In a Worker, prefer validateWith(schema, input) (0.94.1): looking a kind up keeps every schema in the bundle.
 */
import { ROOTS, type RecordKind, type RecordOf } from "./roots";
import { validateWith, type ValidateResult } from "./validateWith";
export { validateWith, type ValidateResult, type ValidateWithResult } from "./validateWith";

/** The record kinds validateRecord knows, by wire name. */
export const RECORD_KINDS: readonly string[] = Object.freeze(Object.keys(ROOTS).sort());

/** 0.102.0: validateRecord's answer for a kind named in code, with the value typed as that kind's record. */
export type ValidateRecordResult<K extends RecordKind> =
  | { ok: true; kind: K; value: RecordOf<K>; unknownFields: string[] }
  | { ok: false; kind: string; issues: string[] };
export type { RecordKind, RecordOf, RecordInputOf } from "./roots";

/** Checks `input` against the schema of the record kind named `kind`. A kind named in code types the value (0.102.0). */
export function validateRecord<K extends RecordKind>(kind: K, input: unknown): ValidateRecordResult<K>;
export function validateRecord(kind: string, input: unknown): ValidateResult;
export function validateRecord(kind: string, input: unknown): ValidateResult {
  if (typeof kind !== "string" || !Object.hasOwn(ROOTS, kind)) {
    const shown = String(kind).slice(0, 60);
    return { ok: false, kind: shown, issues: [`"${shown}" isn't a record kind; RECORD_KINDS lists them (financing-product, quote, property-facts, …)`] };
  }
  const r = validateWith(ROOTS[kind].schema, input);
  return r.ok ? { ok: true, kind, value: r.value, unknownFields: r.unknownFields } : { ok: false, kind, issues: r.issues };
}
