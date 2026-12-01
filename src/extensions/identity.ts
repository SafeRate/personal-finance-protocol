/**
 * Identity and compliance checks on people and businesses: identity verification (CIP), OFAC and other
 * sanctions, PEP, adverse media, fraud signals, SSN validation, MLA status, credit report alerts,
 * business verification, beneficial ownership. The publisher records results; the regulated provider decides.
 */
import { writtenFor, SINCE_0_50 } from "../core/primitives";
import { z } from "zod";
import { IsoDate, IsoDateTime, SchemaVersion, RecordId } from "../core/primitives";

export const IdentityCheckKind = z.enum([
  "identity_verification", "ofac_sdn", "sanctions_other", "pep", "adverse_media",
  "fraud_signals", "ssn_validation", "mla_status", "credit_report_alert",
  "business_verification", "beneficial_ownership",
]);
const SCREENING = ["ofac_sdn", "sanctions_other", "pep", "adverse_media"];

export const IdentityCheck = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  subject: z.object({ personId: z.string().optional(), businessId: z.string().optional() })
    .refine((s) => (s.personId == null) !== (s.businessId == null), { message: "a check is about one person or one business" }),
  kind: IdentityCheckKind,
  result: z.enum(["clear", "potential_match", "confirmed_match", "verified", "failed", "needs_review"]),
  detail: z.object({
    alertType: z.enum(["fraud_alert", "active_duty_alert", "freeze", "address_discrepancy", "ofac"]).optional(),
    listVersion: z.string().optional(),          // sanctions list publication the screen ran against
    method: z.enum(["database", "document", "biometric", "bureau", "dod_mla_database"]).optional(),
    mlaCovered: z.boolean().optional(),
  }).default({}),
  performedBy: z.object({
    role: z.enum(["publisher", "provider", "vendor"]),
    institutionId: z.string().optional(),
    vendor: z.string().optional(),
  }),
  purpose: z.enum(["cip", "sanctions_compliance", "fraud_prevention", "mla", "underwriting", "kyb"]),
  reliance: z.object({
    reusableBy: z.enum(["none", "same_provider", "any_with_agreement"]),
    agreementRef: z.string().optional(),
  }),
  performedAt: IsoDateTime,
  validUntil: IsoDate.optional(),                // set per consuming product's rules
  adjudicatedBy: z.enum(["automated", "analyst"]).default("automated"),
  sensitivity: z.literal("sensitive").default("sensitive"),
}).superRefine((c, ctx) => {
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const screening = SCREENING.includes(c.kind);
  if (screening && !["clear", "potential_match", "confirmed_match", "needs_review"].includes(c.result))
    issue(["result"], "screens return clear, potential_match, confirmed_match, or needs_review");
  if (!screening && ["clear", "potential_match", "confirmed_match"].includes(c.result) && c.kind !== "credit_report_alert")
    issue(["result"], "verifications return verified, failed, or needs_review");
  if (["ofac_sdn", "sanctions_other"].includes(c.kind) && !c.detail.listVersion) issue(["detail", "listVersion"], "sanctions screens record the list version");
  if (c.result === "confirmed_match" && c.adjudicatedBy !== "analyst") issue(["adjudicatedBy"], "a confirmed match is adjudicated by an analyst");
  if (c.kind === "credit_report_alert" && !c.detail.alertType) issue(["detail", "alertType"], "credit report alerts name the alert");
  if (c.kind === "mla_status" && c.detail.mlaCovered == null) issue(["detail", "mlaCovered"], "MLA checks state covered status");
  if (c.reliance.reusableBy === "any_with_agreement" && !c.reliance.agreementRef) issue(["reliance", "agreementRef"], "reliance across providers needs an agreement");
  if (c.subject.businessId && !["business_verification", "beneficial_ownership", "ofac_sdn", "sanctions_other", "adverse_media"].includes(c.kind))
    issue(["kind"], "this check is for people");
  // 0.50.0: a business check is about a business (records written for an earlier version keep its rules)
  if (writtenFor(c.schemaVersion, SINCE_0_50) && !c.subject.businessId && ["business_verification", "beneficial_ownership"].includes(c.kind)) issue(["subject"], "this check is about a business");
});
