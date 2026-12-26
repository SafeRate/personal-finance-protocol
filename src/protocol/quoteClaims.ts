/**
 * What a provider signs over a quote (0.104.0): the token type, the body the hash covers and the claims, with nothing
 * from node:, so the edge signer (personal-finance-protocol/signer) and the verifiers hash exactly the same thing.
 *
 * A signed quote isn't a published record: it is never in PUBLISHABLE and never goes to a registry. The signature
 * shows the quote came from the provider it names, unchanged since; it doesn't make an indicative quote or an estimate
 * binding, and a quote's kind and disclosures say what it commits to.
 */
import type { z } from "zod";
import { canonicalHash } from "../core/canonical";
import { Quote, type Quote as QuoteT } from "../core/quote";

export const QUOTE_TYP = "pf-quote+jwt";
/** A quote as a provider writes it before signing: the schema's input, without the signatures. */
export type QuoteToSign = Omit<z.input<typeof Quote>, "signature" | "cosignatures">;
/** What the hash covers: the quote as the schema reads it, defaults filled in, without its signatures. */
export const quoteBody = (q: Omit<QuoteT, "signature" | "cosignatures">) => ({ ...q, signature: undefined, cosignatures: undefined });
/**
 * The claims a provider signs over a quote: its id, the provider's institution, when it expires, the hash, and (0.105.0)
 * the managed host that signed it, when one did. A quote its provider signs carries no `host` claim, as in 0.104.0.
 */
export const quoteClaims = (q: Omit<QuoteT, "signature" | "cosignatures">) =>
  ({ typ: "pf-quote", quoteId: q.id, institutionId: q.provider.institutionId, expiresAt: q.expiresAt, ...(q.host ? { host: q.host } : {}), quoteHash: canonicalHash(quoteBody(q)) });
/**
 * A quote to sign, read as the schema reads it (defaults filled in: currency, lang, fees, disclosures and the rest), so
 * the signer hashes exactly what a verifier will. Throws if it isn't a valid quote.
 */
export function normalQuote(q: QuoteToSign): Omit<QuoteT, "signature" | "cosignatures"> {
  // a placeholder signature, as letters use, so the rules for a signed quote (a host is named only when it signed) hold while it's signed
  const { signature: _s, cosignatures: _c, ...normal } = Quote.parse({ ...q, signature: { format: "jws", token: "pending" }, cosignatures: undefined });
  return normal;
}
