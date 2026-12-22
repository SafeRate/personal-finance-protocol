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
import { RecordId, Residency, SchemaVersion, Occupancy, CreditModel, creditScoreScale, idCarriesData } from "../core/primitives";

const roundedTo = (cents: number, what: string) => z.number().int().nonnegative().refine((v) => v % cents === 0, { message: `${what} is rounded to $${cents / 100}` });
const MonthlyIncome = roundedTo(10000, "monthly income");
const MonthlyPayment = roundedTo(1000, "a monthly payment");
const Balance = roundedTo(100000, "a balance");
const PropertyValue = roundedTo(500000, "a property value");
const State = z.string().regex(/^[A-Z]{2}$/);
const County = z.string().regex(/^\d{5}$/);   // FIPS: no finer than a county
/**
 * State FIPS codes, the first two digits of a county's (Census Bureau, ANSI/FIPS state codes; checked 2026-11-30), so
 * a county must lie in the state given: otherwise a ZIP code or another five-digit number could ride in as a "county".
 */
const STATE_FIPS: Record<string, string> = { AL: "01", AK: "02", AZ: "04", AR: "05", CA: "06", CO: "08", CT: "09", DE: "10", DC: "11", FL: "12", GA: "13",
  HI: "15", ID: "16", IL: "17", IN: "18", IA: "19", KS: "20", KY: "21", LA: "22", ME: "23", MD: "24", MA: "25", MI: "26", MN: "27", MS: "28", MO: "29",
  MT: "30", NE: "31", NV: "32", NH: "33", NJ: "34", NM: "35", NY: "36", NC: "37", ND: "38", OH: "39", OK: "40", OR: "41", PA: "42", RI: "44", SC: "45",
  SD: "46", TN: "47", TX: "48", UT: "49", VT: "50", VA: "51", WA: "53", WV: "54", WI: "55", WY: "56", AS: "60", GU: "66", MP: "69", PR: "72", VI: "78" };
/**
 * The scenario's id, which should be random. A validator can't tell a name from a random string, but it refuses what
 * plainly carries data (idCarriesData): a date, a run of seven or more digits (a phone, an SSN, an account), or an
 * email address. From 0.91.0 the schema itself refuses it, the whole id is judged, namespace included, and it is at most
 * 128 characters.
 */
const ScenarioIdOpaque = RecordId.max(128).refine((id) => !idCarriesData(id), "a scenario id is opaque: no dates, long digit runs or email addresses");
const Months = z.number().int().min(0).max(600);

export const DeidentifiedApplication = z.object({
  schemaVersion: SchemaVersion,
  scenarioId: ScenarioIdOpaque,                         // the anonymous scenario it accompanies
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
    /** A score or band, on its model's scale: 0 to 300 for a FICO SBSS score (model fico_sbss), else 300 to 850. Absent model: a consumer score. */
    creditScore: z.union([
      z.object({ range: z.tuple([z.number().int(), z.number().int()]), model: CreditModel.optional() }).strict(),
      z.object({ score: z.number().int(), model: CreditModel.optional() }).strict(),
    ]).optional(),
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
    use: Occupancy,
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
    occupancy: Occupancy,
    priceOrValueCents: PropertyValue,
  }).strict(),
}).strict();
export type DeidentifiedApplication = z.infer<typeof DeidentifiedApplication>;
export type DeidentifiedApplicationT = z.infer<typeof DeidentifiedApplication>;

/**
 * Why a record isn't a valid de-identified application ([] when it is): any field outside the allowlist, any figure not
 * coarsened, and values that fit the schema but could carry an identifier. The schema is stable, so these last checks
 * live here, not in it: a county outside the state given (a ZIP code fits five digits), a credit score off its model's
 * scale (300 to 850, or 0 to 300 for a FICO SBSS score), a ratio past two decimal places, and a scenario id carrying a date, a long digit run or an email address.
 */
export function deidentificationIssues(input: unknown): string[] {
  const r = DeidentifiedApplication.safeParse(input);
  if (!r.success) return r.error.issues.map((i) => `${i.path.join(".") || "(record)"}: ${i.code === "unrecognized_keys" ? `not allowed in a de-identified application: ${(i as { keys?: string[] }).keys?.join(", ")}` : i.message}`);
  const a = r.data, out: string[] = [];
  if (a.subject.county && a.subject.county.slice(0, 2) !== STATE_FIPS[a.subject.state]) out.push("subject.county: the county isn't in the state given");
  a.borrowers.forEach((b, i) => {
    const c = b.creditScore;
    if (!c) return;
    // a consumer score keeps the 300 to 850 scale this check has always used; an SBSS score is on its own (CREDIT_SCORE_SCALES)
    const { min, max } = c.model === "fico_sbss" ? creditScoreScale(c.model) : { min: 300, max: 850 };
    const score = (n: number) => Number.isInteger(n) && n >= min && n <= max;
    if ("score" in c ? !score(c.score) : !(score(c.range[0]) && score(c.range[1]) && c.range[0] <= c.range[1])) out.push(`borrowers.${i}.creditScore: a ${c.model === "fico_sbss" ? "FICO SBSS" : "credit"} score is on the ${min} to ${max} scale`);
  });
  for (const [k, v] of Object.entries(a.ratios ?? {})) if (v !== undefined && Math.abs(Math.round(v * 100) - v * 100) > 1e-6) out.push(`ratios.${k}: a ratio is given to two decimal places`);
  return out;
}
