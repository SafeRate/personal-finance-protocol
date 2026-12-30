/**
 * The schemas from mandates.ts (0.102.0), with nothing from node:, so personal-finance-protocol/schemas loads them in a
 * Worker or browser. mandates.ts re-exports them.
 */
import { SchemaVersionTag, CreditPull, Digest, digestsNameAlgorithm, Condition, ConditionGroup, IsoDateTime, RecordId } from "../core/primitives";
import { z } from "zod";
import { JwsMandate } from "./jws";
import { PARTICIPANT_SCOPES } from "./transaction";
const Base = {
  schemaVersion: SchemaVersionTag,            // the version it was written for (from 0.50.0; optional)
  id: z.string(),
  subject: RecordId,                          // the household the person acts for
  personId: RecordId,                         // the person who signed: consent covers their own data, not the rest of the household's
  agentId: z.string().optional(),             // the agent the person authorized, if any
  issuedAt: IsoDateTime,
  expiresAt: IsoDateTime,
  humanPresent: z.boolean(),                  // signed by the person in real time
};

/** Delegated task with limits: "lock a 30-year fixed if the rate is 6% or lower, before Dec 31". */
export const IntentMandate = z.object({ ...Base, type: z.literal("intent"),
  allowedOperations: z.array(z.enum(["search_products", "estimate", "submit_application", "request_lock", "place_order"])).min(1),
  constraints: z.array(z.object({ when: z.union([Condition, ConditionGroup]), note: z.string().optional() })).default([]),   // all must hold
  scope: z.object({ providerIds: z.array(RecordId).optional(), productIds: z.array(RecordId).optional() }).default({}),
  promptPlayback: z.string().optional(),      // the agent's restatement of the request, as the person approved it
});

/**
 * Consent to share specific fields with one provider. Sharing an SSN, a date of birth, government monitoring answers (0.103.0), raw transactions, documents or contact details
 * needs the person present (PROTOCOL section 6), whatever version the consent states: an agent acting alone can't give it.
 */
export const DataSharingConsent = z.object({ ...Base, type: z.literal("data_sharing_consent"),
  providerId: RecordId,
  applicationId: RecordId.optional(),        // an application, or
  requestId: RecordId.optional(),            // a quote request whose response the shopper chose (releasing contact details)
  prequalificationId: RecordId.optional(),   // or a prequalification the shopper asked for
  fields: z.array(z.string()).min(1), ssn: z.boolean(),
  /**
   * 0.103.0: the date of birth and the government monitoring (HMDA demographic) answers, each shared only when true
   * here, and each only with the person present, as the SSN. Without them a provider gets neither.
   */
  dateOfBirth: z.boolean().optional(), governmentMonitoring: z.boolean().optional(),
  /** 0.109.0: the addresses this consent shares, each only when named here and only with the person present: the property's, the person's home, or both. */
  addresses: z.array(z.enum(["property", "residential"])).min(1).optional(),
  /**
   * For an application with more than one applicant: this person intends to apply jointly with these others, stated
   * when applying (Regulation B comment 7(d)(1)-3). Each applicant signs their own.
   */
  jointWith: z.array(RecordId).min(1).optional(),
  /** Documents, only when named here, by kind (for fulfilling requests and conditions). */
  documents: z.object({
    kinds: z.array(z.string()).min(1).optional(),
    /** Specific documents, by id: shared now, fetched through the holder while the consent lasts. */
    ids: z.array(RecordId).min(1).optional(),
    /** When the shopper replaces a shared document with a new version: share it too and tell the provider, or not. */
    updates: z.enum(["share", "none"]).default("none"),
  }).refine((d) => d.kinds || d.ids, { message: "name documents by kind or by id" }).optional(),
  /** Raw transactions, only when named here: how many months, which accounts. Without it, providers get derived facts. */
  transactions: z.object({ months: z.number().int().min(1).max(24), accountIds: z.array(z.string()).optional() }).optional(),
}).superRefine((c, ctx) => {
  if (c.humanPresent) return;
  const what = [c.ssn && "an SSN", c.dateOfBirth && "a date of birth", c.governmentMonitoring && "government monitoring answers", c.transactions && "raw transactions", c.documents && "documents", c.fields.includes("contact") && "contact details", c.addresses && "an address"].filter(Boolean);
  if (what.length) ctx.addIssue({ code: "custom", path: ["humanPresent"], message: `sharing ${what.join(", ")} needs the person present` });
});

/**
 * The person saw these required disclosures, exactly as hashed: a quote's, or (0.101.0) a provider's before any quote,
 * such as an affiliated business arrangement disclosure at referral (12 CFR 1024.15). Only a quote's covers a lock.
 */
export const DisclosureAcknowledgment = z.object({ ...Base, type: z.literal("disclosure_acknowledgment"),
  quoteId: RecordId.optional(), providerId: RecordId.optional(),
  /**
   * Each disclosure, by code and content hash. 1.1.0: for one delivered outside the protocol (a Loan Estimate, say), the
   * person may state when they received it and how, `receivedAt` and `method`, named as a Loan Estimate's `delivery`
   * names them. It's the person's own statement, signed with the rest; it never decides when a creditor's disclosure
   * counts as delivered (the mailbox rule is the creditor's to apply).
   */
  disclosures: z.array(z.object({ code: z.string(), contentHash: z.string(),
    receivedAt: IsoDateTime.optional(), method: z.enum(["electronic", "mail", "in_person"]).optional() })).min(1),
}).refine((m) => (m.quoteId == null) !== (m.providerId == null), { path: ["quoteId"], message: "an acknowledgment names a quote or, before one, a provider" })
  .superRefine((m, ctx) => m.disclosures.forEach((d, i) => {
    if (d.method && !d.receivedAt) ctx.addIssue({ code: "custom", path: ["disclosures", i, "receivedAt"], message: "a stated delivery method comes with the date it was received" });
    if (d.receivedAt && Date.parse(d.receivedAt) > Date.parse(m.issuedAt)) ctx.addIssue({ code: "custom", path: ["disclosures", i, "receivedAt"], message: "a disclosure is received before it's acknowledged" });
  }));

/**
 * Consent to receive records and sign electronically (E-SIGN, 15 U.S.C. 7001(c)): the disclosure the person saw, by
 * version and the hash of its text, and that they showed they can open the documents. Withdrawn with a revocation.
 */
export const EsignConsent = z.object({ ...Base, type: z.literal("esign_consent"),
  providerId: RecordId,
  /** `sha256` is the disclosure text's digest: the name is historical, the value names its algorithm (bare hex, sha256, only before 0.61.0). */
  disclosure: z.object({ version: z.string().min(1), sha256: Digest }),
  accessDemonstrated: z.literal(true),                // 7001(c)(1)(C)(ii): consent given in a way that shows the person can access the records
  /** What it covers: one signature request, one application, or everything with this provider until withdrawn. */
  scope: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("signature_request"), signatureRequestId: RecordId }),
    z.object({ kind: z.literal("application"), applicationId: RecordId }),
    z.object({ kind: z.literal("provider") }),
  ]),
  /** Which kinds of record it covers; absent, every kind within the scope. How long: until expiresAt, or withdrawal. */
  records: z.array(z.enum(["loan_estimate", "disclosure", "authorization", "application", "agreement", "other"])).min(1).optional(),
});
/**
 * The person signs a document: their key over the document's pre-signing hash (the exact file they were shown), naming
 * the fields they filled. The sealed file's hash can't be signed, since it exists only once everyone has signed.
 */
export const DocumentSignature = z.object({ ...Base, type: z.literal("document_signature"),
  signatureRequestId: RecordId, documentId: z.string().min(1),
  preSigningSha256: Digest,                           // the name is historical: the value names its algorithm (bare hex, sha256, only before 0.61.0)
  fieldKeys: z.array(z.string().min(1)).min(1),
  values: z.record(z.string(), z.union([z.string(), z.boolean()])).default({}),   // what the person entered in text, date, and checkbox fields
});
/**
 * The person authorizes one provider to pull their credit: soft (no effect on their score) or hard, and for what. A
 * hard pull needs the person present.
 */
export const CreditAuthorization = z.object({ ...Base, type: z.literal("credit_authorization"),
  providerId: RecordId,
  pull: CreditPull,
  purpose: z.enum(["prequalification", "preapproval", "application", "quote"]),   // quote: 0.109.0, a pull a provider makes before it answers a quote request (requires.creditPull)
  prequalificationId: RecordId.optional(),
  applicationId: RecordId.optional(),
});
/**
 * A buyer lets a participant in a transaction (a buyer's agent, a settlement agent) see parts of it: milestones,
 * letters, the contract, and named documents. Documents also need the consent of each person whose data they hold,
 * given with the person present, as sharing documents with a provider is.
 */
export const ParticipantAccess = z.object({ ...Base, type: z.literal("participant_access"),
  transactionId: RecordId,
  participantId: z.string().min(1),                  // the party's id within the transaction
  scopes: z.array(z.enum(PARTICIPANT_SCOPES)).min(1),
  documentIds: z.array(RecordId).min(1).optional(),
}).refine((m) => !m.scopes.includes("documents") || m.documentIds, { path: ["documentIds"], message: "name the documents a participant may see" })
  .refine((m) => !m.scopes.includes("documents") || m.humanPresent, { path: ["humanPresent"], message: "granting documents needs the person present" });
/** The borrower agrees to a change to their rate lock that costs them something or changes the rate: an extension, a float-down, a relock. */
export const LockChange = z.object({ ...Base, type: z.literal("lock_change"),
  lockId: RecordId,
  change: z.enum(["extended", "float_down", "relocked"]),
  newExpiresAt: IsoDateTime.optional(),             // the lock's new expiry (the mandate's own expiry is expiresAt)
  noteRate: z.number().optional(),
  costCents: z.number().int().nonnegative().optional(),
  pointsChange: z.number().optional(),
});
/** Accept a specific quote's lock, bound to the quote's hash. */
export const LockAcceptance = z.object({ ...Base, type: z.literal("lock_acceptance"),
  quoteId: RecordId, quoteHash: z.string(), lockDays: z.number().int().positive(),
});

/** The person stands behind this exact text (an explanation an agent may have drafted). */
export const Attestation = z.object({ ...Base, type: z.literal("attestation"),
  applicationId: RecordId.optional(), requestId: RecordId.optional(), requestKey: z.string(), textHash: z.string(),
});

/**
 * After receiving a Loan Estimate, the person intends to proceed with it (bound to the Loan Estimate's hash). It names
 * the quote, or (1.1.0) for a Loan Estimate the lender delivered outside the protocol, the provider, and optionally the
 * application. One that names no quote needs the person present: an agent never states intent to proceed alone on a
 * Loan Estimate the protocol didn't carry. Withdrawn with a revocation naming it (withdraw_intent_to_proceed).
 */
export const IntentToProceed = z.object({ ...Base, type: z.literal("intent_to_proceed"),
  quoteId: RecordId.optional(), providerId: RecordId.optional(), applicationId: RecordId.optional(), loanEstimateHash: z.string(),
}).refine((m) => m.quoteId != null || m.providerId != null, { path: ["quoteId"], message: "an intent to proceed names a quote or, for a Loan Estimate delivered outside the protocol, a provider" })
  .refine((m) => m.quoteId != null || m.humanPresent, { path: ["humanPresent"], message: "an intent to proceed that names no quote needs the person present" });

/** The person withdraws an earlier consent. Signed by the person; they needn't be present for an agent to deliver it. */
export const Revocation = z.object({ ...Base, type: z.literal("revocation"),
  revokesMandateId: z.string(), applicationId: RecordId.optional(), providerId: RecordId.optional(), reason: z.string().optional(),
});

/** Every digest a mandate can carry: from 0.61.0 each names its algorithm ("sha256:<hex>"). */
const MANDATE_DIGESTS = ["disclosures[].contentHash", "disclosure.sha256", "preSigningSha256", "quoteHash", "textHash", "loanEstimateHash"];
export const MandateClaims = z.discriminatedUnion("type", [IntentMandate, DataSharingConsent, DisclosureAcknowledgment, LockAcceptance, Attestation, IntentToProceed, Revocation, EsignConsent, DocumentSignature, CreditAuthorization, ParticipantAccess, LockChange])
  .superRefine((c, ctx) => digestsNameAlgorithm(c, MANDATE_DIGESTS, ctx));
export type MandateClaimsT = z.infer<typeof MandateClaims>;
export type MandateClaims = z.infer<typeof MandateClaims>;

/** JwsMandate, the signed token a request carries, is in ./jws. */
/**
 * A mandate signed with a passkey (WebAuthn, ES256). The claims are carried as canonical JSON (base64url); their sha256
 * is the WebAuthn challenge, so the passkey's signature over authenticatorData || sha256(clientDataJSON) commits to
 * exactly these claims. User verification (Face ID, a fingerprint, a PIN) proves the person was present.
 */
export const WebAuthnMandate = z.object({
  schemaVersion: SchemaVersionTag,
  format: z.enum(["webauthn", "webauthn-es256"]),
  claims: z.string().min(1),                  // base64url of the claims' canonical JSON
  credentialId: z.string().min(1),            // the passkey, as bound to the person (person-key-binding)
  authenticatorData: z.string().min(1),       // base64url
  clientDataJSON: z.string().min(1),          // base64url
  signature: z.string().min(1),               // base64url, DER as WebAuthn returns it
});
/**
 * A consent the host attests to: the publisher or enroller signs, as itself, that the person did this in its signed-in
 * session, with how they were verified and the hash of exactly what they were shown. It never claims to be the
 * person's own signature, and carries the assurance level host_attested so everyone can see which it is.
 */
export const HostAttestedMandate = z.object({ schemaVersion: SchemaVersionTag, format: z.enum(["host-attested", "host-attested-es256"]), token: z.string(),
  /** The host's ML-DSA signatures over the same attestation, as compact JWSs (0.68.0: required from PQ_REQUIRED_FROM). */
  cosignatures: z.array(z.string()).min(1).max(3).optional() });
export const SignedMandate = z.discriminatedUnion("format", [JwsMandate, WebAuthnMandate, HostAttestedMandate]);
export type SignedMandate = z.infer<typeof SignedMandate>;

/** How the person was verified in the host's session, from weakest to strongest. */
export const ATTESTED_VERIFICATION = ["email_verified", "phone_verified", "bank_account_verified", "document_and_selfie", "in_person"] as const;
export const HostAttestation = z.object({
  host: z.object({ domain: z.string().min(1), name: z.string().min(1) }),
  sessionId: z.string().min(1),                       // the host's authenticated session
  verifiedBy: z.enum(ATTESTED_VERIFICATION),
  at: IsoDateTime,
  personPresent: z.boolean(),
  screenSha256: Digest,   // the exact screen and disclosure text the person agreed to; the name is historical, the value names its algorithm
  /**
   * A fresh authentication at the moment of consenting ("confirm it's you"): how, and when. The sign-in itself counts
   * when it falls within the window, so a shopper who signs in and shares straight away isn't asked again.
   */
  stepUp: z.object({ method: z.enum(["email_code", "magic_link", "sms_code", "totp", "passkey", "password"]), at: IsoDateTime }).optional(),
});
/** How recent a step-up must be, before the consent it supports. */
export const STEP_UP_WINDOW_MINUTES = 15;
export type HostAttestationT = z.infer<typeof HostAttestation>;
export type Assurance = "person_key" | "host_attested";
export type IntentMandate = z.infer<typeof IntentMandate>;
export type DataSharingConsent = z.infer<typeof DataSharingConsent>;
export type DisclosureAcknowledgment = z.infer<typeof DisclosureAcknowledgment>;
export type EsignConsent = z.infer<typeof EsignConsent>;
export type DocumentSignature = z.infer<typeof DocumentSignature>;
export type CreditAuthorization = z.infer<typeof CreditAuthorization>;
export type ParticipantAccess = z.infer<typeof ParticipantAccess>;
export type LockChange = z.infer<typeof LockChange>;
export type LockAcceptance = z.infer<typeof LockAcceptance>;
export type Attestation = z.infer<typeof Attestation>;
export type IntentToProceed = z.infer<typeof IntentToProceed>;
export type Revocation = z.infer<typeof Revocation>;
export type MandateClaimsInput = z.input<typeof MandateClaims>;
export type WebAuthnMandate = z.infer<typeof WebAuthnMandate>;
export type HostAttestedMandate = z.infer<typeof HostAttestedMandate>;
export type SignedMandateInput = z.input<typeof SignedMandate>;

// 0.113.0: here, with no node: import, so the edge signer checks an attestation as verifyMandate does
/**
 * Where host attestation isn't enough, or needs more: a delegated action (an intent mandate) needs the person's own key,
 * since nobody is present to click; a person-present claim needs the person present; sharing an SSN or raw
 * transactions, or a hard credit pull, needs the person present and a fresh step-up authentication (within
 * STEP_UP_WINDOW_MINUTES before the consent). Verification beyond email is recommended, not required. Lenders can
 * require more (provider profile `minimumAssurance`).
 */
export function attestationIssue(c: MandateClaimsT, a: HostAttestationT): string | undefined {
  if (c.type === "intent") return "A delegated action needs the person's own key, not a host's attestation.";
  if (c.humanPresent && !a.personPresent) return "The consent says the person was present; the host's attestation doesn't.";
  // the attestation is of this consent: made when it was issued, so an old attested moment (and its old step-up) can't be paired with a new consent
  if (Math.abs(Date.parse(a.at) - Date.parse(c.issuedAt)) > 5 * 60_000) return `The host's attestation is from ${a.at}, not when the consent was issued (${c.issuedAt}).`;
  const sensitive = (c.type === "data_sharing_consent" && (c.ssn || !!c.transactions)) || (c.type === "credit_authorization" && c.pull === "hard");
  if (sensitive && !a.personPresent) return "Sharing an SSN or raw transactions, or a hard credit pull, needs the person present.";
  if (sensitive) {
    const gap = a.stepUp ? (Date.parse(a.at) - Date.parse(a.stepUp.at)) / 60000 : Infinity;
    if (!(gap >= 0 && gap <= STEP_UP_WINDOW_MINUTES)) return `Sharing an SSN or raw transactions, or a hard credit pull, needs a fresh authentication (step-up) within ${STEP_UP_WINDOW_MINUTES} minutes before consenting.`;
  }
  return undefined;
}
