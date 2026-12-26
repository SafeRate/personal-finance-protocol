/** InvestmentProduct: accounts a provider offers for holding instruments. Experimental extension. */
import { duplicateKeys, writtenFor, SINCE_0_50, digestsNameAlgorithm, PlainText } from "../core/primitives";
import { z } from "zod";
import {
  Cents, IsoDate, RecordMeta, Fee,
  LocaleFields, RecordId, SchemaVersion } from "../core/primitives";


// ---------------------------------------------------------------- investment products (accounts offered)

export const InvestmentProduct = z.object({
  id: RecordId, schemaVersion: SchemaVersion, institutionId: z.string(), programName: PlainText(200), ...LocaleFields,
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
  /**
   * Who actually holds the customer's assets, and how. An app is often an introducing broker: its clearing firm holds
   * the securities, usually in street name, with equities at the central depository and Treasuries as book entries.
   */
  custody: z.object({
    model: z.enum(["self_clearing", "introducing_broker", "bank_custodian", "fund_direct", "treasurydirect", "digital_asset_custodian", "qualified_custodian"]),   // qualified_custodian 0.73.0: an adviser's clients' assets at a qualified custodian
    clearingFirmId: RecordId.optional(),                 // for an introducing broker: the firm that clears and carries the accounts
    custodianId: RecordId.optional(),                    // the institution that holds the assets, when not the clearing firm
    holdingMethods: z.array(z.enum(["street_name", "direct_registration", "book_entry_fed", "fund_transfer_agent", "treasurydirect", "segregated_digital", "omnibus_digital"])).min(1),
    /** Whose SIPC membership protects the securities: the member that carries the customer accounts. */
    sipcMemberId: RecordId.optional(),
    /** Coverage beyond SIPC's, bought privately: who underwrites it and its limits, as the firm states them. */
    excessCoverage: z.object({ underwriter: z.string().min(1), aggregateLimitCents: Cents.optional(), perCustomerLimitCents: Cents.optional() }).optional(),
    /** Whether customers' fully paid securities are lent out, and on what terms. */
    securitiesLending: z.enum(["none", "fully_paid_opt_in", "fully_paid_default_on"]).default("none"),
  }).optional(),
}).superRefine((p, ctx) => {
  digestsNameAlgorithm(p, ["meta.sources[].hash"], ctx);   // 0.61.0: a digest names its algorithm
  if (writtenFor(p.schemaVersion, SINCE_0_50))   // 0.50.0: fees keyed uniquely, like every keyed list
    for (const k of duplicateKeys(p.fees)) ctx.addIssue({ code: "custom", path: ["fees"], message: `duplicate key ${k}` });
  const c = p.custody;
  if (!c) return;
  if (c.model === "introducing_broker" && !c.clearingFirmId) ctx.addIssue({ code: "custom", path: ["custody", "clearingFirmId"], message: "an introducing broker names its clearing firm" });
  if (c.model === "bank_custodian" && !c.custodianId) ctx.addIssue({ code: "custom", path: ["custody", "custodianId"], message: "a bank custodian is named" });
  if (c.model === "qualified_custodian" && !c.custodianId) ctx.addIssue({ code: "custom", path: ["custody", "custodianId"], message: "a qualified custodian is named" });
  if (p.sipcMember && !c.sipcMemberId && ["self_clearing", "introducing_broker", "qualified_custodian"].includes(c.model)) ctx.addIssue({ code: "custom", path: ["custody", "sipcMemberId"], message: "say which SIPC member carries the accounts" });
  if (c.model === "treasurydirect" && c.holdingMethods.some((m) => m !== "treasurydirect")) ctx.addIssue({ code: "custom", path: ["custody", "holdingMethods"], message: "TreasuryDirect holds securities directly with the Treasury" });
});
export type InvestmentProduct = z.infer<typeof InvestmentProduct>;

/** Problems with a product's custody chain: an introducing broker needs an active clearing agreement with its clearing firm. */
export function custodyIssues(p: z.infer<typeof InvestmentProduct>, rels: { principalId: string; agentId: string; kind: string; status: string; effectiveFrom: string; expiresAt?: string }[], onDate: string): string[] {
  const c = p.custody;
  if (!c || c.model !== "introducing_broker") return [];
  const ok = rels.some((r) => r.principalId === c.clearingFirmId && r.agentId === p.institutionId && r.kind === "clearing_agreement" && r.status === "active" && r.effectiveFrom <= onDate && (!r.expiresAt || r.expiresAt >= onDate));
  return ok ? [] : [`${p.institutionId} has no active clearing agreement with ${c.clearingFirmId}`];
}

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type InvestmentProductInput = z.input<typeof InvestmentProduct>;
