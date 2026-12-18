/** The records a registry exchanges: a signed published record, a registry entry, and a publisher's record key. */
import { z } from "zod";
import { Hostname, IsoDateTime, RecordId, SchemaVersionTag } from "../core/primitives";
import { Cosignatures, Jws, PublicJwk } from "./signatures";

/** Record types a provider can publish to a registry. */
export const PUBLISHABLE = ["financing-product", "deposit-product", "insurance-product", "provider-profile", "institution", "license", "guideline", "limit-table", "question-set", "public-record", "person-profile", "instrument", "instrument-price"] as const;   // instrument, instrument-price: 0.77.0

export const PublishedRecord = z.object({
  kind: z.enum(PUBLISHABLE),
  record: z.record(z.string(), z.unknown()),   // checked against the kind's schema when published
  publisherId: RecordId,                       // the publishing institution; its namespace must own the record
  publishedAt: IsoDateTime,
  /** Set when the publisher's managed host signed it on the publisher's behalf: the host's domain, as the publisher's manifest names it. */
  host: Hostname.optional(),
  signature: Jws,
  /** Signatures by the publisher's other keys over the same claims: ES256 plus ML-DSA makes a hybrid record. */
  cosignatures: Cosignatures.optional(),
});
export type PublishedRecordT = z.infer<typeof PublishedRecord>;

/** The most records one hosted page may hold, and the most it may weigh (0.81.0: per page; before, per list). */
export const MAX_HOSTED_RECORDS = 1000;
export const MAX_HOSTED_PAGE_BYTES = 8 * 1024 * 1024;
/** The most pages a hosted record index may list. */
export const MAX_HOSTED_PAGES = 1000;

/**
 * A hosted record index (0.81.0): what a publisher's `records` URL may serve instead of one array, so a list can span
 * pages. Each page is a JSON array of published records, under the same caps a whole list had, named by the SHA-256
 * of its bytes, so a registry fetches only pages whose hash changed. A publisher partitions so old pages never change:
 * reference data in stable shards (by identifier), prices by date.
 */
export const HostedRecordIndex = z.object({
  schemaVersion: SchemaVersionTag,
  pages: z.array(z.object({
    url: z.url(),                                                   // https, on the publisher's domain or a subdomain, like `records`
    kind: z.enum(PUBLISHABLE).optional(),                           // when set, every record on the page is this kind
    count: z.number().int().min(0).max(MAX_HOSTED_RECORDS),         // records on the page
    bytes: z.number().int().min(1).max(MAX_HOSTED_PAGE_BYTES),      // the page's size in bytes, after any content encoding is undone
    sha256: z.string().regex(/^sha256:[0-9a-f]{64}$/, "sha256:<64 lowercase hex>, of the page's bytes"),
    updatedAt: IsoDateTime,
  }).strict()).min(1).max(MAX_HOSTED_PAGES),
}).strict().superRefine((x, ctx) => {
  const urls = x.pages.map((p) => p.url);
  urls.forEach((u, i) => { if (urls.indexOf(u) !== i) ctx.addIssue({ code: "custom", path: ["pages", i, "url"], message: `${u} is listed twice` }); });
});
export type HostedRecordIndexT = z.infer<typeof HostedRecordIndex>;
export type HostedPageT = HostedRecordIndexT["pages"][number];

/** A record as a registry holds it: the signed record, its revision number, and when it arrived. */
export const RegistryEntry = z.object({ revision: z.number().int().min(1), receivedAt: IsoDateTime, published: PublishedRecord });
export type RegistryEntryT = z.infer<typeof RegistryEntry>;

/**
 * A public key a publisher signs records with, listed in its manifest as a JWK. To rotate, the publisher adds a new key
 * and gives the old one a validUntil, keeping it listed so what it signed still verifies. A key that leaked is marked
 * compromised, with validUntil set to when it may have leaked: anything it signed that wasn't received before then is void.
 *
 * A key is ES256 (an EC P-256 JWK) or ML-DSA (an AKP JWK, post-quantum). A required key's algorithm must sign every
 * record received while it's valid, so a record can't be downgraded to ES256 alone once a publisher has gone hybrid.
 */
export const RecordKey = z.object({
  kid: z.string().min(1),
  jwk: PublicJwk,
  validFrom: IsoDateTime.optional(),
  validUntil: IsoDateTime.optional(),
  compromised: z.boolean().optional(),
  required: z.boolean().optional(),
}).refine((k) => !k.compromised || k.validUntil, { path: ["validUntil"], message: "a compromised key says from when it isn't trusted (validUntil)" })
  .refine((k) => !k.validFrom || !k.validUntil || k.validFrom < k.validUntil, { path: ["validUntil"], message: "validUntil comes after validFrom" });

/**
 * A managed host the publisher names in its manifest: a service that serves its manifest and records and may sign
 * records of the listed kinds on its behalf, with its own keys. The publisher revokes it by removing it.
 */
export const ManagedHost = z.object({
  name: z.string().min(1),
  domain: Hostname,                                     // the host's own domain; records it signs carry it as host
  institutionId: RecordId.optional(),                   // the host's institution record, when it has one
  keys: z.array(RecordKey).min(1),
  kinds: z.array(z.enum(PUBLISHABLE)).min(1),           // what it may sign; anything else needs the publisher's own key
  /** Whether the host may sign prequalification letters for the publisher. */
  letters: z.boolean().default(false),
  /** When the grant ends. Ending it this way, rather than removing the host, keeps what it signed before verifiable. */
  validUntil: IsoDateTime.optional(),
}).refine((h) => !h.kinds.includes("institution"), { path: ["kinds"], message: "a host can't sign the publisher's institution record: who it is and its domain stay under its own key" });
export type ManagedHostT = z.infer<typeof ManagedHost>;
