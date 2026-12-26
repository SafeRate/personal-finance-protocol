/**
 * Underwriting: what a provider records about an application between submission and closing, so the shopper (and the
 * participants they grant) can see where the loan is, and the facts are on record.
 *  - credit reports pulled, under each borrower's credit authorization;
 *  - verifications of income, employment, assets, and identity, and how each was done;
 *  - automated underwriting findings (Desktop Underwriter, Loan Product Advisor, and others), whose conditions an
 *    application's conditions can point back to;
 *  - the appraisal: ordered, received, waived, and the borrower's copy;
 *  - the rate lock after it's accepted: extensions, float-downs, relocks, expiry.
 *
 * The protocol records facts and dates. Compliance judgments (which business days count, whether a waiver is
 * effective) stay with the provider.
 */
import { z } from "zod";
import { Cents, IsoDate, IsoDateTime, RecordId, SchemaVersion, Bureau, CreditModel, scoreOnModel, Digest as Sha256, digestsNameAlgorithm, CreditPull } from "../core/primitives";


/** A credit report a provider pulled: whose, how, from which bureaus, under which authorizations, and the scores. */
export const CreditReport = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  providerId: RecordId,
  applicationId: RecordId.optional(),
  prequalificationId: RecordId.optional(),
  people: z.array(RecordId).min(1),
  pull: CreditPull,
  reportType: z.enum(["single_bureau", "bi_merge", "tri_merge"]),
  bureaus: z.array(Bureau).min(1),
  referenceNumber: z.string().min(1),                   // the credit vendor's report reference, for reissue
  pulledAt: IsoDateTime,
  authorizationIds: z.array(z.string().min(1)).min(1),  // each borrower's credit_authorization mandate
  scores: z.array(scoreOnModel({ personId: RecordId, bureau: Bureau })).default([]),   // each on its model's scale (CREDIT_SCORE_SCALES)
}).superRefine((r, ctx) => {
  if (!r.applicationId && !r.prequalificationId) ctx.addIssue({ code: "custom", path: ["applicationId"], message: "a credit report is for an application or a prequalification" });
  const n = { single_bureau: 1, bi_merge: 2, tri_merge: 3 }[r.reportType];
  if (r.bureaus.length !== n) ctx.addIssue({ code: "custom", path: ["bureaus"], message: `a ${r.reportType} report names ${n} bureau${n > 1 ? "s" : ""}` });
  if (r.scores.some((s) => !r.people.includes(s.personId) || !r.bureaus.includes(s.bureau))) ctx.addIssue({ code: "custom", path: ["scores"], message: "scores are for the report's people and bureaus" });
});
export type CreditReport = z.infer<typeof CreditReport>;
export type CreditReportT = z.infer<typeof CreditReport>;

/** How something about a borrower was verified, and what came of it. */
export const Verification = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  providerId: RecordId,
  applicationId: RecordId,
  personId: RecordId,
  kind: z.enum(["income", "employment", "assets", "identity", "address", "property"]),   // address, property: 0.73.0
  method: z.enum(["payroll_connection", "bank_connection", "employment_database", "tax_transcript", "written_verification", "verbal_verification", "documents",
    "address_verification_service", "public_records", "property_data_service"]),   // 0.73.0
  source: z.string().min(1).optional(),                 // e.g. the employer or institution, as the provider records it
  result: z.enum(["verified", "partially_verified", "unable_to_verify", "discrepancy"]),
  verifiedAt: IsoDateTime,
  documentIds: z.array(RecordId).default([]),
  note: z.string().optional(),
  /**
   * How an address was matched (0.77.0). Saved records key on the address and these coordinates, never on a
   * provider's building or address id, which can change when its data is refreshed.
   */
  address: z.object({
    /**
     * exact: matched to an address point in an authoritative file; interpolated: placed along a street's address range;
     * nearest, street, street_prefix: matched less closely; ambiguous: more than one candidate.
     */
    matchPrecision: z.enum(["exact", "interpolated", "nearest", "street", "street_prefix", "ambiguous"]),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    /** Whether mail can be delivered there, only when a deliverability check was made, and what made it. Never implied by a match. */
    deliverable: z.boolean().optional(),
    deliverabilitySource: z.string().min(1).optional(),
  }).optional(),
}).superRefine((v, ctx) => {
  // 0.77.0's address rules apply whatever schemaVersion a record states: no earlier version had the field
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (v.address && !["address", "property"].includes(v.kind)) issue(["address"], "only an address or property verification says how the address matched");
  if (v.address && v.address.matchPrecision !== "exact" && v.result === "verified")
    issue(["result"], "only an exact address match verifies an address; an interpolated or looser match is at most partially verified");
  if (v.address && (v.address.deliverable === undefined) !== (v.address.deliverabilitySource === undefined))
    issue(["address", "deliverabilitySource"], "deliverability comes with the check that found it, and only with one");
});
export type Verification = z.infer<typeof Verification>;
export type VerificationT = z.infer<typeof Verification>;

/** An automated underwriting run's result, and the conditions it raised. */
export const UnderwritingFindings = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  providerId: RecordId,
  applicationId: RecordId,
  system: z.enum(["desktop_underwriter", "loan_product_advisor", "guaranteed_underwriting_system", "fha_total_scorecard", "other"]),
  submission: z.number().int().min(1),                  // runs are numbered; a resubmission is the next
  recommendation: z.string().min(1),                    // as the system states it, e.g. "Approve/Eligible", "Accept", "Refer"
  eligible: z.boolean().optional(),
  caseRef: z.string().optional(),                       // the system's casefile or key, as the provider records it
  runAt: IsoDateTime,
  conditions: z.array(z.object({ key: z.string().min(1), text: z.string().min(1), category: z.enum(["credit", "income", "assets", "property", "identity", "other"]) })).default([]),
}).superRefine((f, ctx) => {
  if (new Set(f.conditions.map((c) => c.key)).size !== f.conditions.length) ctx.addIssue({ code: "custom", path: ["conditions"], message: "each condition has its own key" });
});
export type UnderwritingFindings = z.infer<typeof UnderwritingFindings>;
export type UnderwritingFindingsT = z.infer<typeof UnderwritingFindings>;

/** The appraisal (or a waiver of one), and the borrower's copy. */
export const Appraisal = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  providerId: RecordId,
  applicationId: RecordId,
  kind: z.enum(["full_interior", "exterior_only", "desktop", "hybrid", "waiver"]),
  status: z.enum(["ordered", "scheduled", "inspected", "received", "reviewed", "waived", "cancelled"]),
  orderedAt: IsoDateTime.optional(),
  inspectionAt: IsoDateTime.optional(),
  receivedAt: IsoDateTime.optional(),                   // when the provider received the completed report: the copy rule runs from here
  appraisedValueCents: Cents.positive().optional(),
  effectiveDate: IsoDate.optional(),
  document: z.object({ documentId: RecordId, sha256: Sha256 }).optional(),
  /** When the right-to-a-copy notice went out (Regulation B, 12 CFR 1002.14(a)(2): by the third business day after application). */
  noticeOfRightAt: IsoDateTime.optional(),
  /** The copy given to the borrowers: when and how. Electronically only under E-SIGN consent (1002.14(a)(5)). */
  copyDelivered: z.object({ at: IsoDateTime, method: z.enum(["electronic", "mail", "in_person"]), esignConsentIds: z.array(z.string().min(1)).optional() }).optional(),
  /** The borrowers waived the timing of the copy (1002.14(a)(1)): when, and who. */
  timingWaiver: z.object({ at: IsoDateTime, personIds: z.array(RecordId).min(1) }).optional(),
}).superRefine((a, ctx) => {
  digestsNameAlgorithm(a, ["document.sha256"], ctx);   // 0.61.0: a digest names its algorithm
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (["received", "reviewed"].includes(a.status) && (!a.receivedAt || !a.appraisedValueCents)) issue(["receivedAt"], "a received appraisal says when, and the value");
  if ((a.kind === "waiver") !== (a.status === "waived")) issue(["status"], "a waiver's status is waived, and only a waiver's");
  if (a.copyDelivered?.method === "electronic" && !a.copyDelivered.esignConsentIds?.length) issue(["copyDelivered", "esignConsentIds"], "an electronic copy names the E-SIGN consents it went under");
  if (a.copyDelivered && !a.receivedAt) issue(["copyDelivered"], "a copy is delivered after the report is received");
});
export type Appraisal = z.infer<typeof Appraisal>;
export type AppraisalT = z.infer<typeof Appraisal>;

/** Weekdays before a date: an indicative count only, since the provider's business days (and holidays) are its own. */
export function weekdaysBefore(date: string, days: number): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);   // a date, or the date part of a timestamp such as Closing.scheduledAt
  let left = days;
  while (left > 0) { d.setUTCDate(d.getUTCDate() - 1); const w = d.getUTCDay(); if (w !== 0 && w !== 6) left--; }
  return d.toISOString().slice(0, 10);
}

/**
 * When the borrowers' copy is due, indicatively: on completion (when received) or three business days before the
 * closing date, whichever is earlier, unless they waived the timing (then at or before closing). Counted in weekdays;
 * the provider applies its own business days.
 */
export function appraisalCopyDue(a: AppraisalT, closingDate?: string): { dueBy?: string; basis: string } {
  if (a.kind === "waiver" || a.status === "cancelled") return { basis: "no appraisal to copy" };
  if (!a.receivedAt) return { basis: "not received yet" };
  // a waiver of the timing counts only when given at least three business days before consummation (1002.14(a)(1))
  const waived = a.timingWaiver && (!closingDate || a.timingWaiver.at.slice(0, 10) <= weekdaysBefore(closingDate, 3));
  if (waived) return { dueBy: closingDate, basis: "timing waived: at or before closing" };
  const onCompletion = a.receivedAt.slice(0, 10);
  if (!closingDate) return { dueBy: onCompletion, basis: "promptly on completion" };
  const before = weekdaysBefore(closingDate, 3);
  return before < onCompletion ? { dueBy: before, basis: "three business days before closing (indicative, weekdays)" } : { dueBy: onCompletion, basis: "promptly on completion" };
}

/** A rate lock after it's accepted, and every change to it. */
export const RateLock = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  providerId: RecordId,
  quoteId: RecordId,
  applicationId: RecordId.optional(),
  noteRate: z.number(),
  lockedAt: IsoDateTime,
  expiresAt: IsoDateTime,
  status: z.enum(["active", "expired", "cancelled"]),
  changes: z.array(z.object({
    kind: z.enum(["extended", "float_down", "relocked", "expired", "cancelled"]),
    at: IsoDateTime,
    expiresAt: IsoDateTime.optional(),                  // the new expiry, for an extension or relock
    noteRate: z.number().optional(),                    // the new rate, for a float-down or relock
    costCents: Cents.optional(),                        // what the change cost the borrower, if anything
    pointsChange: z.number().optional(),
    mandateId: z.string().optional(),                   // the borrower's lock_change mandate, when it had a cost or changed the rate
  })).default([]),
});
export type RateLock = z.infer<typeof RateLock>;
export type RateLockT = z.infer<typeof RateLock>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type CreditReportInput = z.input<typeof CreditReport>;
export type VerificationInput = z.input<typeof Verification>;
/** 0.102.0: the underwriting record under a name distinct from core's fact-level `Verification` (FactVerification). */
export const UnderwritingVerification = Verification;
export type UnderwritingVerification = Verification;
export type UnderwritingVerificationInput = VerificationInput;
export type UnderwritingFindingsInput = z.input<typeof UnderwritingFindings>;
export type AppraisalInput = z.input<typeof Appraisal>;
export type RateLockInput = z.input<typeof RateLock>;
