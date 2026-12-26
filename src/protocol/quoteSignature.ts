/**
 * Signed quotes (0.104.0): a provider signs a quote with the keys its manifest lists, as it signs a prequalification
 * letter, so an agent, a shopper or another provider asked to compete can check the quote came from that provider and
 * wasn't changed on the way. Optional: an unsigned quote is as valid as before. A quote is never a published record.
 * The edge signer's signQuote (personal-finance-protocol/signer) signs the same claims in a Worker.
 */
import { canonicalHashMatches } from "../core/canonical";
import { Quote, type Quote as QuoteT } from "../core/quote";
import { zodIssues } from "../core/primitives";
import { checkSigned, signClaims, signedIssue, unsignedFields, windowOf, type SignKey, type Signer, type SigningKey } from "./signatures";
import { QUOTE_TYP, quoteBody, quoteClaims, normalQuote, type QuoteToSign } from "./quoteClaims";
export * from "./quoteClaims";

/** The provider signs a quote with one of its keys; `also` cosigns it with more (hybrid: ES256 and ML-DSA). */
export function signQuote(q: QuoteToSign, key: SignKey, kid: string, also: Signer[] = []): QuoteT {
  const normal = normalQuote(q);
  return { ...normal, ...signClaims(QUOTE_TYP, quoteClaims(normal), { key, kid }, also) };
}

/**
 * Problems with a signed quote as received, or []: it parses, carries no field the signature doesn't cover, and is
 * signed by the provider it names (provider.institutionId) with keys valid at `at`, the verifier's own time (never the
 * quote's createdAt), hybrid from 0.68.0 (checkSigned); the key was still valid when the quote was made; it isn't dated
 * in the future and hasn't expired. `providerKeys` gives the keys an institution's manifest lists, pinned as a
 * registry pins them, or undefined when they aren't known. An unsigned quote is refused here: this checks signatures.
 * `allowExpired` checks a quote kept for the record (a comparison, a complaint) after its price stopped being valid.
 */
export function quoteSignatureIssues(received: unknown, providerKeys: (institutionId: string) => Record<string, SigningKey> | undefined, at: string, opts: { allowExpired?: boolean } = {}): string[] {
  const p = Quote.safeParse(received);
  if (!p.success) return zodIssues(p.error);
  const q = p.data;
  if (!q.signature) return ["the quote isn't signed"];
  const extra = unsignedFields(received, q);
  if (extra.length) return [`the quote carries fields the signature doesn't cover (${extra.join(", ")})`];
  const who = q.provider.institutionId;
  const keys = providerKeys(who);
  if (!keys) return [`${who} isn't a provider whose keys are known`];
  if (Date.parse(q.createdAt) > Date.parse(at) + 5 * 60_000) return [`the quote is dated ${q.createdAt}, in the future`];
  const s = checkSigned(q.signature, q.cosignatures, keys, at, `${who}'s`, QUOTE_TYP);   // judged now, not at the date the quote states
  if (!s.ok) return [signedIssue(s.issue, "the quote", who, `${who}'s`)];
  if (s.all.some((c) => { const w = windowOf(c.entry); return w.validUntil && Date.parse(q.createdAt) >= Date.parse(w.validUntil); })) return ["the key had stopped being valid when the quote was made"];
  const got = s.primary.claims;
  if (got.quoteId !== q.id || got.institutionId !== who || got.expiresAt !== q.expiresAt || !canonicalHashMatches(got.quoteHash, quoteBody(q))) return ["the quote changed after the provider signed it"];
  if (!opts.allowExpired && Date.parse(q.expiresAt) <= Date.parse(at)) return [`the quote expired at ${q.expiresAt}`];
  return [];
}
