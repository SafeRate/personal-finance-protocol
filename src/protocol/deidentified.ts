/**
 * The de-identified application: the shape of a full loan application (each job's income, assets, debts, properties
 * owned, declarations) with nothing that identifies the shopper, so providers can price for real without learning who
 * it is. It travels on an anonymous quote request beside the scenario.
 *
 * Built as an allowlist, not by deleting fields: every object is strict, so nothing else can ride along, and anyone can
 * check a record holds no personal data by validating it. Against re-identification it carries no names, contact
 * details, identifiers, addresses, employers, account numbers, dates, or free text; location no finer than a county;
 * and figures coarsened (income to $100 a month, payments to $10, balances to $1,000, property values to $5,000).
 * Coarsening lowers the risk; it can't remove it for every household, so it's shared only under the same anonymous-
 * request rules as a scenario.
 */
import { z } from "zod";
import { RecordId, Residency, SchemaVersion } from "../core/primitives";

const roundedTo = (cents: number, what: string) => z.number().int().nonnegative().refine((v) => v % cents === 0, { message: `${what} is rounded to $${cents / 100}` });
const MonthlyIncome = roundedTo(10000, "monthly income");
const MonthlyPayment = roundedTo(1000, "a monthly payment");
const Balance = roundedTo(100000, "a balance");
const PropertyValue = roundedTo(500000, "a property value");
const State = z.string().regex(/^[A-Z]{2}$/);
const County = z.string().regex(/^\d{5}$/);   // FIPS: no finer than a county
const Months = z.number().int().min(0).max(600);

export const DeidentifiedApplication = z.object({
  schemaVersion: SchemaVersion,
  scenarioId: RecordId,                                 // the anonymous scenario it accompanies
  /**
   * Exact ratios, computed before coarsening: rounding can move LTV or DTI across a pricing threshold, and a bare ratio
   * identifies no one. Pricing uses the scenario's exact amounts and these; the rounded figures never override them.
   */
  ratios: z.object({ ltv: z.number().min(0).max(200).optional(), cltv: z.number().min(0).max(200).optional(), dti: z.number().min(0).max(100).optional(), housingDti: z.number().min(0).max(100).optional() }).strict().optional(),
  borrowers: z.array(z.object({
    role: z.enum(["primary", "coborrower"]),
    employment: z.array(z.object({
      kind: z.enum(["salaried", "hourly", "self_employed", "commission", "military", "other"]),
      monthsInLine: Months,
      monthlyIncomeCents: MonthlyIncome,
      current: z.boolean(),
    }).strict()).max(6).default([]),
    otherIncome: z.array(z.object({
      kind: z.enum(["rental", "social_security", "pension", "disability", "alimony_child_support", "investment", "trust", "other"]),
      monthlyIncomeCents: MonthlyIncome,
    }).strict()).max(8).default([]),
    creditScore: z.union([z.object({ range: z.tuple([z.number().int(), z.number().int()]) }).strict(), z.object({ score: z.number().int() }).strict()]).optional(),
    residency: Residency.optional(),
    firstTimeBuyer: z.boolean().optional(),
    militaryService: z.boolean().optional(),
  }).strict()).min(1).max(4),
  assets: z.array(z.object({
    kind: z.enum(["checking", "savings", "money_market", "cd", "retirement", "brokerage", "gift", "sale_proceeds", "other"]),
    balanceCents: Balance,
  }).strict()).max(20).default([]),
  liabilities: z.array(z.object({
    kind: z.enum(["installment", "revolving", "student", "auto", "mortgage", "heloc", "child_support", "alimony", "other"]),
    monthlyPaymentCents: MonthlyPayment,
    balanceCents: Balance.optional(),
    paidOffAtClosing: z.boolean().optional(),
  }).strict()).max(30).default([]),
  realEstateOwned: z.array(z.object({
    propertyType: z.enum(["sfr", "condo", "townhouse", "two_to_four", "manufactured", "land", "other"]),
    use: z.enum(["primary", "second_home", "investment"]),
    state: State,
    valueCents: PropertyValue,
    mortgageBalanceCents: Balance.optional(),
    monthlyRentCents: MonthlyIncome.optional(),
    disposition: z.enum(["retained", "pending_sale", "sold"]).optional(),
  }).strict()).max(10).default([]),
  declarations: z.object({
    bankruptcyMonthsAgo: Months.optional(),            // months since, not a date
    foreclosureMonthsAgo: Months.optional(),
    shortSaleOrDeedInLieuMonthsAgo: Months.optional(),
    delinquentFederalDebt: z.boolean().optional(),
    partyToLawsuit: z.boolean().optional(),
    coSignerOnOtherDebt: z.boolean().optional(),
    ownershipInPast3Years: z.boolean().optional(),
  }).strict().default({}),
  subject: z.object({
    state: State,
    county: County.optional(),
    propertyType: z.enum(["sfr", "condo", "townhouse", "two_to_four", "manufactured", "other"]),
    units: z.number().int().min(1).max(4).optional(),
    occupancy: z.enum(["primary", "second_home", "investment"]),
    priceOrValueCents: PropertyValue,
  }).strict(),
}).strict();
export type DeidentifiedApplicationT = z.infer<typeof DeidentifiedApplication>;

/** Why a record isn't a valid de-identified application ([] when it is): any field outside the allowlist, any figure not coarsened. */
export function deidentificationIssues(input: unknown): string[] {
  const r = DeidentifiedApplication.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".") || "(record)"}: ${i.code === "unrecognized_keys" ? `not allowed in a de-identified application: ${(i as { keys?: string[] }).keys?.join(", ")}` : i.message}`);
}
