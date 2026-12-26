/** DepositProduct: checking, savings, money market, and CDs a bank or credit union offers. Stable (core). */
import { writtenFor, SINCE_0_50, SINCE_0_60, referenceShapeIssues, HttpsUrl, digestsNameAlgorithm, PlainText } from "./primitives";
import { ruleIssues } from "../engine/ruleCheck";
import { z } from "zod";
import {
  Cents, CentsRange, Months, IsoDate, GeoEligibility, Residency, RecordMeta, Fee, Disclosure,
  EligibilityRule, ProductRule, PricingRef, TaxTreatment, LocaleFields, RecordId, SchemaVersion, TermKey, duplicateKeys } from "./primitives";
import { BorrowerQualifiers } from "./financingProduct";


// ---------------------------------------------------------------- deposits

/**
 * A condition in rule form, for bonus requirements and fee waivers: met when `when` holds. The effect is optional and
 * ignored; records written for 0.60.0 or later leave it out.
 */
/** Compounding periods in a year. Daily uses the 365-day year of Regulation DD's APY formula (12 CFR 1030, Appendix A). */
export const COMPOUNDING_PERIODS = { daily: 365, monthly: 12, quarterly: 4, semiannual: 2, annual: 1 } as const;
export type Compounding = keyof typeof COMPOUNDING_PERIODS;

/**
 * The APY, percent, of a nominal annual rate compounded `compounding` over a 365-day year, unrounded: Appendix A's
 * APY = 100 [(1 + Interest/Principal)^(365/Days in term) − 1], with a year's interest of (1 + rate/n)^n − 1 per dollar.
 * 0.90.0: `simple`, a CD paying simple interest at maturity, earns rate × days/365 over its term, so its APY depends on
 * the term: above the rate under a year, below it over a year (a 6-month CD at 5% is a 5.06% APY, an 18-month one 4.94%).
 */
export function apyFromRate(ratePct: number, compounding: Compounding | "simple", termDays = 365): number {
  if (compounding === "simple") return 100 * ((1 + ratePct / 100 * termDays / 365) ** (365 / termDays) - 1);
  const n = COMPOUNDING_PERIODS[compounding];
  return 100 * ((1 + ratePct / 100 / n) ** n - 1);
}

/** The nominal rate behind an APY: the inverse of apyFromRate. */
export function rateFromApy(apyPct: number, compounding: Compounding | "simple", termDays = 365): number {
  if (compounding === "simple") return ((1 + apyPct / 100) ** (termDays / 365) - 1) * 365 / termDays * 100;
  const n = COMPOUNDING_PERIODS[compounding];
  return 100 * n * ((1 + apyPct / 100) ** (1 / n) - 1);
}

/** A CD's term in days, for Appendix A: its months at 365/12 days each (the tolerance below covers the day or two this differs from a calendar term). */
export const termDaysOf = (d: { cd?: { termMonths: number } }) => (d.cd ? Math.round(d.cd.termMonths * 365 / 12) : 365);

/** How far a stated APY may be from the one Appendix A gives: 0.05 percentage points (12 CFR 1030.3(f)(2)). */
export const APY_TOLERANCE = 0.05;

export const ConditionRule =EligibilityRule.extend({ effect: EligibilityRule.shape.effect.optional() });

export const DepositProduct = z.object({
  id: RecordId, schemaVersion: SchemaVersion, institutionId: z.string(), programName: PlainText(200), ...LocaleFields,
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
    /**
     * Each tier's rate and the APY it gives. interestRate is the nominal annual rate behind the APY (Regulation DD
     * discloses both, 12 CFR 1030.4(b)(1)(i)); under tierMethod blended every tier states it, since the APY of a
     * balance is worked out from the rates of the bands it spans. A tier's apy is the APY of its own rate.
     */
    tiers: z.array(z.object({ balanceCents: CentsRange, apy: z.number(), interestRate: z.number().min(0).max(100).optional() })).min(1),
    /**
     * How tiers apply (12 CFR 1030, Appendix A, Part I.D). whole_balance (the default; Tiering Method A): the rate of the
     * tier the balance falls in is paid on the whole balance. blended (Method B, also called progressive): each tier's
     * rate is paid only on the part of the balance within it, so the APY rises through a range within each tier.
     */
    tierMethod: z.enum(["whole_balance", "blended"]).optional(),
    promo: z.object({ apy: z.number(), interestRate: z.number().min(0).max(100).optional(), months: Months, newMoneyOnly: z.boolean() }).optional(),
    /**
     * How often interest compounds. Regulation DD's APY formula works for each; continuous compounding isn't modeled.
     * 0.90.0: simple, a CD that pays simple interest at maturity (no compounding).
     */
    compounding: z.enum(["daily", "monthly", "quarterly", "semiannual", "annual", "simple"]),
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
  /** A fee waiver's condition: the fee is waived when it holds. Like a bonus requirement, it names no effect (0.60.0). */
  feeWaivers: z.array(ConditionRule).optional(),
  /** Account-opening bonuses, e.g. "$300 with direct deposit". */
  bonuses: z.array(z.object({
    key: TermKey,
    amountCents: Cents.positive(),
    /**
     * What the shopper has to do, each a condition that's met when it holds: "directDepositCents at least 100,000".
     * Write each one positively. A requirement names no effect: from 0.60.0 one that does is refused, since an effect
     * such as "ineligible" would read as the opposite of a requirement.
     */
    requirements: z.array(ConditionRule),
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
  /** Where a person opens this account: a page on the provider's own site. */
  applyUrl: HttpsUrl.optional(),
  disclosures: z.array(Disclosure).optional(),
  rules: z.array(ProductRule).optional(),
  pricing: PricingRef.optional(),
}).superRefine((d, ctx) => {
  digestsNameAlgorithm(d, ["meta.sources[].hash"], ctx);   // 0.61.0: a digest names its algorithm
  // 0.50.0: reference fields hold record ids (records written for an earlier version keep its rules)
  if (writtenFor(d.schemaVersion, SINCE_0_50)) referenceShapeIssues(d, ["institutionId", "insurance.programBanks[]"], (path, message) => ctx.addIssue({ code: "custom", path, message }));
  if (writtenFor(d.schemaVersion, SINCE_0_50))   // 0.50.0: a bonus's requirements are keyed uniquely, like every keyed list
    d.bonuses.forEach((b, i) => { for (const k of duplicateKeys(b.requirements)) ctx.addIssue({ code: "custom", path: ["bonuses", i, "requirements"], message: `duplicate key ${k}` }); });
  for (const [list, items] of [["rules", d.rules], ["fees", d.fees], ["feeWaivers", d.feeWaivers], ["bonuses", d.bonuses]] as [string, { key?: string }[] | undefined][])
    for (const k of duplicateKeys(items)) ctx.addIssue({ code: "custom", path: [list], message: `duplicate key ${k}` });
  d.fees.forEach((f, i) => { if (!f.key) ctx.addIssue({ code: "custom", path: ["fees", i, "key"], message: "a product's fees are keyed" }); });
  // each problem at the list it's in: rules, fee waivers, or a bonus's requirements
  if (writtenFor(d.schemaVersion, SINCE_0_60)) {   // 0.60.0: requirements and waivers are conditions, with no effect to contradict them
    d.bonuses.forEach((b, i) => b.requirements.forEach((r, j) => { if (r.effect !== undefined) ctx.addIssue({ code: "custom", path: ["bonuses", i, "requirements", j, "effect"], message: "a bonus requirement is met when its condition holds; it names no effect" }); }));
    (d.feeWaivers ?? []).forEach((r, j) => { if (r.effect !== undefined) ctx.addIssue({ code: "custom", path: ["feeWaivers", j, "effect"], message: "a fee waiver applies when its condition holds; it names no effect" }); });
  }
  const strict = writtenFor(d.schemaVersion, SINCE_0_50);
  const v = d.schemaVersion ?? "";   // an omitted version is judged by the earliest rules, as writtenFor does
  for (const [path, issues] of [[["rules"], ruleIssues(d.rules, "rules", strict, v)], [["feeWaivers"], ruleIssues(d.feeWaivers, "feeWaivers", strict, v)],
    ...d.bonuses.map((b, i) => [["bonuses", i, "requirements"], ruleIssues(b.requirements, `bonuses[${i}].requirements`, strict, v)])] as [(string | number)[], string[]][])
    for (const m of issues) ctx.addIssue({ code: "custom", path, message: m });
  if ((d.accountType === "cd") !== (d.cd != null)) ctx.addIssue({ code: "custom", path: ["cd"], message: "CDs, and only CDs, carry cd terms" });
  if (writtenFor(d.schemaVersion, SINCE_0_50)) {   // 0.50.0 (records written for an earlier version keep its rules)
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
    const ew = d.cd?.earlyWithdrawal;
    if (ew && ew.kind !== "none" && !(typeof ew.value === "number" && ew.value > 0)) issue(["cd", "earlyWithdrawal", "value"], "a penalty says how much: days of interest, or a percent of principal");
    if (d.cd?.features.includes("no_penalty") && ew && ew.kind !== "none") issue(["cd", "features"], "a no-penalty CD has no early-withdrawal penalty");
    d.rate.tiers.forEach((t, i) => { if (!(t.apy >= 0 && t.apy <= 100)) issue(["rate", "tiers", i, "apy"], "an APY is a percentage from 0 to 100"); });
    if (d.rate.promo && !(d.rate.promo.apy >= 0 && d.rate.promo.apy <= 100)) issue(["rate", "promo", "apy"], "an APY is a percentage from 0 to 100");
    // a balance falls in one tier: tiers' ranges don't overlap
    const span = (t: { balanceCents: { min?: number | null; max?: number | null } }) => [t.balanceCents.min ?? 0, t.balanceCents.max ?? Infinity] as const;
    d.rate.tiers.forEach((a, i) => d.rate.tiers.forEach((b, j) => {
      if (j <= i) return;
      const [a0, a1] = span(a), [b0, b1] = span(b);
      if (a0 <= b1 && b0 <= a1) issue(["rate", "tiers", j], `this tier's balances overlap tier ${i}'s`);
    }));
  }
  // a stated interest rate gives its APY at the product's compounding, within Regulation DD's tolerance (new fields: no gate)
  if (d.rate.compounding === "simple" && (!d.cd || d.rate.crediting !== "at_maturity")) ctx.addIssue({ code: "custom", path: ["rate", "compounding"], message: "simple interest is for a CD that pays at maturity" });
  const days = termDaysOf(d);
  const near = (apy: number, rate: number) => Math.abs(apy - apyFromRate(rate, d.rate.compounding, days)) <= APY_TOLERANCE + 1e-9;
  d.rate.tiers.forEach((t, i) => { if (t.interestRate != null && !near(t.apy, t.interestRate))
    ctx.addIssue({ code: "custom", path: ["rate", "tiers", i, "apy"], message: `a ${t.interestRate}% rate compounded ${d.rate.compounding} is a ${apyFromRate(t.interestRate, d.rate.compounding, days).toFixed(2)}% APY, not ${t.apy}%` }); });
  const pr = d.rate.promo;
  if (pr?.interestRate != null && !near(pr.apy, pr.interestRate))
    ctx.addIssue({ code: "custom", path: ["rate", "promo", "apy"], message: `a ${pr.interestRate}% rate compounded ${d.rate.compounding} is a ${apyFromRate(pr.interestRate, d.rate.compounding, days).toFixed(2)}% APY, not ${pr.apy}%` });
  if (d.rate.tierMethod === "blended") {   // bands run back to back from $0, each with the rate paid on the part of the balance in it
    d.rate.tiers.forEach((t, i) => {
      if (t.interestRate == null) ctx.addIssue({ code: "custom", path: ["rate", "tiers", i, "interestRate"], message: "a blended tier states its interest rate: the APY of a balance comes from the rates of the bands it spans" });
      const lo = t.balanceCents.min ?? 0, prev = d.rate.tiers[i - 1]?.balanceCents.max;
      if (i === 0 ? lo !== 0 : prev == null || lo !== prev + 1) ctx.addIssue({ code: "custom", path: ["rate", "tiers", i, "balanceCents"], message: "blended tiers run back to back from $0, in order: each starts a cent above the one before" });
    });
  }
  if (d.insurance.structure === "pass_through_sweep" && !d.insurance.programBanks?.length)
    ctx.addIssue({ code: "custom", path: ["insurance", "programBanks"], message: "sweep products must name the program banks" });
  if (d.insurance.insurer === "private_share_insurance" && !d.disclosures?.some((x) => x.code === "not_federally_insured"))
    ctx.addIssue({ code: "custom", path: ["disclosures"], message: "privately insured credit unions must disclose they are not federally insured" });
  if (d.insurance.insurer === "none" && !d.disclosures?.some((x) => x.code === "not_fdic_insured"))
    ctx.addIssue({ code: "custom", path: ["disclosures"], message: "uninsured products must disclose it" });
});
export type DepositProduct = z.infer<typeof DepositProduct>;

export type DepositProductT = z.infer<typeof DepositProduct>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type DepositProductInput = z.input<typeof DepositProduct>;
