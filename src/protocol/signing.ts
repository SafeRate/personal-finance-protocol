/**
 * E-signature: a provider asks borrowers to sign documents, and gets back proof they did.
 *
 * The protocol doesn't sign documents itself or favor a signing service. A signature request binds each document by
 * the hash of the exact file to be signed (the pre-signing hash) and says who signs which fields. Proof comes back in
 * one of two ways:
 *  - native: each signer signs a `document_signature` mandate over the pre-signing hash with their own key, after an
 *    `esign_consent` mandate, so anyone can verify it without trusting a service;
 *  - evidence: any e-signature service reports what happened (who, how they were authenticated, when they consented
 *    and signed, the pre-signing and sealed hashes, how the document was prepared, and its audit trail's hash-chain head).
 *
 * A signer can only sign the pre-signing hash: the sealed document's hash exists only after everyone has signed.
 *
 * Every field named sha256 or ...Sha256 here is a digest whose name is historical: the value names its algorithm
 * ("sha256:<hex>", "sha384:<hex>", ...). Records written for 0.61.0 or later must prefix it; earlier ones may hold
 * bare 64-character hex, which means sha256, and the two forms of one sha256 compare equal.
 */
import { z } from "zod";
import { Hostname, IsoDateTime, RecordId, SchemaVersion, Digest as Sha256, digestsNameAlgorithm, sameDigest, writtenFor, SINCE_0_67 } from "../core/primitives";
import { canonicalHash, canonicalHashMatches } from "./mandates";
import { checkSigned, signClaims, signedIssue, Cosignatures, type SignKey, type Signer } from "./signatures";
import type { SigningKey } from "./registry";
import { SignedMandate, JwsMandate } from "./mandates";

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

/** The evidence as signed: everything but its signatures. */
const evidenceBody = (e: Omit<SignatureEvidenceT, "signature" | "cosignatures">) => ({ ...e, signature: undefined, cosignatures: undefined });
const evidenceClaims = (e: Omit<SignatureEvidenceT, "signature" | "cosignatures">) =>
  ({ typ: "pf-signature-evidence", signatureRequestId: e.signatureRequestId, envelopeId: e.envelopeId, evidenceHash: canonicalHash(evidenceBody(e)) });

/** The service signs its evidence with one of its keys (ES256 or ML-DSA); `also` cosigns it with more keys (a hybrid record). */
export function signEvidence(e: z.input<typeof SignatureEvidence> | Omit<z.input<typeof SignatureEvidence>, "signature">, key: SignKey, kid: string, also: Signer[] = []): SignatureEvidenceT {
  // hash the evidence as the schema reads it (defaults filled in), so the checker hashes the same thing
  const { cosignatures: _, ...normal } = SignatureEvidence.parse({ ...e, signature: { format: "jws", token: "pending" }, cosignatures: undefined });
  return { ...normal, ...signClaims("pf-evidence+jwt", evidenceClaims(normal), { key, kid }, also) };
}

/**
 * Problems with the service's signatures on evidence, against the keys that service lists at its domain: each by one of
 * its keys valid at `at`, over the same claims, covering every algorithm its keyring requires (checkSigned).
 */
export function evidenceSignatureIssues(e: SignatureEvidenceT, serviceKeys: Record<string, SigningKey> | undefined, at: string): string[] {
  if (!serviceKeys) return [`${e.service.domain} isn't a signing service this router knows the keys of`];
  // judged at the verifier's time: a service key retired or reported compromised signs nothing more
  const r = checkSigned({ format: "jws", token: e.signature.token }, e.cosignatures, serviceKeys, at, `${e.service.domain}'s`, "pf-evidence+jwt");
  if (!r.ok) return [signedIssue(r.issue, "the evidence", e.service.domain, "the signing service's")];
  const got = r.primary.claims;
  return canonicalHashMatches(got.evidenceHash, evidenceBody(e)) && got.signatureRequestId === e.signatureRequestId ? [] : ["the evidence changed after the service signed it"];
}

/**
 * Problems with evidence for a request: the same test flag; every document's pre-signing hash the request's; and for a
 * completed envelope, every signer who hasn't declined (where a decline ends only that signer's part) signed, consented
 * to the request's disclosure or holds a standing consent, in order when routing is sequential, before it expired.
 */
export function evidenceIssues(req: SignatureRequestT, e: SignatureEvidenceT): string[] {
  const out: string[] = [];
  if (e.signatureRequestId !== req.id) out.push("the evidence is for a different request");
  if (e.test !== req.test) out.push(req.test ? "a test request takes only test evidence" : "test evidence can't complete a real request");
  for (const d of req.documents) {
    const got = e.documents.find((x) => x.documentId === d.id);
    if (!got) out.push(`no evidence for ${d.id}`);
    else if (!sameDigest(got.preSigningSha256, d.sha256)) out.push(`${d.id} was signed in a different version from the one requested`);
    else if (got.uploadedSha256 && d.uploadedSha256 && !sameDigest(got.uploadedSha256, d.uploadedSha256)) out.push(`${d.id} was prepared from a different upload`);
  }
  for (const d of e.documents) if (!req.documents.some((x) => x.id === d.documentId)) out.push(`${d.documentId} wasn't in the request`);
  const t = (x: string) => Date.parse(x), opened = t(req.createdAt), closed = Math.min(t(req.expiresAt), t(e.endedAt));
  for (const s of e.signers) {
    if (!req.signers.some((x) => x.personId === s.personId)) out.push(`${s.personId} isn't a signer`);
    if (s.consentDisclosure && !sameDigest(s.consentDisclosure.sha256, req.esignDisclosure.sha256)) out.push(`${s.personId} consented to a different E-SIGN disclosure`);
    for (const [what, at] of [["signed", s.signedAt], ["declined", s.declinedAt], ["consented", s.consentedAt]] as const)
      if (at && (t(at) < opened || t(at) > closed)) out.push(`${s.personId} ${what} at ${at}, outside the request (${req.createdAt} to ${t(req.expiresAt) < t(e.endedAt) ? req.expiresAt : e.endedAt})`);
    // what a signer filled in or attached goes on one of their own fields
    for (const a of s.attachments) if (!req.fields.some((f) => f.key === a.fieldKey && f.signer === s.personId)) out.push(`${s.personId} filled in ${a.fieldKey}, which isn't one of their fields`);
  }
  if (e.outcome === "completed") {
    const declined = (id: string) => e.signers.find((x) => x.personId === id)?.declinedAt;
    if (req.onDecline === "ends_for_all" && e.signers.some((s) => s.declinedAt)) out.push("a decline ends this request for everyone, so it can't complete");
    for (const s of req.signers) {
      const got = e.signers.find((x) => x.personId === s.personId);
      if (req.onDecline === "ends_for_signer" && declined(s.personId)) continue;
      if (!got?.signedAt) out.push(`${s.personId} didn't sign`);
    }
    if (!req.signers.some((s) => e.signers.find((x) => x.personId === s.personId)?.signedAt)) out.push("no one signed, so it can't be completed");
    if (req.routing === "sequential") {
      const byOrder = [...req.signers].sort((a, b) => a.order! - b.order!).map((s) => e.signers.find((x) => x.personId === s.personId)?.signedAt).filter(Boolean) as string[];
      if (byOrder.some((x, i) => i > 0 && t(x) < t(byOrder[i - 1]))) out.push("signed out of order");   // as instants: precision varies
    }
    if (t(e.endedAt) > t(req.expiresAt)) out.push("completed after the request expired");
  }
  return out;
}

