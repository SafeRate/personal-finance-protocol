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
import { createEdgeSigner as createRecordSigner, type RecordSigner, type EdgeSignerKeys, type PublishedKey } from "./core";
import { normalPropertyFacts, propertyFactsClaims, PROPERTY_FACTS_TYP, type PropertyFacts, type PropertyFactsT } from "../protocol/propertyFactsRecord";
import type { z } from "zod";

export * from "./core";
export { propertyFactsClaims, normalPropertyFacts, PROPERTY_FACTS_TYP } from "../protocol/propertyFactsRecord";

export interface EdgeSigner extends RecordSigner {
  /** Signs property facts, as signPropertyFacts does: read through the schema first, defaults filled in, so the hash matches. */
  signPropertyFacts(r: Omit<z.input<typeof PropertyFacts>, "signature" | "cosignatures">): Promise<PropertyFactsT>;
}

/**
 * A hybrid signer for a publisher or data service, property facts included. `published` is the manifest's recordKeys:
 * each key must be listed there under its kid, with the same public key, valid now. `now` is for tests.
 */
export async function createEdgeSigner(keys: EdgeSignerKeys, published: readonly PublishedKey[], opts: { now?: () => Date } = {}): Promise<EdgeSigner> {
  const s = await createRecordSigner(keys, published, opts);
  return {
    ...s,
    async signPropertyFacts(r) {
      const normal = normalPropertyFacts(r);
      return { ...normal, ...(await s.signClaims(PROPERTY_FACTS_TYP, propertyFactsClaims(normal))) };
    },
  };
}
