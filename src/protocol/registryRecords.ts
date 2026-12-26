/** The records a registry exchanges: a signed published record, a registry entry, and a publisher's record key. */
import { z } from "zod";
import { Digest, Hostname, IsoDateTime, RecordId, SchemaVersionTag } from "../core/primitives";
// 0.95.0: from jws.ts and jwk.ts, not signatures.ts, so this module (and the manifest schema) needs no node: or Buffer
import { Cosignatures, Jws } from "./jws";
import { PublicJwk } from "./jwk";
import { recordKeyFieldIssues } from "./jwkCheck";

// Record types a provider can publish to a registry: in recordClaims.ts (0.94.0), which carries no zod, for the signer.
import { PUBLISHABLE } from "./recordClaims";
export { PUBLISHABLE };

import { STANDALONE } from "./recordClaims";
export { STANDALONE };
const SHA256_DIGEST = z.string().regex(/^sha256:[0-9a-f]{64}$/, "sha256:<64 lowercase hex>");

/** What a page signature covers (0.82.0): whose records, when, of what kind ("mixed" for several), which page, how many, and their Merkle root. */
export const PageEnvelope = z.object({
  publisherId: RecordId,
  publishedAt: IsoDateTime,
  kind: z.union([z.enum(PUBLISHABLE), z.literal("mixed")]),
  page: z.string().min(1).max(2048),          // the page's URL when it's hosted, or the publisher's id for it
  leafCount: z.number().int().min(1).max(1000),
  merkleRoot: SHA256_DIGEST,                   // RFC 6962 over the records' leaves, in page order
  host: Hostname.optional(),
}).strict();
/** A page's signature: the envelope, signed hybrid as pf-page+jwt. */
const PageSignature = { envelope: PageEnvelope, signature: Jws, cosignatures: Cosignatures.optional() };

export const PublishedRecord = z.object({
  kind: z.enum(PUBLISHABLE),
  record: z.record(z.string(), z.unknown()),   // checked against the kind's schema when published
  publisherId: RecordId,                       // the publishing institution; its namespace must own the record
  publishedAt: IsoDateTime,
  /** Set when the publisher's managed host signed it on the publisher's behalf: the host's domain, as the publisher's manifest names it. */
  host: Hostname.optional(),
  /** The publisher's own signature over this record. A record carries this or `batch`, not both. */
  signature: Jws.optional(),
  /** Signatures by the publisher's other keys over the same claims: ES256 plus ML-DSA makes a hybrid record. */
  cosignatures: Cosignatures.optional(),
  /**
   * 0.82.0: signed as one of a page of records instead of on its own: the page's signed envelope, where the record sits
   * (leafIndex), and its RFC 6962 inclusion proof, leaf to root, as hex.
   */
  batch: z.object({ ...PageSignature, leafIndex: z.number().int().min(0).max(999), proof: z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(10) }).strict().optional(),
}).superRefine((p, ctx) => {
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (!p.signature === !p.batch) { issue(["signature"], "a published record carries its own signature or a batch signature, one of them"); return; }
  if (p.cosignatures && !p.signature) issue(["cosignatures"], "cosignatures go with the record's own signature; a batch carries its own");
  const b = p.batch;
  if (!b) return;
  if ((STANDALONE as readonly string[]).includes(p.kind)) issue(["batch"], `${p.kind} records stand alone: they're signed on their own, never in a batch`);
  if (b.envelope.publisherId !== p.publisherId) issue(["batch", "envelope", "publisherId"], "the page is another publisher's");
  if (b.envelope.publishedAt !== p.publishedAt) issue(["batch", "envelope", "publishedAt"], "the page was published at another time");
  if (b.envelope.kind !== "mixed" && b.envelope.kind !== p.kind) issue(["batch", "envelope", "kind"], `the page holds ${b.envelope.kind} records`);
  if ((b.envelope.host ?? "") !== (p.host ?? "")) issue(["batch", "envelope", "host"], "the page was signed by another host");
  if (b.leafIndex >= b.envelope.leafCount) issue(["batch", "leafIndex"], "the record's position is past the end of the page");
});
export type PublishedRecord = z.infer<typeof PublishedRecord>;
export type PublishedRecordT = z.infer<typeof PublishedRecord>;

// The page limits live in recordClaims.ts (0.94.0), which carries no zod, so the records signer can chunk by them.
import { MAX_HOSTED_RECORDS, MAX_HOSTED_PAGE_BYTES, MAX_HOSTED_PAGES } from "./recordClaims";
export { MAX_HOSTED_RECORDS, MAX_HOSTED_PAGE_BYTES, MAX_HOSTED_PAGES };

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
export type HostedRecordIndex = z.infer<typeof HostedRecordIndex>;
export type HostedRecordIndexT = z.infer<typeof HostedRecordIndex>;

/**
 * A signed page (0.82.0): a page of records under one hybrid signature, as a hosted page may serve it instead of an
 * array. The records carry no proofs: a reader hashes them in order, rebuilds the root and checks the one signature.
 * A registry computes each record's inclusion proof when it stores it, so the record can travel alone.
 */
export const SignedPage = z.object({
  batch: z.object(PageSignature).strict(),
  records: z.array(z.object({ kind: z.enum(PUBLISHABLE), record: z.record(z.string(), z.unknown()), publisherId: RecordId, publishedAt: IsoDateTime, host: Hostname.optional() }).strict()).min(1).max(1000),
}).strict().superRefine((x, ctx) => {
  // 0.82.1: what verifying each record would refuse, refused when the page is read
  const e = x.batch.envelope, issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (e.leafCount !== x.records.length) issue(["batch", "envelope", "leafCount"], `the page signs ${e.leafCount} records and holds ${x.records.length}`);
  x.records.forEach((r, i) => {
    if ((STANDALONE as readonly string[]).includes(r.kind)) issue(["records", i, "kind"], `${r.kind} records stand alone: they're signed on their own, never in a batch`);
    if (e.kind !== "mixed" && r.kind !== e.kind) issue(["records", i, "kind"], `the page holds ${e.kind} records`);
    if (r.publisherId !== e.publisherId) issue(["records", i, "publisherId"], "the record is another publisher's than the page's");
    if (r.publishedAt !== e.publishedAt) issue(["records", i, "publishedAt"], "the record was published at another time than the page");
    if ((r.host ?? "") !== (e.host ?? "")) issue(["records", i, "host"], "the record names another host than the page");
  });
});
export type SignedPage = z.infer<typeof SignedPage>;
export type SignedPageT = z.infer<typeof SignedPage>;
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
/**
 * 0.97.0: a key field that looks like a known one misspelt (valid_until for validUntil, compromized) is refused here,
 * where the registry reads a manifest, not only by pfp check: parsing drops an unknown field, and a dropped validUntil
 * leaves a retired key valid. A genuinely new field (use, compromisedAt) is still accepted and dropped, so a newer
 * version's fields don't break this one. The check reads the key before parsing, since parsing removes the field.
 */
const misspeltKeyFields = (v: unknown, ctx: { addIssue: (i: { code: "custom"; message: string; path: (string | number)[] }) => void }) => {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const m of recordKeyFieldIssues([v], "").misspelt) {
      const message = m.replace(/^\[0\]\./, ""), field = message.split(" ")[0];   // "valid_until looks like validUntil misspelt: …"
      ctx.addIssue({ code: "custom", message, path: [field] });
    }
  }
  return v;
};
const RecordKeyFields = z.object({
  kid: z.string().min(1),
  jwk: PublicJwk,
  validFrom: IsoDateTime.optional(),
  validUntil: IsoDateTime.optional(),
  compromised: z.boolean().optional(),
  required: z.boolean().optional(),
}).refine((k) => !k.compromised || k.validUntil, { path: ["validUntil"], message: "a compromised key says from when it isn't trusted (validUntil)" })
  .refine((k) => !k.validFrom || !k.validUntil || Date.parse(k.validFrom) < Date.parse(k.validUntil), { path: ["validUntil"], message: "validUntil comes after validFrom" });   // 0.91.0: as times, not text (".5Z" sorts before "Z")
/**
 * 0.102.0: typed as what it takes and gives. The preprocess (which names a misspelt field) made its input type `unknown`,
 * so a manifest's keys type-checked as anything; at run time it's the same schema.
 */
export const RecordKey = z.preprocess(misspeltKeyFields, RecordKeyFields) as unknown as z.ZodType<z.output<typeof RecordKeyFields>, z.input<typeof RecordKeyFields>>;
export type RecordKeyInput = z.input<typeof RecordKeyFields>;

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
  /** Whether the host may sign quotes for the publisher (0.105.0). A quote it signs names it in `host`. */
  quotes: z.boolean().default(false),
  /** When the grant ends. Ending it this way, rather than removing the host, keeps what it signed before verifiable. */
  validUntil: IsoDateTime.optional(),
}).refine((h) => !h.kinds.includes("institution"), { path: ["kinds"], message: "a host can't sign the publisher's institution record: who it is and its domain stay under its own key" });
export type ManagedHostT = z.infer<typeof ManagedHost>;
export type ManagedHostInput = z.input<typeof ManagedHost>;

/** A publisher's statement, signed by its pinned keys, that they authorize the signing set its manifest now lists (0.70.0; moved here from keyPinning.ts in 0.95.0). */
export const KeyChange = z.object({
  publisherId: RecordId,
  /** The signing set the registry has pinned, by signingSetHash. */
  from: Digest,
  /** The signing set this manifest lists, by signingSetHash. */
  to: Digest,
  /** When the publisher made it. Informational: the registry judges the pinned keys at its own time. */
  issuedAt: IsoDateTime,
  /** By a key valid in the pinned set: its record keys, or its managed host's only when it has none of its own. */
  signature: Jws,
  /** The same claims signed by the pinned set's other keys: hybrid (an ML-DSA-65 or ML-DSA-87 signature) for any change that widens. */
  cosignatures: Cosignatures.optional(),
}).strict();
export type KeyChangeT = z.infer<typeof KeyChange>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type PageEnvelope = z.infer<typeof PageEnvelope>;
export type PublishedRecordInput = z.input<typeof PublishedRecord>;
export type HostedRecordIndexInput = z.input<typeof HostedRecordIndex>;
export type SignedPageInput = z.input<typeof SignedPage>;
export type RecordKey = z.infer<typeof RecordKey>;
