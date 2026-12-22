/**
 * The edge signer (0.80.1): signs published records, pages of them (0.82.0) and property facts, hybrid (ES256 and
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
import { propertyFactAttributeIssues, type AttributeDef } from "../protocol/propertyFactAttributes";
import { normalPropertyFacts, propertyFactsClaims, PROPERTY_FACTS_TYP, type PropertyFactsT, type PropertyFactsInput } from "../protocol/propertyFactsRecord";

export * from "./core";
export { propertyFactsClaims, normalPropertyFacts, PROPERTY_FACTS_TYP, PropertyFacts, PropertyFact, MATCH_PRECISION, type PropertyFactsT, type MatchPrecision, type PropertyFactsInput } from "../protocol/propertyFactsRecord";
export { propertyFactAttributeIssues, REGISTERED_ATTRIBUTES, type AttributeDef } from "../protocol/propertyFactAttributes";

export interface EdgeSigner extends RecordSigner {
  /**
   * Signs property facts, as signPropertyFacts does: read through the schema first, defaults filled in, so the hash
   * matches. 0.95.0: each fact must name a registered attribute with a value it allows (`bad-attribute` otherwise);
   * pass `attributes` (a newer registry's) to sign attributes registered after this release.
   */
  signPropertyFacts(r: PropertyFactsInput, opts?: { attributes?: readonly AttributeDef[] }): Promise<PropertyFactsT>;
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
      const bad = propertyFactAttributeIssues(normal.facts, o?.attributes);
      if (bad.length) throw new SignerError("bad-attribute", `property facts name an attribute the registry doesn't have, or a value it doesn't allow: ${bad.join("; ").slice(0, 600)}`);
      return { ...normal, ...(await s.signClaims(PROPERTY_FACTS_TYP, propertyFactsClaims(normal))) };
    },
  };
}
