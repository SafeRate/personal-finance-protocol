/**
 * Guidelines: a program's standard terms (for example an agency's conventional eligibility), published once so
 * products can say they follow it and show only where they differ. Each term is one fact at a path in a financing
 * product, with the document and section it comes from and the date it was last checked. Guide text is never copied.
 */
import { z } from "zod";
import { EligibilityRule, IsoDate, RecordId, SchemaVersion, TermKey, duplicateKeys, PlainText } from "./primitives";
import { LimitRef } from "./financingProduct";

const Source = z.object({ document: z.string().min(1), section: z.string().min(1), url: z.url().optional() });

export const GuidelineTerm = z.object({
  key: TermKey,
  /** Where the term sits in a financing product, in field-dictionary path syntax, e.g. collateral[kind=real_property].ltv.max. */
  path: z.string().min(1),
  /** The guideline's value: a number, text, a list, a published limit (e.g. { ref: county_conforming }), or null for no limit. */
  value: z.union([z.number(), z.string(), z.boolean(), z.array(z.string()), z.strictObject({ ref: LimitRef, exclusive: z.boolean().optional() }), z.null()]),
  /**
   * Which way a product can be stricter: min (a higher minimum), max (a lower maximum), subset (fewer allowed values),
   * or exact (no direction; any other value is a difference).
   */
  direction: z.enum(["min", "max", "subset", "exact"]),
  source: Source,
  checkedAt: IsoDate,
  note: PlainText(1000).optional(),
}).superRefine((t, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: "custom", path: ["value"], message });
  const bound = typeof t.value === "number" || t.value === null || (typeof t.value === "object" && !Array.isArray(t.value));
  if ((t.direction === "min" || t.direction === "max") && !bound) issue(`a ${t.direction} term's value is a number, a published limit, or null`);
  if (t.direction === "subset" && !Array.isArray(t.value)) issue("a subset term's value is a list");
});

/**
 * A limit that holds only for some loans, e.g. 95% LTV for two to four units: a product rule (a condition over the field
 * dictionary that caps or rules out), cited like a term. The terms hold the widest limit; rules narrow it, and where
 * several match the tightest wins, as in a product.
 */
export const GuidelineRule = EligibilityRule.extend({ source: Source, checkedAt: IsoDate })
  .refine((r) => r.effect !== "cap" || Object.keys(r.caps ?? {}).length > 0, { path: ["caps"], message: "a cap rule names at least one cap" })
  .refine((r) => r.effect !== "adjust" || Object.keys(r.adjust ?? {}).length > 0, { path: ["adjust"], message: "an adjust rule names at least one adjustment" })
  .refine((r) => r.effect === "adjust" || !r.adjust, { path: ["adjust"], message: "only an adjust rule carries adjust" });

export const Guideline = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  /** The guideline's own version, e.g. the guide edition it reflects. Products name the version they follow. */
  version: z.string().min(1),
  title: z.string(),
  vertical: z.enum(["mortgage", "auto", "boat", "personal", "sba", "card", "student", "energy", "manufactured_home", "home_equity_investment"]),
  maintainer: z.string(),
  effectiveDate: IsoDate,
  terms: z.array(GuidelineTerm).min(1),
  rules: z.array(GuidelineRule).optional(),
}).superRefine((g, ctx) => {
  for (const k of duplicateKeys([...g.terms, ...(g.rules ?? [])])) ctx.addIssue({ code: "custom", path: ["terms"], message: `duplicate key ${k}` });
  const paths = g.terms.map((t) => t.path);
  for (const p of new Set(paths.filter((p, i) => paths.indexOf(p) !== i))) ctx.addIssue({ code: "custom", path: ["terms"], message: `two terms for ${p}` });
});
export type Guideline = z.infer<typeof Guideline>;

export type GuidelineT = z.infer<typeof Guideline>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type GuidelineTerm = z.infer<typeof GuidelineTerm>;
export type GuidelineInput = z.input<typeof Guideline>;
