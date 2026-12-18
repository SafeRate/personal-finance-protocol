/**
 * Down payment assistance (0.83.0, experimental): a program that helps a person buy a home with money toward the down
 * payment or closing costs, published by whoever runs it: a state or local housing finance agency, a city, a nonprofit.
 * The program isn't the mortgage. A lender that participates names the program on its own mortgage product
 * (MortgageExtension.downPaymentAssistance), so a person finds the program and the lenders who offer it.
 *
 * Assistance takes one of four forms: a grant, which is never repaid; a forgivable second, forgiven over or after a
 * period if the person keeps the home; a deferred second, with no payment until the home is sold or refinanced; and a
 * repayable second, paid monthly beside the first mortgage. A second lien sits behind the first mortgage.
 *
 * Funding runs out and comes back: a program that has stopped taking reservations says so in meta.status (paused or
 * closed_to_new), and screening refuses it until it's active again.
 */
import { z } from "zod";
import { ruleIssues } from "../engine/ruleCheck";
import { Cents, GeoEligibility, HttpsUrl, IsoDate, Months, ProductRule, RecordId, RecordMeta, SchemaVersionTag, digestsNameAlgorithm, ordered, referenceShapeIssues } from "./primitives";
import { OCCUPANCY, PROPERTY_TYPES } from "./fields";
import { BorrowerQualifiers } from "./financingProduct";

export const DOWN_PAYMENT_ASSISTANCE_FORMS = ["grant", "forgivable_second", "deferred_second", "repayable_second"] as const;

/** What the assistance may pay for. */
export const ASSISTANCE_USES = ["down_payment", "closing_costs", "prepaid_items", "rate_buydown"] as const;

/** What makes a second lien's balance due before its term ends. */
export const ASSISTANCE_DUE_ON = ["sale", "refinance", "transfer_of_title", "no_longer_primary_residence", "first_mortgage_paid_off", "maturity"] as const;

/**
 * How much: a percentage of the purchase price, of the first mortgage's amount, or of the lesser of price and appraised
 * value, with an optional cap; or a flat amount. "5% of the price, up to $10,000" is { pct: 5, of: "purchase_price",
 * maxCents: 1000000 }.
 */
export const AssistanceAmount = z.strictObject({
  pct: z.number().positive().max(100).optional(),
  of: z.enum(["purchase_price", "loan_amount", "lesser_of_price_and_value"]).optional(),
  flatCents: Cents.positive().optional(),
  maxCents: Cents.positive().optional(),
}).superRefine((a, ctx) => {
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const pct = a.pct != null || a.of != null, flat = a.flatCents != null;
  if (pct === flat) issue(["pct"], "an amount is a percentage of something (pct and of) or a flat amount (flatCents), one of them");
  else if (pct && (a.pct == null || a.of == null)) issue([a.pct == null ? "pct" : "of"], "a percentage names both pct and what it's of");
  if (flat && a.maxCents != null) issue(["maxCents"], "a cap is for a percentage; a flat amount is its own cap");
});

/** A second lien's terms. A grant has none. */
export const AssistanceRepayment = z.strictObject({
  /** The annual interest rate, percent; 0 for none. */
  rate: z.number().min(0).max(100),
  termMonths: Months.positive().optional(),
  /** True when it's paid monthly beside the first mortgage; false when nothing is due until it's due in full or forgiven. */
  monthlyPayment: z.boolean(),
  /**
   * Forgiveness for keeping the home: all of it at afterMonths (all_at_end), or a share each month or year until then
   * (monthly_pro_rata, annual_pro_rata).
   */
  forgiveness: z.strictObject({ afterMonths: Months.positive(), schedule: z.enum(["all_at_end", "monthly_pro_rata", "annual_pro_rata"]) }).optional(),
  /** What makes what's left due at once. */
  dueOn: z.array(z.enum(ASSISTANCE_DUE_ON)).min(1),
});

export const DownPaymentAssistance = z.object({
  id: RecordId,
  schemaVersion: SchemaVersionTag,
  /** Who runs the program and publishes it: a housing finance agency, a city, a nonprofit. */
  institutionId: RecordId,
  programName: z.string().min(1),
  effectiveDate: IsoDate,
  expirationDate: IsoDate.optional(),
  /** Its status says whether it's taking reservations now: active, or paused or closed_to_new while its funds are spent. */
  meta: RecordMeta,
  /** Where the home must be. */
  geo: GeoEligibility,
  form: z.enum(DOWN_PAYMENT_ASSISTANCE_FORMS),
  uses: z.array(z.enum(ASSISTANCE_USES)).min(1),
  amount: AssistanceAmount,
  /** A second lien's terms; a grant has none. */
  repayment: AssistanceRepayment.optional(),
  /** The first mortgages it goes with, and whether only participating lenders' (those naming the program on a product) may close it. */
  pairsWith: z.strictObject({
    mortgageTypes: z.array(z.enum(["conventional", "fha", "va", "usda"])).min(1),
    /** First-mortgage programs it requires, as MortgageExtension.program names them (e.g. "hfa_preferred"). */
    programs: z.array(z.string().min(1)).min(1).optional(),
    lenders: z.enum(["participating", "any"]),
  }),
  eligibility: z.strictObject({
    /** First-time buyers, veterans, an income limit: the same shapes as a loan's. */
    qualifiers: BorrowerQualifiers.pick({ firstTimeBuyer: true, veteranRequired: true, incomeLimit: true }).strict().optional(),
    minCreditScore: z.number().int().min(300).max(900).optional(),
    maxDti: z.number().min(0).max(100).optional(),
    maxPurchasePriceCents: Cents.positive().optional(),
    occupancies: z.array(z.enum(OCCUPANCY)).min(1),
    propertyTypes: z.array(z.enum(PROPERTY_TYPES)).min(1).optional(),
    /** A homebuyer education course before closing; the note says whose (e.g. "a HUD-approved housing counseling agency"). */
    homebuyerEducation: z.strictObject({ required: z.boolean(), note: z.string().min(1).optional() }),
    /** Money the buyer must put in from their own funds. */
    minBuyerContributionCents: Cents.positive().optional(),
  }),
  /** Where a person learns more or reserves the assistance: the program's own page. */
  applyUrl: HttpsUrl.optional(),
  /** Conditions beyond the typed fields, over the field dictionary, as a product's. */
  rules: z.array(ProductRule).optional(),
}).superRefine((d, ctx) => {
  // 0.83.0: a new record, so its rules apply whatever schemaVersion it states
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  digestsNameAlgorithm(d, ["meta.sources[].hash"], ctx);
  referenceShapeIssues(d, ["institutionId"], issue);
  if (!ordered(d.effectiveDate, d.expirationDate)) issue(["expirationDate"], "a program doesn't expire before it takes effect");
  const r = d.repayment;
  if (d.form === "grant" && r) issue(["repayment"], "a grant isn't repaid, so it has no repayment terms");
  if (d.form !== "grant" && !r) issue(["repayment"], `a ${d.form.replace(/_/g, " ")} is a second lien: give its repayment terms`);
  if (r && d.form !== "grant") {
    if (d.form === "forgivable_second" && !r.forgiveness) issue(["repayment", "forgiveness"], "a forgivable second says when it's forgiven");
    if (d.form !== "forgivable_second" && r.forgiveness) issue(["repayment", "forgiveness"], "only a forgivable second is forgiven");
    if (d.form === "deferred_second" && r.monthlyPayment) issue(["repayment", "monthlyPayment"], "a deferred second has no monthly payment");
    if (d.form === "repayable_second" && !r.monthlyPayment) issue(["repayment", "monthlyPayment"], "a repayable second is paid monthly");
    if (r.forgiveness && r.termMonths != null && r.forgiveness.afterMonths > r.termMonths) issue(["repayment", "forgiveness", "afterMonths"], "it's forgiven within its term");
  }
  for (const m of ruleIssues(d.rules, "rules", true, d.schemaVersion ?? "")) issue(["rules"], m);
});
export type DownPaymentAssistanceT = z.infer<typeof DownPaymentAssistance>;
