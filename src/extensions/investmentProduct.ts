/** InvestmentProduct: accounts a provider offers for holding instruments. Experimental extension. */
import { z } from "zod";
import {
  Range, Cents, CentsRange, Months, IsoDate, GeoEligibility, Residency, RecordMeta, Fee, Disclosure,
  EligibilityRule, PricingRef, TaxTreatment, Questionnaire, LocaleFields, Country, Currency, RecordId, SchemaVersion } from "../core/primitives";
import { BorrowerQualifiers } from "../core/financingProduct";


// ---------------------------------------------------------------- investment products (accounts offered)

export const InvestmentProduct = z.object({
  id: RecordId, schemaVersion: SchemaVersion, institutionId: z.string(), programName: z.string(), ...LocaleFields,
  effectiveDate: IsoDate, meta: RecordMeta,
  wrappers: z.array(z.enum(["taxable", "traditional_ira", "roth_ira", "rollover_ira", "sep_ira", "simple_ira", "hsa", "529"])).min(1),
  kind: z.enum(["self_directed", "managed_portfolio", "robo"]),
  fees: z.array(Fee).default([]),
  advisoryFeePct: z.number().optional(),
  minimumOpeningCents: Cents.default(0),
  eligibleAssetClasses: z.array(z.string()),
  sipcMember: z.boolean(),
  requiredChecks: z.array(z.enum(["identity_verification", "ofac_sdn", "sanctions_other", "pep", "fraud_signals"])).default(["identity_verification", "ofac_sdn"]),
  orderTypes: z.array(z.enum(["market", "limit", "stop", "stop_limit", "nav"])).default(["market", "limit"]),
  fractionalShares: z.boolean().default(false),
  treasuryAuctions: z.boolean().default(false),
  cashSweep: z.object({ insurer: z.enum(["fdic", "none"]), programBanks: z.array(z.string()).optional(), apy: z.number().optional() }).optional(),
});

