/**
 * The shopper, in three privacy layers:
 *   Scenario    – anonymous facts needed to price; no identity. Open spec.
 *   Household   – people, income, assets, liabilities, policies, businesses. Shopper-controlled.
 *   Application – what is shared with one provider, field by field, under consent.
 * Household and Business values are Facts (as-of date, source, verification).
 */
import { writtenFor, SINCE_0_50, SINCE_0_59, idCarriesData, UNSAFE_TEXT, digestsNameAlgorithm, referenceShapeIssues, valuesAt, numberIssues, ordered, Occupancy } from "./primitives";
import { z } from "zod";
import { InfoRequest } from "./infoRequests";
import { Attribution } from "./attribution";
import { CityName, UsState, CountyFips, Zip5, TractGeoid, AttributeValue, Bureau, CreditModel, creditScoreScale, scoreOnModel, Cents, Country, Currency, fact, FactSource, IsoDate, IsoDateTime, LanguageTag, Pct, Residency, SchemaVersion, RecordId, CREDIT_EVENTS, PlainText } from "./primitives";
import { CareerStage, NonWarrantableReason, Profession, SBA_504_GOALS } from "./financingProduct";
import { COMMERCIAL_PROPERTY_TYPES, CONDO_LITIGATION_TYPES } from "./fields";
import { DwellingValuation, Peril } from "./propertyInsurance";
import { AlternateName, ApplicantIdentity, GovernmentMonitoringAnswers, MortgageApplication, PostalAddress } from "./mortgageApplication";

// ---------------------------------------------------------------- valuations and assets

/** Appraisal methods: the ones that count as an appraised value. */
export const APPRAISAL_METHODS = ["full_appraisal", "desktop_appraisal", "hybrid_appraisal", "drive_by", "field_review", "desk_review"] as const;

/** A value for an asset: the amount, the date it was true, how it was reached, and for an appraisal its form. */
export const Valuation = z.object({
  valueCents: Cents,
  effectiveDate: IsoDate,
  method: z.enum([
    ...APPRAISAL_METHODS, "automated_valuation_model", "broker_price_opinion", "prior_appraisal_used", "tax_valuation",
    "pricing_guide", "survey", "statement", "invoice", "owner_estimate", "other",   // owner_estimate: 0.111.0, the owner's own figure
  ]),
  provider: z.string().optional(),            // appraiser, AVM vendor, or guide (jd_power, kbb, black_book...)
  formType: z.string().optional(),            // e.g. the uniform residential or condo unit appraisal report
  appraisalDocumentId: z.string().optional(), // the appraisal's submission id (e.g. from the GSE appraisal portal)
});

export const Account = z.object({
  id: RecordId,
  holderIds: z.array(z.string()).min(1),
  /** The institution's record id; or, for an account the shopper typed in, institutionName (0.111.0). One or both. */
  institutionId: z.string().optional(),
  institutionName: PlainText(200, 1).optional(),
  family: z.enum(["deposit", "investment", "financing", "insurance"]),
  wrapper: z.enum([
    "checking", "savings", "money_market", "cd",
    "taxable", "traditional_ira", "roth_ira", "rollover_ira", "sep_ira", "simple_ira",
    "401k", "roth_401k", "403b", "457b", "tsp", "hsa", "529",
    "mortgage", "heloc", "auto_loan", "boat_loan", "student_loan", "personal_loan", "card", "sba_loan",
    "homeowners", "auto_policy", "boat_policy", "annuity",
    "installment", "lease", "charge_card", "other_liability",   // 0.111.0: any other installment loan, a lease, an open 30-day account, any other debt (URLA 2c)
  ]),
  productId: z.string().optional(),               // the product it was opened from, when known
  custodianId: z.string().optional(),             // who actually holds the assets, when not the institution (e.g. the clearing firm)
  balanceCents: fact(Cents),
  vestedBalanceCents: fact(Cents).optional(),     // retirement plans
  planLoanAvailable: z.boolean().optional(),      // 401(k) loans
  securesAssetIds: z.array(z.string()).optional(),// liabilities: the asset that secures it
  coversAssetIds: z.array(z.string()).optional(), // policies: the asset it covers
  lifecycle: z.object({
    maturesOn: IsoDate.optional(),                // CD, MYGA, balloon
    nextRateResetOn: IsoDate.optional(),          // ARM
    renewsOn: IsoDate.optional(),                 // policy
    pmiRemovalLtv: z.number().optional(),         // automatic termination point
  }).optional(),
  /** How it is kept current. 0.111.0: optional, for an account the shopper typed in and never linked. */
  sync: z.object({ source: z.enum(["plaid", "snaptrade", "manual", "provider"]), lastSyncedAt: IsoDateTime }).optional(),
  /** 0.111.0: the account number's last four digits, enough to tell accounts apart. */
  accountNumberLast4: z.string().regex(/^\d{4}$/).optional(),
  /** 0.111.0: the full account or loan number. Sensitive: it leaves the household only in a consented application export. */
  accountNumber: z.string().regex(/^[0-9A-Za-z-]{4,34}$/).optional(),
  /** 0.111.0, for a liability (URLA 2c): the monthly payment, months left, and whether it is paid off at or before closing. */
  monthlyPaymentCents: Cents.nonnegative().optional(),
  monthsRemaining: z.number().int().min(0).max(600).optional(),
  paidOffAtClosing: z.boolean().optional(),
  /** 0.111.0: a co-owner who isn't applying, by name as the shopper gave it. */
  nonBorrowerOwnerName: PlainText(200, 1).optional(),
});

const PropertyAsset = z.object({
  kind: z.literal("property"),
  propertyId: z.string(),
  address: z.string().optional(),             // 0.111.0: optional when postalAddress is given (one or both)
  apn: z.string().optional(),
  fips: CountyFips.optional(),                // 0.111.0: optional, since a shopper rarely knows the county's FIPS code
  postalAddress: PostalAddress.optional(),    // 0.111.0: the address in parts, beside address
  /** 0.111.0, real estate owned (URLA 3): whose it is, kept, being sold or sold, how it will be used, and what it earns and costs a month. */
  holderIds: z.array(z.string()).optional(),
  ownershipPct: Pct.optional(),               // the holders' share, when they own only part
  status: z.enum(["retained", "pending_sale", "sold"]).optional(),
  intendedOccupancy: z.enum(["primary", "second_home", "investment", "other"]).optional(),
  monthlyInsuranceTaxesDuesCents: Cents.nonnegative().optional(),
  monthlyRentalIncomeCents: Cents.nonnegative().optional(),
  netMonthlyRentalIncomeCents: Cents.optional(),   // the lender's figure; may be a loss
  propertyType: z.string(), units: z.number().int().optional(),
  condoProjectId: z.string().optional(),
  purchasePriceCents: Cents.optional(),       // the contract price, when being purchased
  salesContractDate: IsoDate.optional(),
  valuations: z.array(Valuation),
});
const VehicleAsset = z.object({
  kind: z.literal("vehicle"),
  vin: z.string().length(17), year: z.number().int(), make: z.string(), model: z.string(), trim: z.string().optional(),
  mileage: fact(z.number().int()),
  vehicleType: z.enum(["car", "truck", "suv", "motorcycle", "ev", "rv"]),
  rvClass: z.enum(["a", "b", "c", "towable"]).optional(),
  titleStatus: z.enum(["clean", "salvage", "rebuilt"]),
  valuations: z.array(Valuation),
});
const VesselAsset = z.object({
  kind: z.literal("vessel"),
  hin: z.string().length(12), year: z.number().int(), make: z.string(), model: z.string(),
  lengthFt: z.number(), hull: z.string(), propulsion: z.string(),
  registration: z.enum(["state_titled", "uscg_documented"]),
  surveyDate: IsoDate.optional(),
  valuations: z.array(Valuation),
});
const ManufacturedHomeAsset = z.object({
  kind: z.literal("manufactured_home"),
  serial: z.string(), hudLabel: z.string().optional(),
  sections: z.enum(["single", "multi"]),
  titling: z.enum(["personal_property", "real_property"]),
  landArrangement: z.enum(["owned_land", "family_land", "leased_lot", "land_lease_community"]),
  valuations: z.array(Valuation),
});
const AccountAsset = z.object({ kind: z.literal("account"), accountId: z.string() });
const DigitalAsset = z.object({
  kind: z.literal("digital_asset"), holdingRef: z.string(),
  custody: z.enum(["regulated_exchange", "self_custody"]), valueCents: fact(Cents),
});
const BusinessInterest = z.object({ kind: z.literal("business_interest"), businessId: z.string(), ownershipPct: Pct });
const BusinessOnlyAsset = z.object({
  kind: z.enum(["equipment", "inventory", "receivables", "commercial_real_estate", "intangible"]),
  description: z.string(), valueCents: fact(Cents),
});

/**
 * 0.111.0: an asset or credit that isn't an account the household holds (URLA 2a and 2b): earnest money, a trust
 * account, stock options, sale proceeds, borrowed funds, and the like.
 */
export const OTHER_ASSET_TYPES = [
  "stock_options", "individual_development_account", "trust_account", "cash_value_life_insurance", "bridge_loan_proceeds",
  "proceeds_from_real_estate_sale", "proceeds_from_non_real_estate_sale", "secured_borrowed_funds", "unsecured_borrowed_funds",
  "earnest_money", "employer_assistance", "lot_equity", "relocation_funds", "rent_credit", "sweat_equity", "trade_equity",
  "tax_refund", "inheritance", "digital_assets", "other",   // digital_assets: a balance typed in, with no holding to point at
] as const;
const OtherAsset = z.object({
  kind: z.literal("other_asset"), type: z.enum(OTHER_ASSET_TYPES), holderIds: z.array(z.string()).min(1),
  valueCents: fact(Cents), description: PlainText(300, 1).optional(), nonBorrowerOwnerName: PlainText(200, 1).optional(),
});

const id = { id: RecordId, attributes: z.array(AttributeValue).default([]) };   // registered risk attributes
export const Asset = z.union([
  PropertyAsset.extend(id), VehicleAsset.extend(id), VesselAsset.extend(id), ManufacturedHomeAsset.extend(id),
  AccountAsset.extend(id), DigitalAsset.extend(id), BusinessInterest.extend(id), BusinessOnlyAsset.extend(id),
  OtherAsset.extend(id),
]);

/**
 * What a Scenario may carry about collateral: no address, VIN, HIN, serial, or account ids.
 * role: the subject being financed or insured (the default), additional collateral, or an existing asset that
 * matters to the decision (e.g. a current rental). At most one subject per kind.
 */
const role = { role: z.enum(["subject", "additional", "existing"]).optional() };
export const AssetDescription = z.discriminatedUnion("kind", [
  z.strictObject({ ...role, kind: z.literal("property"), propertyType: z.string(), units: z.number().int().optional(),
             squareFeet: z.number().int().positive().optional(), acres: z.number().positive().optional(),   // gross living area; lot size
             decliningMarket: z.boolean().optional(),   // the appraisal reports a declining market
             estimatedValueCents: Cents.optional(),   // the shopper's estimate
             purchasePriceCents: Cents.optional(),    // the contract price
             appraisedValueCents: Cents.optional(),   // if already appraised
             solar: z.enum(["owned", "leased", "power_purchase_agreement"]).optional(),   // 0.101.0: solar panels, and who owns them
             condo: z.strictObject({ reasons: z.array(NonWarrantableReason), reserveBudgetPct: z.number().optional() }).optional() }),
  z.strictObject({ ...role, kind: z.literal("vehicle"), year: z.number().int(), make: z.string(), model: z.string(), mileage: z.number().int(),
             vehicleType: z.enum(["car", "truck", "suv", "motorcycle", "rv", "ev"]), titleStatus: z.enum(["clean", "salvage", "rebuilt"]), valueCents: Cents,
             condition: z.enum(["new", "used", "certified_pre_owned"]).optional(),
             sellerType: z.enum(["dealer", "private_party"]).optional(),                       // for a purchase
             ownership: z.enum(["owned_free_and_clear", "owned_with_lien", "leased"]).optional() }),
  z.strictObject({ ...role, kind: z.literal("vessel"), year: z.number().int(), lengthFt: z.number(), make: z.string().optional(), model: z.string().optional(),
             vesselType: z.enum(["powerboat", "sailboat", "pontoon", "personal_watercraft", "yacht"]).optional(),
             condition: z.enum(["new", "used"]).optional(), sellerType: z.enum(["dealer", "private_party", "broker"]).optional(),
             registration: z.enum(["state_titled", "uscg_documented"]), valueCents: Cents }),
  z.strictObject({ ...role, kind: z.literal("manufactured_home"), titling: z.enum(["personal_property", "real_property"]),
             landArrangement: z.enum(["owned_land", "family_land", "leased_lot", "land_lease_community"]), year: z.number().int(), valueCents: Cents,
             sections: z.enum(["single", "multi"]).optional(),
             saleType: z.enum(["new_from_retailer", "used_retailer", "used_private", "in_place_refinance"]).optional() }),
  z.strictObject({ ...role, kind: z.literal("account"), wrapper: z.string(), balanceCents: Cents }),
  z.strictObject({ ...role, kind: z.literal("business_assets"), types: z.array(z.string()), valueCents: Cents }),
]);

// ---------------------------------------------------------------- income and businesses

/**
 * 0.111.0: income by the URLA's own types (1b to 1e). Alimony, child support and separate maintenance needn't be
 * listed unless the person wants them counted (Regulation B, 12 CFR 1002.5(d)(2)).
 */
export const INCOME_SUBTYPES = [
  "base", "overtime", "bonus", "commission", "military_entitlements", "other_employment",
  "alimony", "automobile_allowance", "boarder_income", "capital_gains", "child_support", "disability", "foster_care", "housing_or_parsonage",
  "interest_and_dividends", "mortgage_credit_certificate", "mortgage_differential_payments", "notes_receivable", "public_assistance", "retirement",
  "royalty_payments", "separate_maintenance", "social_security", "trust", "unemployment_benefits", "va_compensation", "other",
] as const;

export const Income = z.object({
  id: RecordId.optional(),                     // 0.111.0
  personId: z.string(),
  kind: z.enum(["wage", "self_employment", "rental", "retirement", "social_security", "investment", "other"]),
  monthlyCents: fact(Cents),
  businessId: z.string().optional(),
  employmentId: z.string().optional(),          // 0.111.0: the job it comes from
  subtype: z.enum(INCOME_SUBTYPES).optional(),  // 0.111.0
  description: PlainText(300, 1).optional(),    // 0.111.0
  /** 0.111.0: the amount as the person stated it, before it was made monthly, and since when it has been received. */
  stated: z.object({ amountCents: Cents, frequency: z.enum(["weekly", "biweekly", "semimonthly", "monthly", "every_two_months", "quarterly", "semiannually", "annually"]) }).optional(),
  since: IsoDate.optional(),
});

/** 0.111.0: a job, current or former (URLA 1b to 1d). Two years of history is what a mortgage lender usually asks. */
export const Employment = z.object({
  id: RecordId,
  personId: z.string(),
  employerName: PlainText(200, 1),
  position: PlainText(200, 1).optional(),
  address: PostalAddress.optional(),
  phone: z.string().regex(/^\+[1-9]\d{6,14}$/, "an E.164 phone number, e.g. +13125550100").optional(),
  current: z.boolean(),
  startDate: IsoDate.optional(),
  endDate: IsoDate.optional(),
  /** Months in this line of work, at this employer or before. */
  lineOfWorkMonths: z.number().int().min(0).max(900).optional(),
  /** Months at this employer, when the start date isn't known. */
  monthsAtEmployer: z.number().int().min(0).max(900).optional(),
  /** Employed by a family member, the property's seller, a real estate agent or another party to the transaction. */
  employedByPartyToTransaction: z.boolean().optional(),
  /** A business owner or self-employed: their share, and the business when the household has it. */
  selfEmployed: z.object({ ownershipShare: z.enum(["under_25_pct", "25_pct_or_more"]), ownershipPct: Pct.optional(),
    businessType: z.enum(["sole_prop", "partnership", "llc", "corporation", "s_corp", "c_corp", "other"]).optional(), businessName: PlainText(200, 1).optional(),
    businessStartedOn: IsoDate.optional(), monthsInBusiness: z.number().int().min(0).max(1200).optional(), monthlyIncomeOrLossCents: Cents.optional() }).optional(),
  businessId: z.string().optional(),
});

/** 0.111.0: a monthly obligation that isn't an account (URLA 2d). */
export const Obligation = z.object({
  id: RecordId,
  personId: z.string(),
  type: z.enum(["alimony", "child_support", "separate_maintenance", "job_related_expenses", "other"]),
  monthlyPaymentCents: Cents.positive(),
  monthsRemaining: z.number().int().min(0).max(600).optional(),
  description: PlainText(300, 1).optional(),
});

export const FinancialStatement = z.object({
  kind: z.enum(["profit_loss", "balance_sheet", "tax_return", "rent_roll", "bank_statement_analysis"]),
  period: z.object({ from: IsoDate, to: IsoDate }),
  basis: z.enum(["accrual", "cash", "tax"]),
  lines: z.array(z.object({ code: z.string(), amountCents: Cents })),   // standard chart mapped from IRS form lines
  source: FactSource,
  verification: z.enum(["unverified", "verified"]),
});

export const Business = z.object({
  id: RecordId,
  legalName: z.string(),
  entityType: z.enum(["sole_prop", "llc", "s_corp", "c_corp", "partnership"]),
  naics: z.string().length(6),
  startedOn: IsoDate,
  owners: z.array(z.object({ personId: z.string(), ownershipPct: Pct })).min(1),
  statements: z.array(FinancialStatement),
  assetIds: z.array(z.string()),
});

/** A position in an instrument, inside an account. */
export const Holding = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  accountId: z.string(),
  instrumentId: z.string(),
  quantity: z.object({ kind: z.enum(["shares", "par_cents", "units"]), value: z.number().nonnegative() }),   // par_cents: face value in cents
  /** How this position is held: in the broker's name for the customer, registered to the customer, as a Fed book entry, and so on. */
  heldVia: z.enum(["street_name", "direct_registration", "book_entry_fed", "treasurydirect", "fund_transfer_agent", "self_custody", "exchange_custody"]).optional(),
  costBasisCents: Cents.optional(),
  marketValueCents: fact(Cents),
  lots: z.array(z.object({ acquiredOn: IsoDate, quantity: z.number(), costBasisCents: Cents })).optional(),
}).superRefine((h, ctx) => {
  if (!writtenFor(h.schemaVersion, SINCE_0_50)) return;   // 0.50.0 (records written for an earlier version keep its rules)
  referenceShapeIssues(h, ["accountId", "instrumentId"], (path, message) => ctx.addIssue({ code: "custom", path, message }));
  if (h.quantity.kind === "par_cents" && !Number.isInteger(h.quantity.value)) ctx.addIssue({ code: "custom", path: ["quantity", "value"], message: "par is whole cents" });
});
export type Holding = z.infer<typeof Holding>;

// ---------------------------------------------------------------- transactions

/**
 * A bank, card, or investment transaction, aligned to FDX (Financial Data Exchange) and the aggregators' formats.
 * Lives only in the household and is always sensitive. Mainly an input to derived facts (deposits, direct deposit,
 * spend by category, NSF count, recurring debt); shared raw only under a consent's `transactions` scope.
 */
export const Transaction = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  accountId: z.string(),
  amountCents: Cents.positive(),              // always positive; direction says which way
  direction: z.enum(["debit", "credit"]),     // relative to the account: money out, money in
  currency: Currency.default("USD"),
  status: z.enum(["pending", "posted"]).default("posted"),
  date: IsoDate,                              // posted date when posted, otherwise the authorized date
  authorizedDate: IsoDate.optional(),
  type: z.enum(["purchase", "payment", "transfer", "deposit", "withdrawal", "fee", "interest", "dividend", "refund", "trade", "adjustment", "other"]),
  feeKind: z.enum(["nsf", "overdraft", "monthly_service", "atm", "foreign_transaction", "late", "annual", "other"]).optional(),
  description: z.string(),
  merchant: z.object({ name: z.string().optional(), mcc: z.string().regex(/^\d{4}$/).optional() }).optional(),   // MCC: ISO 18245
  counterparty: z.object({
    kind: z.enum(["employer", "government", "merchant", "person", "own_account", "financial_institution", "other"]),
    name: z.string().optional(),
  }).optional(),
  category: z.object({ scheme: z.enum(["mcc", "fdx", "plaid_pfc", "publisher"]), code: z.string() }).optional(),
  recurring: z.object({ frequency: z.enum(["weekly", "biweekly", "semimonthly", "monthly", "quarterly", "annual"]), groupId: z.string() }).optional(),
  instrument: z.object({ instrumentId: z.string(), quantity: z.number(), price: z.number() }).optional(),   // trades and dividends
  runningBalanceCents: Cents.optional(),      // balance after this transaction, when the source provides it
  source: z.object({ kind: z.enum(["fdx", "plaid", "mx", "akoya", "finicity", "statement", "manual"]), externalId: z.string().optional() }),
}).superRefine((t, ctx) => {
  // 0.50.0: reference fields hold record ids (records written for an earlier version keep its rules)
  if (writtenFor(t.schemaVersion, SINCE_0_50)) referenceShapeIssues(t, ["accountId"], (path, message) => ctx.addIssue({ code: "custom", path, message }));
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (["deposit", "interest", "dividend", "refund"].includes(t.type) && t.direction !== "credit") issue(["direction"], `${t.type} is a credit`);
  if (["purchase", "fee", "withdrawal"].includes(t.type) && t.direction !== "debit") issue(["direction"], `${t.type} is a debit`);
  if (t.feeKind && t.type !== "fee") issue(["feeKind"], "feeKind is for fees");
  if (t.type === "trade" && !t.instrument) issue(["instrument"], "trades name their instrument");
});
export type Transaction = z.infer<typeof Transaction>;

// ---------------------------------------------------------------- household

/** A score on its model's scale: 300 to 900 for consumer FICO and VantageScore, 0 to 300 for FICO SBSS (CREDIT_SCORE_SCALES). */
export const CreditScoreFact = fact(scoreOnModel({
  bureau: Bureau.optional(),
  /** How the score was obtained: told by the shopper, a soft or hard single-bureau pull, or a merged report. */
  pull: z.enum(["self_reported", "soft", "hard", "bi_merge", "tri_merge"]),
}));

/** A phone number in E.164 form, e.g. +13125550100. */
export const Phone = z.string().regex(/^\+[1-9]\d{6,14}$/, "an E.164 phone number, e.g. +13125550100");

/**
 * One way to reach a person: an email address or a phone number. A person can have several of each. Personal data:
 * it leaves the household only in a contact release, under that person's own consent.
 */
export const ContactPoint = z.discriminatedUnion("kind", [
  z.object({ id: z.string().min(1), kind: z.literal("email"), value: z.email(),
    label: z.enum(["personal", "work", "other"]).optional(), preferred: z.boolean().default(false), verifiedAt: IsoDateTime.optional() }),
  z.object({ id: z.string().min(1), kind: z.literal("phone"), value: Phone,
    label: z.enum(["mobile", "home", "work", "other"]).optional(), preferred: z.boolean().default(false), verifiedAt: IsoDateTime.optional(),
    /** The person's express consent to texts at this number: when, the hash of the wording they agreed to, and any withdrawal. */
    textConsent: z.object({ grantedAt: IsoDateTime, wordingHash: z.string().min(1),   /* from 0.61.0 a digest naming its algorithm */ revokedAt: IsoDateTime.optional() }).optional() }),
]);

export const Person = z.object({
  id: RecordId,
  /** Personal data, like contacts: shared only under the person's own consent. */
  name: z.object({ given: z.string().min(1), middle: z.string().optional(), family: z.string().min(1), suffix: z.string().optional() }).optional(),
  contacts: z.array(ContactPoint).default([]),
  roles: z.array(z.enum(["borrower", "coborrower", "cosigner", "guarantor", "insured", "driver", "account_holder"])),
  residency: fact(Residency).optional(),          // sensitive
  creditScores: z.array(CreditScoreFact).optional(),
  /**
   * Confirmed that the person has no credit score (no file, or too thin to score): a fact, not a gap. Without it, a
   * person with no scores listed is simply unknown.
   */
  noCreditScore: fact(z.literal(true)).optional(),
  firstTimeBuyer: fact(z.boolean()).optional(),
  militaryCovered: fact(z.boolean()).optional(),  // Military Lending Act
  attributes: z.array(AttributeValue).default([]),// e.g. years_licensed, violations_3y for drivers
  /** 0.111.0: names used before, for finding the person's credit. Personal data, never read by a rule. */
  alternateNames: z.array(AlternateName).max(10).optional(),
  /** 0.111.0: languages the person prefers, most preferred first. Answering is optional, and no rule reads it. */
  languagePreferences: z.array(LanguageTag).min(1).max(5).optional(),
  /**
   * 0.111.0: military service (URLA 7): whether the person (or a deceased spouse) served, how, and for one on active
   * duty, when that service is projected to end.
   */
  militaryService: z.object({
    served: z.boolean(),
    statuses: z.array(z.enum(["active_duty", "retired_discharged_or_separated", "reserve_or_national_guard_never_activated", "surviving_spouse"])).optional(),
    activeDutyEndsOn: IsoDate.optional(),
    servedFrom: IsoDate.optional(),
    servedTo: IsoDate.optional(),
  }).optional(),
  /** 0.111.0: where the person lives, has lived (two years is what a mortgage lender usually asks) and gets mail. */
  residences: z.array(z.object({
    kind: z.enum(["current", "former", "mailing"]),
    address: PostalAddress,
    housing: z.enum(["own", "rent", "no_primary_housing_expense"]).optional(),
    /** The monthly rent (URLA asks it of a renter), or an owner's housing payment when it isn't kept as an account. */
    monthlyHousingCents: Cents.positive().optional(),
    months: z.number().int().min(0).max(1200).optional(),
    from: IsoDate.optional(),
    to: IsoDate.optional(),
  })).max(20).optional(),
});

export const Household = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  locale: LanguageTag.optional(),
  currency: Currency.default("USD"),
  people: z.array(Person).min(1),
  income: z.array(Income),
  assets: z.array(Asset),
  accounts: z.array(Account),                     // deposits, investments, held loans, held policies
  holdings: z.array(Holding).default([]),
  transactions: z.array(Transaction).default([]),
  businesses: z.array(Business).optional(),
  employment: z.array(Employment).optional(),     // 0.111.0
  obligations: z.array(Obligation).optional(),    // 0.111.0
}).superRefine((h, ctx) => {
  // 0.50.0: reference fields hold record ids (records written for an earlier version keep its rules)
  if (writtenFor(h.schemaVersion, SINCE_0_50)) referenceShapeIssues(h, ["accounts[].institutionId"], (path, message) => ctx.addIssue({ code: "custom", path, message }));
  digestsNameAlgorithm(h, ["people[].contacts[].textConsent.wordingHash"], ctx);   // 0.61.0: a digest names its algorithm
  if (writtenFor(h.schemaVersion, SINCE_0_50)) {   // 0.50.0: a digital asset's holding is one of this household's
    const holdingIds = new Set(h.holdings.map((x) => x.id));
    h.assets.forEach((a, i) => { const ref = (a as { kind: string; holdingRef?: string }).holdingRef;
      if (a.kind === "digital_asset" && ref && !holdingIds.has(ref)) ctx.addIssue({ code: "custom", path: ["assets", i, "holdingRef"], message: `no holding ${ref} in this household` }); });
  }
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const ids = (xs: { id: string }[] | undefined) => new Set((xs ?? []).map((x) => x.id));
  const people = ids(h.people), assets = ids(h.assets), accounts = ids(h.accounts), businesses = ids(h.businesses);
  const need = (set: Set<string>, id: string | undefined, path: (string | number)[], what: string) => { if (id && !set.has(id)) issue(path, `no ${what} ${id} in this household`); };
  // 0.111.0: these fields are new, so their rules hold whatever version a household states
  h.accounts.forEach((a, i) => {
    if (!a.institutionId && !a.institutionName) issue(["accounts", i, "institutionId"], "an account names its institution, by record id or by name");
    if (a.accountNumber && a.accountNumberLast4 && !a.accountNumber.endsWith(a.accountNumberLast4)) issue(["accounts", i, "accountNumberLast4"], "the last four digits match the account number");
  });
  h.people.forEach((p, i) => {
    const m = p.militaryService;
    if (m && !m.served && m.statuses?.length) issue(["people", i, "militaryService", "statuses"], "statuses go with served: true");
    if (m?.served && !m.statuses?.length) issue(["people", i, "militaryService", "statuses"], "a person who served says how");
    if (m?.activeDutyEndsOn && !m.statuses?.includes("active_duty")) issue(["people", i, "militaryService", "activeDutyEndsOn"], "an end of service goes with active_duty");
    const rs = p.residences ?? [];
    for (const kind of ["current", "mailing"] as const) if (rs.filter((r) => r.kind === kind).length > 1) issue(["people", i, "residences"], `at most one ${kind} address`);
    rs.forEach((r, j) => {
      if (r.kind === "mailing" && (r.housing || r.monthlyHousingCents !== undefined)) issue(["people", i, "residences", j, "housing"], "a mailing address has no housing");
      if (r.monthlyHousingCents !== undefined && r.housing !== "rent" && r.housing !== "own") issue(["people", i, "residences", j, "monthlyHousingCents"], "a housing payment goes with housing: rent or own");
      if (r.kind === "current" && r.to) issue(["people", i, "residences", j, "to"], "a current address has no end date");
      if (r.from && r.to && r.to < r.from) issue(["people", i, "residences", j, "to"], "a residence ends after it starts");
    });
  });
  const jobs = new Map((h.employment ?? []).map((e) => [e.id, e]));
  (h.employment ?? []).forEach((e, i) => {
    need(people, e.personId, ["employment", i, "personId"], "person");
    need(businesses, e.businessId, ["employment", i, "businessId"], "business");
    if (e.current && e.endDate) issue(["employment", i, "endDate"], "a current job has no end date");
    if (e.startDate && e.endDate && e.endDate < e.startDate) issue(["employment", i, "endDate"], "a job ends after it starts");
    if (e.businessId && !e.selfEmployed) issue(["employment", i, "selfEmployed"], "a job at the person's own business says their share");
    const se = e.selfEmployed;
    if (se?.ownershipPct !== undefined && (se.ownershipPct >= 25) !== (se.ownershipShare === "25_pct_or_more")) issue(["employment", i, "selfEmployed", "ownershipShare"], "the share agrees with ownershipPct");
    if (e.current && e.monthsAtEmployer !== undefined && e.startDate) issue(["employment", i, "monthsAtEmployer"], "months at the employer, or a start date, not both");
  });
  h.income.forEach((x, i) => {
    if (!x.employmentId) return;
    const job = jobs.get(x.employmentId);
    if (!job) issue(["income", i, "employmentId"], `no employment ${x.employmentId} in this household`);
    else if (job.personId !== x.personId) issue(["income", i, "employmentId"], "income from a job is the job holder's");
  });
  (h.obligations ?? []).forEach((o, i) => need(people, o.personId, ["obligations", i, "personId"], "person"));
  h.assets.forEach((a, i) => {
    const holders = (a as { holderIds?: string[] }).holderIds;
    (holders ?? []).forEach((p) => need(people, p, ["assets", i, "holderIds"], "person"));
    if (a.kind === "property" && !a.address && !a.postalAddress) issue(["assets", i, "address"], "a property has an address, as text or in parts");
    if (a.kind === "property" && a.netMonthlyRentalIncomeCents !== undefined && a.intendedOccupancy === "primary") issue(["assets", i, "netMonthlyRentalIncomeCents"], "rental income is for a property that isn't the person's home");
  });
  h.people.forEach((p, i) => {
    const cids = p.contacts.map((c) => c.id);
    if (new Set(cids).size !== cids.length) issue(["people", i, "contacts"], "each contact has its own id");
    for (const kind of ["email", "phone"] as const) if (p.contacts.filter((c) => c.kind === kind && c.preferred).length > 1) issue(["people", i, "contacts"], `at most one preferred ${kind}`);
  });
  // one pass over every id (a household can hold tens of thousands of transactions), each repeat reported where it is
  const seenIds = new Map<string, string>();
  for (const [list, items] of [["people", h.people], ["assets", h.assets], ["accounts", h.accounts], ["holdings", h.holdings], ["transactions", h.transactions], ["businesses", h.businesses ?? []],
    ["income", h.income.filter((x) => x.id)], ["employment", h.employment ?? []], ["obligations", h.obligations ?? []]] as const)
    (items as { id: string }[]).forEach((x, i) => {
      const first = seenIds.get(x.id);
      if (first) issue([list, i, "id"], `the id ${x.id} is already used at ${first}`);
      else seenIds.set(x.id, `${list}[${i}]`);
    });
  h.accounts.forEach((a, i) => {
    a.holderIds.forEach((p) => need(people, p, ["accounts", i, "holderIds"], "person"));
    (a.securesAssetIds ?? []).forEach((x) => need(assets, x, ["accounts", i, "securesAssetIds"], "asset"));
    (a.coversAssetIds ?? []).forEach((x) => need(assets, x, ["accounts", i, "coversAssetIds"], "asset"));
  });
  h.income.forEach((x, i) => { need(people, x.personId, ["income", i, "personId"], "person"); need(businesses, x.businessId, ["income", i, "businessId"], "business"); });
  h.holdings.forEach((x, i) => need(accounts, x.accountId, ["holdings", i, "accountId"], "account"));
  h.transactions.forEach((x, i) => need(accounts, x.accountId, ["transactions", i, "accountId"], "account"));
  h.assets.forEach((a, i) => {
    if (a.kind === "account") need(accounts, a.accountId, ["assets", i, "accountId"], "account");
    if (a.kind === "business_interest") need(businesses, a.businessId, ["assets", i, "businessId"], "business");
  });
  (h.businesses ?? []).forEach((b, i) => {
    b.owners.forEach((o) => need(people, o.personId, ["businesses", i, "owners"], "person"));
    b.assetIds.forEach((x) => need(assets, x, ["businesses", i, "assetIds"], "asset"));
  });
});
export type Household = z.infer<typeof Household>;

// ---------------------------------------------------------------- scenario (anonymous)

/** Plain values plus how each was obtained; no identity. Its fields feed the field dictionary (fields.ts). */
export const Scenario = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  country: Country.default("US"),
  currency: Currency.default("USD"),
  locale: LanguageTag.optional(),                 // the shopper's preferred language, e.g. es-US
  asOf: IsoDate,
  family: z.enum(["financing", "insurance", "deposit", "annuity", "equity_share"]),
  vertical: z.string().optional(),
  purpose: z.string().optional(),
  // strict, like the scenario itself: identity (a street address, a name) can't ride along in a nested object
  geo: z.strictObject({ state: UsState, county: CountyFips.optional(), zip: Zip5.optional(),
    tract: TractGeoid.optional(),                          // census tract, for tract-level area median income
    countySubdivision: z.string().regex(/^\d{5}$/).optional(),            // a New England town, for HUD income limits there
    cbsa: z.string().regex(/^\d{5}$/).optional(),                         // 0.101.0: the metro or micro area, for products offered by CBSA
    /**
     * 0.103.0: the city, when the shopper named one ("buying in Naperville"), so a provider knows the market. Rules and
     * limits never read it: they key on state, county, zip, CBSA and tract. In a small town, naming it says more about
     * the person than the county does; leave it out there (PROTOCOL section 18).
     */
    city: CityName.optional() }),
  amountCents: Cents.optional(),
  termMonths: z.number().int().optional(),
  /**
   * The credit score: an exact score, or, when the shopper reports it, a band (`range`, e.g. [740, 759]) or that they
   * don't know (`unknown`). Screening decides from a band when the whole band is on one side of a rule, and asks
   * otherwise. A band is never turned into a single number. A score or band is on its model's scale: 0 to 300 for a
   * FICO SBSS score (model fico_sbss), the consumer scale otherwise (CREDIT_SCORE_SCALES).
   */
  creditScore: z.union([
    z.strictObject({ score: z.number().int(), pull: z.enum(["self_reported", "soft", "hard", "bi_merge", "tri_merge"]), model: CreditModel.optional() }),
    z.strictObject({ range: z.tuple([z.number().int().min(300), z.number().int().max(900)]), pull: z.literal("self_reported"), model: CreditModel.exclude(["fico_sbss"]).optional() })
      .refine((c) => c.range[0] <= c.range[1], { message: "a band runs low to high" }),
    z.strictObject({ range: z.tuple([z.number().int().min(0).max(300), z.number().int().min(0).max(300)]), pull: z.literal("self_reported"), model: z.literal("fico_sbss") })
      .refine((c) => c.range[0] <= c.range[1], { message: "a band runs low to high" }),
    z.strictObject({ unknown: z.literal(true), pull: z.literal("self_reported") }),
    /** Confirmed: the borrower has no credit score. Not the same as not knowing it (unknown). */
    z.strictObject({ none: z.literal(true) }),
  ]).optional(),
  dti: z.number().optional(),
  annualIncomeCents: Cents.optional(),             // qualifying income, for income limits
  householdSize: z.number().int().min(1).optional(),  // people in the household, for income limits by household size
  residualIncomeCents: Cents.optional(),               // monthly residual income, for VA's guideline
  /** Insurance: the coverages wanted, by kind (dwelling, liability, collision...), with a limit and deductible in cents. */
  coverages: z.array(z.strictObject({ kind: z.string(), limitCents: Cents.optional(), deductibleCents: Cents.optional() })).optional(),
  /**
   * Insurance: the most the shopper will pay as a deductible for a peril, in cents, one per peril. A policy's
   * percentage deductible is converted against the dwelling limit wanted (coverages, kind dwelling) to compare.
   */
  maxDeductibles: z.array(z.strictObject({ peril: Peril, maxCents: Cents.nonnegative() }))
    .refine((ds) => new Set(ds.map((d) => d.peril)).size === ds.length, { message: "one maximum per peril" }).optional(),
  incomeDocType: z.string().optional(),
  incomeDocMonths: z.number().int().optional(),
  residency: Residency.optional(),
  occupancy: Occupancy.optional(),
  rateType: z.enum(["fixed", "arm", "variable"]).optional(),
  interestOnly: z.boolean().optional(),                // wants an interest-only period
  cashOutCents: Cents.optional(),                      // cash to the borrower from a refinance, as cash-out limits count it
  ownFundsPct: z.number().min(0).optional(),           // borrower's own funds, percent of the price
  sellerConcessionPct: z.number().min(0).optional(),   // interested-party contributions, percent of the price
  seasoningMonths: z.number().int().min(0).optional(), // since the last mortgage transaction on the subject property
  monthsOnTitle: z.number().int().min(0).optional(),
  monthsSinceListedForSale: z.number().int().min(0).optional(),   // 1200 if never listed
  dscr: z.number().min(0).optional(),                  // rent over housing payment, for investment properties
  rentalType: z.enum(["long_term_lease", "unleased", "short_term"]).optional(),
  borrowerCount: z.number().int().min(1).optional(),
  grossResidualIncomeCents: z.number().int().optional(),   // gross income less total debt, monthly
  underwritingMethod: z.enum(["automated", "manual"]).optional(),
  identityOfInterest: z.boolean().optional(),          // a purchase between related parties, or landlord and tenant
  usdaEligibleArea: z.boolean().optional(),            // in a USDA-eligible rural area, from USDA's map
  usdaIncomeEligible: z.boolean().optional(),          // household income within USDA's limit, from USDA's site
  /**
   * Credit history a guideline tests, as a credit report summary: each late housing payment (how late, how many months
   * ago, mortgage or rent), and each major credit event with the months since the date guidelines measure from
   * (discharge or dismissal for a bankruptcy, completion for a foreclosure, short sale, or deed-in-lieu). An empty list
   * says there are none.
   */
  creditHistory: z.strictObject({
    housingLates: z.array(z.strictObject({ daysLate: z.union([z.literal(30), z.literal(60), z.literal(90), z.literal(120)]), monthsAgo: z.number().int().min(0), type: z.enum(["mortgage", "rent"]) })).optional(),
    events: z.array(z.strictObject({ type: z.enum(CREDIT_EVENTS), monthsAgo: z.number().int().min(0) })).optional(),
  }).optional(),
  occupiedMonths: z.number().int().min(0).optional(),  // months the borrower has lived in the subject property
  /** The first lien a refinance pays off or a second sits behind. 0.101.0: its rate, payment and remaining term, for a refinance's benefit. */
  firstLien: z.strictObject({ type: z.string(), balanceCents: Cents, rate: z.number().min(0).max(100).optional(),
    monthlyPaymentCents: Cents.nonnegative().optional(), remainingTermMonths: z.number().int().min(0).max(600).optional() }).optional(),
  /** 0.101.0: the lock period wanted, in days. */
  lockDays: z.number().int().positive().max(400).optional(),
  /** 0.101.0: monthly housing costs besides principal and interest, in cents, for a payment and DTI. */
  housingCosts: z.strictObject({ propertyTaxCents: Cents.nonnegative().optional(), homeownersInsuranceCents: Cents.nonnegative().optional(),
    floodInsuranceCents: Cents.nonnegative().optional(), hoaCents: Cents.nonnegative().optional() }).optional(),
  /**
   * 0.101.0: registered attribute values, without saying whose (roof_age_years, flood_zone). Like the rest of the
   * scenario, only those the product's rules and questionnaire name; rules read them as attr:<id>.
   */
  attributes: z.array(z.strictObject({ attributeId: z.string().regex(/^[a-z0-9_]+(:[a-z0-9_]+)?$/), value: z.union([z.number(), z.boolean(), z.string().max(64)]) })).max(50).optional(),
  /** 0.101.0: a property insurance quote's policy: the form and how the dwelling is valued, and when it starts. */
  insurance: z.strictObject({ form: z.enum(["HO-2", "HO-3", "HO-5", "HO-8", "HO-6", "HO-4", "DP-1", "DP-2", "DP-3"]).optional(),
    valuation: DwellingValuation.optional(), effectiveDate: IsoDate.optional() }).optional(),
  /**
   * 0.90.0: for a new first lien, the financing that will sit behind it, in cents: a down payment assistance second, a
   * piggyback second closing with it, a line its holder resubordinates (at its balance). Absent: none.
   */
  subordinateFinancingCents: Cents.optional(),
  collateral: z.array(AssetDescription).optional(),
  business: z.strictObject({ naics: z.string(), ageMonths: z.number().int(), annualRevenueCents: Cents, netOperatingIncomeCents: Cents.optional(),
    // SBA size: employees, the caller's lookup in SBA's table for the NAICS code, and the alternative test's figures
    employees: z.number().int().min(0).optional(), meetsSizeStandard: z.boolean().optional(),
    tangibleNetWorthCents: z.number().int().optional(), avgNetIncomeCents: z.number().int().optional(),
    // SBA real estate: the share the business occupies, new construction or an existing building, the kind of property
    occupancyPct: z.number().min(0).max(100).optional(), newConstruction: z.boolean().optional(),
    propertyType: z.enum(COMMERCIAL_PROPERTY_TYPES).optional(), specialPurposeProperty: z.boolean().optional(),
    // 0.101.0: a franchise, jobs created or retained, the 504 public policy goal, what the loan is for, and the equity put in
    franchise: z.boolean().optional(), jobsCreatedOrRetained: z.number().int().min(0).optional(), sba504Goal: z.enum(SBA_504_GOALS).optional(),
    useOfProceeds: z.array(z.enum(["purchase_real_estate", "construction", "equipment", "working_capital", "inventory", "business_acquisition",
      "partner_buyout", "debt_refinance", "debt_refinance_with_expansion", "startup_costs", "other"])).min(1).optional(),
    equityInjectionCents: Cents.nonnegative().optional() }).optional(),
  /** What qualifies the shopper for some products, without saying who they are. */
  borrower: z.strictObject({
    firstTimeBuyer: z.boolean().optional(), veteran: z.boolean().optional(),
    profession: Profession.optional(), careerStage: CareerStage.optional(),
    youngestAge: z.number().int().optional(),           // the youngest borrower's age (reverse mortgages)
    financedProperties: z.number().int().optional(),
    nonOccupant: z.boolean().optional(),                // one or more borrowers won't live in the property
    nonOccupantFamily: z.boolean().optional(),          // and they're family of the occupying borrowers
    vaEntitlementUsedCents: Cents.optional(),           // VA entitlement in use and not restored (0: full entitlement)
    vaFirstUse: z.boolean().optional(),                 // first use of the VA benefit, for the funding fee (0.100.0)
    vaFundingFeeExempt: z.boolean().optional(),         // exempt from the VA funding fee (0.100.0)
    vaResidualReduction: z.boolean().optional(),        // VA's 5% residual reduction applies (active duty or retired)
    firstTimeInvestor: z.boolean().optional(),          // no investment property owned in the last two years
    selfEmployed: z.boolean().optional(),               // a borrower is self-employed (0.100.0)
    businessOwnershipPct: z.number().min(0).max(100).optional(),
  }).optional(),
  /** For student loans. */
  student: z.strictObject({
    degreeLevel: z.enum(["undergrad", "graduate", "mba", "law", "medical", "dental", "health_professions", "certificate"]).optional(),
    enrollment: z.enum(["full_time", "half_time_plus", "less_than_half_time", "not_enrolled"]).optional(),
    borrowerType: z.enum(["student", "parent"]).optional(),
  }).optional(),
  householdRef: z.string().optional(),            // set only when the shopper chose to price from their household
  subjectAssetId: RecordId.optional(),            // with householdRef: which household asset is being financed or insured
}).strict()                                        // no extra fields: identity can't slip in
  .superRefine((s, ctx) => {
    // 0.50.0: an exact score is on a scoring model's scale (industry FICO scores run 250 to 900); earlier records keep their rules
    const sc = s.creditScore as { score?: number; model?: string } | undefined;
    // a FICO SBSS score is on its own 0 to 300 scale, whatever version the record was written for (the model is new)
    if (sc?.model === "fico_sbss" && typeof sc.score === "number") {
      const { min, max } = creditScoreScale("fico_sbss");
      if (!(sc.score >= min && sc.score <= max)) ctx.addIssue({ code: "custom", path: ["creditScore", "score"], message: `a FICO SBSS score is from ${min} to ${max}` });
    } else if (writtenFor(s.schemaVersion, SINCE_0_50) && typeof sc?.score === "number" && !(sc.score >= 250 && sc.score <= 900)) ctx.addIssue({ code: "custom", path: ["creditScore", "score"], message: "a credit score is from 250 to 900" });
    const subjects = (s.collateral ?? []).filter((c) => (c.role ?? "subject") === "subject").map((c) => c.kind);
    const dup = subjects.filter((k, i) => subjects.indexOf(k) !== i);
    if (dup.length) ctx.addIssue({ code: "custom", path: ["collateral"], message: `more than one subject ${dup[0]}: mark the others additional or existing` });
    if (s.subjectAssetId && !s.householdRef) ctx.addIssue({ code: "custom", path: ["subjectAssetId"], message: "subjectAssetId points into a household: set householdRef" });
    // A scenario is anonymous, so its open strings are codes or short labels, not free text that could carry a name, an
    // address or an account number. 0.51.0 added the codes for records written for it; from 0.91.0 they hold whatever
    // version a scenario says or doesn't say, since a scenario was never allowed to carry identity, and the rest are new.
    const add = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
    const echo = (v: string) => `"${v.slice(0, 40)}"`;
    for (const p of ["vertical", "purpose", "incomeDocType", "firstLien.type", "coverages[].kind"]) for (const { at, v } of valuesAt(s, p))
      if (typeof v === "string" && !/^[a-z][a-z0-9_]{0,63}$/.test(v)) add(at, `a code in snake_case (such as "purchase"), not free text: ${echo(v)}`);
    // codes that may start with a digit (2_unit, 401k)
    for (const p of ["collateral[].propertyType", "collateral[].wrapper", "collateral[].types[]"]) for (const { at, v } of valuesAt(s, p))
      if (typeof v === "string" && !/^[a-z0-9][a-z0-9_]{0,63}$/.test(v)) add(at, `a code in snake_case (such as "sfr"), not free text: ${echo(v)}`);
    // a make or model is a short label: letters, digits, spaces and a little punctuation, with no long digit run
    for (const p of ["collateral[].make", "collateral[].model"]) for (const { at, v } of valuesAt(s, p))
      if (typeof v === "string" && (!/^[A-Za-z0-9][A-Za-z0-9 .&'+\/-]{0,47}$/.test(v) || /\d{5,}/.test(v))) add(at, `a make or model is a short label (such as "Sedan"), not free text: ${echo(v)}`);
    // 0.101.1: an attribute value is a number, a yes or no, or a short code or label (a flood zone, a date): one value per
    // attribute, and no email address, link, long digit run (a phone, a Social Security or an account number) or hidden character
    const attrIds = (s.attributes ?? []).map((a) => a.attributeId);
    (s.attributes ?? []).forEach((a, i) => {
      if (attrIds.indexOf(a.attributeId) !== i) add(["attributes", i, "attributeId"], `attribute ${a.attributeId} is given more than once`);
      if (typeof a.value === "string" && (UNSAFE_TEXT.test(a.value) || /@|:\/\/|\d{7,}|(?:\d[-_. ]?){9,}/.test(a.value)))
        add(["attributes", i, "value"], "an attribute value is a short code or label, not an email address, link, long number or hidden character");
    });
    if (s.business && !/^\d{2,6}$/.test(s.business.naics)) add(["business", "naics"], "a NAICS code is 2 to 6 digits");
    if (s.id.length > 128 || idCarriesData(s.id)) add(["id"], "a scenario id is opaque and at most 128 characters: no dates, long digit runs or email addresses");
    referenceShapeIssues(s, ["householdRef"], add);
  });
export type Scenario = z.infer<typeof Scenario>;

// ---------------------------------------------------------------- application (consented)

export const ApplicationStatus = z.enum([
  "draft", "consented", "delivered", "acknowledged", "in_review", "quoted",
  "processing", "submitted_to_underwriting", "suspended", "resubmitted",   // underwriting milestones
  "approved", "conditionally_approved", "counteroffered", "denied", "withdrawn", "expired",
  "clear_to_close", "closing_scheduled", "closed", "funded",
  "opened", "pending_review",                     // account openings
]);

/** Opening a deposit account: who, how they qualify (credit unions), and how it's funded. Identity travels under consent. */
export const AccountOpening = z.object({
  productId: RecordId,                            // a DepositProduct
  applicants: z.array(z.object({ personId: RecordId, role: z.enum(["primary", "joint"]) })).min(1),
  membership: z.object({ qualifiesBy: z.enum(["geography", "employer", "association", "family", "other"]), detail: z.string() }).optional(),
  funding: z.object({
    method: z.enum(["ach_from_external", "internal_transfer", "card", "check", "none_yet"]),
    amountCents: Cents.nonnegative(),
    fromAccountId: RecordId.optional(),
  }),
  bonusKey: z.string().optional(),                // enrolls in the product's keyed bonus
}).refine((o) => o.applicants.filter((a) => a.role === "primary").length === 1, { message: "exactly one primary applicant" });

export const Application = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  kind: z.enum(["loan", "account_opening", "insurance"]).default("loan"),   // insurance: 0.103.0, applying for a policy a carrier quoted
  accountOpening: AccountOpening.optional(),
  attribution: Attribution.optional(),
  householdRef: z.string(),
  /**
   * Who is applying for a loan. Each applicant's data goes to the provider only under that applicant's own signed
   * consent, and with more than one, each consent states the person's intent to apply jointly with the others
   * (Regulation B, 12 CFR 1002.7(d)(1), comment 7(d)(1)-3: the intent is shown at application, not by signing the note).
   */
  applicants: z.array(z.object({ personId: RecordId, role: z.enum(["primary", "coborrower", "cosigner", "guarantor"]) })).min(1).optional(),
  scenarioRef: z.string(),
  providerId: z.string(),
  consent: z.object({
    fields: z.array(z.string()).min(1),
    grantedAt: IsoDateTime,
    ssn: z.boolean(),
    dateOfBirth: z.boolean().optional(),         // 0.103.0: shared only when the consent said so, as the SSN
    governmentMonitoring: z.boolean().optional(),
    expiresAt: IsoDateTime.optional(),
    mandateId: z.string().optional(),            // the signed data-sharing consent it came from
    mandateIds: z.array(z.string()).optional(),  // with several applicants, each one's own consent
    revokedAt: IsoDateTime.optional(),           // the person withdrew consent; no further data may be shared or used
    /** What the provider must delete after revocation, and what it keeps because the law requires it. */
    deletion: z.object({
      requestedAt: IsoDateTime,
      dueBy: IsoDateTime,
      confirmedAt: IsoDateTime.optional(),
      retained: z.array(z.object({
        category: z.string(),                    // e.g. "application record", "adverse action notice"
        basis: z.enum(["legal_retention", "legal_hold", "regulatory_reporting"]),
        until: IsoDate.optional(),
      })).default([]),
    }).optional(),
    transactions: z.object({                     // raw transactions shared; otherwise only derived facts
      months: z.number().int().min(1).max(24),
      accountIds: z.array(z.string()).optional(),
    }).optional(),
  }).optional(),                                 // required once past draft
  /**
   * Signed property facts from data services (0.78.0), each a `property-facts` record kept exactly as received, so its
   * signature can still be checked (propertyFactsIssues). Only on an application, under consent: never in a scenario.
   */
  propertyFacts: z.array(z.record(z.string(), z.unknown())).optional(),
  governmentMonitoring: z.object({
    collected: z.boolean(),
    /** 0.111.0: each applicant's answers (URLA 8), for a dwelling-secured loan only, under that person's consent. */
    applicants: z.array(GovernmentMonitoringAnswers).min(1).optional(),
  }).optional(),   // HMDA data: export only, never a quote field
  /** 0.111.0: each applicant's taxpayer id and date of birth, each only when their consent says so. Never in a scenario or household. */
  identities: z.array(ApplicantIdentity).min(1).optional(),
  /** 0.111.0: a dwelling-secured loan's own data (the rest of the URLA): marital status, dependents, declarations, the subject property, gifts. */
  mortgage: MortgageApplication.optional(),
  export: z.object({ format: z.enum(["mismo_3_4", "mismo_3_6", "openids", "pdf", "package"]), documentRef: z.string() }).optional(),   // package: 0.103.0, an archive of the application and its documents; required once delivered; MISMO converters are implementers' own (MISMO's license)
  deliveredAt: IsoDateTime.optional(),
  status: ApplicationStatus,
  conditions: z.array(InfoRequest).default([]),   // underwriting conditions: requests at prior_to_approval, _docs, _funding
  events: z.array(z.object({ status: ApplicationStatus, at: IsoDateTime, by: z.enum(["shopper", "publisher", "provider"]) })).min(1),
  /** The provider's decision. Denials carry specific reasons and the adverse action notice. */
  outcome: z.object({
    decision: z.enum(["approved", "conditionally_approved", "counteroffered", "denied", "opened", "pending_review"]),
    accountId: RecordId.optional(),               // the account, when opened
    usedConsumerReport: z.boolean().optional(),   // e.g. a deposit-account screening report; a denial then needs an adverse action notice
    reasons: z.array(z.object({ code: z.string(), text: z.string() })).default([]),
    adverseActionNoticeId: z.string().optional(),   // Document id
    counterofferQuoteId: z.string().optional(),
    decidedAt: IsoDateTime,
  }).optional(),
}).superRefine((a, ctx) => {
  // 0.50.0: reference fields hold record ids (records written for an earlier version keep its rules)
  if (writtenFor(a.schemaVersion, SINCE_0_50)) referenceShapeIssues(a, ["providerId", "householdRef", "scenarioRef", "consent.mandateId", "outcome.adverseActionNoticeId"], (path, message) => ctx.addIssue({ code: "custom", path, message }));
  if (writtenFor(a.schemaVersion, SINCE_0_50)) {   // 0.50.0: consent dates in order; the status is the latest event in time, not the last listed
    // 0.59.0: strictly after (an earlier record keeps the 0.50.0 rule, which let the two be equal)
    if (a.consent && !ordered(a.consent.grantedAt, a.consent.expiresAt, writtenFor(a.schemaVersion, SINCE_0_59))) ctx.addIssue({ code: "custom", path: ["consent", "expiresAt"], message: "a consent expires after it's given" });
    const latest = [...a.events].sort((x, y) => Date.parse(x.at) - Date.parse(y.at)).at(-1);
    if (latest && latest.status !== a.status) ctx.addIssue({ code: "custom", path: ["status"], message: "status equals the latest event, by time" });
  }
  if (writtenFor(a.schemaVersion, SINCE_0_50)) {   // 0.50.0: conditions keyed uniquely; each person on an account opening once
    const keys = a.conditions.map((c) => c.key);
    for (const k of new Set(keys.filter((x, i) => keys.indexOf(x) !== i))) ctx.addIssue({ code: "custom", path: ["conditions"], message: `two conditions with the key ${k}` });
    const people = (a.accountOpening?.applicants ?? []).map((x) => x.personId);
    for (const p of new Set(people.filter((x, i) => people.indexOf(x) !== i))) ctx.addIssue({ code: "custom", path: ["accountOpening", "applicants"], message: `${p} is listed twice` });
  }
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (a.applicants) {
    if (a.applicants.filter((x) => x.role === "primary").length !== 1) issue(["applicants"], "exactly one primary applicant");
    if (new Set(a.applicants.map((x) => x.personId)).size !== a.applicants.length) issue(["applicants"], "each person applies once");
  }
  if (a.events.length && a.events[a.events.length - 1].status !== a.status) issue(["status"], "status equals the latest event");   // an empty list is already refused by its .min(1)
  if (a.status !== "draft" && a.status !== "withdrawn" && !a.consent) issue(["consent"], "applications past draft carry consent");
  if (a.deliveredAt && !a.export) issue(["export"], "delivered applications record their export");
  if (["delivered", "acknowledged", "in_review", "processing", "submitted_to_underwriting", "suspended", "resubmitted", "quoted", "approved", "conditionally_approved",
    "counteroffered", "denied", "clear_to_close", "closing_scheduled", "closed", "funded"].includes(a.status) && !a.deliveredAt)
    issue(["deliveredAt"], "applications past delivery record when they were delivered");
  if (a.kind === "account_opening" && !a.accountOpening) issue(["accountOpening"], "account openings say which product, who, and how it's funded");
  if (a.kind !== "account_opening" && a.accountOpening) issue(["accountOpening"], "only account openings carry accountOpening");
  if (a.outcome?.decision === "opened" && !a.outcome.accountId) issue(["outcome", "accountId"], "an opened account names the new account");
  if (a.kind === "account_opening" && a.outcome && ["approved", "conditionally_approved", "counteroffered"].includes(a.outcome.decision))
    issue(["outcome", "decision"], "account openings are opened, pending review, or denied");
  if (a.kind !== "account_opening" && a.outcome && ["opened", "pending_review"].includes(a.outcome.decision)) issue(["outcome", "decision"], "opened and pending_review are for account openings");
  if (a.outcome?.decision === "denied") {
    if (!a.outcome.reasons.length) issue(["outcome", "reasons"], "denials state specific reasons");
    // a credit denial always has an adverse action notice (12 CFR 1002.9); an account-opening denial needs one when it
    // relied on a consumer report, such as a deposit-account screening report (PROTOCOL.md, account opening)
    const needsNotice = a.kind !== "account_opening" || a.outcome.usedConsumerReport !== false;
    if (needsNotice && !a.outcome.adverseActionNoticeId) issue(["outcome", "adverseActionNoticeId"], "denials reference the adverse action notice");
  }
  // 0.111.0: the URLA blocks are new, so their rules hold whatever version an application states
  const applying = a.applicants ? new Set(a.applicants.map((x) => x.personId)) : undefined;
  const isApplicant = (path: (string | number)[], personId: string) => { if (applying && !applying.has(personId)) ctx.addIssue({ code: "custom", path, message: `${personId} isn't one of this application's applicants` }); };
  const once = (path: string[], xs: { personId: string }[]) => { const ids = xs.map((x) => x.personId);
    for (const p of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) issue(path, `${p} is listed twice`); };
  if (a.mortgage) {
    if (a.kind !== "loan") issue(["mortgage"], "only a loan application carries a mortgage block");
    a.mortgage.borrowers.forEach((b, i) => isApplicant(["mortgage", "borrowers", i, "personId"], b.personId));
  }
  if (a.identities) {
    once(["identities"], a.identities);
    a.identities.forEach((x, i) => {
      isApplicant(["identities", i, "personId"], x.personId);
      if (x.taxpayerId && a.consent?.ssn !== true) ctx.addIssue({ code: "custom", path: ["identities", i, "taxpayerId"], message: "a taxpayer id goes only under a consent with ssn: true" });
      if (x.dateOfBirth && a.consent?.dateOfBirth !== true) ctx.addIssue({ code: "custom", path: ["identities", i, "dateOfBirth"], message: "a date of birth goes only under a consent with dateOfBirth: true" });
    });
  }
  const gm = a.governmentMonitoring?.applicants;
  if (gm) {
    if (!a.governmentMonitoring!.collected) issue(["governmentMonitoring", "collected"], "answers go with collected: true");
    if (!a.mortgage) issue(["governmentMonitoring", "applicants"], "government monitoring answers are for a dwelling-secured loan, with a mortgage block");
    if (a.consent?.governmentMonitoring !== true) issue(["governmentMonitoring", "applicants"], "government monitoring answers go only under a consent with governmentMonitoring: true");
    once(["governmentMonitoring", "applicants"], gm);
    gm.forEach((x, i) => isApplicant(["governmentMonitoring", "applicants", i, "personId"], x.personId));
  }
  if (a.outcome?.decision === "counteroffered" && !a.outcome.counterofferQuoteId) issue(["outcome", "counterofferQuoteId"], "counteroffers reference the offered quote");
  // after an approval, the loan goes on to the closing milestones (PROTOCOL.md, statuses); otherwise the status is the decision
  const afterApproval = ["approved", "conditionally_approved"].includes(a.outcome?.decision ?? "") && ["approved", "clear_to_close", "closing_scheduled", "funded"].includes(a.status);
  if (a.outcome && a.outcome.decision !== a.status && !afterApproval && !["closed", "withdrawn", "expired"].includes(a.status))
    issue(["status"], "status reflects the decision");
});
export type Application = z.infer<typeof Application>;

// ---------------------------------------------------------------- condo projects (shared by every unit)

export const CondoProject = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  name: z.string(),
  address: z.string(),
  unitCount: z.number().int().positive(),
  phasesComplete: z.boolean(),
  facts: z.object({
    reserveBudgetPct: fact(z.number()),
    ownerOccupiedPct: fact(z.number()),
    singleEntityPct: fact(z.number()),
    commercialPct: fact(z.number()),
    hoaDelinquent60Pct: fact(z.number()),
    litigation: fact(z.array(z.object({
      type: z.enum(CONDO_LITIGATION_TYPES),
      insuredAmountCents: Cents.optional(),
    }))),
    specialAssessments: fact(z.array(z.object({ purpose: z.string(), amountCents: Cents, dueBy: IsoDate }))),
    criticalRepairs: fact(z.array(z.object({ description: z.string(), safetyRelated: z.boolean(), scheduledBy: IsoDate.optional() }))),
    insurance: fact(z.object({ master: z.boolean(), fidelity: z.boolean(), flood: z.boolean().optional(), deficient: z.boolean() })),
    condotel: fact(z.object({ rentalPool: z.boolean(), hotelServices: z.boolean(), minUnitSqft: z.number().optional(), fullKitchens: z.boolean() })).optional(),
  }),
  warrantable: z.boolean(),
  nonWarrantableReasons: z.array(NonWarrantableReason),
  reasonsMethodVersion: z.string(),
}).superRefine((c, ctx) => {
  if (!writtenFor(c.schemaVersion, SINCE_0_50)) return;   // 0.50.0 (records written for an earlier version keep its rules)
  if (c.warrantable && c.nonWarrantableReasons.length) ctx.addIssue({ code: "custom", path: ["nonWarrantableReasons"], message: "a warrantable project has no non-warrantable reasons" });
  if (!c.warrantable && !c.nonWarrantableReasons.length) ctx.addIssue({ code: "custom", path: ["nonWarrantableReasons"], message: "a non-warrantable project says why" });
  numberIssues(c, ["facts.reserveBudgetPct.value", "facts.ownerOccupiedPct.value", "facts.singleEntityPct.value", "facts.commercialPct.value", "facts.hoaDelinquent60Pct.value"],
    (n) => n >= 0 && n <= 100, "a percentage is from 0 to 100", (path, message) => ctx.addIssue({ code: "custom", path, message }));
});
export type CondoProject = z.infer<typeof CondoProject>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type Valuation = z.infer<typeof Valuation>;
export type Account = z.infer<typeof Account>;
export type Asset = z.infer<typeof Asset>;
export type AssetDescription = z.infer<typeof AssetDescription>;
export type Income = z.infer<typeof Income>;
export type FinancialStatement = z.infer<typeof FinancialStatement>;
export type Business = z.infer<typeof Business>;
export type HoldingInput = z.input<typeof Holding>;
export type TransactionInput = z.input<typeof Transaction>;
export type Phone = z.infer<typeof Phone>;
export type ContactPoint = z.infer<typeof ContactPoint>;
export type Person = z.infer<typeof Person>;
export type HouseholdInput = z.input<typeof Household>;
export type ScenarioInput = z.input<typeof Scenario>;
export type ApplicationStatus = z.infer<typeof ApplicationStatus>;
export type AccountOpening = z.infer<typeof AccountOpening>;
export type ApplicationInput = z.input<typeof Application>;
export type CondoProjectInput = z.input<typeof CondoProject>;
export type Employment = z.infer<typeof Employment>;
export type Obligation = z.infer<typeof Obligation>;
