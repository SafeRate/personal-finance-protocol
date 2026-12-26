/**
 * The schemas from signing.ts (0.102.0), with nothing from node:, so personal-finance-protocol/schemas loads them in a
 * Worker or browser. signing.ts re-exports them.
 */
import { z } from "zod";
import { Hostname, IsoDateTime, RecordId, SchemaVersion, Digest as Sha256, digestsNameAlgorithm, writtenFor, SINCE_0_67 } from "../core/primitives";
import { Cosignatures, JwsMandate } from "./jws";
import { SignedMandate } from "./mandatesSchema";
const Fraction = z.number().min(0).max(1);

/** Where a field sits: page-relative fractions from the top-left, so it survives any rendering size. */
const Placement = z.object({ page: z.number().int().min(1), x: Fraction, y: Fraction, width: Fraction, height: Fraction })
  .refine((p) => p.x + p.width <= 1 && p.y + p.height <= 1, { message: "the field stays on the page" });

export const SignatureField = z.object({
  key: z.string().min(1),
  kind: z.enum(["signature", "initials", "date_signed", "text", "checkbox", "attachment"]),
  documentId: z.string().min(1),
  signer: RecordId,                                     // the person who fills it
  required: z.boolean().default(true),
  label: z.string().optional(),
  placement: Placement,
});

export const SIGNER_ROLES = ["borrower", "coborrower", "cosigner", "guarantor", "seller", "other"] as const;

/**
 * The E-SIGN disclosure a person consents to, by version and by the sha256 of its exact text: the UTF-8 bytes, with LF
 * line endings and no byte-order mark, as served at `url` when one is given, so anyone can fetch it and check the hash.
 */
export const DisclosureRef = z.object({ version: z.string().min(1), sha256: Sha256, url: z.url().optional() });

export const SignatureRequest = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  providerId: RecordId,
  applicationId: RecordId.optional(),
  requestId: RecordId.optional(),                       // the quote request, when its borrowers' notification channels should be used
  documents: z.array(z.object({
    id: z.string().min(1),
    title: z.string().min(1),
    kind: z.enum(["loan_estimate", "disclosure", "authorization", "application", "agreement", "other"]),
    pages: z.number().int().min(1),
    /** The exact file the signers see and sign: the pre-signing hash. */
    sha256: Sha256,
    /** The file as the provider uploaded it, when preparation changed it, and what changed (e.g. scripts removed, form fields flattened). */
    uploadedSha256: Sha256.optional(),
    preparation: z.array(z.string().min(1)).default([]),
  })).min(1),
  signers: z.array(z.object({ personId: RecordId, role: z.enum(SIGNER_ROLES), order: z.number().int().min(1).optional() })).min(1),
  routing: z.enum(["parallel", "sequential"]).default("parallel"),
  /** People who get the completed copy and sign nothing. Personal data, kept to who must have it. */
  cc: z.array(z.object({ name: z.string().min(1), email: z.email() })).default([]),
  fields: z.array(SignatureField).min(1),
  /** The E-SIGN disclosure each signer must consent to first (15 U.S.C. 7001(c)). */
  esignDisclosure: DisclosureRef,
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
  /**
   * What one signer declining does: ends the request for every signer, or only for that signer while the others go on.
   * Which applies is the provider's (and its counsel's) decision, so every request states it.
   */
  onDecline: z.enum(["ends_for_all", "ends_for_signer"]),
  /** A test: not a legal record. Only test evidence completes it, and test evidence completes nothing else. */
  test: z.boolean().default(false),
  status: z.enum(["sent", "completed", "declined", "voided", "expired"]).default("sent"),
  /**
   * Any signer declining ends it for everyone. A signer who wants paper withdraws their E-SIGN consent as they decline;
   * the signing service records when, and the provider must stop delivering to them electronically.
   */
  declines: z.array(z.object({ personId: RecordId, reason: z.string().min(1), at: IsoDateTime, esignWithdrawnAt: IsoDateTime.optional() })).default([]),
  voided: z.object({ reason: z.string().min(1), at: IsoDateTime }).optional(),
}).superRefine((r, ctx) => {
  digestsNameAlgorithm(r, ["documents[].sha256", "documents[].uploadedSha256", "esignDisclosure.sha256"], ctx);   // 0.61.0: a digest names its algorithm
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const people = new Set(r.signers.map((s) => s.personId)), docs = new Map(r.documents.map((d) => [d.id, d]));
  if (people.size !== r.signers.length) issue(["signers"], "each person signs once");
  if (docs.size !== r.documents.length) issue(["documents"], "each document has its own id");
  if (new Set(r.fields.map((f) => f.key)).size !== r.fields.length) issue(["fields"], "each field has its own key");
  r.fields.forEach((f, i) => {
    if (!people.has(f.signer)) issue(["fields", i, "signer"], "a field is filled by one of the signers");
    const d = docs.get(f.documentId);
    if (!d) issue(["fields", i, "documentId"], "a field is on one of the documents");
    else if (f.placement.page > d.pages) issue(["fields", i, "placement", "page"], `the document has ${d.pages} pages`);
  });
  for (const s of r.signers) if (!r.fields.some((f) => f.signer === s.personId && (f.kind === "signature" || f.kind === "initials")))
    issue(["fields"], `${s.personId} has nothing to sign or initial`);
  r.documents.forEach((d, i) => { if (d.preparation.length && !d.uploadedSha256) issue(["documents", i, "uploadedSha256"], "say what was uploaded when preparation changed it"); });
  if (r.routing === "sequential" && (r.signers.some((s) => s.order == null) || new Set(r.signers.map((s) => s.order)).size !== r.signers.length))
    issue(["signers"], "sequential signing gives every signer its own order");
  if (r.status === "declined" && !r.declines.length) issue(["declines"], "a declined request says who declined and why");
  if (r.declines.some((d) => !people.has(d.personId))) issue(["declines"], "only signers decline");
  if (r.onDecline === "ends_for_all" && r.declines.length > 1) issue(["declines"], "when one decline ends it for everyone, there's one decline");
  if (r.status === "voided" && !r.voided) issue(["voided"], "a voided request says why");
  if (Date.parse(r.expiresAt) <= Date.parse(r.createdAt)) issue(["expiresAt"], "expires after it's created");
});
export type SignatureRequest = z.infer<typeof SignatureRequest>;
export type SignatureRequestT = z.infer<typeof SignatureRequest>;

/** How a signer proved who they were before signing. */
export const SIGNER_AUTH = ["email_code", "email_link", "federated_sign_in", "organization_sso", "sms_code", "passkey", "person_key"] as const;

/**
 * What an e-signature service reports about a signature request: completed, or declined, voided or expired. A provider
 * checks each pre-signing hash against the request and keeps the sealed document whose hash is given here.
 *
 * The service signs it (`signature`, a JWS over its canonical hash with a key the service lists at its own domain), so
 * it can't be forged by whoever passes it on. Each signer's `personId` is what the requester told the service: the
 * service identified the signer its own way (`authenticatedBy`), and only a native signature with the person's own
 * key ties the signature to that person.
 */
export const SignatureEvidence = z.object({
  schemaVersion: SchemaVersion,
  signatureRequestId: RecordId,
  outcome: z.enum(["completed", "declined", "voided", "expired"]),
  test: z.boolean().default(false),
  service: z.object({ name: z.string().min(1), domain: Hostname }),
  envelopeId: z.string().min(1),
  documents: z.array(z.object({
    documentId: z.string().min(1),
    uploadedSha256: Sha256.optional(),                  // the file as the provider uploaded it, when preparation changed it
    preSigningSha256: Sha256,                           // what the signers signed
    sealedSha256: Sha256.optional(),                    // the completed file (filled fields, completion pages, any seal); completed only
    preparation: z.array(z.string().min(1)).default([]),
  })).min(1),
  signers: z.array(z.object({
    personId: RecordId,                                 // as the requester gave it
    authenticatedBy: z.array(z.enum(SIGNER_AUTH)).min(1),
    /** Consent collected by the service for this envelope... */
    consentedAt: IsoDateTime.optional(),
    consentDisclosure: DisclosureRef.optional(),
    /** ...or the person's standing PFP esign_consent mandate the service honored instead. */
    consentMandateId: z.string().min(1).optional(),
    signedAt: IsoDateTime.optional(),
    declinedAt: IsoDateTime.optional(),
    declineReason: z.string().min(1).optional(),
    esignWithdrawnAt: IsoDateTime.optional(),           // the signer withdrew E-SIGN consent (wanting paper)
    /** Native signatures, when the signer has a key: one document_signature mandate per document. */
    mandates: z.array(SignedMandate).default([]),
    attachments: z.array(z.object({ fieldKey: z.string(), sha256: Sha256 })).default([]),
  })),
  /** A seal over the completed file, e.g. a PAdES document signature with an RFC 3161 timestamp. */
  seal: z.object({ format: z.enum(["pades", "other"]), timestamped: z.boolean(), sealedAt: IsoDateTime.optional() }).optional(),
  /** The audit trail is a hash chain; its head commits to every record. */
  auditTrail: z.object({ headSha256: Sha256, records: z.number().int().min(1), ref: z.url().optional() }),
  endedAt: IsoDateTime,                                 // when it completed, was declined, voided, or expired
  signature: JwsMandate,                             // the service's JWS over the evidence
  /**
   * More signatures by the service over the same claims, with other keys (a hybrid record: ES256 and ML-DSA). Every one
   * must verify, and a service whose keyring requires ML-DSA must have signed with it here or in `signature`.
   */
  cosignatures: Cosignatures.optional(),
}).superRefine((e, ctx) => {
  digestsNameAlgorithm(e, ["documents[].uploadedSha256", "documents[].preSigningSha256", "documents[].sealedSha256", "signers[].consentDisclosure.sha256",
    "signers[].attachments[].sha256", "auditTrail.headSha256"], ctx);   // 0.61.0: a digest names its algorithm
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  // the signers who took part; from 0.67.0 a voided or expired envelope no one took part in lists none
  if (!e.signers.length && !(writtenFor(e.schemaVersion, SINCE_0_67) && (e.outcome === "voided" || e.outcome === "expired")))
    issue(["signers"], writtenFor(e.schemaVersion, SINCE_0_67) ? "a completed or declined envelope lists the signers who took part" : "list the signers who took part");
  e.signers.forEach((s, i) => {
    if (!s.consentMandateId && (!s.consentedAt || !s.consentDisclosure) && (s.signedAt || s.esignWithdrawnAt)) issue(["signers", i], "a signer consents (here, or by a standing consent) before signing");
    if (s.signedAt && s.consentedAt && Date.parse(s.signedAt) < Date.parse(s.consentedAt)) issue(["signers", i, "signedAt"], "consent comes before signing");
    if (s.signedAt && s.declinedAt) issue(["signers", i], "a signer signs or declines, not both");
    if (s.declinedAt && !s.declineReason) issue(["signers", i, "declineReason"], "a decline says why");
  });
  if (e.outcome === "completed" && e.documents.some((d) => !d.sealedSha256)) issue(["documents"], "a completed envelope gives each sealed file's hash");
  if (e.outcome !== "completed" && e.documents.some((d) => d.sealedSha256)) issue(["documents"], "only a completed envelope has sealed files");
  if (e.outcome === "declined" && !e.signers.some((s) => s.declinedAt)) issue(["signers"], "a declined envelope says who declined");
});
export type SignatureEvidence = z.infer<typeof SignatureEvidence>;
export type SignatureEvidenceT = z.infer<typeof SignatureEvidence>;
export type SignatureField = z.infer<typeof SignatureField>;
export type DisclosureRef = z.infer<typeof DisclosureRef>;
export type SignatureRequestInput = z.input<typeof SignatureRequest>;
export type SignatureEvidenceInput = z.input<typeof SignatureEvidence>;
