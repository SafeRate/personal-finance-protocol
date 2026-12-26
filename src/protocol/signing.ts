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

// The claims over evidence live in evidenceClaims.ts (0.95.0), with no zod, so the records signer signs the same ones.
import { evidenceBody, evidenceClaims, EVIDENCE_TYP } from "./evidenceClaims";
export { evidenceBody, evidenceClaims, withEvidenceDefaults, EVIDENCE_TYP } from "./evidenceClaims";
export * from "./signingSchema";
import { SignatureEvidence, type SignatureEvidenceT, type SignatureRequestT } from "./signingSchema";

/** The service signs its evidence with one of its keys (ES256 or ML-DSA); `also` cosigns it with more keys (a hybrid record). */
export function signEvidence(e: z.input<typeof SignatureEvidence> | Omit<z.input<typeof SignatureEvidence>, "signature">, key: SignKey, kid: string, also: Signer[] = []): SignatureEvidenceT {
  // hash the evidence as the schema reads it (defaults filled in), so the checker hashes the same thing
  const { cosignatures: _, ...normal } = SignatureEvidence.parse({ ...e, signature: { format: "jws", token: "pending" }, cosignatures: undefined });
  return { ...normal, ...signClaims(EVIDENCE_TYP, evidenceClaims(normal), { key, kid }, also) };
}

/**
 * Problems with the service's signatures on evidence, against the keys that service lists at its domain: each by one of
 * its keys valid at `at`, over the same claims, covering every algorithm its keyring requires (checkSigned).
 */
export function evidenceSignatureIssues(e: SignatureEvidenceT, serviceKeys: Record<string, SigningKey> | undefined, at: string): string[] {
  if (!serviceKeys) return [`${e.service.domain} isn't a signing service this router knows the keys of`];
  // judged at the verifier's time: a service key retired or reported compromised signs nothing more
  const r = checkSigned({ format: "jws", token: e.signature.token }, e.cosignatures, serviceKeys, at, `${e.service.domain}'s`, EVIDENCE_TYP);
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

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
