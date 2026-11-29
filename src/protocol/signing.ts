/**
 * E-signature: a provider asks borrowers to sign documents, and gets back proof they did.
 *
 * The protocol doesn't sign documents itself or favour a signing service. A signature request binds each document by
 * the hash of the exact file to be signed (the pre-signing hash) and says who signs which fields. Proof comes back in
 * one of two ways:
 *  - native: each signer signs a `document_signature` mandate over the pre-signing hash with their own key, after an
 *    `esign_consent` mandate, so anyone can verify it without trusting a service;
 *  - evidence: any e-signature service reports what happened (who, how they were authenticated, when they consented
 *    and signed, the pre-signing and sealed hashes, how the document was prepared, and its audit trail's hash-chain head).
 *
 * A signer can only sign the pre-signing hash: the sealed document's hash exists only after everyone has signed.
 */
import { z } from "zod";
import { Hostname, IsoDateTime, RecordId, SchemaVersion } from "../core/primitives";
import { SignedMandate } from "./mandates";

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/, "a lowercase hex sha256");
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

/** The E-SIGN disclosure a person consents to, by version and by the hash of its exact text. */
export const DisclosureRef = z.object({ version: z.string().min(1), sha256: Sha256 });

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
  status: z.enum(["sent", "completed", "declined", "voided", "expired"]).default("sent"),
  /**
   * Any signer declining ends it for everyone. A signer who wants paper withdraws their E-SIGN consent as they decline;
   * the signing service records when, and the provider must stop delivering to them electronically.
   */
  declined: z.object({ personId: RecordId, reason: z.string().min(1), at: IsoDateTime, esignWithdrawnAt: IsoDateTime.optional() }).optional(),
  voided: z.object({ reason: z.string().min(1), at: IsoDateTime }).optional(),
}).superRefine((r, ctx) => {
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
  if (r.status === "declined" && !r.declined) issue(["declined"], "a declined request says who declined and why");
  if (r.status === "voided" && !r.voided) issue(["voided"], "a voided request says why");
  if (r.expiresAt <= r.createdAt) issue(["expiresAt"], "expires after it's created");
});
export type SignatureRequestT = z.infer<typeof SignatureRequest>;

/** How a signer proved who they were before signing. */
export const SIGNER_AUTH = ["email_code", "email_link", "federated_sign_in", "organization_sso", "sms_code", "passkey", "person_key"] as const;

/**
 * What an e-signature service reports for a completed request. A provider checks each pre-signing hash against the
 * request, and keeps the sealed document whose hash is given here.
 */
export const SignatureEvidence = z.object({
  schemaVersion: SchemaVersion,
  signatureRequestId: RecordId,
  service: z.object({ name: z.string().min(1), domain: Hostname }),
  envelopeId: z.string().min(1),
  documents: z.array(z.object({
    documentId: z.string().min(1),
    uploadedSha256: Sha256.optional(),                  // the file as the provider uploaded it, when preparation changed it
    preSigningSha256: Sha256,                           // what the signers signed
    sealedSha256: Sha256,                               // the completed file: filled fields, completion pages, and any seal
    preparation: z.array(z.string().min(1)).default([]),
  })).min(1),
  signers: z.array(z.object({
    personId: RecordId,
    authenticatedBy: z.array(z.enum(SIGNER_AUTH)).min(1),
    consentedAt: IsoDateTime,
    consentDisclosure: DisclosureRef,
    signedAt: IsoDateTime,
    /** Native signatures, when the signer has a key: one document_signature mandate per document. */
    mandates: z.array(SignedMandate).default([]),
    attachments: z.array(z.object({ fieldKey: z.string(), sha256: Sha256 })).default([]),
  })).min(1),
  /** A seal over the completed file, e.g. a PAdES document signature with an RFC 3161 timestamp. */
  seal: z.object({ format: z.enum(["pades", "other"]), timestamped: z.boolean(), sealedAt: IsoDateTime.optional() }).optional(),
  /** The audit trail is a hash chain; its head commits to every record. */
  auditTrail: z.object({ headSha256: Sha256, records: z.number().int().min(1), ref: z.url().optional() }),
  completedAt: IsoDateTime,
}).superRefine((e, ctx) => {
  e.signers.forEach((s, i) => { if (s.signedAt < s.consentedAt) ctx.addIssue({ code: "custom", path: ["signers", i, "signedAt"], message: "consent comes before signing" }); });
});
export type SignatureEvidenceT = z.infer<typeof SignatureEvidence>;

/** Problems with evidence for a request: every signer present, every document's pre-signing hash the request's, the same disclosure. */
export function evidenceIssues(req: SignatureRequestT, e: SignatureEvidenceT): string[] {
  const out: string[] = [];
  if (e.signatureRequestId !== req.id) out.push("the evidence is for a different request");
  for (const d of req.documents) {
    const got = e.documents.find((x) => x.documentId === d.id);
    if (!got) out.push(`no evidence for ${d.id}`);
    else if (got.preSigningSha256 !== d.sha256) out.push(`${d.id} was signed in a different version from the one requested`);
    else if (got.uploadedSha256 && d.uploadedSha256 && got.uploadedSha256 !== d.uploadedSha256) out.push(`${d.id} was prepared from a different upload`);
  }
  for (const s of req.signers) {
    const got = e.signers.find((x) => x.personId === s.personId);
    if (!got) { out.push(`${s.personId} didn't sign`); continue; }
    if (got.consentDisclosure.sha256 !== req.esignDisclosure.sha256) out.push(`${s.personId} consented to a different E-SIGN disclosure`);
  }
  if (req.routing === "sequential") {
    const byOrder = [...req.signers].sort((a, b) => a.order! - b.order!).map((s) => e.signers.find((x) => x.personId === s.personId)?.signedAt);
    if (byOrder.some((t, i) => i > 0 && t && byOrder[i - 1] && t < byOrder[i - 1]!)) out.push("signed out of order");
  }
  if (e.completedAt > req.expiresAt) out.push("completed after the request expired");
  return out;
}

