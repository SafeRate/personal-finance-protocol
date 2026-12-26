/**
 * Closing: the Closing Disclosure, changed circumstances and revised Loan Estimates, fee tolerances, the waiting
 * periods, the closing itself, funding, rescission, and wire instructions anyone can check.
 *
 * UNDER REVIEW. These records and helpers record facts and compute indicative dates and amounts from Regulation Z
 * (12 CFR 1026.19, 1026.2(a)(6), 1026.23), checked 2026-11-29. They are not a compliance determination: the creditor
 * decides what its disclosures must say and when, applying its own business days where the rule uses them and its own
 * judgment on changed circumstances and tolerances. Pending legal review, they may change in any version.
 */
import { z } from "zod";
import { Cents, IsoDate, IsoDateTime, RecordId, SchemaVersion, Digest as Sha256, digestsNameAlgorithm, zodIssues } from "../core/primitives";
import { canonicalHash, canonicalHashMatches } from "./mandates";
import { checkSigned, Cosignatures, Jws, signClaims, type SignKey, type Signer, unsignedFields } from "./signatures";
import type { SigningKey } from "./registry";
export * from "./closingSchema";
import { WireInstructions, routingNumberValid, type WireInstructionsT } from "./closingSchema";
const wireClaims = (w: Omit<WireInstructionsT, "signature" | "cosignatures">) => ({ typ: "pf-wire-instructions", id: w.id, transactionId: w.transactionId, version: w.version, hash: canonicalHash({ ...w, signature: undefined, cosignatures: undefined }) });

/** An ABA routing number's checksum. */

export function signWireInstructions(w: Omit<z.input<typeof WireInstructions>, "signature" | "cosignatures">, key: SignKey, kid: string, also: Signer[] = []): WireInstructionsT {
  const { cosignatures: _, ...normal } = WireInstructions.parse({ ...w, signature: { format: "jws", token: "pending" } });
  return { ...normal, ...signClaims("pf-wire+jwt", wireClaims(normal), { key, kid }, also) };
}

/** Problems with wire instructions: signed by a key of the issuing institution, unaltered, a valid routing number, and not expired. */
export function verifyWireInstructions(input: unknown, keys: Record<string, SigningKey> | undefined, at: string): string[] {
  const parsed = WireInstructions.safeParse(input);
  if (!parsed.success) return zodIssues(parsed.error);
  const w = parsed.data;
  const extra = unsignedFields(input, w);
  if (extra.length) return [`the instructions carry fields no signature covers (${extra.join(", ")}): don't send money`];
  if (!keys) return [`no keys on file for ${w.issuedBy.institutionId}: don't send money`];
  if (!routingNumberValid(w.beneficiary.routingNumber)) return ["the routing number isn't valid"];
  if (Date.parse(w.issuedAt) > Date.parse(at) + 5 * 60_000) return [`the instructions are dated ${w.issuedAt}, in the future: don't send money`];
  // judged now: a key the institution has retired or reported compromised signs nothing, whatever date it puts on it
  const r = checkSigned(w.signature, w.cosignatures, keys, at, `${w.issuedBy.institutionId}'s`, "pf-wire+jwt");
  if (!r.ok) return [r.issue.startsWith("signed with a key") ? `not signed with a key of ${w.issuedBy.institutionId}: don't send money` : r.issue === "a signature doesn't verify" ? "the signature doesn't verify: don't send money" : r.issue === "a signature is malformed" ? "the signature is malformed: don't send money" : `${r.issue}: don't send money`];
  if (!canonicalHashMatches(r.primary.claims.hash, { ...w, signature: undefined, cosignatures: undefined })) return ["the instructions changed after they were signed: don't send money"];
  if (Date.parse(w.validUntil) <= Date.parse(at)) return ["these instructions have expired"];
  return [];
}

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
