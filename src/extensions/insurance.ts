/** InsuranceProduct, including annuities. Experimental extension. */
import { writtenFor, SINCE_0_50, HttpsUrl, digestsNameAlgorithm } from "../core/primitives";
import { z } from "zod";
import {
  Range, CentsRange, Months, IsoDate, GeoEligibility, RecordMeta, Disclosure,
  ProductRule, PricingRef, Questionnaire, LocaleFields, RecordId, SchemaVersion, TermKey, duplicateKeys } from "../core/primitives";


// ---------------------------------------------------------------- insurance and annuities

export const Annuity = z.object({
  kind: z.enum(["myga", "spia", "dia", "qlac", "fixed_indexed", "rila", "variable"]),
  registeredSecurity: z.boolean(),
  premium: z.object({ type: z.enum(["single", "flexible"]), amountCents: CentsRange }),
  issueAges: Range,
  guaranteedRate: z.object({ rate: z.number(), years: z.number().int() }).optional(),
  surrender: z.object({ schedulePct: z.array(z.number()), freeWithdrawalPct: z.number().optional(), marketValueAdjustment: z.boolean() }),
  crediting: z.object({
    indexId: z.string(), method: z.string(),
    capPct: z.number().optional(), participationPct: z.number().optional(), spreadPct: z.number().optional(), bufferPct: z.number().optional(),
  }).optional(),
  income: z.object({ payout: z.enum(["life", "joint_life", "period_certain", "life_with_refund"]), deferMonths: Months.optional() }).optional(),
  riders: z.array(z.string()).optional(),
  allowedWrappers: z.array(z.string()),
});

export const InsuranceProduct = z.object({
  id: RecordId, schemaVersion: SchemaVersion, institutionId: z.string(), programName: z.string(), ...LocaleFields,
  effectiveDate: IsoDate, meta: RecordMeta, geo: GeoEligibility,
  /** Where a person starts a quote or an application for this policy: a page on the insurer's own site. */
  applyUrl: HttpsUrl.optional(),
  line: z.enum(["homeowners", "condo", "renters", "landlord", "flood", "earthquake", "umbrella", "auto", "boat", "title", "annuity"]),
  form: z.enum(["HO-3", "HO-5", "HO-6", "HO-4", "DP-3"]).optional(),
  market: z.enum(["admitted", "surplus_lines", "fair_plan", "nfip"]),
  risk: z.object({
    propertyTypes: z.array(z.string()).optional(),
    maxRoofAgeYears: z.number().optional(),
    constructionTypes: z.array(z.string()).optional(),
    maxClaims5y: z.number().int().optional(),
  }).optional(),
  coverages: z.array(z.object({
    key: TermKey,
    kind: z.string(),
    limitCents: z.union([z.object({ ref: z.enum(["replacement_cost", "loan_amount", "pct_of_dwelling"]), pct: z.number().optional() }), CentsRange]),   // ref first: a plain range would swallow it
    deductibleCents: CentsRange.optional(),
    valuation: z.enum(["replacement", "acv"]).optional(),
  })).default([]),
  endorsements: z.array(z.string()).default([]),
  discounts: z.array(z.string()).default([]),
  annuity: Annuity.optional(),
  questionnaire: Questionnaire.optional(),  // the carrier's risk questions, by registered attribute
  subjectsPerPolicy: z.object({ vehicles: Range.optional(), drivers: Range.optional() }).optional(),
  listing: z.object({ listed: z.boolean() }),   // a publisher's choice; listing rules live in the publisher's own policy
  disclosures: z.array(Disclosure).optional(),
  rules: z.array(ProductRule).optional(),
  pricing: PricingRef.optional(),
}).superRefine((p, ctx) => {
  digestsNameAlgorithm(p, ["meta.sources[].hash"], ctx);   // 0.61.0: a digest names its algorithm
  // 0.50.0: a limit as a percentage of the dwelling says the percentage (records written for an earlier version keep its rules)
  if (writtenFor(p.schemaVersion, SINCE_0_50)) p.coverages.forEach((c, i) => { const l = c.limitCents as { ref?: string; pct?: number };
    if (l.ref === "pct_of_dwelling" && !(typeof l.pct === "number" && l.pct > 0)) ctx.addIssue({ code: "custom", path: ["coverages", i, "limitCents", "pct"], message: "a limit as a percentage of the dwelling says the percentage" }); });
  for (const [list, items] of [["coverages", p.coverages], ["rules", p.rules]] as [string, { key?: string }[] | undefined][])
    for (const k of duplicateKeys(items)) ctx.addIssue({ code: "custom", path: [list], message: `duplicate key ${k}` });
  if ((p.line === "annuity") !== (p.annuity != null)) ctx.addIssue({ code: "custom", path: ["annuity"], message: "annuity lines, and only they, carry annuity terms" });
  if (p.annuity && p.annuity.registeredSecurity !== ["rila", "variable"].includes(p.annuity.kind))
    ctx.addIssue({ code: "custom", path: ["annuity", "registeredSecurity"], message: "RILAs and variable annuities are registered securities" });
  if (p.line !== "annuity" && p.coverages.length === 0) ctx.addIssue({ code: "custom", path: ["coverages"], message: "policies need coverages" });
});

