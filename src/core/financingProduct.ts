/**
 * FinancingProduct: every loan, line, card, reverse mortgage, and home equity investment.
 * A product composes borrower eligibility, collateral, and terms, plus one vertical extension,
 * geography, matrix rules, fees, disclosures, monitoring metadata, and a pointer to private pricing.
 */
import { writtenFor, SINCE_0_50, SINCE_0_63, SINCE_0_64, SINCE_1_0, referenceShapeIssues, numberIssues, ordered, Occupancy, HttpsUrl, digestsNameAlgorithm, PlainText } from "./primitives";
import { z } from "zod";
import {
  Range, Cents, CentsRange, Pct, Months, CreditModel, creditScoreScale, Bureau, IsoDate, GeoEligibility, Residency, BorrowerRole, RecordMeta,
  Fee, Disclosure, ProductRule, PricingRef, PriceAdjustmentRule, Questionnaire, LocaleFields, LocalizedText, RecordId, SchemaVersion, TermKey, duplicateKeys , CREDIT_EVENTS } from "./primitives";
import { RateSpec } from "./referenceIndex";
import { INCOME_LIMITS } from "./limits";
import { ruleIssues } from "../engine/ruleCheck";
import { COMMERCIAL_PROPERTY_TYPES, NON_WARRANTABLE_REASONS, PROPERTY_STATUSES, PROPERTY_TYPES } from "./fields";

// ---------------------------------------------------------------- borrower

/**
 * How the borrowers' scores (each already chosen by borrowerScore) become the loan's: the lowest, the highest, their
 * average, or the score of the borrower with the most income (primary_wage_earner, highest_income).
 */
const LoanScoreMethod = z.enum(["lowest", "highest", "average", "primary_wage_earner", "highest_income"]);

export const CreditPolicy = z.object({
  /** Accepted models, in order of preference: a loan is scored on the first one every borrower has a score for. */
  models: z.array(CreditModel).min(1),
  /** How many bureaus are pulled: tri-merge, bi-merge, or a single bureau (common for HELOCs). */
  merge: z.enum(["tri", "bi", "single"]).optional(),
  /** Bureaus whose scores count. Omitted: any. */
  bureaus: z.array(Bureau).min(1).optional(),
  /**
   * Step one, each borrower's score from their bureau scores: the middle one (of three; when only two report, the
   * lower), the lowest, or the highest. With a single bureau there is one score.
   */
  borrowerScore: z.enum(["middle", "lowest", "highest"]),
  /** Step two, the loan's score from the borrowers' scores, for eligibility and for pricing. They can differ. */
  loanScore: z.object({ eligibility: LoanScoreMethod, pricing: LoanScoreMethod,
    /**
     * How an average of the borrowers' scores is rounded, as the product's own guide says (cite it in the product's
     * sources): none (the exact average), nearest, up or down. Omitted: the exact average, and a score that rounding
     * could carry over the minimum is flagged rather than decided silently.
     */
    averageRounding: z.enum(["none", "nearest", "up", "down"]).optional() }),
  /** Score the loan-level method must meet. null = no floor (e.g. AUS-driven). */
  minScore: z.number().int().nullable(),
  /** A different floor for a model, e.g. a higher minimum for VantageScore. Overrides minScore for that model. */
  modelMinimums: z.array(z.object({ model: CreditModel, minScore: z.number().int() })).optional(),
  /** Per-role floors, e.g. a non-QM co-borrower allowed at 400. */
  roleMinimums: z
    .array(z.object({ role: BorrowerRole, minScore: z.number().int().nullable() }))
    .optional(),
  noScoreAllowed: z.enum(["no", "nontraditional_credit", "foreign_credit_letters"]).default("no"),
}).superRefine((c, ctx) => {
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const mins = (c.modelMinimums ?? []).map((m) => m.model);
  if (mins.some((m) => !c.models.includes(m))) issue(["modelMinimums"], "a model minimum names a model the product accepts");
  if (new Set(mins).size !== mins.length) issue(["modelMinimums"], "one minimum per model");
  if (c.bureaus && new Set(c.bureaus).size !== c.bureaus.length) issue(["bureaus"], "each bureau once");
  const need = { tri: 3, bi: 2, single: 1 }[c.merge ?? "single"];
  if (c.merge && c.bureaus && c.bureaus.length < need) issue(["bureaus"], `a ${c.merge}-merge needs ${need} accepted bureaus`);
  // a FICO SBSS score is on its own 0 to 300 scale, so its floor is on that scale too: its own modelMinimum, or a
  // minScore it can meet (only records naming the new model are affected)
  if (c.models.includes("fico_sbss")) {
    const { min, max } = creditScoreScale("fico_sbss"), own = c.modelMinimums?.find((m) => m.model === "fico_sbss");
    if (own && (own.minScore < min || own.minScore > max)) issue(["modelMinimums"], `a FICO SBSS minimum is from ${min} to ${max}`);
    if (!own && c.minScore != null && c.minScore > max) issue(["minScore"], `a FICO SBSS score is ${min} to ${max}, so a ${c.minScore} minimum can't be met: give fico_sbss its own minimum in modelMinimums`);
  }
});

export const IncomeDocOption = z.object({
  type: z.enum([
    "full_doc", "wvoe", "bank_statement", "p_and_l", "1099",
    "asset_utilization", "dscr", "no_ratio", "employment_contract",
  ]),
  months: z.array(Months).optional(),                     // e.g. [12, 24]
  accountTypes: z.array(z.enum(["personal", "business"])).optional(),
  expenseFactor: z
    .object({
      method: z.enum(["fixed", "cpa_letter", "third_party_pl"]),
      pct: Pct.optional(),
    })
    .optional(),
  minSelfEmployedMonths: Months.optional(),
  minOwnershipPct: Pct.optional(),
  depletionMonths: Months.optional(),                     // asset utilization divisor
  minDscr: z.number().optional(),
  contractStartWithinDays: z.number().int().optional(),   // doctor loans
  /** Asset depletion / utilization: income = (eligible assets after haircuts - subtracted) / divisor. */
  assetDepletion: z.object({
    divisorMonths: z.array(Months).min(1),
    eligibleAssets: z.array(z.object({
      kind: z.enum(["cash", "brokerage", "retirement", "digital_asset", "business_funds"]),
      haircutPct: Pct,
    })).min(1),
    subtractFirst: z.array(z.enum(["down_payment", "closing_costs", "reserves"])),
    minEligibleAssetsCents: Cents.optional(),
    seasoningMonths: Months.optional(),
    combineWithOtherIncome: z.boolean(),
  }).optional(),
});

/**
 * A waiting period: months since an event of a type, or since any bankruptcy ("bankruptcy") or any major event ("major":
 * a bankruptcy, foreclosure, short sale, deed-in-lieu, or charged-off mortgage). Screening checks it against the
 * scenario's credit history.
 */
export const CreditEventRule = z.object({
  event: z.enum([...CREDIT_EVENTS, "bankruptcy", "major"]),
  minMonthsSince: Months,                                 // 0 = "1 day out"
});

export const Profession = z.enum(["md", "do", "dds", "dmd", "dvm", "pharmd", "od", "dpm", "crna", "jd", "cpa"]);
export const CareerStage = z.enum(["student", "resident", "fellow", "attending"]);
export const BorrowerQualifiers = z.object({
  professions: z.array(Profession).optional(),
  careerStages: z.array(CareerStage).optional(),
  firstTimeBuyer: z.enum(["required", "allowed", "excluded"]).optional(),
  firstTimeInvestor: z.enum(["allowed", "excluded"]).optional(),
  veteranRequired: z.boolean().optional(),
  /**
   * An income limit, one of two kinds:
   *  - a share of area median income, e.g. at most 80% of AMI: a published AMI table (limit area_median_income) keyed
   *    by county, census tract, or HUD area (a county, or a town in New England), as the program measures it;
   *  - a published income limit for the household's size, e.g. HUD's low-income (80%) limit: income at or below it.
   *    HUD's limits aren't the median times a percentage (they're adjusted and capped), so programs that use them point
   *    to them rather than to a share of the median.
   */
  incomeLimit: z.union([
    z.strictObject({ ref: z.literal("area_median_income"), basis: z.enum(["county", "census_tract", "area"]), pctOfAmi: Range,
      /** Whose AMI the program uses, e.g. Fannie Mae for HomeReady, Freddie Mac for Home Possible, HUD; matches a limit table's publisher. */
      publisher: z.string().optional() }),
    z.strictObject({ ref: z.enum(INCOME_LIMITS), publisher: z.string().optional() }),
  ]).optional(),
  /**
   * A residual income minimum: the borrower's monthly residual income (what's left after the payment, debts, and taxes)
   * must be at least a percentage of a published guideline, e.g. VA's table by region, family size, and loan size.
   * aboveDti: a higher percentage when DTI is above a threshold (VA: 120% above 41% DTI, unless a supervisor justifies it).
   */
  residualIncome: z.union([
    z.strictObject({
      ref: z.literal("va_residual_income"),
      minPctOfGuideline: z.number().positive().default(100),
      aboveDti: z.strictObject({ dti: z.number(), minPctOfGuideline: z.number().positive() }).optional(),
    }),
    /**
     * The lender's own table, on gross income less total debt (grossResidualIncomeCents): a monthly minimum by household
     * size (index 0 is one person), plus an amount per person beyond the table, tested only at or above a DTI if given.
     */
    z.strictObject({
      ref: z.literal("table"),
      byHouseholdSizeCents: z.array(Cents).min(1),
      perAdditionalPersonCents: Cents.default(0),
      atOrAboveDti: z.number().optional(),
    }),
  ]).optional(),
  /**
   * VA guaranty coverage a lender or investor requires: the available guaranty plus the down payment, as a percentage of
   * the lesser of the price and the appraised value (commonly 25; 0.90.0, before which it was read against the loan). VA
   * sets no down payment itself; with partial entitlement, this is what makes one necessary.
   */
  vaGuarantyCoverage: z.strictObject({ minPct: z.number().positive().max(100) }).optional(),
  membershipRequired: z.string().optional(),              // CU field of membership, described
  businessAgeMonths: Range.optional(),                    // SBA / business lending
  vestingTypes: z.array(z.enum(["individual", "llc", "corporation", "trust"])).optional(),
  maxFinancedProperties: z.number().int().optional(),
  /** Age of the youngest borrower. HECM: 62. */
  minBorrowerAge: z.number().int().optional(),
  studentLoanDti: z.enum(["full_payment", "idr_payment", "excluded_if_deferred", "pct_of_balance"]).optional(),
});

export const BorrowerEligibility = z.object({
  credit: CreditPolicy,
  dti: Range.optional(),
  /**
   * The residencies the product accepts. Listing all six means it accepts any, and screening never asks for residency;
   * a shorter list asks when the scenario doesn't say.
   */
  residencies: z.array(Residency).min(1),
  visaClasses: z.array(z.string()).optional(),
  incomeDocs: z.array(IncomeDocOption).min(1),
  creditEvents: z.array(CreditEventRule).optional(),
  /** At most this many 30-day (or later) housing payments, mortgage or rent, in the last `months` (1x30x12: days30 1, months 12). */
  housingHistoryMaxLates: z.object({ days30: z.number().int(), months: Months }).optional(),
  reservesMonths: z.number().optional(),
  cashOutAsReserves: z.boolean().optional(),
  qualifiers: BorrowerQualifiers.optional(),
  /** What a provider quote needs verified. Estimates may use self-reported facts. */
  requires: z.object({
    creditPull: z.enum(["self_reported", "soft", "hard", "tri_merge"]).optional(),
    income: z.enum(["any", "verified"]).optional(),
    assets: z.enum(["any", "verified"]).optional(),
    identity: z.array(z.enum([
      "identity_verification", "ofac_sdn", "sanctions_other", "pep", "fraud_signals", "ssn_validation", "mla_status",
      "business_verification", "beneficial_ownership",
    ])).optional(),
  }).optional(),
});

// ---------------------------------------------------------------- collateral

export const NonWarrantableReason = z.enum(NON_WARRANTABLE_REASONS);

/**
 * Published limits a loan amount can refer to. The county and national ones resolve through limit tables
 * (LimitTable); county_va_none means no limit; the rest come from the shopper's own figures.
 *  - conforming_baseline: the baseline conforming limit that applies in the county (the national baseline; higher by
 *    statute in Alaska, Hawaii, Guam, and the U.S. Virgin Islands). Standard conforming loans stay at or below it.
 *  - county_conforming: the county's conforming limit, above the baseline in high-cost counties. A high-balance loan
 *    is above the baseline and at or below this; a jumbo is above it.
 */
export const LimitRef = z.enum([
  "conforming_baseline", "county_conforming", "county_fha", "county_va_none", "area_median_income",
  "cost_of_attendance_minus_aid", "installed_system_cost", "hecm_national_limit", ...INCOME_LIMITS,
]);
/** One end of an amount range: cents, or a published limit. exclusive: strictly above (as a min) or below (as a max) it. */
export const AmountBound = z.union([Cents, z.strictObject({ ref: LimitRef, exclusive: z.boolean().optional() })]);
/**
 * A loan amount range whose ends are cents or published limits, e.g. a conforming product's { max: { ref:
 * county_conforming } } or a jumbo's { min: { ref: county_conforming, exclusive: true }, max: 300000000 }.
 * Omitted or null means unbounded. Any other key is rejected, as for Range.
 */
export const AmountLimit = z
  .strictObject({ min: AmountBound.nullable().optional(), max: AmountBound.nullable().optional() })
  .refine((r) => typeof r.min !== "number" || typeof r.max !== "number" || r.min <= r.max, { message: "min must be <= max" });

export const RealPropertyCollateral = z.object({
  kind: z.literal("real_property"),
  occupancies: z.array(Occupancy).min(1),
  propertyTypes: z.array(z.enum(PROPERTY_TYPES)).min(1),
  units: Range.optional(),
  propertyStatuses: z.array(z.enum(PROPERTY_STATUSES)).min(1),
  condo: z.object({
    warrantable: z.boolean(),
    nonWarrantable: z.union([z.literal(false), z.array(NonWarrantableReason)]),
  }).optional(),
  ltv: Range,
  cltv: Range.optional(),
  hcltv: Range.optional(),                 // counts the full HELOC limit
  maxCashOutLtv: z.number().nullable().optional(),
  /**
   * Interested-party (seller) contributions allowed, as a percentage of concessionBasis. Contributions above it are an
   * inducement to purchase: they come off the price before LTV and CLTV are measured. Rules can narrow it (maxConcessionPct).
   */
  maxConcessionPct: z.number().min(0).nullable().optional(),
  /** What maxConcessionPct is a percentage of: the LTV value basis (lower of price and value; the default) or the purchase price. */
  concessionBasis: z.enum(["value_basis", "purchase_price"]).optional(),
  maxAcres: z.number().optional(),
  shortTermRentalIncome: z.boolean().optional(),
  crossCollateral: z.boolean().optional(),
});

export const VehicleCollateral = z.object({
  kind: z.literal("vehicle"),
  vehicleTypes: z.array(z.enum(["car", "truck", "suv", "motorcycle", "rv", "ev"])).min(1),
  rvClasses: z.array(z.enum(["a", "b", "c", "towable"])).optional(),
  condition: z.array(z.enum(["new", "used", "certified_pre_owned"])).min(1),
  maxAgeYears: z.number().int().optional(),
  maxMileage: z.number().int().optional(),
  ltv: Range,
  valuationSource: z.enum(["jd_power", "kbb", "black_book", "invoice"]).optional(),
  sellerTypes: z.array(z.enum(["dealer", "private_party"])).optional(),
  ownership: z.array(z.enum(["owned_free_and_clear", "owned_with_lien", "leased"])).optional(),
  lienMethod: z.enum(["lien_recorded_on_title", "lender_holds_title"]).optional(),
  gpsOrStarterInterrupt: z.boolean().optional(),
  titleStatuses: z.array(z.enum(["clean", "salvage", "rebuilt"])).optional(),
});

/** Boats: hull ID, length, title vs Coast Guard documentation, marine survey. */
export const VesselCollateral = z.object({
  kind: z.literal("vessel"),
  vesselTypes: z.array(z.enum(["powerboat", "sailboat", "pontoon", "personal_watercraft", "yacht"])).min(1),
  condition: z.array(z.enum(["new", "used"])).min(1),
  lengthFt: Range.optional(),
  maxAgeYears: z.number().int().optional(),
  registrations: z.array(z.enum(["state_titled", "uscg_documented"])).min(1),
  surveyRequiredAboveCents: Cents.optional(),   // loan amount above which a marine survey is required
  ltv: Range,
  valuationSource: z.enum(["jd_power_marine", "survey", "invoice"]).optional(),
  sellerTypes: z.array(z.enum(["dealer", "private_party", "broker"])).optional(),
});

export const BusinessAssetsCollateral = z.object({
  kind: z.literal("business_assets"),
  assetTypes: z.array(z.enum(["equipment", "inventory", "receivables", "commercial_real_estate", "intangible", "blanket_lien"])).min(1),
  personalGuarantee: z.enum(["required", "optional", "none"]),
});

export const DepositCollateral = z.object({
  kind: z.literal("deposit"),
  accountTypes: z.array(z.enum(["savings", "cd", "share", "share_certificate"])).min(1),
  ltv: Range,
});

export const FixtureCollateral = z.object({
  kind: z.literal("fixture"),
  equipmentTypes: z.array(z.enum(["solar_pv", "battery", "heat_pump", "hvac", "roof", "windows", "ev_charger", "water_heater"])).min(1),
  lienType: z.enum(["ucc_fixture", "property_tax_assessment", "none"]),
  occupancies: z.array(Occupancy).min(1),
});

export const ManufacturedHomeCollateral = z.object({
  kind: z.literal("manufactured_home"),
  titling: z.array(z.enum(["personal_property", "real_property"])).min(1),
  landArrangements: z.array(z.enum(["owned_land", "family_land", "leased_lot", "land_lease_community"])).min(1),
  hudCodeRequired: z.boolean().default(true),
  maxAgeYears: z.number().int().optional(),
  sections: z.array(z.enum(["single", "multi"])).min(1),
  saleTypes: z.array(z.enum(["new_from_retailer", "used_retailer", "used_private", "in_place_refinance"])).min(1),
  occupancies: z.array(Occupancy).min(1),
  ltv: Range,
  valuationSource: z.enum(["invoice", "jd_power_mh_guide", "appraisal"]).optional(),
});

export const NoCollateral = z.object({ kind: z.literal("none") });

export const Collateral = z.discriminatedUnion("kind", [
  RealPropertyCollateral, VehicleCollateral, VesselCollateral, BusinessAssetsCollateral,
  DepositCollateral, FixtureCollateral, ManufacturedHomeCollateral, NoCollateral,
]);

// ---------------------------------------------------------------- terms

export const InstallmentTerms = z.object({
  structure: z.literal("installment"),
  amountCents: AmountLimit,
  termMonths: Range,
  rate: RateSpec,
  interestOnly: z.object({ months: z.array(Months).min(1), qualifyAt: z.enum(["fully_amortizing", "interest_only"]) }).optional(),
  prepayPenalty: z.object({ months: Months, structure: z.string() }).optional(),   // "5-4-3-2-1"
});

/** Credit cards, HELOCs, business lines. */
export const RevolvingTerms = z.object({
  structure: z.literal("revolving"),
  creditLimitCents: CentsRange,
  rate: RateSpec,
  drawMonths: Months.optional(),
  repaymentMonths: Months.optional(),
  /**
   * The minimum payment: pctOfBalance percent of the balance (2 = 2%), but at least floor. floor is in currency units, not
   * cents, despite the convention (25 is $25, as the conformance fixtures write it); the name predates the Cents rule and
   * the field is stable, so it keeps it.
   */
  minPayment: z.object({ pctOfBalance: z.number(), floor: z.number() }).optional(),
  fixedRateLockOption: z.boolean().optional(),
});

/** Reverse mortgages: no required payment, balance grows. */
export const ReverseTerms = z.object({
  structure: z.literal("reverse"),
  maxClaimAmountCents: AmountLimit,
  rate: RateSpec,
  principalLimitSource: z.enum(["hecm_plf_table", "lender_table"]),
  payoutOptions: z.array(z.enum(["lump_sum", "line_of_credit", "tenure", "term", "modified_tenure", "modified_term"])).min(1),
  lineOfCreditGrows: z.boolean().optional(),
});

/** Home equity investments: no rate, no payment; the investor shares in the home's value. */
export const EquityShareTerms = z.object({
  structure: z.literal("equity_share"),
  investmentCents: CentsRange,
  investmentPctOfValue: Range,
  termMonths: Range,
  shareBasis: z.enum(["appreciation", "total_value"]),
  sharePct: Range,
  riskAdjustmentPct: Range.optional(),
  annualizedCostCapPct: z.number().optional(),
});

export const Terms = z.discriminatedUnion("structure", [InstallmentTerms, RevolvingTerms, ReverseTerms, EquityShareTerms]);

export const MortgageExtension = z.object({
  vertical: z.literal("mortgage"),
  mortgageType: z.enum(["conventional", "fha", "va", "usda"]),
  program: z.string().optional(),                     // "homeready", "home_possible", "physician"…
  conformingClass: z.enum(["conforming", "high_balance", "jumbo", "na"]),
  investorChannel: z.enum(["agency", "portfolio", "non_agency"]),
  /**
   * The ATR/QM status the product is designed for; a quote states each loan's own (Quote detail atrQm), since pricing
   * decides it. Open-end credit (HELOCs) is outside the ATR/QM rule and TRID. 0.90.0: exempt_temporary, a construction-
   * only or bridge loan of 12 months or less (12 CFR 1026.43(a)(3)(ii)); not_dwelling_secured, a loan on a lot with no
   * dwelling, which the rule doesn't reach.
   */
  atrQmStatus: z.enum(["qm_safe_harbor", "qm_rebuttable", "non_qm", "atr_exempt_business_purpose", "not_applicable_open_end",
    "exempt_reverse", "exempt_temporary", "not_dwelling_secured"]),
  lienPosition: z.enum(["first", "second"]),
  purposes: z.array(z.enum([
    "purchase", "rate_term_refi", "cash_out_refi", "streamline_refi",
    "home_equity",              // standalone HELOC or HELOAN behind an existing first
    "purchase_piggyback",       // second lien closed with the purchase first (80-10-10)
    "reverse",                  // reverse mortgage on the current home
    "reverse_purchase",         // HECM for Purchase
    "construction_to_perm", "construction_only", "lot", "renovation",
  ])).min(1),
  miType: z.enum(["none", "borrower_paid", "lender_paid", "fha_mip", "va_funding_fee", "usda_guarantee_fee"]),
  /**
   * 0.83.0: the down payment assistance programs a buyer can pair with this mortgage, by the programs' record ids. The
   * lender participates in each; the program itself is the record its administrator publishes (down-payment-assistance).
   */
  downPaymentAssistance: z.array(RecordId).min(1).max(100).optional(),
  construction: z
    .object({
      closingType: z.enum(["single", "two"]),
      maxBuildMonths: Months,
      interestOnlyDuringBuild: z.boolean(),
      lotEquityAsDownPayment: z.boolean(),
      contingencyReservePct: Pct.optional(),
      rateAtConversion: z.enum(["locked_at_close", "float_down", "market"]),
    })
    .optional(),
  renovation: z
    .object({
      program: z.enum(["fha_203k_standard", "fha_203k_limited", "homestyle", "choice_renovation", "va_renovation"]),
      maxRenovationPctOfValue: Pct.optional(),
    })
    .optional(),
  locks: z.object({
    days: z.array(z.number().int().positive()).min(1),
    extensions: z.array(z.object({ days: z.number().int(), costPct: z.number() })).optional(),
    extendedLocks: z.array(z.object({ days: z.number().int(), upfrontFeePct: z.number(), refundableAtClose: z.boolean() })).optional(),
    floatDown: z.object({ available: z.boolean(), terms: z.string().optional() }).optional(),
    relockPolicy: z.enum(["worst_case", "market"]).optional(),
  }).optional(),
  temporaryBuydowns: z.object({
    schedules: z.array(z.enum(["3-2-1", "2-1", "1-1", "1-0"])).min(1),
    fundedBy: z.array(z.enum(["seller", "builder", "lender", "borrower"])).min(1),
    qualifyAt: z.literal("note_rate"),
  }).optional(),
  reverse: z
    .object({
      program: z.enum(["hecm", "proprietary"]),
      mip: z.object({ upfrontPct: z.number(), annualPct: z.number() }).optional(),
      counselingRequired: z.boolean(),
      nonBorrowingSpouse: z.enum(["deferral_eligible", "must_be_on_loan", "not_allowed"]),
      setAsideForTaxesInsurance: z.enum(["if_required_by_assessment", "always", "never"]),
    })
    .optional(),
  homeEquity: z
    .object({
      /** First liens the lender will sit behind. "free_and_clear" = no first lien. */
      acceptedFirstLiens: z.array(z.enum([
        "conventional_fixed", "conventional_arm", "fha", "va", "usda", "heloc", "private", "reverse", "free_and_clear",
      ])).min(1),
      simultaneousWithFirst: z.boolean().default(false),
      valuation: z.array(z.enum(["avm", "desktop", "exterior", "full_appraisal"])).min(1),
      draw: z.object({
        months: Months,
        interestOnly: z.boolean(),
        minInitialDrawCents: Cents.optional(),
        minDrawCents: Cents.optional(),
        accessMethods: z.array(z.enum(["online_transfer", "checks", "card", "branch"])).min(1),
      }).optional(),
      repayment: z.object({ months: Months, structure: z.enum(["amortizing", "balloon"]) }).optional(),
      introRate: z.object({ rate: z.number(), months: Months }).optional(),   // floor and cap live in terms.rate.variable.limits
      fixedRateConversion: z.object({
        maxActive: z.number().int(),
        minAmountCents: Cents.optional(),
        /** The fee to convert a draw to a fixed rate, in cents; 0 is no fee. At most one of feeCents and feePct. */
        feeCents: Cents.nonnegative().optional(),
        /** The fee to convert a draw to a fixed rate, as a percent of the amount converted (0.25 = 0.25%). At most one of feeCents and feePct. */
        feePct: z.number().min(0).max(100).optional(),
        /** Deprecated: feePct under the name 0.63.x gave it. Accepted on records written for 0.63.x; refused from 0.64.0. */
        feePercent: z.number().min(0).max(100).optional(),
        /**
         * Deprecated: use feeCents or feePct. Its unit was never settled, so only 0 (no fee) has a meaning, which
         * conversionFee reads as feeCents 0. Accepted on records written before 0.63.0; refused from 0.63.0.
         */
        fee: z.number().optional(),
        termMonths: z.array(Months).min(1),
      }).optional(),
      fees: z.object({
        annualCents: Cents.optional(),
        inactivityCents: Cents.optional(),
        closingCostsPaidByLender: z.boolean(),
        /** Lender-paid closing costs repaid if the line closes early. */
        earlyClosure: z.object({ withinMonths: Months, amountCents: Cents.optional(), recaptureClosingCosts: z.boolean() }).optional(),
      }),
    })
    .optional(),
});

export const AutoExtension = z.object({
  vertical: z.literal("auto"),
  /** title_equity (a title loan): deprecated in 0.119.0, refused from 1.0.0 in records written for 1.0 or later. */
  purposes: z.array(z.enum(["purchase", "refinance", "lease_buyout", "title_equity"])).min(1)
    .meta({ description: "What the loan is for. title_equity, cash against a car the borrower owns: Title lending was deprecated in 0.119.0 and isn't in the protocol from 1.0.0 (owner, 2026-12-28); records written before then stay valid." }),
  financeAddOns: z.array(z.enum(["gap", "service_contract", "taxes_and_fees"])).optional(),
  /** Vehicle title loans: cash against a car the borrower owns. Deprecated in 0.119.0; refused from 1.0.0 in records written for 1.0 or later. */
  titleLoan: z.object({
    paymentStructure: z.enum(["single_payment", "installment"]),
    rolloversAllowed: z.number().int().min(0),
    reportsToBureaus: z.boolean(),
    repossessionNoticeDays: z.number().int().optional(),
    surplusReturnedAfterSale: z.boolean().optional(),
  }).optional().meta({ deprecated: true, description: "A title loan's terms. Title lending was deprecated in 0.119.0 and isn't in the protocol from 1.0.0 (owner, 2026-12-28); records written before then stay valid." }),
});

export const PersonalExtension = z.object({
  vertical: z.literal("personal"),
  purposes: z.array(z.enum(["debt_consolidation", "home_improvement", "medical", "major_purchase", "any"])).min(1),
  softPullPrequal: z.boolean(),
  directPayToCreditors: z.boolean().optional(),
});

/** The 7(a) delivery methods and programs that carry SBA's guaranty by loan amount (guarantyTiers) and its upfront fee. */
export const SBA_7A_FAMILY = ["7a", "7a_small", "express", "caplines"] as const;

/** One tier of SBA's guaranty: loans up to and including maxAmountCents get at most pct. The last tier has no maximum. */
const SbaGuarantyTier = z.strictObject({ maxAmountCents: Cents.optional(), pct: Pct });

/**
 * One line of SBA's upfront guaranty fee schedule: loans with a maturity of at most maxMaturityMonths and a total amount of
 * at most maxAmountCents (omitted: no bound) pay pctOfGuaranteed of the guaranteed portion; with `above`, the part of the
 * guaranteed portion over its amount pays its own percentage instead.
 */
const SbaFeeTier = z.strictObject({
  maxMaturityMonths: Months.optional(),
  maxAmountCents: Cents.optional(),
  pctOfGuaranteed: z.number().min(0).max(100),
  above: z.strictObject({ guaranteedCents: Cents, pctOfGuaranteed: z.number().min(0).max(100) }).optional(),
});

/**
 * SBA's guaranty fees for one fiscal year (October 1 of the year before to September 30). SBA sets them every fiscal
 * year by information notice, so a schedule is data for its year and never taken as current: sbaUpfrontFee prices only
 * loans approved in the schedule's own year. Lines are ordered by maturity, then amount, each maturity's last line open.
 */
export const SbaGuarantyFees = z.strictObject({
  fiscalYear: z.number().int().min(1990).max(2100),
  /** The SBA information notice that sets them, e.g. its number and title. */
  notice: z.string().min(1).optional(),
  upfront: z.array(SbaFeeTier).min(1),
  /** The lender's annual service fee, percent of the guaranteed portion's outstanding balance. The lender pays it; it isn't charged to the borrower (13 CFR 120.220(f)). */
  lenderAnnualServicePct: z.number().min(0).max(100).optional(),
});

/** The community development and public policy goals a 504 project can meet instead of its job count (13 CFR 120.862), in our own words. */
export const SBA_504_GOALS = [
  "job_creation_retention",
  // community development
  "local_economy", "business_development", "new_income", "manufacturing", "labor_surplus_area",
  // public policy
  "business_district_revitalization", "exports", "women_owned", "veteran_owned", "minority_enterprise", "rural_development",
  "productivity_competitiveness", "health_safety_environment", "federal_budget_reduction_area", "unemployment_reduction",
  "energy_reduction", "sustainable_design", "renewable_energy",
] as const;

/**
 * A 504 project's financing, as percentages of the project cost: the third-party lender's first-lien loan, the CDC's
 * debenture-funded loan (second lien), and the borrower's contribution, which sum to 100. A new business (operated two
 * years or less) or a limited or single purpose building needs a higher contribution, and both together their own.
 */
export const Sba504Structure = z.strictObject({
  thirdPartyLenderPct: Pct,
  cdcDebenturePct: Pct,
  borrowerContributionPct: Pct,
  contributionNewBusinessPct: Pct.optional(),
  contributionSpecialPurposePct: Pct.optional(),
  contributionBothPct: Pct.optional(),
  /** The goals the CDC finances projects under: job creation or retention, or a community development or public policy goal. */
  goals: z.array(z.enum(SBA_504_GOALS)).min(1).optional(),
  /** Debenture dollars per job the project must create or retain, and for a small manufacturer or an energy public policy project (set by SBA notice). */
  jobCreation: z.strictObject({ centsPerJob: Cents, centsPerJobManufacturingEnergy: Cents.optional() }).optional(),
  /** The largest debenture, and for a small manufacturer or an energy public policy project. */
  maxDebentureCents: Cents.optional(),
  maxDebentureManufacturingEnergyCents: Cents.optional(),
}).superRefine((s, ctx) => {
  const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
  const sum = s.thirdPartyLenderPct + s.cdcDebenturePct + s.borrowerContributionPct;
  if (Math.abs(sum - 100) > 0.001) issue("borrowerContributionPct", `the lender's share, the debenture and the borrower's contribution make up the whole project: they sum to ${sum}, not 100`);
  for (const k of ["contributionNewBusinessPct", "contributionSpecialPurposePct", "contributionBothPct"] as const)
    if (s[k] != null && s[k]! < s.borrowerContributionPct) issue(k, "a higher contribution isn't below the standard one");
  for (const k of ["contributionNewBusinessPct", "contributionSpecialPurposePct"] as const)
    if (s.contributionBothPct != null && s[k] != null && s.contributionBothPct < s[k]!) issue("contributionBothPct", "the contribution for both conditions isn't below either one alone");
  if (s.goals && new Set(s.goals).size !== s.goals.length) issue("goals", "each goal once");
  if (s.maxDebentureCents != null && s.maxDebentureManufacturingEnergyCents != null && s.maxDebentureManufacturingEnergyCents < s.maxDebentureCents)
    issue("maxDebentureManufacturingEnergyCents", "the manufacturing and energy maximum isn't below the standard one");
});

export const SbaExtension = z.object({
  vertical: z.literal("sba"),
  /** caplines: SBA's 7(a) CAPLines working-capital lines. Express and CAPLines can be revolving lines of credit. */
  sbaProgram: z.enum(["7a", "7a_small", "express", "504", "micro", "caplines"]),
  /** The guaranty on this product's loans; with guarantyTiers, one of the tiers' percentages (the one most loans get). */
  guarantyPct: Pct,
  /** 7(a): the guaranty by loan amount, tiers in rising order, the last with no maximum (SBA: 85% up to $150,000, 75% above). */
  guarantyTiers: z.array(SbaGuarantyTier).min(1).optional(),
  maxSpreadOverPrime: z.number().optional(),
  guarantyFeePct: z.number().optional(),
  /** 7(a): the upfront guaranty fee schedule for a fiscal year, with the lender's annual service fee. */
  guarantyFees: SbaGuarantyFees.optional(),
  useOfProceeds: z.array(z.enum(["working_capital", "equipment", "real_estate", "acquisition", "refinance", "startup"])).min(1),
  /** 504: the project's financing structure. Required on a 504 product written for 0.63.0 or later. */
  sba504: Sba504Structure.optional(),
  /**
   * How the applicant shows it's small: SBA's size standard for its primary NAICS industry (industry: receipts or
   * employees, 13 CFR 121.201), or, for 7(a) and 504, the alternative test on tangible net worth and average net income
   * (alternative, with its thresholds). Meeting any listed test is enough.
   */
  sizeStandard: z.strictObject({
    tests: z.array(z.enum(["industry", "alternative"])).min(1),
    alternative: z.strictObject({ maxTangibleNetWorthCents: Cents, maxAvgNetIncomeCents: Cents }).optional(),
  }).optional(),
  /**
   * Commercial real estate for the business's own use: the property types financed and the share of the building the
   * business must occupy, for an existing building and for new construction (SBA: 51% and 60%).
   */
  realEstate: z.strictObject({
    propertyTypes: z.array(z.enum(COMMERCIAL_PROPERTY_TYPES)).min(1).optional(),
    minOccupancyPct: z.strictObject({ existing: Pct, newConstruction: Pct }).optional(),
  }).optional(),
  /** Owners holding at least this share of the business personally guarantee the loan (SBA: 20%). A loan condition, shown, not screened. */
  ownerGuarantyMinPct: Pct.optional(),
}).superRefine((e, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const family7a = (SBA_7A_FAMILY as readonly string[]).includes(e.sbaProgram);
  if (e.sba504 && e.sbaProgram !== "504") issue(["sba504"], "only a 504 product has a 504 structure");
  if (e.guarantyTiers && !family7a) issue(["guarantyTiers"], "guaranty tiers are for 7(a) products");
  if (e.guarantyFees && !family7a) issue(["guarantyFees"], "the guaranty fee schedule is for 7(a) products");
  if (e.guarantyTiers) {
    const t = e.guarantyTiers;
    t.forEach((x, i) => {
      if (i < t.length - 1 && x.maxAmountCents == null) issue(["guarantyTiers", i, "maxAmountCents"], "only the last tier has no maximum");
      if (i > 0 && x.maxAmountCents != null && t[i - 1].maxAmountCents != null && x.maxAmountCents <= t[i - 1].maxAmountCents!) issue(["guarantyTiers", i, "maxAmountCents"], "tiers rise by amount");
    });
    if (t[t.length - 1].maxAmountCents != null) issue(["guarantyTiers"], "the last tier has no maximum, so every loan amount has a guaranty");
    if (!t.some((x) => x.pct === e.guarantyPct)) issue(["guarantyPct"], "with guaranty tiers, guarantyPct is one of their percentages");
  }
  if (e.guarantyFees) {
    // grouped by maturity: maturities rise, amounts rise within one, and each maturity's last line is open
    const u = e.guarantyFees.upfront, key = (m: number | undefined) => m ?? Infinity;
    u.forEach((x, i) => {
      const prev = u[i - 1];
      if (prev && key(x.maxMaturityMonths) < key(prev.maxMaturityMonths)) issue(["guarantyFees", "upfront", i], "lines are ordered by maturity");
      if (prev && key(x.maxMaturityMonths) === key(prev.maxMaturityMonths) && key(x.maxAmountCents) <= key(prev.maxAmountCents)) issue(["guarantyFees", "upfront", i], "within a maturity, lines rise by amount");
      const next = u[i + 1];
      if ((!next || key(next.maxMaturityMonths) !== key(x.maxMaturityMonths)) && x.maxAmountCents != null) issue(["guarantyFees", "upfront", i], "each maturity's last line has no maximum amount");
    });
    if (u[u.length - 1].maxMaturityMonths != null) issue(["guarantyFees", "upfront"], "the last maturity has no maximum, so every loan has a fee");
  }
  const s = e.sizeStandard;
  if (s) {
    if (new Set(s.tests).size !== s.tests.length) issue(["sizeStandard", "tests"], "each test once");
    if (s.tests.includes("alternative") !== (s.alternative != null)) issue(["sizeStandard", "alternative"], "the alternative test, and only it, states its thresholds");
  }
  const re = e.realEstate;
  if (re?.propertyTypes && new Set(re.propertyTypes).size !== re.propertyTypes.length) issue(["realEstate", "propertyTypes"], "each property type once");
});

/** Shared spend taxonomy. Map to MCC ranges in mccCategories.ts. */
export const SpendCategory = z.enum([
  "dining", "groceries", "gas", "ev_charging", "airfare", "hotels", "travel_other",
  "transit", "streaming", "drugstores", "online_retail", "home_improvement",
  "utilities", "phone", "wholesale_clubs", "entertainment", "everything_else",
]);

export const EarnRule = z.object({
  key: TermKey,
  category: SpendCategory,
  multiplier: z.number().positive(),
  cap: z.object({ spendCents: Cents, period: z.enum(["month", "quarter", "year"]) }).optional(),
  afterCapMultiplier: z.number().optional(),
  rotating: z.boolean().optional(),      // issuer picks the category each quarter
  choice: z.boolean().optional(),        // cardholder picks
  channel: z.enum(["any", "issuer_portal", "direct_with_merchant"]).default("any"),
  excludes: z.array(z.string()).optional(),  // e.g. "superstores", "warehouse_clubs"
});

export const CardExtension = z.object({
  vertical: z.literal("card"),
  /** vehicle_secured (title lending on a card): deprecated in 0.119.0, refused from 1.0.0 in records written for 1.0 or later. */
  cardType: z.enum(["consumer", "business", "secured", "vehicle_secured", "student", "charge"])
    .meta({ description: "The kind of card. vehicle_secured, a card secured by a car the borrower owns, is title lending: Title lending was deprecated in 0.119.0 and isn't in the protocol from 1.0.0 (owner, 2026-12-28); records written before then stay valid." }),
  network: z.enum(["visa", "mastercard", "amex", "discover"]),
  aprs: z.array(z.object({
    kind: z.enum(["purchase", "balance_transfer", "cash_advance", "penalty"]),
    intro: z.object({ rate: z.number(), months: Months }).optional(),
    rate: RateSpec,                         // usually prime + margin
    fixedRange: Range.optional(),           // fixed-APR cards publish a range instead
  }).refine((a) => (a.rate.type === "fixed") === (a.fixedRange != null), {
    message: "fixed card APRs need fixedRange; variable ones use rate.variable",
  })).min(1),
  fees: z.object({
    annualCents: Cents,
    firstYearWaived: z.boolean().default(false),
    balanceTransferPct: z.number().optional(),
    cashAdvancePct: z.number().optional(),
    foreignTxPct: z.number().optional(),
    lateMaxCents: Cents.optional(),
  }),
  rewards: z.object({
    currency: z.enum(["cash", "points", "miles"]),
    program: z.string().optional(),
    baseMultiplier: z.number(),
    earn: z.array(EarnRule),
    signupBonus: z.object({ amount: z.number(), minSpendCents: Cents, months: Months }).optional(),   // amount in the rewards currency
    redemptions: z.array(z.object({
      method: z.enum(["statement_credit", "deposit", "travel_portal", "transfer_partner", "gift_card", "pay_with_points"]),
      centsPerUnit: z.number().optional(),   // issuer-stated only; a publisher's own valuation lives outside the schema
    })).min(1),
  }).optional(),
  graduatesToUnsecured: z.object({ afterMonths: Months }).optional(),   // secured cards
});

export const StudentExtension = z.object({
  vertical: z.literal("student"),
  segment: z.enum(["in_school", "refinance"]),
  source: z.enum(["private", "federal"]),
  borrowerType: z.enum(["student", "parent"]),
  degreeLevels: z.array(z.enum(["undergrad", "graduate", "mba", "law", "medical", "dental", "health_professions", "certificate"])).min(1),
  enrollment: z.enum(["full_time", "half_time_plus", "less_than_half_time", "not_required"]),
  schoolEligibility: z.enum(["title_iv", "list", "any"]),
  inSchoolRepayment: z.array(z.enum(["deferred", "interest_only", "fixed_payment", "immediate"])).optional(),
  graceMonths: Months.optional(),
  residencyPaymentMonths: Months.optional(),       // reduced payments during medical/dental residency
  forbearanceMonths: Months.optional(),
  cosignerRelease: z.object({ onTimePayments: z.number().int() }).optional(),
  dischargeOnDeathDisability: z.boolean(),
  autopayDiscountPct: z.number().optional(),
  refinance: z.object({
    eligibleLoanTypes: z.array(z.enum(["federal", "private", "parent_plus"])).min(1),
    degreeRequired: z.boolean(),
    parentToStudentTransfer: z.boolean(),
  }).optional(),
  /** What a borrower gives up by refinancing federal loans into private. */
  federalBenefits: z.array(z.enum(["income_driven_repayment", "pslf", "federal_forbearance", "federal_discharge"])).optional(),
});

/** Solar, batteries, HVAC and other home energy financing, including PACE. */
export const EnergyExtension = z.object({
  vertical: z.literal("energy"),
  financingType: z.enum(["loan", "pace"]),
  installerChannel: z.enum(["any_installer", "installer_network", "direct_to_consumer"]),
  /** Fee the installer pays the lender, usually built into the system price. Disclose it. */
  dealerFeePct: Range.optional(),
  reamortization: z.object({
    month: Months,
    assumedPaydownPct: Pct,
    assumedPaydownSource: z.enum(["federal_25d", "state_incentive", "utility_rebate", "voluntary"]),
  }).optional(),
});

/** Chattel manufactured home loans. Land-home packages are real property: use mortgage. */
export const ManufacturedHomeExtension = z.object({
  vertical: z.literal("manufactured_home"),
  purposes: z.array(z.enum(["purchase", "refinance", "cash_out_refi"])).min(1),
  atrQmStatus: z.enum(["qm_safe_harbor", "qm_rebuttable", "non_qm"]),   // a dwelling, even as personal property
  insurer: z.enum(["none", "fha_title_i"]).default("none"),
});

export const HomeEquityInvestmentExtension = z.object({
  vertical: z.literal("home_equity_investment"),
  acceptedFirstLiens: z.array(z.enum([
    "conventional_fixed", "conventional_arm", "fha", "va", "usda", "heloc", "private", "reverse", "free_and_clear",
  ])).min(1),
  valuation: z.array(z.enum(["avm", "desktop", "exterior", "full_appraisal"])).min(1),
  lienRecorded: z.boolean(),
  settlementTriggers: z.array(z.enum(["sale", "refinance", "term_end", "death", "default"])).min(1),
  earlyBuyout: z.object({ allowed: z.boolean(), minMonths: Months.optional() }),
  improvementCredit: z.boolean().optional(),   // value added by the owner's renovations excluded
});

/** Boats: purchase or refinance, secured by the vessel. */
export const BoatExtension = z.object({
  vertical: z.literal("boat"),
  purposes: z.array(z.enum(["purchase", "refinance"])).min(1),
  survey: z.object({ requiredAboveCents: Cents.optional(), paidBy: z.enum(["borrower", "lender"]) }).optional(),
});

export const Extension = z.discriminatedUnion("vertical", [
  MortgageExtension, AutoExtension, BoatExtension, PersonalExtension, SbaExtension,
  CardExtension, StudentExtension, EnergyExtension, ManufacturedHomeExtension, HomeEquityInvestmentExtension,
]);

// ---------------------------------------------------------------- product

export const FinancingProduct = z
  .object({
    id: RecordId,
    schemaVersion: SchemaVersion,
    instrument: z.enum(["loan", "lease", "equity_share"]),
    institutionId: z.string(),
    programName: PlainText(200),
    programNameLocalized: LocalizedText.optional(),
    ...LocaleFields,
    effectiveDate: IsoDate,
    expirationDate: IsoDate.optional(),
    meta: RecordMeta,
    geo: GeoEligibility,
    borrower: BorrowerEligibility,
    collateral: z.array(Collateral).min(1),
    terms: Terms,
    extension: Extension,
    fees: z.array(Fee).default([]),
    disclosures: z.array(Disclosure).optional(),
    application: z.object({
      channel: z.enum(["api", "mismo", "link", "branch"]),
      turnTimeDays: Range.optional(),
      languages: z.array(z.string()).optional(),
    }).optional(),
    /** Where a person starts an application for this product: a page on the provider's own site. */
    applyUrl: HttpsUrl.optional(),
    rules: z.array(ProductRule).optional(),
    questionnaire: Questionnaire.optional(),   // lender overlays beyond the typed fields
    /** The guideline these terms follow. The product still states every term; compareToGuideline shows where it differs. */
    basedOn: z.object({ guidelineId: RecordId, version: z.string().min(1) }).optional(),
    pricing: PricingRef.optional(),
    /** Price adjustments the provider chooses to show (0.100.0, experimental): published agency ones, or its own. Never its base rate sheet. */
    priceAdjustments: z.array(PriceAdjustmentRule).optional(),
  })
  .superRefine((p, ctx) => {
  digestsNameAlgorithm(p, ["meta.sources[].hash"], ctx);   // 0.61.0: a digest names its algorithm
  // 0.50.0: reference fields hold record ids (records written for an earlier version keep its rules)
  if (writtenFor(p.schemaVersion, SINCE_0_50)) referenceShapeIssues(p, ["institutionId"], (path, message) => ctx.addIssue({ code: "custom", path, message }));
  if (writtenFor(p.schemaVersion, SINCE_0_50)) {   // 0.50.0: no contradictions in dates and limits
    const iss = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
    if (!ordered(p.effectiveDate, p.expirationDate)) iss(["expirationDate"], "a product doesn't expire before it takes effect");
    numberIssues(p, ["terms.amountCents.min", "terms.amountCents.max", "terms.creditLimitCents.min", "terms.creditLimitCents.max", "borrower.credit.minScore",
      "borrower.dti.max", "collateral[].ltv.max", "collateral[].cltv.max"], (n) => n >= 0, "a limit isn't negative", iss);
    numberIssues(p, ["terms.termMonths.min", "terms.termMonths.max"], (n) => n >= 0 && Number.isInteger(n), "a term is a whole number of months, not negative", iss);
    numberIssues(p, ["borrower.dti.max", "borrower.dti.min"], (n) => n <= 100, "a debt-to-income ratio is a percentage up to 100", iss);
    numberIssues(p, ["collateral[].ltv.max", "collateral[].cltv.max", "collateral[].ltv.min", "collateral[].cltv.min"], (n) => n <= 200, "a loan-to-value ratio is a percentage up to 200", iss);
  }
  if (writtenFor(p.schemaVersion, SINCE_0_50)) {   // 0.50.0: one floor per borrower role
    const roles = (p.borrower?.credit?.roleMinimums ?? []).map((r) => r.role);
    for (const r of new Set(roles.filter((x, i) => roles.indexOf(x) !== i))) ctx.addIssue({ code: "custom", path: ["borrower", "credit", "roleMinimums"], message: `two floors for ${r}` });
  }
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
    const kinds = p.collateral.map((c) => c.kind);
    const v = p.extension.vertical;
    const need = (k: string) => { if (!kinds.includes(k as never)) issue(["collateral"], `${v} needs ${k} collateral`); };
    const rate = p.terms.structure === "equity_share" ? null : p.terms.rate;
    const limits = rate?.variable?.limits;

    // locale: geography must match the product's country; US state shorthand only for US products
    for (const [i, g] of [...(p.geo.include ?? []), ...(p.geo.exclude ?? [])].entries()) {
      if (g.kind === "subdivision" && !g.code.startsWith(`${p.country}-`)) issue(["geo"], `subdivision ${g.code} is outside ${p.country}`);
      if (["state", "county", "cbsa", "census_tract", "zip"].includes(g.kind) && p.country !== "US") issue(["geo"], `${g.kind} codes are US-only (entry ${i})`);
    }
    if (p.programNameLocalized && Object.keys(p.programNameLocalized).some((l) => !p.languagesSupported.includes(l)))
      issue(["programNameLocalized"], "localized names are only for supported languages");

    // instrument and structure
    if ((p.instrument === "equity_share") !== (p.terms.structure === "equity_share"))
      issue(["terms"], "equity_share instruments, and only they, use equity_share terms");
    if ((v === "home_equity_investment") !== (p.instrument === "equity_share"))
      issue(["instrument"], "home equity investments are the equity_share instrument");
    if (p.instrument === "lease") issue(["instrument"], "lease terms are not modeled yet");
    if (v === "card" && p.terms.structure !== "revolving") issue(["terms"], "cards use revolving terms");
    // SBA Express and CAPLines include revolving lines of credit; other SBA programs, and the other verticals, are installment loans
    const sbaLine = v === "sba" && ["express", "caplines"].includes((p.extension as { sbaProgram?: string }).sbaProgram ?? "");
    if (["auto", "boat", "personal", "sba", "student", "energy", "manufactured_home"].includes(v) && p.terms.structure !== "installment" && !(sbaLine && p.terms.structure === "revolving"))
      issue(["terms"], sbaLine ? "SBA Express and CAPLines products use installment or revolving terms" : `${v} products use installment terms`);
    if (p.terms.structure === "reverse" && !(v === "mortgage" && p.extension.reverse))
      issue(["extension", "reverse"], "reverse terms need a mortgage extension with reverse details");

    // collateral by vertical
    if (v === "mortgage" || v === "home_equity_investment") need("real_property");
    if (v === "auto") need("vehicle");
    if (v === "boat") need("vessel");
    if (v === "manufactured_home") need("manufactured_home");
    if (v === "energy") need(p.extension.financingType === "pace" ? "real_property" : "fixture");
    if (v === "personal" && kinds.some((k) => k !== "none" && k !== "deposit"))
      issue(["collateral"], "personal loans are unsecured or deposit-secured");
    if (v === "card" && kinds.some((k) => !["none", "deposit", "vehicle"].includes(k)))
      issue(["collateral"], "cards are unsecured, deposit-secured, or vehicle-secured");
    if (v === "card" && p.extension.cardType === "secured" && !kinds.includes("deposit"))
      issue(["collateral"], "secured cards need deposit collateral");
    if (v === "card" && p.extension.cardType === "vehicle_secured" && !kinds.includes("vehicle"))
      issue(["collateral"], "vehicle-secured cards need vehicle collateral");
    if (v === "card" && kinds.includes("vehicle") && p.extension.cardType !== "vehicle_secured")
      issue(["extension", "cardType"], "a card secured by a vehicle is cardType vehicle_secured");

    // vehicle equity lending
    const vc = p.collateral.find((c) => c.kind === "vehicle");
    const titleLending = (v === "auto" && p.extension.purposes.includes("title_equity")) || (v === "card" && p.extension.cardType === "vehicle_secured");
    // 1.0.0: title lending is no longer in the protocol for records written for 1.0 or later; earlier records stay valid
    if (writtenFor(p.schemaVersion, SINCE_1_0)) {
      if (v === "auto" && p.extension.purposes.includes("title_equity")) issue(["extension", "purposes"], "title loans aren't in the protocol from 1.0.0 (title_equity); a record written before 1.0 may still list one");
      if (v === "auto" && p.extension.titleLoan) issue(["extension", "titleLoan"], "title loans aren't in the protocol from 1.0.0 (titleLoan)");
      if (v === "card" && p.extension.cardType === "vehicle_secured") issue(["extension", "cardType"], "a card secured by a vehicle is title lending, which isn't in the protocol from 1.0.0");
    }
    if (titleLending && vc?.kind === "vehicle" && (!vc.ownership || !vc.lienMethod))
      issue(["collateral"], "vehicle equity products must state ownership required and lien method");
    if (v === "auto" && p.extension.purposes.includes("title_equity") && !p.extension.titleLoan)
      issue(["extension", "titleLoan"], "title_equity needs titleLoan terms");
    if (v === "auto" && p.extension.titleLoan?.paymentStructure === "single_payment" && p.terms.structure === "installment" && (p.terms.termMonths.max ?? 0) > 1)
      issue(["terms", "termMonths"], "single-payment title loans are due within a month");


    // mortgage family
    if (v === "mortgage") {
      const m = p.extension;
      const he = m.purposes.includes("home_equity") || m.purposes.includes("purchase_piggyback");
      const rp = p.collateral.find((c) => c.kind === "real_property");
      if (p.terms.structure === "revolving") {
        if (m.atrQmStatus !== "not_applicable_open_end") issue(["extension", "atrQmStatus"], "HELOCs are open-end: ATR/QM status is not_applicable_open_end");
        if (rate?.type !== "fixed" && limits?.ceiling == null) issue(["terms", "rate", "variable", "limits", "ceiling"], "variable-rate HELOCs need a lifetime rate cap");
        if (!m.homeEquity?.draw) issue(["extension", "homeEquity", "draw"], "HELOCs need draw terms");
      } else if (p.terms.structure === "reverse") {
        if (m.atrQmStatus !== "exempt_reverse") issue(["extension", "atrQmStatus"], "reverse mortgages are exempt from ATR/QM");
        if (p.borrower.qualifiers?.minBorrowerAge == null) issue(["borrower", "qualifiers", "minBorrowerAge"], "reverse mortgages need a minimum borrower age");
        if (rp?.kind === "real_property" && rp.occupancies.some((o) => o !== "primary")) issue(["collateral"], "reverse mortgages are primary residence only");
      } else if (m.atrQmStatus === "not_applicable_open_end" || m.atrQmStatus === "exempt_reverse") {
        issue(["extension", "atrQmStatus"], "closed-end loans (incl. HELOANs) are subject to ATR/QM");
      }
      if (m.atrQmStatus === "exempt_temporary" && !m.purposes.every((x) => x === "construction_only")) issue(["extension", "atrQmStatus"], "the temporary-financing exemption is for a construction-only loan");
      if (m.atrQmStatus === "exempt_temporary" && ((p.terms as { termMonths?: { max?: number | null } }).termMonths?.max ?? 0) > 12) issue(["extension", "atrQmStatus"], "the temporary-financing exemption is for a term of 12 months or less");
      if (m.atrQmStatus === "not_dwelling_secured" && !m.purposes.every((x) => x === "lot")) issue(["extension", "atrQmStatus"], "not_dwelling_secured is for a loan on a lot with no dwelling");
      if (he && !m.homeEquity) issue(["extension", "homeEquity"], "home equity purposes need homeEquity terms");
      if (he && m.lienPosition === "second" && rp?.kind === "real_property" && !rp.cltv) issue(["collateral"], "second liens need a CLTV range");
      if (m.purposes.includes("purchase_piggyback") && (m.lienPosition !== "second" || !m.homeEquity?.simultaneousWithFirst))
        issue(["extension"], "piggybacks are second liens closed simultaneously with the first");
      if (m.temporaryBuydowns && p.terms.structure !== "installment") issue(["extension", "temporaryBuydowns"], "temporary buydowns apply to closed-end loans");
      // 0.83.0: a new field, so its rules apply whatever schemaVersion the record states
      const dpa = m.downPaymentAssistance;
      if (dpa) {
        if (!m.purposes.some((x) => x === "purchase" || x === "construction_to_perm")) issue(["extension", "downPaymentAssistance"], "down payment assistance goes with a purchase");
        if (m.lienPosition !== "first") issue(["extension", "downPaymentAssistance"], "down payment assistance pairs with a first mortgage");
        dpa.forEach((id, i) => { if (dpa.indexOf(id) !== i) issue(["extension", "downPaymentAssistance", i], `${id} is listed twice`); });
      }
      if (m.locks == null && p.terms.structure === "installment") issue(["extension", "locks"], "closed-end mortgages state their lock options");
      const frc = m.homeEquity?.fixedRateConversion;
      if (frc) {   // the conversion fee is cents or a percent, never both; fee is for records written before 0.63.0, feePercent for 0.63.x
        const at = ["extension", "homeEquity", "fixedRateConversion"];
        if ([frc.feeCents, frc.feePct, frc.feePercent].filter((v) => v != null).length > 1) issue(at, "a conversion fee is feeCents or feePct, not both");
        if (frc.feePercent != null && writtenFor(p.schemaVersion, SINCE_0_64)) issue([...at, "feePercent"], "feePercent is renamed feePct from 0.64.0");
        if (frc.fee != null && (frc.feeCents != null || frc.feePct != null || frc.feePercent != null)) issue([...at, "fee"], "fee is deprecated: state feeCents or feePct alone");
        else if (frc.fee != null && writtenFor(p.schemaVersion, SINCE_0_63)) issue([...at, "fee"], "fee is deprecated from 0.63.0: use feeCents or feePct");
      }
    }

    // product terms are keyed, and keys are unique in their list
    for (const [list, items] of [["rules", p.rules], ["fees", p.fees], ["priceAdjustments", p.priceAdjustments]] as [string, { key?: string }[] | undefined][])
      for (const k of duplicateKeys(items)) issue([list], `duplicate key ${k}`);
    p.fees.forEach((f, i) => { if (!f.key) issue(["fees", String(i), "key"], "a product's fees are keyed"); });
    if (p.extension.vertical === "card" && p.extension.rewards)
      for (const k of duplicateKeys(p.extension.rewards.earn)) issue(["extension", "rewards", "earn"], `duplicate key ${k}`);

    // rules must use real fields with values of the right type (integer cents, valid enum values...)
    // an omitted version ("") is judged by the earliest rules
    for (const m of ruleIssues(p.rules, "rules", writtenFor(p.schemaVersion, SINCE_0_50), p.schemaVersion ?? "", true)) issue(["rules"], m);
    // 0.100.0: price adjustments test fields the way rules do (the same fair-lending check), and a waiver names adjustments in the list
    for (const m of ruleIssues(p.priceAdjustments, "priceAdjustments", true, p.schemaVersion ?? "", true)) issue(["priceAdjustments"], m);
    const adjKeys = new Set((p.priceAdjustments ?? []).map((a) => a.key));
    (p.priceAdjustments ?? []).forEach((a, i) => {
      for (const w of Array.isArray(a.waives) ? a.waives : []) {
        if (w === a.key) issue(["priceAdjustments", i, "waives"], "an adjustment doesn't waive itself");
        else if (!adjKeys.has(w)) issue(["priceAdjustments", i, "waives"], `waives ${w}, which isn't in the list`);
      }
    });

    // SBA: a 504 product states its structure (0.63.0; records written for an earlier version keep its rules), and a fee
    // schedule isn't for a fiscal year that ended before the product took effect (SBA's year ends September 30)
    if (v === "sba") {
      const sba = p.extension;
      if (writtenFor(p.schemaVersion, SINCE_0_63) && sba.sbaProgram === "504" && !sba.sba504)
        issue(["extension", "sba504"], "a 504 product states its structure: the lender's, debenture's and borrower's shares (sba504)");
      if (sba.guarantyFees && `${sba.guarantyFees.fiscalYear}-09-30` < p.effectiveDate)
        issue(["extension", "guarantyFees", "fiscalYear"], `the fee schedule is for fiscal year ${sba.guarantyFees.fiscalYear}, which ended before the product took effect`);
    }

    // asset depletion needs eligible assets
    p.borrower.incomeDocs.forEach((d, i) => {
      if (d.type === "asset_utilization" && !d.assetDepletion && d.depletionMonths == null)
        issue(["borrower", "incomeDocs", i], "asset utilization needs assetDepletion terms");
    });
  });

/**
 * A fixed-rate conversion's fee, read the same way whatever version the record was written for: feeCents or
 * feePct as stated (feePercent, its 0.63.x name, as feePct), or, from the deprecated unitless fee of a record written before 0.63.0, feeCents 0 when it was
 * 0. Any other value of fee never had a settled unit, so it isn't converted: the result says so rather than guess.
 */
export function conversionFee(c: { feeCents?: number; feePct?: number; feePercent?: number; fee?: number }): { feeCents?: number; feePct?: number; unsettledFee?: number } {
  if (c.feeCents != null) return { feeCents: c.feeCents };
  if (c.feePct != null) return { feePct: c.feePct };
  if (c.feePercent != null) return { feePct: c.feePercent };
  if (c.fee === 0) return { feeCents: 0 };
  return c.fee != null ? { unsettledFee: c.fee } : {};
}

// Rules that encode law (FHA residency, HECM, the 25D credit) live in src/rules/usRegulatory.ts:
// dated, sourced, and opt-in, so the structural schema doesn't assert legal conclusions.

export type FinancingProductT = z.infer<typeof FinancingProduct>;
export type FinancingProduct = z.infer<typeof FinancingProduct>;
export type FinancingProductInput = z.input<typeof FinancingProduct>;
export type CreditPolicyInput = z.input<typeof CreditPolicy>;
export type HomeEquityInput = NonNullable<z.input<typeof MortgageExtension>["homeEquity"]>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type CreditPolicy = z.infer<typeof CreditPolicy>;
export type IncomeDocOption = z.infer<typeof IncomeDocOption>;
export type CreditEventRule = z.infer<typeof CreditEventRule>;
export type Profession = z.infer<typeof Profession>;
export type CareerStage = z.infer<typeof CareerStage>;
export type BorrowerQualifiers = z.infer<typeof BorrowerQualifiers>;
export type BorrowerEligibility = z.infer<typeof BorrowerEligibility>;
export type NonWarrantableReason = z.infer<typeof NonWarrantableReason>;
export type LimitRef = z.infer<typeof LimitRef>;
export type AmountBound = z.infer<typeof AmountBound>;
export type RealPropertyCollateral = z.infer<typeof RealPropertyCollateral>;
export type VehicleCollateral = z.infer<typeof VehicleCollateral>;
export type VesselCollateral = z.infer<typeof VesselCollateral>;
export type BusinessAssetsCollateral = z.infer<typeof BusinessAssetsCollateral>;
export type DepositCollateral = z.infer<typeof DepositCollateral>;
export type FixtureCollateral = z.infer<typeof FixtureCollateral>;
export type ManufacturedHomeCollateral = z.infer<typeof ManufacturedHomeCollateral>;
export type NoCollateral = z.infer<typeof NoCollateral>;
export type Collateral = z.infer<typeof Collateral>;
export type InstallmentTerms = z.infer<typeof InstallmentTerms>;
export type RevolvingTerms = z.infer<typeof RevolvingTerms>;
export type ReverseTerms = z.infer<typeof ReverseTerms>;
export type EquityShareTerms = z.infer<typeof EquityShareTerms>;
export type Terms = z.infer<typeof Terms>;
export type MortgageExtension = z.infer<typeof MortgageExtension>;
export type AutoExtension = z.infer<typeof AutoExtension>;
export type PersonalExtension = z.infer<typeof PersonalExtension>;
export type SbaGuarantyFees = z.infer<typeof SbaGuarantyFees>;
export type Sba504Structure = z.infer<typeof Sba504Structure>;
export type SbaExtension = z.infer<typeof SbaExtension>;
export type SpendCategory = z.infer<typeof SpendCategory>;
export type EarnRule = z.infer<typeof EarnRule>;
export type CardExtension = z.infer<typeof CardExtension>;
export type StudentExtension = z.infer<typeof StudentExtension>;
export type EnergyExtension = z.infer<typeof EnergyExtension>;
export type ManufacturedHomeExtension = z.infer<typeof ManufacturedHomeExtension>;
export type HomeEquityInvestmentExtension = z.infer<typeof HomeEquityInvestmentExtension>;
export type BoatExtension = z.infer<typeof BoatExtension>;
export type Extension = z.infer<typeof Extension>;
