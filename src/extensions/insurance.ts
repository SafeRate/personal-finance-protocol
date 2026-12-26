/** InsuranceProduct, including annuities. Experimental extension. */
import { writtenFor, SINCE_0_50, SINCE_0_63, HttpsUrl, digestsNameAlgorithm, PlainText } from "../core/primitives";
import { DeductibleOption, ProductValuation, EndorsementEntry, PolicyTerm, FinancialStrengthRatings } from "../core/propertyInsurance";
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

/** The lines that insure a property, and may carry peril deductibles. */
const PROPERTY_LINES = ["homeowners", "condo", "renters", "landlord", "flood", "earthquake"];
/** The lines each policy form is written for. Dwelling fire forms insure landlords' rentals and owner-occupied homes. */
const FORM_LINES: Record<string, string[]> = {
  "HO-2": ["homeowners"], "HO-3": ["homeowners"], "HO-5": ["homeowners"], "HO-8": ["homeowners"],
  "HO-4": ["renters"], "HO-6": ["condo"], "DP-1": ["landlord", "homeowners"], "DP-2": ["landlord", "homeowners"], "DP-3": ["landlord", "homeowners"],
};

export const InsuranceProduct = z.object({
  id: RecordId, schemaVersion: SchemaVersion, institutionId: z.string(), programName: PlainText(200), ...LocaleFields,
  effectiveDate: IsoDate, meta: RecordMeta, geo: GeoEligibility,
  /** Where a person starts a quote or an application for this policy: a page on the insurer's own site. */
  applyUrl: HttpsUrl.optional(),
  /** dic (0.101.0): difference in conditions, a policy that covers what a basic policy such as a state FAIR Plan's leaves out. */
  line: z.enum(["homeowners", "condo", "renters", "landlord", "flood", "earthquake", "umbrella", "auto", "boat", "title", "annuity", "dic"]),
  /**
   * The standard policy form, for property lines. Homeowners: HO-2 (named perils), HO-3 (open perils on the dwelling),
   * HO-5 (open perils on dwelling and contents), HO-8 (modified coverage, for homes whose replacement cost is well
   * above their market value). Renters: HO-4. Condo: HO-6. Dwelling fire, for landlords and for homes a homeowners
   * form doesn't fit: DP-1 (basic), DP-2 (broad), DP-3 (special).
   */
  form: z.enum(["HO-2", "HO-3", "HO-5", "HO-8", "HO-6", "HO-4", "DP-1", "DP-2", "DP-3"]).optional(),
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
  /** Endorsements offered: a name, or a code, a name, and a limit in cents. */
  endorsements: z.array(EndorsementEntry).default([]),
  /** What the policy excludes, each with a code and a name (and a limit, for a partial exclusion). */
  exclusions: z.array(PolicyTerm).optional(),
  /**
   * Deductibles offered by peril: each a flat amount or a percentage of the dwelling limit (Coverage A). Several for a
   * peril are choices. A windstorm peril (wind and hail, named storm, hurricane) not listed takes the all-other-perils
   * deductible; earthquake is listed only where the policy covers it.
   */
  deductibles: z.array(DeductibleOption).optional(),
  /** How the dwelling can be valued (replacement cost, actual cash value, extended or guaranteed replacement), and the roof. */
  valuation: ProductValuation.optional(),
  /** Whether the premium can be billed to the mortgage servicer's escrow account. */
  escrowBilling: z.boolean().optional(),
  /** The carrier's financial-strength ratings (AM Best, Demotech), one per agency. */
  financialStrength: FinancialStrengthRatings.optional(),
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
  // 0.63.0: a policy form belongs to its line (records written for an earlier version keep its rules)
  if (writtenFor(p.schemaVersion, SINCE_0_63) && p.form && !FORM_LINES[p.form].includes(p.line))
    ctx.addIssue({ code: "custom", path: ["form"], message: `a ${p.form} form is for ${FORM_LINES[p.form].join(" or ")} policies, not ${p.line}` });
  if (p.deductibles && !PROPERTY_LINES.includes(p.line)) ctx.addIssue({ code: "custom", path: ["deductibles"], message: "peril deductibles are for property lines" });
  for (const [list, items] of [["coverages", p.coverages], ["rules", p.rules], ["deductibles", p.deductibles]] as [string, { key?: string }[] | undefined][])
    for (const k of duplicateKeys(items)) ctx.addIssue({ code: "custom", path: [list], message: `duplicate key ${k}` });
  if ((p.line === "annuity") !== (p.annuity != null)) ctx.addIssue({ code: "custom", path: ["annuity"], message: "annuity lines, and only they, carry annuity terms" });
  if (p.annuity && p.annuity.registeredSecurity !== ["rila", "variable"].includes(p.annuity.kind))
    ctx.addIssue({ code: "custom", path: ["annuity", "registeredSecurity"], message: "RILAs and variable annuities are registered securities" });
  if (p.line !== "annuity" && p.coverages.length === 0) ctx.addIssue({ code: "custom", path: ["coverages"], message: "policies need coverages" });
});
export type InsuranceProduct = z.infer<typeof InsuranceProduct>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type Annuity = z.infer<typeof Annuity>;
export type InsuranceProductInput = z.input<typeof InsuranceProduct>;
