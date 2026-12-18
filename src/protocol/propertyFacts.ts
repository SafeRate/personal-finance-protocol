/**
 * Property facts (0.78.0): what a data service (PROTOCOL section 16), such as a property data service, says about one
 * address, signed by the service, so a provider can check the facts came from it and weren't changed on the way.
 *
 * The signature proves origin, not standing: each fact keeps its own source, so an estimate signed by a service is still
 * an estimate, and only a fact whose source is regulated_determination, naming its document, stands for one. The record
 * names an address and coordinates, never a service's building or address id, which can change when its data is
 * refreshed. It carries an exact address and a detailed picture of a home, so it travels only with a consented
 * application, never in an anonymous scenario or quote request (section 18).
 */
import { z } from "zod";
import { FactSource, Hostname, IsoDate, IsoDateTime, SchemaVersion, UsState, Zip5 } from "../core/primitives";
import { canonicalHash, canonicalHashMatches, JwsMandate } from "./mandates";
import { checkSigned, Cosignatures, signClaims, signedIssue, unsignedFields, type SignKey, type Signer } from "./signatures";
import type { SigningKey } from "./registry";

export const MATCH_PRECISION = ["exact", "interpolated", "nearest", "street", "street_prefix", "ambiguous"] as const;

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
export type PropertyFactsT = z.infer<typeof PropertyFacts>;

const TYP = "pf-property-facts+jwt";
const body = (r: Omit<PropertyFactsT, "signature" | "cosignatures">) => ({ ...r, signature: undefined, cosignatures: undefined });
const claims = (r: Omit<PropertyFactsT, "signature" | "cosignatures">) =>
  ({ typ: "pf-property-facts", id: r.id, service: r.service.domain, factsHash: canonicalHash(body(r)) });

/** The service signs the record with one of its keys; `also` cosigns it with more (a hybrid record: ES256 and ML-DSA). */
export function signPropertyFacts(r: Omit<z.input<typeof PropertyFacts>, "signature" | "cosignatures">, key: SignKey, kid: string, also: Signer[] = []): PropertyFactsT {
  // hash the record as the schema reads it (defaults filled in), so the checker hashes the same thing
  const { cosignatures: _, ...normal } = PropertyFacts.parse({ ...r, signature: { format: "jws", token: "pending" } });
  return { ...normal, ...signClaims(TYP, claims(normal), { key, kid }, also) };
}

/**
 * Problems with property facts as received, or []: they parse, carry no field the signature doesn't cover, and are signed
 * by the service they name with its keys valid at `at`, the verifier's own time (never the record's issuedAt), covering
 * every algorithm the keys require, hybrid from 0.68.0 (checkSigned). `serviceKeys` are the keys the named service lists
 * at its own domain, pinned like any publisher's. A test record is never relied on: it's refused unless `allowTest` is set,
 * as a test harness would.
 */
export function propertyFactsIssues(received: unknown, serviceKeys: (domain: string) => Record<string, SigningKey> | undefined, at: string, opts: { allowTest?: boolean } = {}): string[] {
  const p = PropertyFacts.safeParse(received);
  if (!p.success) return p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  const r = p.data;
  if (r.test && !opts.allowTest) return ["test property facts can't be relied on in a real application"];
  const extra = unsignedFields(received, r);
  if (extra.length) return [`the property facts carry fields the signature doesn't cover (${extra.join(", ")})`];
  const keys = serviceKeys(r.service.domain);
  if (!keys) return [`${r.service.domain} isn't a data service whose keys are known`];
  const s = checkSigned({ format: "jws", token: r.signature.token }, r.cosignatures, keys, at, `${r.service.domain}'s`, TYP);
  if (!s.ok) return [signedIssue(s.issue, "the property facts", r.service.domain, "the data service's")];
  const got = s.primary.claims;
  if (Date.parse(r.issuedAt) > Date.parse(at) + 5 * 60_000) return ["the property facts are dated in the future"];
  return canonicalHashMatches(got.factsHash, body(r)) && got.id === r.id && got.service === r.service.domain ? [] : ["the property facts changed after the service signed them"];
}
