/**
 * What a provider signs on a prequalification or preapproval letter (0.117.0, moved from prequal.ts so the edge signer
 * can sign one): the letter's id, provider and expiry, and a hash of the whole letter. No node: imports.
 */
import { canonicalHash } from "../core/canonical";
import type { PrequalLetterT } from "./prequalSchema";

export const LETTER_TYP = "pf-letter+jwt";

export const letterClaims = (l: Omit<PrequalLetterT, "signature" | "cosignatures">) =>
  ({ typ: "pf-prequal-letter", letterId: l.id, providerId: l.providerId, expiresAt: l.expiresAt, letterHash: canonicalHash({ ...l, signature: undefined, cosignatures: undefined }) });
