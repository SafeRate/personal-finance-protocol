/**
 * The field dictionary: every field a product rule, screener, watch, or intent mandate can test.
 * Rules name fields; this dictionary says exactly what each one means: its type and how to find its value in a context (scenario, household, condo project, application inputs).
 *
 * Resolution order: the first `resolve` path that yields a value wins; otherwise `derive`; otherwise the
 * caller must provide it in `inputs`. An unresolved field makes a rule "unknown", never a silent pass or fail.
 *
 * Path syntax: dotted keys, with selectors on arrays, applied left to right:
 *   [key=a|b]       elements whose key equals a or b; "_" matches a missing key
 *   [key=$path]     elements whose key equals the value at another path in the context
 *   [key~value]     elements whose array `key` contains value
 *   [latest:key]    the element with the greatest key (dates compare as ISO strings)
 *   [only]          the single remaining element, or nothing when there are several (never a guess)
 * Arrays with no selector use their first element.
 */

export type FieldType = "cents" | "pct" | "ratio" | "integer" | "number" | "boolean" | "enum" | "enum_set" | "string" | "date" | "cents_map";

export type FieldDef = {
  type: FieldType;
  description: string;
  values?: readonly string[];          // enum and enum_set
  /**
   * The version from which a rule's value must be one of `values`. Records written for an earlier version (writtenFor)
   * had the field as a plain string, so their rules keep that check. Omitted: always.
   */
  valuesSince?: string;
  resolve?: string[];                 // ordered paths; first match wins
  derive?: string;                     // name of a derivation in engine/derivations.ts
  inputs?: string[];                   // fields a derivation reads
  provided?: "household" | "application" | "condo_project" | "identity_check" | "quote" | "lookup";   // caller supplies in inputs
  /** For a derived field: the inputs to ask the caller for when it can't be derived, instead of the field itself. */
  askFor?: string[];
};

const RESIDENCY = ["us_citizen", "permanent_resident", "non_permanent_resident", "daca", "itin", "foreign_national"] as const;
export const OCCUPANCY = ["primary", "second_home", "investment"] as const;
/**
 * Value lists the schemas share with the dictionary. The schemas build their enums from these (this module imports
 * nothing, since primitives.ts imports it, so the lists live here rather than in the schemas).
 */
export const PROPERTY_TYPES = ["sfr", "townhome", "pud", "condo", "coop", "two_to_four_unit", "manufactured", "mixed_use", "five_plus_unit", "land"] as const;
export const PROPERTY_STATUSES = ["existing", "new_complete", "proposed", "under_construction"] as const;
export const NON_WARRANTABLE_REASONS = [
  "single_entity_concentration", "commercial_space", "litigation", "hoa_delinquency",
  "insufficient_reserves", "budget_shortfall", "incomplete_project", "presale_shortfall",
  "investor_concentration", "condotel", "short_term_rental",
  "critical_repairs", "deferred_maintenance", "special_assessment", "inadequate_insurance",
] as const;
export const CONDO_LITIGATION_TYPES = ["construction_defect", "structural_safety", "personal_injury", "collections", "other"] as const;
/** The version whose rules apply from the next release (writtenFor(record.schemaVersion, SINCE_0_59)). Re-exported by primitives.ts. */
export const SINCE_0_59 = "0.59.0";
/** The rules 0.60.0 adds: each checks writtenFor(record.schemaVersion, SINCE_0_60). */
export const SINCE_0_60 = "0.60.0";
/** The rules 0.61.0 adds (every digest names its algorithm): each checks writtenFor(record.schemaVersion, SINCE_0_61). */
export const SINCE_0_61 = "0.61.0";
/** The rules 0.62.0 adds (a minimum credit score on its model's scale): each checks writtenFor(record.schemaVersion, SINCE_0_62). */
export const SINCE_0_62 = "0.62.0";
/** The rules 0.63.0 adds: each checks writtenFor(record.schemaVersion, SINCE_0_63). */
export const SINCE_0_63 = "0.63.0";
/** The rules 0.64.0 adds (feePercent renamed feePct): each checks writtenFor(record.schemaVersion, SINCE_0_64). */
export const SINCE_0_64 = "0.64.0";
/** The rules 0.65.0 adds (fulfilments renamed fulfillments): each checks writtenFor(record.schemaVersion, SINCE_0_65). */
export const SINCE_0_65 = "0.65.0";
/** The rules 0.67.0 adds (keys-only manifests; evidence with no signers): each checks writtenFor(record.schemaVersion, SINCE_0_67). */
export const SINCE_0_67 = "0.67.0";
/** 0.74.0 added the rules for a person identified by a DID. From 0.74.1 they apply to every binding for a DID, whatever its schemaVersion: they're security checks. */
export const SINCE_0_74 = "0.74.0";
/** 0.77.0's rules (address matches, Treasury auctions, data publishers) are on fields no earlier version had, so they apply whatever schemaVersion a record states. */
export const SINCE_0_77 = "0.77.0";
/** 0.83.0 added down payment assistance: a new record and a new mortgage field, so its rules apply whatever schemaVersion a record states. */
export const SINCE_0_83 = "0.83.0";
/**
 * 0.98.0: a broker's indicative quote may leave the lender of record unnamed (a quote written for an earlier version keeps
 * the old rule), and a market estimate's provider may be a data publisher (new values, so their rules apply whatever
 * schemaVersion a quote states).
 */
export const SINCE_0_98 = "0.98.0";
export const SINCE_0_103 = "0.103.0";
/** 0.104.0: a signed quote's cosignatures go with its signature. */
export const SINCE_0_104 = "0.104.0";
/** 0.105.0: a quote naming a managed host is signed. */
export const SINCE_0_105 = "0.105.0";
/** 0.106.0: a property fact whose attribute counts things (unit `count`) is a whole number. */
export const SINCE_0_106 = "0.106.0";
/** 1.0.0: title lending (auto title_equity with titleLoan, and vehicle_secured cards) leaves the protocol; deprecated in 0.119.0 (owner, 2026-12-28). */
export const SINCE_1_0 = "1.0.0";
/**
 * Commercial real estate an SBA loan can finance as the business's own premises. SBA SOP 50 10 has the program's own
 * lists (not modeled here); whether a building is limited or single purpose, which raises a 504 borrower's
 * contribution, is its own fact (businessSpecialPurposeProperty).
 */
export const COMMERCIAL_PROPERTY_TYPES = ["office", "retail", "industrial", "warehouse", "restaurant", "hospitality", "medical", "fuel_station", "mixed_use", "land", "other"] as const;

const APPRAISAL = "full_appraisal|desktop_appraisal|hybrid_appraisal|drive_by|field_review|desk_review";

export const FIELDS = {
  // ---- borrower
  creditScore: { type: "integer", description: "Credit score used for the scenario.", resolve: ["scenario.creditScore.score", "household.people[roles~borrower].creditScores[latest:asOf].value.score"] },
  coborrowerCreditScore: { type: "integer", description: "Co-borrower's credit score.", provided: "household" },
  cosignerCreditScore: { type: "integer", description: "Cosigner's credit score.", provided: "household" },
  creditPull: { type: "enum", values: ["self_reported", "soft", "hard", "tri_merge"], description: "How the score was obtained.", resolve: ["scenario.creditScore.pull"] },
  dti: { type: "pct", description: "Debt-to-income ratio.", resolve: ["scenario.dti"] },
  annualIncomeCents: { type: "cents", description: "Qualifying annual income: stated in the scenario, or the borrowers' monthly income in the household × 12.", resolve: ["scenario.annualIncomeCents"], derive: "annualIncome", inputs: ["household.income"] },
  incomePctOfAmiFannieMae: { type: "pct", description: "Qualifying annual income as a percentage of Fannie Mae's area median income for the property's census tract, rounded up to three decimals, for rules such as a price adjustment waived at or below 100% of AMI. It needs Fannie Mae's AMI table in the context's limits (the registry can't republish it); a caller that computed it supplies it in inputs (from 0.100.0).", derive: "incomePctOfAmi", inputs: ["annualIncomeCents", "censusTract", "Fannie Mae"], askFor: ["annualIncomeCents", "censusTract"] },
  incomePctOfAmiFreddieMac: { type: "pct", description: "Qualifying annual income as a percentage of Freddie Mac's area median income for the property's census tract, rounded up to three decimals. It needs Freddie Mac's AMI table in the context's limits (the registry can't republish it); a caller that computed it supplies it in inputs (from 0.100.0).", derive: "incomePctOfAmi", inputs: ["annualIncomeCents", "censusTract", "Freddie Mac"], askFor: ["annualIncomeCents", "censusTract"] },
  zip: { type: "string", description: "Five-digit ZIP code of the property or shopper, for products offered by ZIP code.", resolve: ["scenario.geo.zip"] },
  censusTract: { type: "string", description: "Eleven-digit census tract of the property, for tract-level area median income.", resolve: ["scenario.geo.tract"] },
  countySubdivision: { type: "string", description: "Five-digit county subdivision FIPS of the property (a town in New England), for HUD income limits there. Elsewhere HUD's areas are whole counties.", resolve: ["scenario.geo.countySubdivision"] },
  vaEntitlementUsedCents: { type: "cents", description: "VA guaranty entitlement the Veteran has in use and not restored (0 for full entitlement), e.g. on a VA loan they're keeping.", resolve: ["scenario.borrower.vaEntitlementUsedCents"] },
  vaAvailableGuarantyCents: { type: "cents", description: "VA guaranty available on this loan, from the Veteran's entitlement in use, the loan amount, and (for partial entitlement above $144,000) the county's one-unit conforming limit.", derive: "vaAvailableGuaranty", inputs: ["loanAmountCents", "vaEntitlementUsedCents", "countyFips"], askFor: ["vaEntitlementUsedCents", "loanAmountCents", "countyFips"] },
  vaFirstUse: { type: "boolean", description: "Whether this loan is the Veteran's first use of the VA home loan benefit, for the funding fee (38 U.S.C. 3729): a later use pays the subsequent-use fee on a purchase with under 5% down, even when the entitlement was restored (from 0.100.0).", resolve: ["scenario.borrower.vaFirstUse"] },
  vaFundingFeeExempt: { type: "boolean", description: "Whether the Veteran is exempt from the VA funding fee (38 U.S.C. 3729(c)), e.g. receiving compensation for a service-connected disability (from 0.100.0).", resolve: ["scenario.borrower.vaFundingFeeExempt"] },
  vaResidualReduction: { type: "boolean", description: "Whether VA's 5% reduction of the residual income guideline applies: an active duty or retired service member, or a borrower who will use nearby military facilities.", resolve: ["scenario.borrower.vaResidualReduction"] },
  grossResidualIncomeCents: { type: "cents", description: "Monthly gross qualifying income less total monthly debt, the residual income some lenders test (VA's residualIncomeCents is net of taxes and shelter expense).", resolve: ["scenario.grossResidualIncomeCents"], provided: "application" },
  residualIncomeCents: { type: "cents", description: "Monthly residual income: net income left after the housing payment, debts and obligations, and taxes, to cover family living expenses (VA Form 26-6393, item 43).", resolve: ["scenario.residualIncomeCents"], provided: "application" },
  householdSize: { type: "integer", description: "People in the household, for income limits by household size (HUD publishes 1 to 8).", resolve: ["scenario.householdSize"], provided: "household" },
  residency: { type: "enum", values: RESIDENCY, description: "Primary borrower's residency.", resolve: ["scenario.residency", "household.people[roles~borrower].residency.value"] },
  incomeDocType: { type: "string", description: "Income documentation type.", resolve: ["scenario.incomeDocType"] },
  incomeDocMonths: { type: "integer", description: "Months of income documentation.", resolve: ["scenario.incomeDocMonths"] },
  incomeAccountType: { type: "enum", values: ["personal", "business"], description: "Bank statement account type.", provided: "household" },
  dscr: { type: "ratio", description: "Debt service coverage ratio: the property's gross rent over its housing payment (PITIA, or ITIA when interest-only).", resolve: ["scenario.dscr"], provided: "household" },
  rentalType: { type: "enum", values: ["long_term_lease", "unleased", "short_term"], description: "How an investment property's rent is used: an executed long-term lease, unleased (market rent), or short-term (vacation) rental.", resolve: ["scenario.rentalType"] },
  firstTimeInvestor: { type: "boolean", description: "Whether no borrower has owned an investment property in the last two years.", resolve: ["scenario.borrower.firstTimeInvestor"] },
  borrowerCount: { type: "integer", description: "Borrowers on the loan.", resolve: ["scenario.borrowerCount"] },
  selfEmployed: { type: "boolean", description: "Whether a borrower is self-employed: stated in the scenario, or any borrower's self-employment income in the household (from 0.100.0).", resolve: ["scenario.borrower.selfEmployed"], derive: "selfEmployed", inputs: ["household.income"] },
  businessOwnershipPct: { type: "pct", description: "The self-employed borrower's ownership share of their business, percent.", resolve: ["scenario.borrower.businessOwnershipPct"] },
  housingLates30In12: { type: "integer", description: "Late mortgage or rent payments of 30 days or more in the last 12 months (a 60-day late counts too), from the scenario's credit history.", derive: "housingLates", inputs: ["housing", "30", "12"] },
  housingLates30In24: { type: "integer", description: "Late mortgage or rent payments of 30 days or more in the last 24 months (a 60-day late counts too), from the scenario's credit history.", derive: "housingLates", inputs: ["housing", "30", "24"] },
  housingLates60In12: { type: "integer", description: "Late mortgage or rent payments of 60 days or more in the last 12 months (a 90-day late counts too), from the scenario's credit history.", derive: "housingLates", inputs: ["housing", "60", "12"] },
  housingLates60In24: { type: "integer", description: "Late mortgage or rent payments of 60 days or more in the last 24 months (a 90-day late counts too), from the scenario's credit history.", derive: "housingLates", inputs: ["housing", "60", "24"] },
  housingLates90In24: { type: "integer", description: "Late mortgage or rent payments of 90 days or more in the last 24 months (a 120-day late counts too), from the scenario's credit history.", derive: "housingLates", inputs: ["housing", "90", "24"] },
  housingLates120In12: { type: "integer", description: "Late mortgage or rent payments of 120 days or more in the last 12 months, from the scenario's credit history.", derive: "housingLates", inputs: ["housing", "120", "12"] },
  housingLates120In36: { type: "integer", description: "Late mortgage or rent payments of 120 days or more in the last 36 months, from the scenario's credit history.", derive: "housingLates", inputs: ["housing", "120", "36"] },
  mortgageLates30In12: { type: "integer", description: "Late mortgage payments of 30 days or more in the last 12 months (a 60-day late counts too), from the scenario's credit history.", derive: "housingLates", inputs: ["mortgage", "30", "12"] },
  mortgageLates30In24: { type: "integer", description: "Late mortgage payments of 30 days or more in the last 24 months (a 60-day late counts too), from the scenario's credit history.", derive: "housingLates", inputs: ["mortgage", "30", "24"] },
  mortgageLates60In12: { type: "integer", description: "Late mortgage payments of 60 days or more in the last 12 months (a 90-day late counts too), from the scenario's credit history.", derive: "housingLates", inputs: ["mortgage", "60", "12"] },
  mortgageLates60In24: { type: "integer", description: "Late mortgage payments of 60 days or more in the last 24 months (a 90-day late counts too), from the scenario's credit history.", derive: "housingLates", inputs: ["mortgage", "60", "24"] },
  mortgageLates90In24: { type: "integer", description: "Late mortgage payments of 90 days or more in the last 24 months (a 120-day late counts too), from the scenario's credit history.", derive: "housingLates", inputs: ["mortgage", "90", "24"] },
  mortgageLates120In12: { type: "integer", description: "Late mortgage payments of 120 days or more in the last 12 months, from the scenario's credit history.", derive: "housingLates", inputs: ["mortgage", "120", "12"] },
  mortgageLates120In36: { type: "integer", description: "Late mortgage payments of 120 days or more in the last 36 months, from the scenario's credit history.", derive: "housingLates", inputs: ["mortgage", "120", "36"] },
  monthsSinceCreditEvent: { type: "integer", description: "Months since the most recent major credit event (a bankruptcy of any chapter, foreclosure, short sale, deed-in-lieu, or charged-off mortgage), from the scenario's credit history; 1200 when it reports none.", derive: "monthsSinceEvent", inputs: ["major"] },
  monthsSinceBankruptcy: { type: "integer", description: "Months since the most recent bankruptcy of any chapter (7, 11, or 13), measured from discharge or dismissal; 1200 when the credit history reports none.", derive: "monthsSinceEvent", inputs: ["bankruptcy"] },
  bankruptciesIn84: { type: "integer", description: "Bankruptcies (any chapter) in the last 84 months (seven years), by the months reported for each, from the scenario's credit history.", derive: "eventCount", inputs: ["bankruptcy", "84"] },
  creditEventCount: { type: "integer", description: "Credit events of every type the scenario's credit history reports, including loan modifications, forbearances, and notices of default.", derive: "eventCount", inputs: ["all", "100000"] },
  monthsSinceBankruptcyCh7: { type: "integer", description: "Months since the most recent Chapter 7 bankruptcy's discharge or dismissal, from the scenario's credit history; 1200 when it reports none.", derive: "monthsSinceEvent", inputs: ["bankruptcy_ch7"] },
  monthsSinceBankruptcyCh11: { type: "integer", description: "Months since the most recent Chapter 11 bankruptcy's discharge or dismissal, from the scenario's credit history; 1200 when it reports none.", derive: "monthsSinceEvent", inputs: ["bankruptcy_ch11"] },
  monthsSinceBankruptcyCh13: { type: "integer", description: "Months since the most recent Chapter 13 bankruptcy's discharge or dismissal, from the scenario's credit history; 1200 when it reports none.", derive: "monthsSinceEvent", inputs: ["bankruptcy_ch13"] },
  monthsSinceForeclosure: { type: "integer", description: "Months since the most recent completed foreclosure, from the scenario's credit history; 1200 when it reports none.", derive: "monthsSinceEvent", inputs: ["foreclosure"] },
  monthsSinceShortSale: { type: "integer", description: "Months since the most recent short sale (preforeclosure sale), from the scenario's credit history; 1200 when it reports none.", derive: "monthsSinceEvent", inputs: ["short_sale"] },
  monthsSinceDeedInLieu: { type: "integer", description: "Months since the most recent deed-in-lieu of foreclosure, from the scenario's credit history; 1200 when it reports none.", derive: "monthsSinceEvent", inputs: ["deed_in_lieu"] },
  monthsSinceNoticeOfDefault: { type: "integer", description: "Months since the most recent notice of default, from the scenario's credit history; 1200 when it reports none.", derive: "monthsSinceEvent", inputs: ["notice_of_default"] },
  monthsSinceForbearance: { type: "integer", description: "Months since the most recent mortgage forbearance's end, from the scenario's credit history; 1200 when it reports none.", derive: "monthsSinceEvent", inputs: ["forbearance"] },
  monthsSinceLoanModification: { type: "integer", description: "Months since the most recent loan modification, from the scenario's credit history; 1200 when it reports none.", derive: "monthsSinceEvent", inputs: ["loan_modification"] },
  monthsSinceMortgageChargeOff: { type: "integer", description: "Months since the most recent charged-off mortgage, from the scenario's credit history; 1200 when it reports none.", derive: "monthsSinceEvent", inputs: ["mortgage_charge_off"] },
  reservesMonths: { type: "number", description: "Months of payment reserves.", provided: "household" },
  financedProperties: { type: "integer", description: "Financed properties owned.", resolve: ["scenario.borrower.financedProperties"], provided: "household" },
  youngestBorrowerAge: { type: "integer", description: "Age of the youngest borrower.", resolve: ["scenario.borrower.youngestAge"], provided: "household" },
  nonOccupantBorrower: { type: "boolean", description: "Whether one or more borrowers won't occupy the property as their principal residence (a non-occupying co-borrower).", resolve: ["scenario.borrower.nonOccupant"] },
  nonOccupantFamily: { type: "boolean", description: "Whether the non-occupying borrowers are family members of the occupying ones (FHA allows a higher LTV when they are).", resolve: ["scenario.borrower.nonOccupantFamily"] },
  firstTimeBuyer: { type: "boolean", description: "Whether the borrower is a first-time homebuyer.", resolve: ["scenario.borrower.firstTimeBuyer", "household.people[roles~borrower].firstTimeBuyer.value"] },
  veteran: { type: "boolean", description: "Whether the borrower is a veteran or service member.", resolve: ["scenario.borrower.veteran"] },
  profession: { type: "enum", values: ["md", "do", "dds", "dmd", "dvm", "pharmd", "od", "dpm", "crna", "jd", "cpa"], description: "The borrower's profession, for professional loan programs.", resolve: ["scenario.borrower.profession"] },
  careerStage: { type: "enum", values: ["student", "resident", "fellow", "attending"], description: "The borrower's career stage, for professional loan programs.", resolve: ["scenario.borrower.careerStage"] },
  studentBorrowerType: { type: "enum", values: ["student", "parent"], description: "Whether the student or a parent borrows.", resolve: ["scenario.student.borrowerType"] },
  mlaCoveredBorrower: { type: "boolean", description: "Covered by the Military Lending Act.", provided: "identity_check" },
  newAccounts24mo: { type: "integer", description: "New credit accounts in 24 months.", provided: "household" },
  heldProductBefore: { type: "boolean", description: "Held this product before.", provided: "household" },
  degreeLevel: { type: "enum", values: ["undergrad", "graduate", "mba", "law", "medical", "dental", "health_professions", "certificate"], description: "Degree level.", resolve: ["scenario.student.degreeLevel"], provided: "application" },
  enrollment: { type: "enum", values: ["full_time", "half_time_plus", "less_than_half_time", "not_enrolled"], description: "Enrollment status.", resolve: ["scenario.student.enrollment"], provided: "application" },
  schoolId: { type: "string", description: "School.", provided: "application" },
  eligibleDepletionAssetsCents: { type: "cents", description: "Assets eligible for depletion income, after haircuts.", provided: "household" },
  // ---- loan
  loanAmountCents: { type: "cents", description: "Loan amount.", resolve: ["scenario.amountCents"] },
  termMonths: { type: "integer", description: "Term in months.", resolve: ["scenario.termMonths"] },
  purpose: { type: "string", description: "Purpose, e.g. purchase, rate_term_refi, cash_out_refi.", resolve: ["scenario.purpose"] },
  underwritingMethod: { type: "enum", values: ["automated", "manual"], description: "How the loan is underwritten: by an automated underwriting system (DU, LPA, TOTAL Mortgage Scorecard) or manually. Guidelines often set ratios and score floors only for manual underwriting.", resolve: ["scenario.underwritingMethod"] },
  usdaEligibleArea: { type: "boolean", description: "Whether the property is in a rural area eligible for USDA's guaranteed loans, as USDA's property eligibility map shows. A lookup the caller makes; USDA's areas are drawn on a map, not published as a table.", resolve: ["scenario.usdaEligibleArea"], provided: "lookup" },
  usdaIncomeEligible: { type: "boolean", description: "Whether the household's adjusted annual income is within USDA's guaranteed loan income limit for the county and household size. The registry publishes the limit (pfp:usda-guaranteed-income-2026, from 0.99.0); the caller computes the adjusted income, which counts every adult household member and takes off USDA's deductions, and compares.", resolve: ["scenario.usdaIncomeEligible"], provided: "lookup" },
  identityOfInterest: { type: "boolean", description: "Whether the purchase is between related parties (family members, or parties with a business relationship) or between a landlord and tenant.", resolve: ["scenario.identityOfInterest"] },
  occupiedMonths: { type: "integer", description: "Months the borrower has occupied the subject property as their principal residence, for refinance limits that depend on it.", resolve: ["scenario.occupiedMonths"] },
  interestOnly: { type: "boolean", description: "Whether the shopper wants an interest-only period.", resolve: ["scenario.interestOnly"] },
  cashOutCents: { type: "cents", description: "Cash to the borrower from a refinance, including non-mortgage debts and unseasoned or non-purchase-money liens paid off, as cash-out limits count it.", resolve: ["scenario.cashOutCents"] },
  ownFundsPct: { type: "pct", description: "The borrower's own funds toward a purchase, as a percentage of the price (or value, if lower).", resolve: ["scenario.ownFundsPct"] },
  sellerConcessionPct: { type: "pct", description: "Interested-party (seller) contributions to closing costs, as a percentage of the price.", resolve: ["scenario.sellerConcessionPct"] },
  seasoningMonths: { type: "integer", description: "Months since the most recent mortgage transaction on the subject property (note date to note date), for cash-out seasoning.", resolve: ["scenario.seasoningMonths"] },
  monthsOnTitle: { type: "integer", description: "Months a borrower has been on the subject property's title.", resolve: ["scenario.monthsOnTitle"] },
  monthsSinceListedForSale: { type: "integer", description: "Months since the subject property was last listed for sale (1200 if never).", resolve: ["scenario.monthsSinceListedForSale"] },
  rateType: { type: "enum", values: ["fixed", "arm", "variable"], description: "The rate wanted: fixed, adjustable (ARM), or variable, as in a product's terms.rate.type.", resolve: ["scenario.rateType"] },
  lockDays: { type: "integer", description: "Requested lock period, in days (from 0.101.0 a scenario can state it).", resolve: ["scenario.lockDays"], provided: "quote" },
  purchasePriceCents: { type: "cents", description: "Contract purchase price.",
    resolve: ["scenario.collateral[kind=property][role=subject|_][only].purchasePriceCents", "household.assets[id=$scenario.subjectAssetId].purchasePriceCents", "household.assets[kind=property][only].purchasePriceCents"] },
  appraisedValueCents: { type: "cents", description: "Most recent appraised value of the subject property.",
    resolve: [`household.assets[id=$scenario.subjectAssetId].valuations[method=${APPRAISAL}][latest:effectiveDate].valueCents`, `household.assets[kind=property][only].valuations[method=${APPRAISAL}][latest:effectiveDate].valueCents`, "scenario.collateral[kind=property][role=subject|_][only].appraisedValueCents"] },
  estimatedValueCents: { type: "cents", description: "Estimated value before any appraisal.",
    resolve: ["scenario.collateral[kind=property][role=subject|_][only].estimatedValueCents", "household.assets[id=$scenario.subjectAssetId].valuations[method=automated_valuation_model][latest:effectiveDate].valueCents", "household.assets[kind=property][only].valuations[method=automated_valuation_model][latest:effectiveDate].valueCents"] },
  ltvValueBasisCents: { type: "cents", description: "Value LTV is measured against: purchase, lesser of price and appraisal; refinance, appraisal; before appraisal, estimate.",
    derive: "ltvValueBasis", inputs: ["purpose", "purchasePriceCents", "appraisedValueCents", "estimatedValueCents"] },
  ltv: { type: "pct", description: "Loan-to-value.", derive: "ltv", inputs: ["loanAmountCents", "ltvValueBasisCents"] },
  cltv: { type: "pct", description: "Combined loan-to-value: the loan plus the first lien it sits behind (home equity and piggyback seconds); for a new first lien, the loan plus the financing behind it (subordinateFinancingCents: an assistance second, a piggyback, a resubordinated line).", derive: "cltv", inputs: ["loanAmountCents", "firstLienBalanceCents", "subordinateFinancingCents", "ltvValueBasisCents", "purpose"] },
  subordinateFinancingCents: { type: "cents", description: "For a new first lien, the financing that will sit behind it: a down payment assistance second, a piggyback second, a resubordinated line at its balance. Absent: none (0.90.0).", resolve: ["scenario.subordinateFinancingCents"] },
  hcltv: { type: "pct", description: "High-credit combined loan-to-value (full HELOC limit).", provided: "quote" },
  firstLienType: { type: "string", description: "Existing first lien type.", resolve: ["scenario.firstLien.type"] },
  firstLienBalanceCents: { type: "cents", description: "Existing first lien balance.", resolve: ["scenario.firstLien.balanceCents"] },
  firstLienRate: { type: "pct", description: "Existing first lien's note rate, percent, for a refinance's benefit (from 0.101.0).", resolve: ["scenario.firstLien.rate"] },
  firstLienMonthlyPaymentCents: { type: "cents", description: "Existing first lien's monthly payment, for a refinance's benefit (from 0.101.0).", resolve: ["scenario.firstLien.monthlyPaymentCents"] },
  firstLienRemainingTermMonths: { type: "integer", description: "Months left on the existing first lien (from 0.101.0).", resolve: ["scenario.firstLien.remainingTermMonths"] },
  homeEquityLoansLast12mo: { type: "integer", description: "Home equity loans in the past 12 months.", provided: "household" },
  // ---- property and condo project
  state: { type: "string", description: "US state (USPS code) of the property or shopper.", resolve: ["scenario.geo.state"] },
  loanLimitClass: { type: "enum", values: ["conforming", "high_balance", "jumbo"], description: "Where the loan amount falls against the published limits for the county and units: at or below the conforming baseline, above it but within the county's limit (high balance), or above that (jumbo).", derive: "loanLimitClass", inputs: ["loanAmountCents", "countyFips", "units"] },
  countyFips: { type: "string", description: "Five-digit county FIPS code of the property or shopper, e.g. 17031. Resolves county loan limits.", resolve: ["scenario.geo.county", "household.assets[id=$scenario.subjectAssetId].fips", "household.assets[kind=property][only].fips"] },
  geoDesignation: { type: "string", description: "Geographic designation (LMI tract, USDA rural...).", provided: "lookup" },
  occupancy: { type: "enum", values: OCCUPANCY, description: "Occupancy.", resolve: ["scenario.occupancy"] },
  propertyType: { type: "enum", values: PROPERTY_TYPES, valuesSince: SINCE_0_59, description: "Property type, as in a product's collateral propertyTypes.", resolve: ["scenario.collateral[kind=property][role=subject|_][only].propertyType", "household.assets[id=$scenario.subjectAssetId].propertyType", "household.assets[kind=property][only].propertyType"] },
  propertyStatus: { type: "enum", values: PROPERTY_STATUSES, valuesSince: SINCE_0_59, description: "Existing, new (complete), proposed, or under construction, as in a product's collateral propertyStatuses.", provided: "household" },
  squareFeet: { type: "integer", description: "Gross living area of the subject property, square feet.", resolve: ["scenario.collateral[kind=property][role=subject|_][only].squareFeet"] },
  acres: { type: "number", description: "Lot size of the subject property, acres.", resolve: ["scenario.collateral[kind=property][role=subject|_][only].acres"] },
  decliningMarket: { type: "boolean", description: "Whether the appraisal reports the subject property in a declining market.", resolve: ["scenario.collateral[kind=property][role=subject|_][only].decliningMarket"], provided: "lookup" },
  units: { type: "integer", description: "Units.", resolve: ["scenario.collateral[kind=property][role=subject|_][only].units", "household.assets[id=$scenario.subjectAssetId].units", "household.assets[kind=property][only].units"] },
  condoReasons: { type: "enum_set", values: NON_WARRANTABLE_REASONS, valuesSince: SINCE_0_59, description: "Non-warrantable condo reasons.", resolve: ["scenario.collateral[kind=property][role=subject|_][only].condo.reasons", "condoProject.nonWarrantableReasons"] },
  condoReserveBudgetPct: { type: "pct", description: "Condo reserves as percent of budget.", resolve: ["scenario.collateral[kind=property][role=subject|_][only].condo.reserveBudgetPct", "condoProject.facts.reserveBudgetPct.value"] },
  condoLitigationType: { type: "enum", values: CONDO_LITIGATION_TYPES, valuesSince: SINCE_0_59, description: "Most serious pending condo litigation type.", provided: "condo_project" },
  condotelUnitSqft: { type: "number", description: "Condotel unit size.", provided: "condo_project" },
  condoSpecialAssessmentPct: { type: "pct", description: "Special assessments as percent of unit value.", provided: "condo_project" },
  // ---- other collateral
  vehicleAgeYears: { type: "integer", description: "Vehicle age.", derive: "ageYears", inputs: ["scenario.collateral[kind=vehicle][role=subject|_][only].year", "household.assets[id=$scenario.subjectAssetId].year"] },
  vehicleMileage: { type: "integer", description: "Vehicle mileage.", resolve: ["scenario.collateral[kind=vehicle][role=subject|_][only].mileage", "household.assets[id=$scenario.subjectAssetId].mileage.value"] },
  vehicleEquityCents: { type: "cents", description: "Vehicle value less liens.", provided: "household" },
  vehicleOwnership: { type: "enum", values: ["owned_free_and_clear", "owned_with_lien", "leased"], description: "Owned free and clear, owned with lien, or leased.", resolve: ["scenario.collateral[kind=vehicle][role=subject|_][only].ownership"], provided: "household" },
  vehicleType: { type: "enum", values: ["car", "truck", "suv", "motorcycle", "rv", "ev"], description: "Vehicle type.", resolve: ["scenario.collateral[kind=vehicle][role=subject|_][only].vehicleType", "household.assets[id=$scenario.subjectAssetId].vehicleType"] },
  vehicleCondition: { type: "enum", values: ["new", "used", "certified_pre_owned"], description: "New, used, or certified pre-owned.", resolve: ["scenario.collateral[kind=vehicle][role=subject|_][only].condition"] },
  vehicleSellerType: { type: "enum", values: ["dealer", "private_party"], description: "Who is selling the vehicle.", resolve: ["scenario.collateral[kind=vehicle][role=subject|_][only].sellerType"] },
  vehicleTitleStatus: { type: "enum", values: ["clean", "salvage", "rebuilt"], description: "The vehicle's title status.", resolve: ["scenario.collateral[kind=vehicle][role=subject|_][only].titleStatus", "household.assets[id=$scenario.subjectAssetId].titleStatus"] },
  vehicleValueCents: { type: "cents", description: "The vehicle's value.", resolve: ["scenario.collateral[kind=vehicle][role=subject|_][only].valueCents", "household.assets[id=$scenario.subjectAssetId].valuations[latest:effectiveDate].valueCents"] },
  vehicleLtv: { type: "pct", description: "Loan amount over the vehicle's value.", derive: "collateralLtv", inputs: ["loanAmountCents", "vehicleValueCents"] },
  vesselLengthFt: { type: "number", description: "Vessel length.", resolve: ["scenario.collateral[kind=vessel][role=subject|_][only].lengthFt"] },
  vesselAgeYears: { type: "integer", description: "Vessel age.", derive: "ageYears", inputs: ["scenario.collateral[kind=vessel][role=subject|_][only].year"] },
  vesselType: { type: "enum", values: ["powerboat", "sailboat", "pontoon", "personal_watercraft", "yacht"], description: "Vessel type.", resolve: ["scenario.collateral[kind=vessel][role=subject|_][only].vesselType"] },
  vesselCondition: { type: "enum", values: ["new", "used"], description: "New or used.", resolve: ["scenario.collateral[kind=vessel][role=subject|_][only].condition"] },
  vesselSellerType: { type: "enum", values: ["dealer", "private_party", "broker"], description: "Who is selling the vessel.", resolve: ["scenario.collateral[kind=vessel][role=subject|_][only].sellerType"] },
  vesselRegistration: { type: "enum", values: ["state_titled", "uscg_documented"], description: "State titled or Coast Guard documented.", resolve: ["scenario.collateral[kind=vessel][role=subject|_][only].registration"] },
  vesselValueCents: { type: "cents", description: "The vessel's value.", resolve: ["scenario.collateral[kind=vessel][role=subject|_][only].valueCents"] },
  vesselLtv: { type: "pct", description: "Loan amount over the vessel's value.", derive: "collateralLtv", inputs: ["loanAmountCents", "vesselValueCents"] },
  homeAgeYears: { type: "integer", description: "Manufactured home age.", derive: "ageYears", inputs: ["scenario.collateral[kind=manufactured_home][role=subject|_][only].year"] },
  landArrangement: { type: "enum", values: ["owned_land", "family_land", "leased_lot", "land_lease_community"], description: "Manufactured home land arrangement.", resolve: ["scenario.collateral[kind=manufactured_home][role=subject|_][only].landArrangement"] },
  titling: { type: "enum", values: ["personal_property", "real_property"], description: "Manufactured home titling.", resolve: ["scenario.collateral[kind=manufactured_home][role=subject|_][only].titling"] },
  homeSections: { type: "enum", values: ["single", "multi"], description: "Single- or multi-section manufactured home.", resolve: ["scenario.collateral[kind=manufactured_home][role=subject|_][only].sections"] },
  homeSaleType: { type: "enum", values: ["new_from_retailer", "used_retailer", "used_private", "in_place_refinance"], description: "How the manufactured home is being bought, or refinanced in place.", resolve: ["scenario.collateral[kind=manufactured_home][role=subject|_][only].saleType"] },
  homeValueCents: { type: "cents", description: "The manufactured home's value.", resolve: ["scenario.collateral[kind=manufactured_home][role=subject|_][only].valueCents"] },
  homeLtv: { type: "pct", description: "Loan amount over the manufactured home's value.", derive: "collateralLtv", inputs: ["loanAmountCents", "homeValueCents"] },
  businessAssetTypes: { type: "enum_set", values: ["equipment", "inventory", "receivables", "commercial_real_estate", "intangible", "blanket_lien"], description: "The kinds of business assets offered as collateral.", resolve: ["scenario.collateral[kind=business_assets][role=subject|additional|_][only].types"] },
  pledgedAccountType: { type: "enum", values: ["savings", "cd", "share", "share_certificate"], description: "The kind of deposit account pledged as collateral.", resolve: ["scenario.collateral[kind=account][role=subject|additional|_][only].wrapper"] },
  pledgedBalanceCents: { type: "cents", description: "The balance of the deposit account pledged as collateral.", resolve: ["scenario.collateral[kind=account][role=subject|additional|_][only].balanceCents"] },
  depositLtv: { type: "pct", description: "Loan amount (or credit line) over the pledged deposit's balance.", derive: "collateralLtv", inputs: ["loanAmountCents", "pledgedBalanceCents"] },
  installerId: { type: "string", description: "Installer.", provided: "application" },
  equipmentType: { type: "string", description: "Financed equipment type.", provided: "application" },
  // ---- business
  businessAgeMonths: { type: "integer", description: "Business age.", resolve: ["scenario.business.ageMonths"] },
  naics: { type: "string", description: "NAICS code.", resolve: ["scenario.business.naics"] },
  annualRevenueCents: { type: "cents", description: "Annual revenue.", resolve: ["scenario.business.annualRevenueCents"] },
  businessEmployees: { type: "integer", description: "The business's employees, with its affiliates' (SBA counts the average over the last 24 months, part-time and temporary staff included: 13 CFR 121.106).", resolve: ["scenario.business.employees"] },
  businessMeetsSizeStandard: { type: "boolean", description: "Whether the business, with its affiliates, is within SBA's size standard (receipts or employees) for its primary NAICS industry in 13 CFR 121.201: the caller's lookup in SBA's table.", resolve: ["scenario.business.meetsSizeStandard"] },
  businessTangibleNetWorthCents: { type: "cents", description: "The business's tangible net worth, with its affiliates', for SBA's alternative size standard (13 CFR 121.301(b)(2)).", resolve: ["scenario.business.tangibleNetWorthCents"] },
  businessNetIncomeCents: { type: "cents", description: "The business's average net income after federal income taxes (excluding carry-over losses) over its last two completed fiscal years, with its affiliates', for SBA's alternative size standard (13 CFR 121.301(b)(2)).", resolve: ["scenario.business.avgNetIncomeCents"] },
  businessOccupancyPct: { type: "pct", description: "The share of the financed building's rentable property the business itself will occupy and use, percent (SBA: at least 51 for an existing building, 60 for new construction, 13 CFR 120.131).", resolve: ["scenario.business.occupancyPct"] },
  businessNewConstruction: { type: "boolean", description: "Whether the SBA financing builds a new building (true) rather than buying, renovating or rebuilding an existing one (false), which sets the owner-occupancy minimum.", resolve: ["scenario.business.newConstruction"] },
  businessPropertyType: { type: "enum", values: COMMERCIAL_PROPERTY_TYPES, description: "The kind of commercial property the business is financing for its own use, as in an SBA product's realEstate.propertyTypes.", resolve: ["scenario.business.propertyType"] },
  businessSpecialPurposeProperty: { type: "boolean", description: "Whether the project acquires, builds, converts or expands a limited or single purpose building, which raises a 504 borrower's contribution (13 CFR 120.910(a)(2)).", resolve: ["scenario.business.specialPurposeProperty"] },
  // ---- quote terms (for intent mandates: "lock only if...")
  quoteNoteRate: { type: "pct", description: "Quoted note rate.", resolve: ["quote.detail.noteRate"] },
  quoteApr: { type: "pct", description: "Quoted APR.", resolve: ["quote.detail.apr"] },
  quoteDiscountPoints: { type: "number", description: "Quoted discount points.", resolve: ["quote.detail.discountPoints"] },
  quoteTotalLoanCostsCents: { type: "cents", description: "Quoted total loan costs.", resolve: ["quote.detail.totalLoanCostsCents"] },
  // ---- deposits
  balanceCents: { type: "cents", description: "Deposit balance: the amount to deposit.", resolve: ["scenario.amountCents"] },
  depositAccountType: { type: "enum", values: ["checking", "savings", "money_market", "cd"], description: "The kind of deposit account wanted; a deposit scenario's vertical.", resolve: ["scenario.vertical"] },
  directDepositCents: { type: "cents", description: "Average monthly direct deposits (payroll, benefits) over the last 3 whole months.", derive: "directDeposit", inputs: ["household.transactions"] },
  // ---- derived from transactions (whole calendar months before the as-of date)
  avgMonthlyDepositsCents: { type: "cents", description: "Average monthly income deposits, excluding transfers between own accounts; over incomeDocMonths (default 12).", derive: "avgMonthlyDeposits", inputs: ["household.transactions", "incomeDocMonths"] },
  spendByCategoryCents: { type: "cents_map", description: "Annualized purchases net of refunds, by spend category (MCC, then aggregator category). For calculators, not rules.", derive: "spendByCategory", inputs: ["household.transactions"] },
  nsfCount12mo: { type: "integer", description: "Overdraft and NSF fees in the last 12 whole months.", derive: "nsfCount", inputs: ["household.transactions"] },
  recurringDebtPaymentsCents: { type: "cents", description: "Average monthly recurring payments to lenders over the last 3 whole months.", derive: "recurringDebt", inputs: ["household.transactions"] },
  balanceLowCents: { type: "cents", description: "Lowest running balance in the last 3 whole months, when sources report balances.", derive: "lowBalance", inputs: ["household.transactions"] },
} as const satisfies Record<string, FieldDef>;

export type FieldId = keyof typeof FIELDS;
export const FIELD_IDS = Object.keys(FIELDS) as [FieldId, ...FieldId[]];

/** Scenario fields that are context rather than rule inputs. Every other scenario field must feed a field. */
export const SCENARIO_CONTEXT_FIELDS = ["id", "schemaVersion", "asOf", "country", "currency", "locale", "family", "vertical", "householdRef", "coverages",
  "maxDeductibles",   // read by insurance screening, against the policy's peril deductibles
  "housingCosts", "insurance",   // 0.101.0: for a payment, and a property insurance quote's policy
  "attributes",   // 0.101.0: read as attr:<id> by rules
  "creditHistory",   // read by the housingLates, monthsSinceEvent, and eventCount derivations
];
