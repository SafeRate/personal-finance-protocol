/**
 * validateWith (0.94.1): validateRecord's checks and its answer, for a schema you hand it rather than a kind's name:
 * `validateWith(InstrumentPrice, input)`. It imports no schema of its own, so a Worker that bundles it keeps only the
 * schemas it names. (validateRecord looks a kind up in ROOTS, which keeps every schema: about 640 KB in one partner's
 * Worker.)
 */
import type { z } from "zod";
import { unsignedFields } from "./core/unknownFields";

export type ValidateResult =
  /** `value` is the record as parsed, defaults filled in. `unknownFields` are paths the schema doesn't know, which parsing dropped: often a misspelt field. */
  | { ok: true; kind: string; value: unknown; unknownFields: string[] }
  | { ok: false; kind: string; issues: string[] };
/** validateWith's answer: validateRecord's, with the value typed by the schema. */
export type ValidateWithResult<T> = { ok: true; value: T; unknownFields: string[] } | { ok: false; issues: string[] };

/** Checks `input` against `schema`, with issues as "path: message" lines and the fields parsing dropped. */
export function validateWith<S extends z.ZodType>(schema: S, input: unknown): ValidateWithResult<z.infer<S>> {
  const p = schema.safeParse(input);
  if (!p.success) return { ok: false, issues: p.error.issues.map((i) => `${i.path.length ? i.path.map(String).join(".") : "(record)"}: ${i.message}`) };
  return { ok: true, value: p.data as z.infer<S>, unknownFields: unsignedFields(input, p.data) };
}
