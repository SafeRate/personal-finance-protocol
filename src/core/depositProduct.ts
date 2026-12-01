/** DepositProduct: checking, savings, money market, and CDs a bank or credit union offers. Stable (core). */
import { ruleIssues } from "../engine/ruleCheck";
import { z } from "zod";
import {
  Range, Cents, CentsRange, Months, IsoDate, GeoEligibility, Residency, RecordMeta, Fee, Disclosure,
  EligibilityRule, ProductRule, PricingRef, TaxTreatment, Questionnaire, LocaleFields, Country, Currency, RecordId, SchemaVersion, TermKey, duplicateKeys } from "./primitives";
import { BorrowerQualifiers } from "./financingProduct";


// ---------------------------------------------------------------- deposits

export const DepositProduct = z.object({
  id: RecordId, schemaVersion: SchemaVersion, institutionId: z.string(), programName: z.string(), ...LocaleFields,
  effectiveDate: IsoDate, meta: RecordMeta, geo: GeoEligibility,
  accountType: z.enum(["checking", "savings", "money_market", "cd"]),   // CU: share draft, share savings, share certificate
  audience: z.enum(["consumer", "business", "student", "teen", "senior"]),
  insurance: z.object({
    insurer: z.enum(["fdic", "ncua", "private_share_insurance", "none"]),
    structure: z.enum(["direct", "pass_through_sweep"]),
    programBanks: z.array(z.string()).optional(),
    coverageLimitCents: Cents.optional(),
  }),
  rate: z.object({
    type: z.enum(["fixed", "variable"]),
    tiers: z.array(z.object({ balanceCents: CentsRange, apy: z.number() })).min(1),
    promo: z.object({ apy: z.number(), months: Months, newMoneyOnly: z.boolean() }).optional(),
    compounding: z.enum(["daily", "monthly"]),
    crediting: z.enum(["monthly", "quarterly", "at_maturity"]),
  }),
  cd: z.object({
    termMonths: Months,
    earlyWithdrawal: z.object({ kind: z.enum(["days_of_interest", "pct_of_principal", "none"]), value: z.number().optional() }),   // days, or percent of principal
    features: z.array(z.enum(["bump_up", "add_on", "no_penalty", "callable"])),
    autoRenew: z.boolean(),
    graceDays: z.number().int().optional(),
  }).optional(),
  fees: z.array(Fee).default([]),
  feeWaivers: z.array(EligibilityRule).optional(),
  /** Account-opening bonuses, e.g. "$300 with direct deposit". */
  bonuses: z.array(z.object({
    key: TermKey,
    amountCents: Cents.positive(),
    requirements: z.array(EligibilityRule),       // conditions on balance, directDeposit, etc.
    withinDays: z.number().int().positive(),      // to meet the requirements
    paidAfterDays: z.number().int().optional(),
    mustRemainOpenDays: z.number().int().optional(),
    taxReportedAs: z.enum(["1099_int", "1099_misc"]).optional(),
    newCustomersOnly: z.boolean(),
  })).default([]),
  access: z.object({
    debitCard: z.boolean(), checks: z.boolean(), atmNetwork: z.string().optional(), atmRebateLimitCents: Cents.optional(),   // monthly cap on out-of-network ATM fee rebates
    mobileDeposit: z.boolean(), earlyDirectDeposit: z.boolean(), withdrawalLimitPerMonth: z.number().int().optional(),
  }),
  opening: z.object({
    minDepositCents: Cents, minBalanceForApyCents: Cents.optional(), chexSystemsScreen: z.boolean(),
    requiredChecks: z.array(z.enum(["identity_verification", "ofac_sdn", "sanctions_other", "pep", "fraud_signals"])).default(["identity_verification", "ofac_sdn"]),
    residencies: z.array(Residency).min(1), qualifiers: BorrowerQualifiers.optional(),
  }),
  taxTreatment: TaxTreatment.default({ federal: "taxable", state: "taxable" }),
  disclosures: z.array(Disclosure).optional(),
  rules: z.array(ProductRule).optional(),
  pricing: PricingRef.optional(),
}).superRefine((d, ctx) => {
  for (const [list, items] of [["rules", d.rules], ["fees", d.fees], ["feeWaivers", d.feeWaivers], ["bonuses", d.bonuses]] as [string, { key?: string }[] | undefined][])
    for (const k of duplicateKeys(items)) ctx.addIssue({ code: "custom", path: [list], message: `duplicate key ${k}` });
  d.fees.forEach((f, i) => { if (!f.key) ctx.addIssue({ code: "custom", path: ["fees", i, "key"], message: "a product's fees are keyed" }); });
  // each problem at the list it's in: rules, fee waivers, or a bonus's requirements
  for (const [path, issues] of [[["rules"], ruleIssues(d.rules)], [["feeWaivers"], ruleIssues(d.feeWaivers, "feeWaivers")],
    ...d.bonuses.map((b, i) => [["bonuses", i, "requirements"], ruleIssues(b.requirements, `bonuses[${i}].requirements`)])] as [(string | number)[], string[]][])
    for (const m of issues) ctx.addIssue({ code: "custom", path, message: m });
  if ((d.accountType === "cd") !== (d.cd != null)) ctx.addIssue({ code: "custom", path: ["cd"], message: "CDs, and only CDs, carry cd terms" });
  if (d.insurance.structure === "pass_through_sweep" && !d.insurance.programBanks?.length)
    ctx.addIssue({ code: "custom", path: ["insurance", "programBanks"], message: "sweep products must name the program banks" });
  if (d.insurance.insurer === "private_share_insurance" && !d.disclosures?.some((x) => x.code === "not_federally_insured"))
    ctx.addIssue({ code: "custom", path: ["disclosures"], message: "privately insured credit unions must disclose they are not federally insured" });
  if (d.insurance.insurer === "none" && !d.disclosures?.some((x) => x.code === "not_fdic_insured"))
    ctx.addIssue({ code: "custom", path: ["disclosures"], message: "uninsured products must disclose it" });
});

export type DepositProductT = z.infer<typeof DepositProduct>;
