/**
 * Identity and compliance checks on people and businesses: identity verification (CIP), OFAC and other
 * sanctions, PEP, adverse media, fraud signals, SSN validation, MLA status, credit report alerts,
 * business verification, beneficial ownership. The publisher records results; the regulated provider decides.
 */
import { writtenFor, SINCE_0_50 } from "../core/primitives";
import { z } from "zod";
import { IsoDate, IsoDateTime, SchemaVersion, RecordId, PrefixedDigest } from "../core/primitives";

export const IdentityCheckKind = z.enum([
  "identity_verification", "ofac_sdn", "sanctions_other", "pep", "adverse_media",
  "fraud_signals", "ssn_validation", "mla_status", "credit_report_alert",
  "business_verification", "beneficial_ownership",
]);
const SCREENING = ["ofac_sdn", "sanctions_other", "pep", "adverse_media"];

/**
 * NIST identity assurance levels, from SP 800-63A-4 "Identity Proofing and Enrollment" (final, July 2025; checked
 * 2026-12-02): how strongly a person's claimed identity was proofed. IAL1, IAL2 and IAL3, in lowercase.
 */
export const IdentityAssuranceLevel = z.enum(["ial1", "ial2", "ial3"]);
/**
 * NIST authentication assurance levels, from SP 800-63B-4 "Authentication and Authenticator Management" (final,
 * July 2025, section 2; checked 2026-12-02): how strongly the person was authenticated when the check ran. AAL1, AAL2
 * and AAL3, in lowercase.
 */
export const AuthenticatorAssuranceLevel = z.enum(["aal1", "aal2", "aal3"]);
/**
 * A reference to a digital credential the person presented: what was presented and how, not the credential itself.
 * protocol: OpenID for Verifiable Presentations (OpenID4VP 1.0, final, 9 July 2025), or an ISO/IEC 18013-5 mobile
 * driving license presented in person (iso_18013_5) or online (iso_18013_7). format: the OpenID4VP 1.0 Credential
 * Format Identifiers, Appendix B: mso_mdoc (B.2, ISO mdoc), dc+sd-jwt (B.3, IETF SD-JWT VC), jwt_vc_json and ldp_vc
 * (B.1, W3C Verifiable Credentials; Data Model 2.0 is a W3C Recommendation of 15 May 2025). All checked 2026-12-02;
 * the ISO standards themselves are paid and weren't read.
 */
export const CredentialPresentation = z.object({
  protocol: z.enum(["openid4vp", "iso_18013_5", "iso_18013_7", "other"]),
  format: z.enum(["mso_mdoc", "dc+sd-jwt", "jwt_vc_json", "ldp_vc"]),
  credentialType: z.string().min(1).max(256).optional(),   // the mdoc doctype (org.iso.18013.5.1.mDL), SD-JWT VC vct, or W3C VC type
  issuer: z.string().min(1).max(512).optional(),            // the issuer as the credential names it, e.g. a state's issuing authority
  presentedAt: IsoDateTime,
  digest: PrefixedDigest.optional(),                             // of the presentation as received, so the verifier's copy can be matched
  evidenceRef: RecordId.optional(),                         // where the verifier keeps it; the presentation itself isn't carried here
}).strict();

export const IdentityCheck = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  subject: z.object({ personId: RecordId.optional(), businessId: RecordId.optional() })
    .refine((s) => (s.personId == null) !== (s.businessId == null), { message: "a check is about one person or one business" }),
  kind: IdentityCheckKind,
  result: z.enum(["clear", "potential_match", "confirmed_match", "verified", "failed", "needs_review"]),
  detail: z.object({
    alertType: z.enum(["fraud_alert", "active_duty_alert", "freeze", "address_discrepancy", "ofac"]).optional(),
    listVersion: z.string().optional(),          // sanctions list publication the screen ran against
    method: z.enum(["database", "document", "biometric", "bureau", "dod_mla_database"]).optional(),
    mlaCovered: z.boolean().optional(),
    /** For identity verification: the NIST SP 800-63A-4 identity assurance level the proofing reached. */
    ial: IdentityAssuranceLevel.optional(),
    /** The NIST SP 800-63B-4 authentication assurance level the person was authenticated at when the check ran. */
    aal: AuthenticatorAssuranceLevel.optional(),
    /** Digital credentials the person presented for this check, as references (CredentialPresentation). */
    presentations: z.array(CredentialPresentation).min(1).max(5).optional(),
  }).default({}),
  performedBy: z.object({
    role: z.enum(["publisher", "provider", "vendor"]),
    institutionId: RecordId.optional(),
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
  if (c.detail.ial && c.kind !== "identity_verification") issue(["detail", "ial"], "an identity assurance level is for identity verification");
  if (c.detail.ial && c.result !== "verified") issue(["detail", "ial"], "an identity assurance level is what a verification reached: the result is verified");
  if (c.subject.businessId && (c.detail.aal || c.detail.presentations)) issue(["detail"], "assurance levels and credential presentations are about a person");
  // 0.50.0: a business check is about a business (records written for an earlier version keep its rules)
  if (writtenFor(c.schemaVersion, SINCE_0_50) && !c.subject.businessId && ["business_verification", "beneficial_ownership"].includes(c.kind)) issue(["subject"], "this check is about a business");
});
export type IdentityCheck = z.infer<typeof IdentityCheck>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type IdentityCheckKind = z.infer<typeof IdentityCheckKind>;
export type IdentityAssuranceLevel = z.infer<typeof IdentityAssuranceLevel>;
export type AuthenticatorAssuranceLevel = z.infer<typeof AuthenticatorAssuranceLevel>;
export type CredentialPresentation = z.infer<typeof CredentialPresentation>;
export type IdentityCheckInput = z.input<typeof IdentityCheck>;
