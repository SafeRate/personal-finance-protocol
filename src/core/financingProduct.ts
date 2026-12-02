/**
 * FinancingProduct: every loan, line, card, reverse mortgage, and home equity investment.
 * A product composes borrower eligibility, collateral, and terms, plus one vertical extension,
 * geography, matrix rules, fees, disclosures, monitoring metadata, and a pointer to private pricing.
 */
import { writtenFor, SINCE_0_50, referenceShapeIssues, numberIssues, ordered, Occupancy, HttpsUrl, digestsNameAlgorithm } from "./primitives";
import { z } from "zod";
import {
  Range, Cents, CentsRange, Pct, Months, CreditModel, creditScoreScale, Bureau, IsoDate, GeoEligibility, Residency, BorrowerRole, RecordMeta,
  Fee, Disclosure, ProductRule, PricingRef, Questionnaire, LocaleFields, LocalizedText, RecordId, SchemaVersion, TermKey, duplicateKeys , CREDIT_EVENTS } from "./primitives";
import { RateSpec } from "./referenceIndex";
import { INCOME_LIMITS } from "./limits";
import { ruleIssues } from "../engine/ruleCheck";
import { NON_WARRANTABLE_REASONS, PROPERTY_STATUSES, PROPERTY_TYPES } from "./fields";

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
   * the loan (commonly 25). VA sets no down payment itself; with partial entitlement, this is what makes one necessary.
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
  /** Open-end credit (HELOCs) is outside the ATR/QM rule and TRID. */
  atrQmStatus: z.enum(["qm_safe_harbor", "qm_rebuttable", "non_qm", "atr_exempt_business_purpose", "not_applicable_open_end",
    "exempt_reverse"]),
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
        /** The fee to convert a draw to a fixed rate. Its unit isn't settled: no Cents suffix, and the fixtures only write 0 (no fee). */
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
  purposes: z.array(z.enum(["purchase", "refinance", "lease_buyout", "title_equity"])).min(1),
  financeAddOns: z.array(z.enum(["gap", "service_contract", "taxes_and_fees"])).optional(),
  /** Vehicle title loans: cash against a car the borrower owns. */
  titleLoan: z.object({
    paymentStructure: z.enum(["single_payment", "installment"]),
    rolloversAllowed: z.number().int().min(0),
    reportsToBureaus: z.boolean(),
    repossessionNoticeDays: z.number().int().optional(),
    surplusReturnedAfterSale: z.boolean().optional(),
  }).optional(),
});

export const PersonalExtension = z.object({
  vertical: z.literal("personal"),
  purposes: z.array(z.enum(["debt_consolidation", "home_improvement", "medical", "major_purchase", "any"])).min(1),
  softPullPrequal: z.boolean(),
  directPayToCreditors: z.boolean().optional(),
});

export const SbaExtension = z.object({
  vertical: z.literal("sba"),
  /** caplines: SBA's 7(a) CAPLines working-capital lines. Express and CAPLines can be revolving lines of credit. */
  sbaProgram: z.enum(["7a", "7a_small", "express", "504", "micro", "caplines"]),
  guarantyPct: Pct,
  maxSpreadOverPrime: z.number().optional(),
  guarantyFeePct: z.number().optional(),
  useOfProceeds: z.array(z.enum(["working_capital", "equipment", "real_estate", "acquisition", "refinance", "startup"])).min(1),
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
  cardType: z.enum(["consumer", "business", "secured", "vehicle_secured", "student", "charge"]),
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
    programName: z.string(),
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
      if (he && !m.homeEquity) issue(["extension", "homeEquity"], "home equity purposes need homeEquity terms");
      if (he && m.lienPosition === "second" && rp?.kind === "real_property" && !rp.cltv) issue(["collateral"], "second liens need a CLTV range");
      if (m.purposes.includes("purchase_piggyback") && (m.lienPosition !== "second" || !m.homeEquity?.simultaneousWithFirst))
        issue(["extension"], "piggybacks are second liens closed simultaneously with the first");
      if (m.temporaryBuydowns && p.terms.structure !== "installment") issue(["extension", "temporaryBuydowns"], "temporary buydowns apply to closed-end loans");
      if (m.locks == null && p.terms.structure === "installment") issue(["extension", "locks"], "closed-end mortgages state their lock options");
    }

    // product terms are keyed, and keys are unique in their list
    for (const [list, items] of [["rules", p.rules], ["fees", p.fees]] as [string, { key?: string }[] | undefined][])
      for (const k of duplicateKeys(items)) issue([list], `duplicate key ${k}`);
    p.fees.forEach((f, i) => { if (!f.key) issue(["fees", String(i), "key"], "a product's fees are keyed"); });
    if (p.extension.vertical === "card" && p.extension.rewards)
      for (const k of duplicateKeys(p.extension.rewards.earn)) issue(["extension", "rewards", "earn"], `duplicate key ${k}`);

    // rules must use real fields with values of the right type (integer cents, valid enum values...)
    // an omitted version ("") is judged by the earliest rules
    for (const m of ruleIssues(p.rules, "rules", writtenFor(p.schemaVersion, SINCE_0_50), p.schemaVersion ?? "")) issue(["rules"], m);

    // asset depletion needs eligible assets
    p.borrower.incomeDocs.forEach((d, i) => {
      if (d.type === "asset_utilization" && !d.assetDepletion && d.depletionMonths == null)
        issue(["borrower", "incomeDocs", i], "asset utilization needs assetDepletion terms");
    });
  });

// Rules that encode law (FHA residency, HECM, the 25D credit) live in src/rules/usRegulatory.ts:
// dated, sourced, and opt-in, so the structural schema doesn't assert legal conclusions.

export type FinancingProductT = z.infer<typeof FinancingProduct>;
export type FinancingProductInput = z.input<typeof FinancingProduct>;
export type CreditPolicyInput = z.input<typeof CreditPolicy>;
export type HomeEquityInput = NonNullable<z.input<typeof MortgageExtension>["homeEquity"]>;
