/**
 * Property facts (0.78.0): what a data service (PROTOCOL section 16), such as a property data service, says about one
 * address, signed by the service, so a provider can check the facts came from it and weren't changed on the way.
 *
 * The signature proves origin, not standing: each fact keeps its own source, so an estimate signed by a service is still
 * an estimate, and only a fact whose source is regulated_determination, naming its document, stands for one. The record
 * names an address and coordinates, never a service's building or address id, which can change when its data is
 * refreshed. It carries an exact address and a detailed picture of a home, so it travels only with a consented
 * application, never in an anonymous scenario or quote request (section 18).
 *
 * This module holds the schema and what is signed, with no node: imports, so the edge signer (src/signer) uses it too.
 */
import { z } from "zod";
import { FactSource, Hostname, IsoDate, IsoDateTime, SchemaVersion, UsState, Zip5 } from "../core/primitives";
import { canonicalHash } from "../core/canonical";
import { JwsMandate, Cosignatures } from "./jws";

export const MATCH_PRECISION = ["exact", "interpolated", "nearest", "street", "street_prefix", "ambiguous"] as const;
/** How the service matched the address (0.95.0: named, so a partner needn't copy the union). */
export type MatchPrecision = (typeof MATCH_PRECISION)[number];

export const PropertyFact = z.object({
  attributeId: z.string().min(1),                      // a registered attribute (registry/attributes.json)
  value: z.union([z.number(), z.boolean(), z.string()]),
  asOf: IsoDate,                                       // when it was true: for imagery, the capture date; for a map with no single date, the day it was read
  source: FactSource,
  accuracy: z.object({
    figure: z.number(), metric: z.string().min(1),
    method: z.enum(["hand_checked", "cross_validated", "real_world_corrected"]),
    scope: z.string().min(1).optional(),
  }).optional(),
});

export const PropertyFacts = z.object({
  id: z.string().min(1).max(200),                      // the service's own id for this record
  schemaVersion: SchemaVersion,
  service: z.object({ name: z.string().min(1), domain: Hostname }),
  test: z.boolean().default(false),
  issuedAt: IsoDateTime,
  subject: z.object({
    // the street and state are required; city and ZIP are optional from 0.79.0, since the coordinates already place the home
    // and a service's geocoder may not return them. Facts travel only with an application, which always has a street address.
    address: z.object({ line1: z.string().min(1), line2: z.string().min(1).optional(), city: z.string().min(1).optional(), state: UsState, zip5: Zip5.optional() }),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    matchPrecision: z.enum(MATCH_PRECISION),
  }),
  facts: z.array(PropertyFact).min(1),
  signature: JwsMandate,                               // the service's JWS over the record's canonical hash
  /** The service's other signatures over the same claims (ES256 and ML-DSA): every one must verify, and the record is hybrid. */
  cosignatures: Cosignatures.optional(),
}).superRefine((r, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const ids = r.facts.map((f) => f.attributeId);
  for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) issue(["facts"], `${id} is stated twice`);
  r.facts.forEach((f, i) => {
    if (f.source.kind === "self_reported") issue(["facts", i, "source", "kind"], "a service states what it found, not what the person said");
    if (f.asOf > r.issuedAt.slice(0, 10)) issue(["facts", i, "asOf"], "a fact can't be as of a day after the record was issued");
  });
});
export type PropertyFacts = z.infer<typeof PropertyFacts>;
export type PropertyFactsT = z.infer<typeof PropertyFacts>;
/** Property facts as a service writes them before signing (0.95.0): the schema's input, without the signatures. */
export type PropertyFactsInput = Omit<z.input<typeof PropertyFacts>, "signature" | "cosignatures">;

export const PROPERTY_FACTS_TYP = "pf-property-facts+jwt";
/** What the hash covers: the record as the schema reads it, defaults filled in, without its signatures. */
export const propertyFactsBody = (r: Omit<PropertyFactsT, "signature" | "cosignatures">) => ({ ...r, signature: undefined, cosignatures: undefined });
/** The claims a service signs over a record. */
export const propertyFactsClaims = (r: Omit<PropertyFactsT, "signature" | "cosignatures">) =>
  ({ typ: "pf-property-facts", id: r.id, service: r.service.domain, factsHash: canonicalHash(propertyFactsBody(r)) });
/**
 * A record to sign, read as the schema reads it (defaults filled in, such as test: false), so the signer hashes exactly
 * what a verifier will. Throws if it isn't a valid record.
 */
export function normalPropertyFacts(r: Omit<z.input<typeof PropertyFacts>, "signature" | "cosignatures">): Omit<PropertyFactsT, "cosignatures"> {
  const { cosignatures: _, ...normal } = PropertyFacts.parse({ ...r, signature: { format: "jws", token: "pending" } });
  return normal;
}

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type PropertyFact = z.infer<typeof PropertyFact>;
