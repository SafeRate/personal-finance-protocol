/**
 * Prequalification, preapproval, and letters for an offer.
 *
 * A shopper asks a provider to prequalify them: they share identity and income under consent and, where the provider
 * pulls credit, authorize the pull. The provider returns a prequalification: how much it would lend and on what basis.
 * A preapproval is the same record at a higher level: credit pulled and income verified, often with automated
 * underwriting. Neither is a commitment to lend.
 *
 * For a home purchase the shopper then asks for a letter for one offer: a property (or "to be determined") and a price
 * up to what they're approved for, so a seller sees the offer, not the ceiling. The provider signs the letter with a
 * key its own domain lists, so a listing agent can check it's genuine, unaltered, and unexpired.
 */
import { z } from "zod";
import { Cents, IsoDateTime, RecordId, SchemaVersion, Occupancy, zodIssues, Digest, digestsNameAlgorithm, PlainText } from "../core/primitives";
import { canonicalHash, canonicalHashMatches } from "./mandates";
import { checkSigned, Cosignatures, Jws, signClaims, windowOf, type SignKey, type Signer, unsignedFields } from "./signatures";
import type { SigningKey, HostGrant } from "./registry";
import { instant } from "../core/primitives";
export * from "./prequalSchema";
import { PrequalLetter, type PrequalLetterT, type PrequalificationT } from "./prequalSchema";

const letterClaims = (l: Omit<PrequalLetterT, "signature" | "cosignatures">) =>
  ({ typ: "pf-prequal-letter", letterId: l.id, providerId: l.providerId, expiresAt: l.expiresAt, letterHash: canonicalHash({ ...l, signature: undefined, cosignatures: undefined }) });

/** The provider (or its managed host, naming itself in `host`) signs a letter. */
export function signLetter(l: z.input<typeof PrequalLetter> | Omit<z.input<typeof PrequalLetter>, "signature">, key: SignKey, kid: string, also: Signer[] = []): PrequalLetterT {
  const normal = PrequalLetter.parse({ ...l, signature: { format: "jws", token: "pending" }, cosignatures: undefined });
  const { cosignatures: _, ...rest } = normal;
  return { ...rest, ...signClaims("pf-letter+jwt", letterClaims(normal), { key, kid }, also) };
}

/**
 * Problems with a letter, or []: signed with one of the provider's keys (or by its managed host, when the provider's
 * manifest lets the host sign letters), unaltered, valid at `at`, and unexpired.
 */
export function verifyLetter(input: unknown, keys: Record<string, SigningKey>, host: (HostGrant & { letters?: boolean }) | undefined, at: string): string[] {
  const parsed = PrequalLetter.safeParse(input);
  if (!parsed.success) return zodIssues(parsed.error);
  const l = parsed.data;
  const extra = unsignedFields(input, l);
  if (extra.length) return [`the letter carries fields no signature covers (${extra.join(", ")})`];
  let ring = keys;
  if (l.host) {
    if (!host || host.domain !== l.host) return [`${l.host} isn't ${l.providerId}'s managed host`];
    if (!host.letters) return [`${l.providerId}'s managed host can't sign letters`];
    if (host.validUntil && Date.parse(at) >= Date.parse(host.validUntil)) return [`${l.providerId}'s grant to ${l.host} has ended`];
    ring = host.keys;
  }
  if (Date.parse(l.issuedAt) > Date.parse(at) + 5 * 60_000) return [`the letter is dated ${l.issuedAt}, in the future`];
  const r = checkSigned(l.signature, l.cosignatures, ring, at, `${l.providerId}'s`, "pf-letter+jwt");   // judged now, not at the date the letter states
  if (!r.ok) return [r.issue.startsWith("signed with a key") ? `the letter isn't signed with a key of ${l.providerId}` : r.issue === "a signature doesn't verify" ? "the letter's signature doesn't verify" : r.issue.startsWith("a signature is malformed") ? "the letter's signature is malformed" : `the letter: ${r.issue}`];
  if (r.all.some((c) => { const w = windowOf(c.entry); return w.validUntil && Date.parse(l.issuedAt) >= Date.parse(w.validUntil); })) return [`the key had stopped being valid when the letter was issued`];
  if (!canonicalHashMatches(r.primary.claims.letterHash, { ...l, signature: undefined, cosignatures: undefined })) return ["the letter changed after it was signed"];
  if (Date.parse(l.expiresAt) <= Date.parse(at)) return [`the letter expired at ${l.expiresAt}`];
  return [];
}

/** Problems with a letter against the prequalification it comes from: the same provider and level, active, within its amounts. */
export function letterFitsIssues(l: PrequalLetterT, p: PrequalificationT, at: string): string[] {
  const out: string[] = [];
  if (l.prequalificationId !== p.id || l.providerId !== p.providerId) out.push("the letter is for a different prequalification");
  if (p.status !== "active" || instant(p.expiresAt) <= instant(at)) out.push(`the prequalification is ${p.status === "active" ? "expired" : p.status}`);
  if (l.level !== p.level) out.push(`the letter says ${l.level}, the prequalification is ${p.level}`);
  if (l.loanAmountCents > p.maxLoanAmountCents) out.push("the loan amount is over what's approved");
  if (p.maxPurchasePriceCents != null && l.purchasePriceCents > p.maxPurchasePriceCents) out.push("the price is over what's approved");
  if (Date.parse(l.expiresAt) > Date.parse(p.expiresAt)) out.push("the letter outlasts the prequalification");
  if (l.occupancy !== p.occupancy) out.push("the letter's occupancy isn't the prequalification's");
  return out;
}

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
