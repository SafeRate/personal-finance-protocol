/**
 * What a publisher signs over a published record (pf-record+jwt). No node: imports, so the edge signer (src/signer)
 * signs exactly the claims verifyRecord checks (0.80.1).
 */
import { canonicalHash, canonicalJson } from "../core/canonical";
import { leafHash, treeRoot, rootDigest } from "./merkle";

export const RECORD_TYP = "pf-record+jwt";

/** Record types a provider can publish to a registry. */
export const PUBLISHABLE = ["financing-product", "deposit-product", "insurance-product", "provider-profile", "institution", "license", "guideline", "limit-table", "question-set", "public-record", "person-profile", "instrument", "instrument-price", "down-payment-assistance", "service-reach", "relationship", "rating", "rating-methodology", "promptness-attestation", "investment-product", "instrument-benchmark", "reference-index", "observation"] as const;   // reference-index, observation: 0.115.0; instrument-benchmark: 0.114.0; instrument, instrument-price: 0.77.0; down-payment-assistance: 0.83.0; service-reach: 0.85.0; relationship, rating, rating-methodology, promptness-attestation: 0.103.0; investment-product: 0.110.0
export type PublishableKind = (typeof PUBLISHABLE)[number];

/**
 * The id a registry files a record under: its own id, or for records that have none, one derived from what identifies
 * them: a provider profile by its institution (`<institutionId>/profile`), a license by holder, state, type and number.
 */
export function recordIdOf(kind: string, r: Record<string, unknown>): string {
  // Kinds whose records carry no id of their own ignore one added to them: it isn't part of the record's schema.
  if (kind !== "provider-profile" && kind !== "license" && typeof r.id === "string" && r.id) return r.id;
  if (kind === "provider-profile" && typeof r.institutionId === "string") return `${r.institutionId}/profile`;
  if (kind === "license") {
    const h = r.holder as { institutionId?: string; personId?: string } | undefined, holder = h?.institutionId ?? h?.personId;
    if (holder && r.state && r.type && r.number) return `${holder}/license/${String(r.state)}-${String(r.type)}-${String(r.number).replace(/[^A-Za-z0-9_.-]/g, "-")}`;
  }
  return "";
}

/** The claims over a published record: its kind, the id it's filed under, the hash of the record as published, who publishes it and when, and any managed host. */
export function publishedRecordClaims(p: { kind: string; record: Record<string, unknown>; publisherId: string; publishedAt: string; host?: string }) {
  return { kind: p.kind, recordId: recordIdOf(p.kind, p.record), recordHash: canonicalHash(p.record), publisherId: p.publisherId, publishedAt: p.publishedAt, ...(p.host ? { host: p.host } : {}) };
}

// ---- batch signing (0.82.0): one hybrid signature over a page of records, through a Merkle tree

export const PAGE_TYP = "pf-page+jwt";
/** The most records one hosted page may hold, and the most it may weigh (0.81.0: per page; before, per list). */
export const MAX_HOSTED_RECORDS = 1000;
export const MAX_HOSTED_PAGE_BYTES = 8 * 1024 * 1024;
/** The most pages a hosted record index may list. */
export const MAX_HOSTED_PAGES = 1000;
/** Kinds that must stand alone, each signed on its own: who a publisher is, its licenses, a person, a provider profile. */
export const STANDALONE = ["institution", "license", "person-profile", "provider-profile"] as const;
/** What a page signature covers: whose records, when, of what kind, which page, how many, and their Merkle root. */
export type PageEnvelopeT = { publisherId: string; publishedAt: string; kind: string; page: string; leafCount: number; merkleRoot: string; host?: string };
/** A record as it sits on a page, unsigned: the fields a published record's signature would cover. */
export type PageRecordT = { kind: string; record: Record<string, unknown>; publisherId: string; publishedAt: string; host?: string };

/** The claims a page signature makes. */
export const pageClaims = (e: PageEnvelopeT) =>
  ({ typ: "pf-page", publisherId: e.publisherId, publishedAt: e.publishedAt, kind: e.kind, page: e.page, leafCount: e.leafCount, merkleRoot: e.merkleRoot, ...(e.host ? { host: e.host } : {}) });
/**
 * A record's leaf: the canonical JSON of what a per-record signature covers (kind, record, publisher, when, any host),
 * so a record can't move to another publisher or kind under the same root.
 */
export const recordLeaf = (r: PageRecordT): Uint8Array =>
  leafHash(new TextEncoder().encode(canonicalJson({ kind: r.kind, record: r.record, publisherId: r.publisherId, publishedAt: r.publishedAt, ...(r.host ? { host: r.host } : {}) })));
/** The Merkle root over a page's records, in page order. */
export const pageRoot = (records: readonly PageRecordT[]): string => rootDigest(treeRoot(records.map(recordLeaf)));

/**
 * The envelope for a page of records, or why they can't share one: every record has the same publisher, publishedAt
 * and host, none is a kind that must stand alone, and there are at least one and at most 1,000.
 */
export function pageEnvelope(records: readonly PageRecordT[], page: string): { ok: true; envelope: PageEnvelopeT } | { ok: false; issue: string } {
  if (!records.length || records.length > 1000) return { ok: false, issue: "a page holds 1 to 1,000 records" };
  if (!page) return { ok: false, issue: "a page names itself: its URL, or an id" };
  const [first] = records;
  const odd = records.find((r) => r.publisherId !== first.publisherId || r.publishedAt !== first.publishedAt || (r.host ?? "") !== (first.host ?? ""));
  if (odd) return { ok: false, issue: "every record on a page has the same publisherId, publishedAt and host" };
  const alone = records.find((r) => (STANDALONE as readonly string[]).includes(r.kind));
  if (alone) return { ok: false, issue: `${alone.kind} records stand alone: sign each on its own` };
  const kinds = new Set(records.map((r) => r.kind));
  return { ok: true, envelope: { publisherId: first.publisherId, publishedAt: first.publishedAt, kind: kinds.size === 1 ? first.kind : "mixed", page, leafCount: records.length, merkleRoot: pageRoot(records), ...(first.host ? { host: first.host } : {}) } };
}
