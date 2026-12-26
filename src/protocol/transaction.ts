/**
 * A purchase (or refinance) and the people around it: buyers and sellers, the agents on each side, the settlement
 * agent, the closing attorney, the appraiser, the lender. Buyers are distinct from borrowers: a cash buyer borrows
 * nothing, and a non-occupant coborrower may buy nothing.
 *
 * Parties who aren't the shopper or a provider are participants. They see only what the buyers grant them, scope by
 * scope, under a signed participant_access mandate: a buyer's agent the milestones and letters, a settlement agent the
 * contract and the closing documents. Documents still need the consent of each person whose data they hold.
 */
import { z } from "zod";
import { Cents, IsoDate, IsoDateTime, RecordId, SchemaVersion } from "../core/primitives";

export const PARTY_ROLES = [
  "buyer_agent", "listing_agent", "settlement_agent", "escrow_officer", "closing_attorney", "title_insurer",
  "appraiser", "appraisal_management_company", "lender", "loan_officer", "insurance_agent", "transaction_coordinator", "other",
] as const;

/** Who's who: an institution, a person, or both (an agent at a brokerage), with a license where the role is licensed. */
export const TransactionParty = z.object({
  id: z.string().min(1),                                // within the transaction, e.g. "buyer-agent"
  role: z.enum(PARTY_ROLES),
  name: z.string().min(1),
  institutionId: RecordId.optional(),                   // the brokerage, title company, law firm, lender
  personId: RecordId.optional(),
  license: z.object({ state: z.string().length(2), number: z.string().min(1), type: z.string().min(1) }).optional(),
  email: z.email().optional(),                          // where the holder sends their access link
});

export const MILESTONES = [
  "offer_made", "offer_accepted", "prequalified", "preapproved", "application_submitted", "appraisal_ordered", "appraisal_received",
  "conditionally_approved", "clear_to_close", "closing_scheduled", "closed", "funded", "cancelled",
] as const;

export const PurchaseTransaction = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  kind: z.enum(["purchase", "refinance"]),
  householdRef: z.string().min(1),
  property: z.object({ line1: z.string().min(1), city: z.string().min(1), state: z.string().length(2), postalCode: z.string().regex(/^\d{5}(-\d{4})?$/) }).optional(),
  /** The buyers (purchase) or owners (refinance) in the household, and whether each is also borrowing. */
  buyers: z.array(z.object({ personId: RecordId, borrower: z.boolean() })).min(1),
  /** Sellers aren't in the household: a name is all the protocol keeps. */
  sellers: z.array(z.object({ name: z.string().min(1) })).default([]),
  parties: z.array(TransactionParty).default([]),
  /** The purchase contract's terms, or for a refinance only its dates (a closing date): a refinance has no price. */
  contract: z.object({
    purchasePriceCents: Cents.positive().optional(),
    acceptedAt: IsoDateTime.optional(),
    earnestMoneyCents: Cents.nonnegative().optional(),
    financingContingencyDate: IsoDate.optional(),
    appraisalContingencyDate: IsoDate.optional(),
    closingDate: IsoDate.optional(),
  }).optional(),
  prequalificationId: RecordId.optional(),
  applicationId: RecordId.optional(),
  requestId: RecordId.optional(),
  milestones: z.array(z.object({ kind: z.enum(MILESTONES), at: IsoDateTime, by: z.enum(["shopper", "provider", "participant"]) })).default([]),
  status: z.enum(["active", "closed", "cancelled"]).default("active"),
}).superRefine((t, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (new Set(t.parties.map((p) => p.id)).size !== t.parties.length) issue(["parties"], "each party has its own id");
  if (new Set(t.buyers.map((b) => b.personId)).size !== t.buyers.length) issue(["buyers"], "each buyer once");
  if (t.kind === "refinance" && (t.sellers.length || t.contract?.purchasePriceCents)) issue(["kind"], "a refinance has no sellers or purchase price");
  if (t.kind !== "refinance" && t.contract && !t.contract.purchasePriceCents) issue(["contract", "purchasePriceCents"], "a purchase contract has a price");
  t.parties.forEach((p, i) => { if (!p.institutionId && !p.personId && !p.email) issue(["parties", i], "a party is an institution, a person, or at least an email to reach them"); });
});
export type PurchaseTransaction = z.infer<typeof PurchaseTransaction>;
export type PurchaseTransactionT = z.infer<typeof PurchaseTransaction>;

/** What a participant may be shown. */
export const PARTICIPANT_SCOPES = ["milestones", "letters", "contract", "documents"] as const;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type TransactionParty = z.infer<typeof TransactionParty>;
export type PurchaseTransactionInput = z.input<typeof PurchaseTransaction>;
