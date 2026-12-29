/**
 * Registries: where providers publish signed records (products, profiles, licenses) and anyone reads them.
 *
 * The protocol defines the role; any registry can implement it. The rules:
 *  - The publisher signs each record with a key listed in the manifest on its own domain. A registry verifies the
 *    signature and stores the record as signed, so it can't change a record without the change showing.
 *  - Every valid, signed record whose publisher owns it is listed. A registry filters nothing at intake; ranking and
 *    recommendations belong to a publisher's own policy, outside the registry.
 *  - History is append-only: a new version adds a revision and never replaces one.
 *  - Reads are open, and a registry publishes the license its records are under, so anyone can mirror them and check
 *    each signature without trusting the registry.
 *  - The publisher's own manifest and records take precedence over a registry's copy.
 *  - A publisher may name a managed host in its manifest. The host signs only the kinds the manifest lists, with its
 *    own keys, and every record it signs carries the host's domain, so it's visible who signed for whom.
 */
import { z } from "zod";
import { checkSigned, keyFromJwk, signClaims, type SignKey, type Signer, type SigningKey, type JwsT } from "./signatures";
import { ROOTS } from "../roots";
import { canonicalHash, canonicalHashMatches } from "./mandates";
import { publishedRecordClaims, recordIdOf, RECORD_TYP, PAGE_TYP, STANDALONE, pageClaims, pageEnvelope, recordLeaf, pageRoot, type PageRecordT, type PageEnvelopeT } from "./recordClaims";
export { publishedRecordClaims, recordIdOf, RECORD_TYP, PAGE_TYP, STANDALONE, pageClaims, pageEnvelope, recordLeaf, pageRoot, type PageRecordT, type PageEnvelopeT };
import { allInclusionPaths, verifyInclusion, rootDigest, rootBytes, pathBytes, hexOf } from "./merkle";
export { SignedPage, PageEnvelope, type SignedPageT } from "./registryRecords";
import { SignedPage, type SignedPageT } from "./registryRecords";

export { PUBLISHABLE, PublishedRecord, RegistryEntry, RecordKey, type PublishedRecordT, type RegistryEntryT } from "./registryRecords";
export { ManagedHost, type ManagedHostT } from "./registryRecords";
import { PUBLISHABLE, PublishedRecord, type PublishedRecordT, type RegistryEntryT, type RecordKey, type ManagedHostT } from "./registryRecords";
import { zodIssues, unsafeTextIssues, writtenFor, SINCE_0_103 } from "../core/primitives";
import { relationshipPublishIssues, type RelationshipT } from "./relationships";

const namespace = (id: string) => id.split(":")[0];
const claims = (p: Omit<PublishedRecordT, "signature">) => publishedRecordClaims(p);

/** Signs a record for publishing, with an ES256 or ML-DSA key; `also` cosigns it with more keys (a hybrid record). */
export function signRecord(p: Omit<PublishedRecordT, "signature" | "cosignatures" | "batch">, key: SignKey, kid: string, also: Signer[] = []): PublishedRecordT & { signature: JwsT } {
  return { ...p, ...signClaims(RECORD_TYP, claims(p), { key, kid }, also) };
}

export type { SigningKey } from "./signatures";
const before = (a: string, b: string) => Date.parse(a) < Date.parse(b);

/**
 * Problems with a published record's signature, or [] when it verifies against the publisher's keys and matches the
 * record. `at` is the trusted time the record is judged at: when a registry first received it, or now for a record
 * fetched fresh. The key must have been valid then. There's no default: the record's own publishedAt is what a thief
 * holding a leaked key would backdate (section 11a).
 */
export function verifyRecord(p: PublishedRecordT, keys: Record<string, SigningKey>, at: string): string[] {
  if (p.batch && (p.signature || p.cosignatures)) return ["a published record carries its own signature or a batch signature, one of them"];
  if (p.batch) return verifyBatched(p, keys, at);
  if (!p.signature) return ["the record carries no signature"];
  const r = checkSigned(p.signature, p.cosignatures, keys, at, "the publisher's", RECORD_TYP);
  if (!r.ok) return [r.issue === "signed with a key that isn't the publisher's" ? "the signing key isn't one of the publisher's" : r.issue === "a signature doesn't verify" ? "the signature doesn't verify" : r.issue];
   // (each key's validity window at `at` is checked by checkSigned)
  const got = r.primary.claims, want = claims(p);
  // the record's hash is checked by the algorithm the signed claim names (sha256 unless the publisher chose another)
  // 0.90.0: and nothing more was signed, as for a page: a claim the record doesn't carry would ride along unchecked
  const extra = Object.keys(got).filter((k) => !(k in want));
  return (Object.keys(want) as (keyof typeof want)[]).filter((k) => k === "recordHash" ? !canonicalHashMatches(got[k], p.record) : got[k] !== want[k]).map((k) => `${k} doesn't match what was signed`)
    .concat(extra.map((k) => `the signature carries ${k}, which the record doesn't`));
}

/**
 * A record signed as one of a page (0.82.0): the page's envelope is signed hybrid by a key valid at `at` (pf-page+jwt,
 * so a record signature can't pass as a page's, nor a page's as a record's), its claims are the envelope's, the envelope
 * matches the record (publisher, time, kind, host), and the record's leaf is in the tree by its inclusion proof.
 */
function verifyBatched(p: PublishedRecordT, keys: Record<string, SigningKey>, at: string): string[] {
  const b = p.batch!;
  if ((STANDALONE as readonly string[]).includes(p.kind)) return [`${p.kind} records stand alone: they're signed on their own, never in a batch`];
  const r = checkSigned(b.signature, b.cosignatures, keys, at, "the publisher's", PAGE_TYP);
  if (!r.ok) return [r.issue === "signed with a key that isn't the publisher's" ? "the page's signing key isn't one of the publisher's" : r.issue === "a signature doesn't verify" ? "the page's signature doesn't verify" : r.issue];
  const want = pageClaims(b.envelope), got = r.primary.claims;
  const off = (Object.keys(want) as (keyof typeof want)[]).filter((k) => got[k] !== want[k]).concat(Object.keys(got).filter((k) => !(k in want)) as never[]);
  if (off.length) return off.map((k) => `the page's ${k} doesn't match what was signed`);
  const e = b.envelope;
  if (e.publisherId !== p.publisherId || e.publishedAt !== p.publishedAt || (e.kind !== "mixed" && e.kind !== p.kind) || (e.host ?? "") !== (p.host ?? "")) return ["the record isn't the publisher's, time, kind or host its page names"];
  let ok = false;
  try { ok = verifyInclusion(recordLeaf(p), b.leafIndex, e.leafCount, pathBytes(b.proof), rootBytes(e.merkleRoot)); } catch { ok = false; }
  return ok ? [] : ["the record isn't in the page its signature covers: its inclusion proof doesn't lead to the signed root"];
}

/**
 * Signs a page of records with one hybrid signature (0.82.0): the records share a publisher, publishedAt and host, and
 * none is a kind that must stand alone. `page` is the URL the page is served at (a registry checks it), or an id.
 */
export function signPage(records: PageRecordT[], page: string, key: SignKey, kid: string, also: Signer[] = []): SignedPageT {
  const e = pageEnvelope(records, page);
  if (!e.ok) throw new Error(e.issue);
  return { batch: { envelope: e.envelope as SignedPageT["batch"]["envelope"], ...signClaims(PAGE_TYP, pageClaims(e.envelope), { key, kid }, also) }, records: records as SignedPageT["records"] };
}

/**
 * A signed page's records as published records, each carrying the page's signature, its position and its inclusion
 * proof, so it can be checked on its own. Checks the page's shape and that its root and count are the records'; each
 * record's signature is checked when it's published (verifyRecord).
 */
export function expandPage(body: unknown, servedAt?: string): { ok: true; records: PublishedRecordT[] } | { ok: false; issues: string[] } {
  const p = SignedPage.safeParse(body);
  if (!p.success) return { ok: false, issues: p.error.issues.map((i) => `the signed page: ${i.path.join(".")}: ${i.message}`) };
  const { batch, records } = p.data, e = batch.envelope;
  if (servedAt !== undefined && e.page !== servedAt) return { ok: false, issues: [`the page was signed as ${e.page}, and is served at ${servedAt}`] };
  if (e.leafCount !== records.length) return { ok: false, issues: [`the page signs ${e.leafCount} records and holds ${records.length}`] };
  // 0.110.1: the tree is built once, its root and every record's proof together (allInclusionPaths)
  const leaves = records.map(recordLeaf), tree = allInclusionPaths(leaves);
  if (rootDigest(tree.root) !== e.merkleRoot) return { ok: false, issues: ["the page's records don't hash to the root its signature covers"] };
  return { ok: true, records: records.map((r, i) => ({ ...r, batch: { ...batch, leafIndex: i, proof: tree.paths[i].map(hexOf) } }) as PublishedRecordT) };
}

/** The publisher's record keys, from the record keys in its manifest. */
export function keysFromManifest(recordKeys: z.infer<typeof RecordKey>[]): Record<string, SigningKey> {
  return Object.fromEntries(recordKeys.map((k) => [k.kid, { key: keyFromJwk(k.jwk), validFrom: k.validFrom, validUntil: k.validUntil, required: k.required }]));
}

/** A managed host's grant, from the publisher's manifest: its domain, the kinds it may sign, and its keys. */
export type HostGrant = { domain: string; kinds: readonly string[]; keys: Record<string, SigningKey>; validUntil?: string; letters?: boolean; quotes?: boolean };

/** The managed host's grant, from the host named in the publisher's manifest. */
export function hostFromManifest(host: ManagedHostT | undefined): HostGrant | undefined {
  return host && { domain: host.domain, kinds: host.kinds, keys: keysFromManifest(host.keys), validUntil: host.validUntil, letters: host.letters, quotes: host.quotes };
}

/**
 * Problems with a published record's signature, or []: a record without a host must verify against the publisher's
 * own keys; one naming a host must name the publisher's managed host, be a kind it may sign, and verify against its keys.
 */
export function verifyPublished(p: PublishedRecordT, keys: Record<string, SigningKey>, host: HostGrant | undefined, at: string): string[] {
  if (p.host == null) return verifyRecord(p, keys, at);
  if (!host || host.domain !== p.host) return [`${p.host} isn't ${p.publisherId}'s managed host`];
  if (!host.kinds.includes(p.kind)) return [`${p.publisherId}'s managed host can't sign ${p.kind} records`];
  if (host.validUntil && !before(at, host.validUntil)) return [`${p.publisherId}'s grant to ${p.host} ended at ${host.validUntil}`];
  return verifyRecord(p, host.keys, at);
}

/**
 * What a registry knows about a publisher once it has fetched the manifest from the publisher's domain (or the
 * subdomain its institution record names): its keys, and the managed host it names, if any. Registering again with
 * a newer manifest replaces both, so a host removed from the manifest can't sign anything more.
 */
export type PublisherRegistration = { publisherId: string; domain: string; keys: Record<string, SigningKey>; host?: HostGrant; domainVerified: boolean };

type Result = { ok: true; entry: RegistryEntryT } | { ok: false; issues: string[] };

/**
 * 0.91.0: the URLs in a record that send a person somewhere in the publisher's name, which must be on its proven domain:
 * a service's start page (service-reach startUrl), a person's page on the employer's site (person-profile pageUrl), and
 * where a provider hands a person over (provider-profile handoffUrl and applicationUrl, 1.1.0).
 * A person's applyUrl and photoUrl aren't bound, since an employer may take applications or serve images through
 * another company's site.
 */
function boundUrls(kind: string, record: Record<string, unknown>): [string, string][] {
  const at = (k: string): [string, string][] => (typeof record[k] === "string" ? [[k, record[k] as string]] : []);
  if (kind === "service-reach") return at("startUrl");
  // 0.103.0: a person's apply link (records written for 0.103.0 on), and an institution's apply link and logo
  if (kind === "person-profile") return [...at("pageUrl"), ...(writtenFor(record.schemaVersion as string | undefined, SINCE_0_103) ? at("applyUrl") : [])];
  if (kind === "institution") return [...at("applyUrl"), ...at("logoUrl")];
  if (kind === "provider-profile") return [...at("handoffUrl"), ...at("applicationUrl")];   // 1.1.0
  return [];
}
/** Whether a URL is https, on the default port with no credentials, on the domain or a subdomain of it (or of the host's). */
export function onPublisherDomain(url: string, domain: string, hostDomain?: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "https:" || u.port !== "" || u.username || u.password) return false;
  const under = (d: string) => u.hostname === d || u.hostname.endsWith(`.${d}`);
  return under(domain.toLowerCase()) || (!!hostDomain && under(hostDomain.toLowerCase()));
}

/**
 * Every check a registry makes before storing a record, with no storage: it parses, the publisher is registered with
 * a verified domain, the kind is hosted, the record matches its schema, isn't dated in the future, is signed by a key
 * (or managed host) valid now, and is in the publisher's namespace and names no other institution.
 */
export function checkPublish(input: unknown, publisher: (id: string) => PublisherRegistration | undefined, at: string,
  hosts?: readonly (typeof PUBLISHABLE)[number][]): { ok: true; published: PublishedRecordT } | { ok: false; issues: string[] } {
  const parsed = PublishedRecord.safeParse(input);
  if (!parsed.success) return { ok: false, issues: zodIssues(parsed.error) };
  const p = parsed.data, issues: string[] = [];
  const pub = publisher(p.publisherId);
  if (!pub) return { ok: false, issues: [`${p.publisherId} isn't registered`] };
  if (!pub.domainVerified) return { ok: false, issues: [`${p.publisherId}'s domain isn't verified`] };
  if (hosts && !hosts.includes(p.kind)) return { ok: false, issues: [`this registry doesn't host ${p.kind} records`] };
  const schema = (ROOTS as Record<string, { schema: z.ZodType }>)[p.kind].schema.safeParse(p.record);
  if (!schema.success) issues.push(...schema.error.issues.map((i) => `record.${i.path.join(".")}: ${i.message}`));
  // 0.91.0: no string in any record hides text from the person reading it (control, bidi-override and tag characters)
  issues.push(...unsafeTextIssues(p.record));
  // 0.91.0: where a record sends a person to start is on the publisher's proven domain, or its managed host's
  for (const [path, url] of boundUrls(p.kind, p.record)) if (!onPublisherDomain(url, pub.domain, pub.host?.domain))
    issues.push(`record.${path}: ${url.slice(0, 200)} isn't https on ${pub.domain}${pub.host ? ` or ${pub.host.domain}` : ""}, the publisher's proven domain`);
  if (Date.parse(p.publishedAt) > Date.parse(at) + 5 * 60000) issues.push("publishedAt is in the future");
  issues.push(...verifyPublished(p, pub.keys, pub.host, at));
  const id = recordIdOf(p.kind, p.record), inst = p.record.institutionId;
  if (!id) issues.push("the record has no id");
  else if (namespace(id) !== namespace(p.publisherId)) issues.push(`${p.publisherId} can't publish ${id}: the record's namespace isn't its own`);
  // a rating or a promptness attestation names the institution it's about, not its owner (0.103.0)
  if (typeof inst === "string" && inst !== p.publisherId && p.kind !== "rating" && p.kind !== "promptness-attestation") issues.push(`the record belongs to ${inst}, not ${p.publisherId}`);
  // 0.115.0: a published index is its publisher's own (a bare public id like sofr_30d_avg has no namespace, so it's refused above), and its observations are in its namespace too
  if (p.kind === "reference-index" && p.record.publisherId !== p.publisherId) issues.push(`the index is ${String(p.record.publisherId)}'s, not ${p.publisherId}'s`);
  if (p.kind === "observation" && namespace(String(p.record.indexId ?? "")) !== namespace(p.publisherId)) issues.push(`${p.publisherId} publishes observations of its own indexes, not ${String(p.record.indexId)}`);
  if (p.kind === "relationship" && schema.success) issues.push(...relationshipPublishIssues(p.publisherId, p.record as RelationshipT));
  if (p.kind === "rating") {
    // the rater's opinion, by the rater's own published methodology
    if (namespace(String(p.record.methodologyId ?? "")) !== namespace(p.publisherId)) issues.push(`a published rating follows ${p.publisherId}'s own methodology: ${String(p.record.methodologyId)} isn't in its namespace`);
    if (p.record.publishable !== true) issues.push("a rating published to a registry says publishable: true, with its sample size");
    if (p.record.institutionId === p.publisherId || namespace(String(p.record.personId ?? "")) === namespace(p.publisherId)) issues.push("a publisher doesn't rate itself or its own people");
  }
  if (p.kind === "promptness-attestation" && p.record.attestedBy !== p.publisherId) issues.push(`a promptness attestation is the measurer's own: attestedBy is ${p.publisherId}`);
  if (p.kind === "license") {
    // A license is the holder's: an institution's own, or a person's in the institution's namespace.
    const h = p.record.holder as { institutionId?: unknown; personId?: unknown } | undefined;
    if (typeof h?.institutionId === "string" && h.institutionId !== p.publisherId) issues.push(`the license belongs to ${h.institutionId}, not ${p.publisherId}`);
    if (typeof h?.personId === "string" && namespace(h.personId) !== namespace(p.publisherId)) issues.push(`the license holder ${h.personId} isn't in ${p.publisherId}'s namespace`);
  }
  return issues.length ? { ok: false, issues } : { ok: true, published: p };
}

/**
 * Where a checked record goes in its history: nowhere new if it's the same record as the latest revision; refused if
 * it was published before the latest revision (a replay of an older signed record, which would roll the record back:
 * a revoked license back to approved, an institution's old domain), or changed without a higher meta.version;
 * otherwise the next revision. Kinds with no numeric version (institution, license) rely on publishedAt alone.
 */
export function nextRevision(last: RegistryEntryT | undefined, revisions: number, p: PublishedRecordT, receivedAt: string): { ok: true; entry: RegistryEntryT; added: boolean } | { ok: false; issues: string[] } {
  if (last && canonicalHash(last.published.record) === canonicalHash(p.record)) return { ok: true, entry: last, added: false };
  if (last && Date.parse(p.publishedAt) < Date.parse(last.published.publishedAt))
    return { ok: false, issues: [`published ${p.publishedAt}, before the latest revision (${last.published.publishedAt}): an older record can't replace a newer one`] };
  const version = (r: Record<string, unknown>) => (r.meta as { version?: number } | undefined)?.version ?? (typeof r.version === "number" ? r.version : undefined);
  const before = last && version(last.published.record), now = version(p.record);
  if (before != null && (now == null || now <= before)) return { ok: false, issues: [`version ${now} doesn't follow version ${before}`] };
  return { ok: true, entry: { revision: revisions + 1, receivedAt, published: p }, added: true };
}

export { MAX_HOSTED_RECORDS, MAX_HOSTED_PAGE_BYTES, MAX_HOSTED_PAGES, HostedRecordIndex, type HostedRecordIndexT, type HostedPageT } from "./registryRecords";
import { MAX_HOSTED_RECORDS, HostedRecordIndex, type HostedPageT } from "./registryRecords";
import { digestOf } from "../core/digest";

/**
 * Where a publisher hosts its own records (`records` in its manifest), if it's allowed: https, on the publisher's
 * registered domain or a subdomain of it, so a registry never fetches from an address the domain doesn't control.
 */
export function hostedRecordsUrl(records: string | undefined, domain: string): { url: string } | { error: string } {
  if (!records) return { error: "the manifest doesn't say where its records are hosted (records)" };
  let u: URL;
  try { u = new URL(records); } catch { return { error: `${records} isn't a URL` }; }
  if (u.protocol !== "https:") return { error: `${records} isn't https` };
  if (u.port !== "" || u.username || u.password) return { error: `${records} names a port or credentials; it's served on the default https port` };
  if (u.hostname !== domain && !u.hostname.endsWith(`.${domain}`)) return { error: `the records are hosted on ${u.hostname}, not ${domain}` };
  return { url: u.toString() };
}

/** A hosted record list as fetched: a JSON array of published records, no more than MAX_HOSTED_RECORDS. Each is then checked as a pushed one is. */
export function hostedRecordList(body: unknown): { ok: true; records: unknown[] } | { ok: false; issues: string[] } {
  if (!Array.isArray(body)) return { ok: false, issues: ["the hosted records aren't a JSON array of published records"] };
  if (body.length > MAX_HOSTED_RECORDS) return { ok: false, issues: [`the hosted list has ${body.length} records; a registry reads at most ${MAX_HOSTED_RECORDS}`] };
  return { ok: true, records: body };
}

/**
 * What a publisher's `records` URL serves: one array (a one-page list, as before 0.81.0), or an index of pages, each
 * page's URL on the publisher's domain under the same rule as `records`.
 */
export function hostedListing(body: unknown, domain: string, servedAt?: string): { ok: true; records: unknown[] } | { ok: true; pages: HostedPageT[] } | { ok: false; issues: string[] } {
  if (Array.isArray(body)) return hostedRecordList(body);
  if (body && typeof body === "object" && "batch" in body) return expandPage(body, servedAt);   // 0.82.0: one signed page
  if (!body || typeof body !== "object" || !("pages" in body)) return { ok: false, issues: ["the hosted records aren't a JSON array of published records, a signed page, or an index of pages"] };
  const p = HostedRecordIndex.safeParse(body);
  if (!p.success) return { ok: false, issues: p.error.issues.map((i) => `the record index: ${i.path.join(".")}: ${i.message}`) };
  const off = p.data.pages.map((pg) => hostedRecordsUrl(pg.url, domain)).find((w) => "error" in w) as { error: string } | undefined;
  if (off) return { ok: false, issues: [`a page: ${off.error}`] };
  return { ok: true, pages: p.data.pages };
}

/**
 * One page as fetched, against its entry in the index: its bytes hash to the sha256 the index names, it's the size and
 * holds the count the index says, and it's a JSON array within the caps. A record of another kind than the page's is
 * refused on its own when the page is read (pageKindIssue).
 */
export function hostedPage(text: string, page: HostedPageT): { ok: true; records: unknown[] } | { ok: false; issues: string[] } {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length !== page.bytes) return { ok: false, issues: [`${page.url} is ${bytes.length} bytes; the index says ${page.bytes}`] };
  if (digestOf(bytes) !== page.sha256) return { ok: false, issues: [`${page.url} doesn't hash to the sha256 the index names: it changed without the index changing`] };
  let body: unknown;
  try { body = JSON.parse(text); } catch { return { ok: false, issues: [`${page.url} isn't JSON`] }; }
  // 0.82.0: a signed page, one signature over all its records, signed as served at this URL
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const ex = expandPage(body, page.url);
    if (!ex.ok) return ex;
    return ex.records.length === page.count ? ex : { ok: false, issues: [`${page.url} holds ${ex.records.length} records; the index says ${page.count}`] };
  }
  const list = hostedRecordList(body);
  if (list.ok && list.records.length !== page.count) return { ok: false, issues: [`${page.url} holds ${list.records.length} records; the index says ${page.count}`] };
  return list;
}
/** A record on a page of one kind that isn't that kind, or undefined. */
export const pageKindIssue = (page: HostedPageT, record: unknown): string | undefined =>
  page.kind && (record as { kind?: unknown })?.kind !== page.kind ? `the page holds ${page.kind} records, and this is ${String((record as { kind?: unknown })?.kind)}` : undefined;

/** What a pull did with each record in a publisher's hosted list. */
export type PullResult = { added: string[]; unchanged: string[]; refused: { index: number; page?: string; id?: string; issues: string[] }[]; skippedPages?: string[] };

/** Kinds a registry erases on request instead of keeping forever: records about one person. */
export const ERASABLE = ["person-profile"] as const;
/** Why a person's record was erased: the person asked, the employer asked, or a legal requirement. */
export type ErasureReason = "person_request" | "publisher_request" | "legal";
/** What an erased record leaves behind: its id, kind and publisher, when and why, and how many revisions went. */
export type Erasure = { id: string; kind: string; publisherId: string; erasedAt: string; reason: ErasureReason; revisions: number };
/**
 * What an erasure still refuses. When the person asked, the id stays closed: the employer can't sign it again with a
 * new date, so rejoining takes a new id. Otherwise a record published at or before the erasure is refused, so a copy
 * someone kept can't bring it back, and one published after it is new and accepted.
 */
export function erasureIssue(e: Erasure | undefined, p: PublishedRecordT): string | undefined {
  if (!e) return undefined;
  if (e.reason === "person_request") return `${e.id} was erased at ${e.erasedAt} at the person's request; it can't be published again`;
  return Date.parse(p.publishedAt) <= Date.parse(e.erasedAt) ? `${e.id} was erased at ${e.erasedAt}; only a record published after that can take its place` : undefined;
}

/** A record id's namespace: the part before the colon. */
export const namespaceOf = (id: string) => id.split(":")[0];

/**
 * 0.103.0: a promptness attestation is only about a provider that joined: one with a provider profile in this registry,
 * which is where its commitments are published. A bank that was only ever emailed never agreed to be measured.
 */
export function participationIssue(p: { kind: string; record: Record<string, unknown> }, hasProfile: (institutionId: string) => boolean): string | undefined {
  if (p.kind !== "promptness-attestation") return undefined;
  const inst = String(p.record.institutionId ?? "");
  return hasProfile(inst) ? undefined : `${inst} publishes no provider profile here: promptness is attested only for providers that joined the protocol`;
}

/** A reference registry, in memory, enforcing the rules above. */
export class ReferenceRegistry {
  private publishers = new Map<string, PublisherRegistration>();
  private entries = new Map<string, RegistryEntryT[]>();
  private erasures = new Map<string, Erasure>();
  /** For each publisher with an index: each page's sha256 when last read in full, and the page each record id was on. */
  private pages = new Map<string, { done: Map<string, string>; ids: Map<string, string> }>();
  constructor(private o: { now: () => string; hosts?: readonly (typeof PUBLISHABLE)[number][] }) {}

  /** Registers a publisher after fetching its manifest from its own domain, which proves the domain and lists its keys. */
  registerPublisher(r: PublisherRegistration) { this.publishers.set(r.publisherId, r); }
  /** 0.84.0: whether a publisher is registered here with its domain verified (not vouched for by a host). */
  domainVerified(publisherId: string): boolean { return this.publishers.get(publisherId)?.domainVerified === true; }

  publish(input: unknown): Result {
    const checked = checkPublish(input, (id) => this.publishers.get(id), this.o.now(), this.o.hosts);
    if (!checked.ok) return checked;
    const p = checked.published, id = recordIdOf(p.kind, p.record);
    const joined = participationIssue(p, (inst) => this.entries.has(`${inst}/profile`));
    if (joined) return { ok: false, issues: [joined] };
    const erased = erasureIssue(this.erasures.get(id), p);
    if (erased) return { ok: false, issues: [erased] };
    const history = this.entries.get(id) ?? [];
    const next = nextRevision(history.at(-1), history.length + (this.erasures.get(id)?.revisions ?? 0), p, this.o.now());
    if (!next.ok) return next;
    if (next.added) this.entries.set(id, [...(this.entries.get(id) ?? []), next.entry]);
    return { ok: true, entry: next.entry };
  }

  /**
   * Reads a publisher's hosted record list (fetched from the URL hostedRecordsUrl allows) and publishes each record in
   * it, with the same checks as a push. A record for another publisher is refused. Records missing from the list stay:
   * history is append-only, and a publisher withdraws a product by publishing a new version of it.
   */
  pull(publisherId: string, body: unknown, pages: Record<string, string> = {}): PullResult | { error: string } {
    const domain = this.publishers.get(publisherId)?.domain ?? "";
    const listing = Array.isArray(body) ? hostedRecordList(body) : hostedListing(body, domain);
    if (!listing.ok) return { error: listing.issues[0] };
    const out: PullResult = { added: [], unchanged: [], refused: [], skippedPages: [] };
    const take = (r: unknown, index: number, page?: HostedPageT, seen?: Map<string, string>) => {
      const pub = (r as { publisherId?: unknown })?.publisherId;
      if (pub !== publisherId) { out.refused.push({ index, ...(page ? { page: page.url } : {}), issues: [`the record is ${String(pub)}'s, not ${publisherId}'s`] }); return; }
      const kindIssue = page && pageKindIssue(page, r);
      if (kindIssue) { out.refused.push({ index, page: page!.url, issues: [kindIssue] }); return; }
      const rr = r as { kind?: unknown; record?: unknown }, rid = typeof rr.kind === "string" && rr.record && typeof rr.record === "object" ? recordIdOf(rr.kind, rr.record as Record<string, unknown>) : "";
      if (page && seen && rid) {
        const elsewhere = seen.get(rid);
        if (elsewhere && elsewhere !== page.url) { out.refused.push({ index, page: page.url, id: rid, issues: [`${rid} is also on ${elsewhere}: a record is on one page only`] }); return; }
        seen.set(rid, page.url);
      }
      const before = this.snapshot().length, res = this.publish(r);
      if (!res.ok) { out.refused.push({ index, ...(page ? { page: page.url } : {}), issues: res.issues }); return; }
      const id = recordIdOf(res.entry.published.kind, res.entry.published.record);
      (this.snapshot().length > before ? out.added : out.unchanged).push(id);
    };
    if ("records" in listing) { listing.records.forEach((r, i) => take(r, i)); return out; }
    // an index: pages whose hash is the one last read in full are skipped; a record id belongs to one page
    const state = this.pages.get(publisherId) ?? { done: new Map<string, string>(), ids: new Map<string, string>() };
    const live = new Set(listing.pages.map((p) => p.url));
    for (const [id, url] of state.ids) if (!live.has(url)) state.ids.delete(id);
    for (const page of listing.pages) {
      if (state.done.get(page.url) === page.sha256) { out.skippedPages!.push(page.url); continue; }
      const text = pages[page.url];
      if (text === undefined) { out.refused.push({ index: -1, page: page.url, issues: [`${page.url} couldn't be fetched`] }); continue; }
      const got = hostedPage(text, page);
      if (!got.ok) { out.refused.push({ index: -1, page: page.url, issues: got.issues }); continue; }
      got.records.forEach((r, i) => take(r, i, page, state.ids));
      state.done.set(page.url, page.sha256);
    }
    this.pages.set(publisherId, state);
    return out;
  }

  /**
   * Erases every revision of a person's record, at the person's or employer's request or a legal requirement, keeping
   * only a note that it was erased (erasures()). Mirrors are asked to do the same; a registry can't make them.
   */
  erase(id: string, reason: ErasureReason): Erasure | { error: string } {
    const h = this.entries.get(id);
    if (!h?.length) return { error: `${id} isn't held` };
    const kind = h[0].published.kind;
    if (!(ERASABLE as readonly string[]).includes(kind)) return { error: `${kind} records aren't erased; they're about institutions, not people` };
    const e: Erasure = { id, kind, publisherId: h[0].published.publisherId, erasedAt: this.o.now(), reason, revisions: h.length + (this.erasures.get(id)?.revisions ?? 0) };
    this.entries.delete(id);
    this.erasures.set(id, e);
    return e;
  }
  /** What was erased: no content, only that it was, so mirrors can erase their copies too. */
  erasuresList(): Erasure[] { return [...this.erasures.values()]; }

  /** The latest revision of a record, or a given one. */
  get(id: string, revision?: number): RegistryEntryT | undefined {
    const h = this.entries.get(id);
    return revision ? h?.find((e) => e.revision === revision) : h?.at(-1);
  }
  /** Every revision of a record, oldest first. */
  history(id: string): RegistryEntryT[] { return [...(this.entries.get(id) ?? [])]; }
  /** The latest revision of each record, optionally for one publisher or kind. */
  list(f: { publisherId?: string; kind?: string } = {}): RegistryEntryT[] {
    return [...this.entries.values()].map((h) => h.at(-1)!)
      .filter((e) => (!f.publisherId || e.published.publisherId === f.publisherId) && (!f.kind || e.published.kind === f.kind));
  }
  /**
   * Problems with every revision in a snapshot, judged by when the registry received each one: a key retired or found
   * compromised later doesn't undo what was received while it was valid. The receipt time is the registry's own word;
   * one in the future (by `now`), or earlier than the record says it was published, isn't believed.
   */
  static verifySnapshot(entries: RegistryEntryT[], keys: Record<string, SigningKey>, host?: HostGrant, now: string = new Date().toISOString()): string[] {
    return entries.flatMap((e) => {
      const where = `${e.published.record.id} revision ${e.revision}`;
      if (Date.parse(e.receivedAt) > Date.parse(now) + 5 * 60_000) return [`${where}: received at ${e.receivedAt}, in the future`];
      if (Date.parse(e.published.publishedAt) > Date.parse(e.receivedAt) + 5 * 60_000) return [`${where}: received at ${e.receivedAt}, before it says it was published (${e.published.publishedAt})`];
      return verifyPublished(e.published, keys, host, e.receivedAt).map((i) => `${where}: ${i}`);
    });
  }
  /** Everything, every revision: what a mirror copies. */
  snapshot(): RegistryEntryT[] { return [...this.entries.values()].flat(); }
}
