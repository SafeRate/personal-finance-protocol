/**
 * The edge signer (0.80.1): signs published records, pages of them (0.82.0), property facts and (0.104.0) quotes, hybrid (ES256 and
 * ML-DSA), in any runtime with Web Crypto, a Cloudflare Worker included, without nodejs_compat. It imports nothing from
 * node: and no Buffer.
 *
 *   import { createEdgeSigner, kidsFromManifest } from "personal-finance-protocol/signer";
 *   const signer = await createEdgeSigner(kidsFromManifest(secrets, manifest.recordKeys), manifest.recordKeys);
 *   const published = await signer.signRecord({ kind: "instrument-price", record, publisherId, publishedAt });
 *
 * The guardrails, the key checks and the error codes are in signer/core.ts. This entry adds property facts, read
 * through their schema (zod) so the hash matches what propertyFactsIssues expects. A publisher that signs only records
 * and pages imports `personal-finance-protocol/signer/records` instead, which carries no zod (0.92.0).
 */
import { createEdgeSigner as createRecordSigner, SignerError, type RecordSigner, type EdgeSignerKeys, type PublishedKey } from "./core";
import { propertyFactAttributeProblems, type AttributeDef } from "../protocol/propertyFactAttributes";
import { normalPropertyFacts, propertyFactsClaims, PROPERTY_FACTS_TYP, type PropertyFactsT, type PropertyFactsInput } from "../protocol/propertyFactsRecord";
import { normalQuote, quoteClaims, QUOTE_TYP, type QuoteToSign } from "../protocol/quoteClaims";
import type { Quote } from "../core/quote";
import { normalHandover, handoverClaims, HANDOVER_TYP, type HandoverPackage, type HandoverPackageInput } from "../protocol/handoverSchema";

export * from "./core";
export { propertyFactsClaims, normalPropertyFacts, PROPERTY_FACTS_TYP, PropertyFacts, PropertyFact, MATCH_PRECISION, type PropertyFactsT, type MatchPrecision, type PropertyFactsInput } from "../protocol/propertyFactsRecord";
export { quoteClaims, quoteBody, normalQuote, QUOTE_TYP, type QuoteToSign } from "../protocol/quoteClaims";
export { handoverClaims, handoverBody, normalHandover, handoverSensitiveFields, mandateIdOf, HANDOVER_TYP, HandoverPackage, HandoverDocument, type HandoverPackageInput } from "../protocol/handoverSchema";   // 0.112.0
export { propertyFactAttributeIssues, propertyFactAttributeProblems, REGISTERED_ATTRIBUTES, type AttributeDef, type AttributeProblem } from "../protocol/propertyFactAttributes";

export interface EdgeSigner extends RecordSigner {
  /**
   * Signs property facts, as signPropertyFacts does: read through the schema first, defaults filled in, so the hash
   * matches. 0.95.0: each fact must name a registered attribute with a value of its type (`bad-attribute` otherwise)
   * and, from 0.96.0, one of its listed values (`unregistered-value` otherwise); pass `attributes` (a newer registry's,
   * or this one's widened by a value its authority added) to sign those.
   */
  signPropertyFacts(r: PropertyFactsInput, opts?: { attributes?: readonly AttributeDef[] }): Promise<PropertyFactsT>;
  /**
   * Signs a quote (0.104.0), as signQuote does: read through the schema first, defaults filled in, so the hash matches
   * what quoteSignatureIssues checks. The signer is the provider the quote names; a quote that doesn't parse is a
   * SignerError `bad-quote`. A signed quote isn't a published record and never goes to a registry.
   */
  signQuote(q: QuoteToSign): Promise<Quote>;
  /**
   * Signs a custodian handover package (0.112.0), as signHandover does: read through the schema first, defaults filled
   * in, so the hash matches what handoverIssues checks. The signer is the exporting custodian the package names; a
   * package that doesn't parse is a SignerError `bad-handover`. Never published: it goes only to the receiving custodian.
   */
  signHandover(p: HandoverPackageInput): Promise<HandoverPackage>;
}

/**
 * A hybrid signer for a publisher or data service, property facts included. `published` is the manifest's recordKeys:
 * each key must be listed there under its kid, with the same public key, valid now. `now` is for tests.
 */
export async function createEdgeSigner(keys: EdgeSignerKeys, published: readonly PublishedKey[], opts: { now?: () => Date } = {}): Promise<EdgeSigner> {
  const s = await createRecordSigner(keys, published, opts);
  return {
    ...s,
    async signPropertyFacts(r, o) {
      const normal = normalPropertyFacts(r);
      const bad = propertyFactAttributeProblems(normal.facts, o?.attributes, normal.schemaVersion);
      // 0.96.0: a registered attribute with an unlisted value has its own code, so a caller can tell a registry that's
      // behind the authority an attribute mirrors (sign with a wider `attributes` list) from a malformed fact
      if (bad.length && bad.every((b) => b.kind === "unregistered-value")) throw new SignerError("unregistered-value", `a fact's value isn't one its registered attribute lists: ${bad.map((b) => b.message).join("; ").slice(0, 600)}`);
      if (bad.length) throw new SignerError("bad-attribute", `property facts name an attribute the registry doesn't have, or a value of the wrong type: ${bad.map((b) => b.message).join("; ").slice(0, 600)}`);
      return { ...normal, ...(await s.signClaims(PROPERTY_FACTS_TYP, propertyFactsClaims(normal))) };
    },
    async signQuote(q) {
      let normal: ReturnType<typeof normalQuote>;
      try { normal = normalQuote(q); } catch (e) { throw new SignerError("bad-quote", `the quote isn't valid: ${String((e as Error).message).slice(0, 600)}`); }
      return { ...normal, ...(await s.signClaims(QUOTE_TYP, quoteClaims(normal))) };
    },
    async signHandover(p) {
      let normal: ReturnType<typeof normalHandover>;
      try { normal = normalHandover(p); } catch (e) { throw new SignerError("bad-handover", `the handover package isn't valid: ${String((e as Error).message).slice(0, 600)}`); }
      return { ...normal, ...(await s.signClaims(HANDOVER_TYP, handoverClaims(normal))) };
    },
  };
}
