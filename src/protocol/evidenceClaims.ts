/**
 * What a signing service signs over its evidence (0.95.0, from signing.ts), with no zod, so the records signer
 * (personal-finance-protocol/signer/records) signs evidence with the same claims evidenceSignatureIssues checks: its
 * type, EVIDENCE_TYP, and the claims over the evidence hashed as the schema reads it, defaults filled in.
 *
 * withEvidenceDefaults fills the schema's defaults (test, each document's preparation, each signer's mandates and
 * attachments) without zod. test/entries.test.ts holds it to SignatureEvidence.parse on the conformance fixtures, so a
 * default added to the schema can't be missed here.
 */
import { canonicalHash } from "../core/canonical";

export const EVIDENCE_TYP = "pf-evidence+jwt";

type Evidence = Record<string, unknown> & { signatureRequestId: string; envelopeId: string };
/** The evidence with the schema's defaults filled in, as SignatureEvidence.parse would leave them. */
export function withEvidenceDefaults<T extends Evidence>(e: T): T {
  const docs = Array.isArray(e.documents) ? (e.documents as Record<string, unknown>[]).map((d) => ({ ...d, preparation: d.preparation ?? [] })) : e.documents;
  const signers = Array.isArray(e.signers) ? (e.signers as Record<string, unknown>[]).map((s) => ({ ...s, mandates: s.mandates ?? [], attachments: s.attachments ?? [] })) : e.signers;
  return { ...e, test: e.test ?? false, documents: docs, signers };
}
/** The evidence as signed: everything but its signatures. */
export const evidenceBody = (e: Evidence) => ({ ...e, signature: undefined, cosignatures: undefined });
/** The claims over evidence (pf-signature-evidence): the request, the envelope and the evidence's hash. Give it with defaults filled in. */
export const evidenceClaims = (e: Evidence) =>
  ({ typ: "pf-signature-evidence", signatureRequestId: e.signatureRequestId, envelopeId: e.envelopeId, evidenceHash: canonicalHash(evidenceBody(e)) });
