/**
 * The registry API (api.* under /v1/registry): lenders register, publish signed records, and anyone reads and mirrors
 * them. It uses the protocol's own checks (src/protocol/registry.ts) with R2 for storage, under published/ in the data
 * bucket:
 *
 *   published/records/<sha256>.json          each signed record, stored once, named by the hash of its canonical JSON
 *   published/history/<id>.json              a record id's revisions: number, when received, and the record's hash
 *   published/by-publisher/<publisher>/<id>  an empty marker, to list a publisher's records
 *   published/publishers/<publisher>.json    a publisher's registration: its domain, and the keys and host from its manifest
 *   published/namespaces/<namespace>.json    which domain a namespace is bound to
 *   published/pulls/<publisher>.json         a publisher's hosted record list as last fetched, so it's fetched at most every 5 minutes
 *   published/erasures/<id>.json             what an erased person record left: id, kind, publisher, when and why, no content
 *   published/erased-identifiers/<hash>.json a publisher's nmls:/npn: identifier closed by an erasure at the person's request
 *   published/latest/<kind>/<id>             an empty marker per record id whose metadata names its latest revision
 *
 * A publisher registers by naming its institution id and domain (and the subdomain serving its manifest, if any). The
 * registry fetches the manifest from there, which proves the domain, and keeps its keys and managed host. A namespace is
 * bound to the first domain that proves it, so no one else can publish under it. The manifest is fetched again at most
 * hourly when the publisher publishes, so rotated keys and ended grants take effect.
 *
 * Publishing needs no API key: the record's signature, by a key the publisher's own domain lists, is the credential.
 * It's rate-limited per client address. Reads are open.
 */
import { Hono, type Context } from "hono";
import { z } from "zod";
import { checkPublish, participationIssue, nextRevision, keysFromManifest, hostFromManifest, namespaceOf, recordIdOf, hostedRecordsUrl, hostedRecordList, hostedListing, hostedPage, pageKindIssue, type HostedPageT, erasureIssue, ERASABLE, type PublisherRegistration, type PullResult, type Erasure, type ErasureReason } from "../../../src/protocol/registry";
import { PUBLISHABLE, type RegistryEntryT, type PublishedRecordT } from "../../../src/protocol/registryRecords";
import { Manifest, OPERATIONS, defaultDiscoveryKinds } from "../../../src/protocol/protocol";
import { instrumentFacts, instrumentFits, instrumentResult, investmentProductFits, investmentProductResult, type InstrumentFacts } from "../../../src/protocol/marketSearch";
import { canonicalHash } from "../../../src/protocol/mandates";
import { readCapped } from "../../../src/protocol/capped";
import { clientKey } from "../../../src/protocol/clientKey";
import { getPublicSuffix } from "tldts";
import { keyTransition, pinSet, signingSetHash, type PinnedSetT } from "../../../src/protocol/keyPinning";
import { signRequest } from "../../../src/protocol/security";
import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { Hostname, IsoDate, RecordId } from "../../../src/core/primitives";
import { verifyLetter } from "../../../src/protocol/prequal";
import { verifyVouch, underHostDomain } from "../../../src/protocol/vouch";
import { CreditModel } from "../../../src/core/primitives";
import { ProviderProfile, meetsMinimumScore } from "../../../src/protocol/providers";
import { parsePersonAddress, personActive, type PersonProfileT } from "../../../src/protocol/people";
import { FinancingProduct } from "../../../src/core/financingProduct";
import { DepositProduct } from "../../../src/core/depositProduct";
import { Instrument, InstrumentPrice } from "../../../src/core/instrument";
import { InvestmentProduct } from "../../../src/extensions/investmentProduct";
import { DownPaymentAssistance } from "../../../src/core/downPaymentAssistance";
import type { LimitTableT } from "../../../src/core/limits";
import { DIRECTORY_FACT_KEYS, DIRECTORY_ID_FORMS, DIRECTORY_CATEGORIES, directoryCategory, type DirectoryCategory, ServiceReach, type ServiceReachT } from "../../../src/protocol/serviceReach";
import { screenDownPaymentAssistance, offeredBy as programOffers, replacedPrograms } from "../../../src/engine/downPaymentAssistance";
import { screenFinancingProduct } from "../../../src/engine/evaluate";
import { screenDepositProduct } from "../../../src/engine/deposits";
import { InsuranceProduct } from "../../../src/extensions/insurance";
import { QuestionSet, type QuestionSetT } from "../../../src/extensions/questionSets";
import { screenInsuranceProduct } from "../../../src/engine/insurance";

/**
 * REGISTRY_ADMIN_TOKEN authorizes approvals (held in Doppler, only by those who may approve); REGISTRY_APPROVERS lists
 * the labels an approval may be recorded under, comma-separated. Both are secrets: no approver's name is in the code.
 */
/** PUBLISH_LIMITER counts writes and letter checks; SEARCH_LIMITER the reads that scan a kind (searches, listings, the snapshot). */
/** REGISTRY_DELIVERY_KEY: the registry's P-256 private key as a JWK with its "kid", which signs key-change alerts (RFC 9421). A secret. */
export type RegistryEnv = { DATA: R2Bucket; APP_ENV: string; PUBLISH_LIMITER?: RateLimit; SEARCH_LIMITER?: RateLimit; REGISTRY_ADMIN_TOKEN?: string; REGISTRY_APPROVERS?: string; REGISTRY_DELIVERY_KEY?: string };

/** What this registry hosts: providers' own records. Guidelines, limit tables and question sets are the project's. */
export const HOSTED = ["financing-product", "deposit-product", "insurance-product", "provider-profile", "institution", "license", "public-record", "person-profile", "instrument", "instrument-price", "down-payment-assistance", "service-reach", "relationship", "rating", "rating-methodology", "promptness-attestation", "investment-product", "instrument-benchmark", "reference-index", "observation"] as const satisfies readonly (typeof PUBLISHABLE)[number][];
export const LICENSE = "CC-BY-4.0";
const MANIFEST_TTL_MS = 3600_000, MANIFEST_STALE_MS = 24 * 3600_000, MAX_RECORD = 256 * 1024, MAX_MANIFEST = 64 * 1024;

type StoredManifest = z.infer<typeof Manifest>;
/** How a publisher is trusted: it proved a domain, or a domain-verified host vouched for it (and signs its records). */
type Trust = { level: "domain_verified" } | { level: "host_vouched"; host: string; method: string; nmlsId?: string; checkedAt: string };
/**
 * The registry operator's approval of a publisher: a person checked who it is (its legal name, its NMLS id where it has
 * one) against a public source, and that the domain is really its own. Until then a registration proves a domain and
 * nothing more: its records aren't published, it isn't listed, and its letters don't check as valid.
 */
type Approval = { approvedAt: string; approvedBy: string; legalName: string; nmlsId?: string; fdicCert?: string; ncuaCharter?: string; method: string; checkedAt: string; note?: string };
/** A key change the registry saw but didn't adopt: the set the manifest listed, why it was held, and when it was first seen. */
type PendingKeys = { set: string; recordKeys: unknown[]; host?: unknown; deliveryKeys?: unknown[]; keyAlerts?: { webhook: string }; seenAt: string; reasons: string[] };
/** An alert the registry sent (or couldn't) about a key change: public, so a publisher can see it was told (0.71.0). */
type KeyNotice = { at: string; status: "held" | "adopted"; set: string; how?: string; to: string | null; result: string };
/** The signing sets pinned for a publisher, append-only (0.69.0), and a change waiting for the operator, if any. */
type KeyPins = { history: PinnedSetT[]; pending?: PendingKeys; notices?: KeyNotice[] };
type Registration = { publisherId: string; domain: string; manifestHost?: string; manifest: StoredManifest; fetchedAt: string; registeredAt: string; license: string; trust?: Trust; approval?: Approval; keys?: KeyPins };
const trustOf = (r: Registration): Trust => r.trust ?? { level: "domain_verified" };
/** What the public sees of an approval: when, how, and what was checked; never who approved. */
const approvalOf = (a?: Approval) => (a ? { status: "approved", approvedAt: a.approvedAt, legalName: a.legalName, ...(a.nmlsId ? { nmlsId: a.nmlsId } : {}), ...(a.fdicCert ? { fdicCert: a.fdicCert } : {}), ...(a.ncuaCharter ? { ncuaCharter: a.ncuaCharter } : {}), method: a.method, checkedAt: a.checkedAt } : { status: "awaiting_approval" });
/** Approved by this registry's operator, or vouched for by a host it approved. */
async function approved(env: RegistryEnv, r: Registration | undefined): Promise<Approval | undefined> {
  if (!r) return undefined;
  const t = trustOf(r);
  if (t.level === "host_vouched") return (await readJson<Registration>(env, K.publisher(t.host)))?.value.approval;
  return r.approval;
}
/** A record id's revisions. `erased` notes that earlier revisions were erased; the entries after it are newer records. */
type History = { id: string; kind: string; publisherId: string; entries: { revision: number; receivedAt: string; hash: string }[]; erased?: Erasure };

const enc = (s: string) => encodeURIComponent(s);
const K = {
  record: (hash: string) => `published/records/${hash.replace(/^sha256:/, "")}.json`,
  history: (id: string) => `published/history/${enc(id)}.json`,
  byPublisher: (pub: string, id?: string) => `published/by-publisher/${enc(pub)}/${id ? enc(id) : ""}`,
  publisher: (pub: string) => `published/publishers/${enc(pub)}.json`,
  namespace: (ns: string) => `published/namespaces/${enc(ns)}.json`,
  /** An empty object per record id, under its kind, whose metadata names the latest revision: what searches list. */
  latest: (kind: string, id?: string) => `published/latest/${kind}/${id ? enc(id) : ""}`,
  /** 0.110.1: an empty object per instrument and publisher whose metadata names that publisher's newest price for it (priceId, asOf). */
  latestPrice: (pub: string, instrumentId: string) => `published/latest-price/${enc(pub)}/${enc(instrumentId)}`,
  /** 0.85.0: an empty object per institution an identifier names, by publisher (nmls:…, fdic_cert:…, ncua_charter:…, domain:…). */
  byIdentifier: (identifier: string, subject?: string, publisherId?: string) => `published/by-identifier/${enc(identifier)}/${subject ? `${enc(subject)}/${publisherId ? enc(publisherId) : ""}` : ""}`,
  /** 0.85.0: an empty object per public-record record about an institution. */
  bySubject: (subject: string, recordId?: string) => `published/by-subject/${enc(subject)}/${recordId ? enc(recordId) : ""}`,
  /** 0.85.0: the directory snapshot, rebuilt from index metadata at most every DIRECTORY_TTL_MS. */
  directory: "published/directory.json",
  /** A publisher's hosted record list as last fetched (or why the fetch failed), so it's fetched at most once per PULL_COOLDOWN_MS. */
  pull: (pub: string) => `published/pulls/${enc(pub)}.json`,
  /** 0.81.0, a publisher with a record index: each page's sha256 when last read in full, and the page each record id is on. */
  pullPages: (pub: string) => `published/pulls/${enc(pub)}/pages.json`,
  /** 0.90.0: how far a flat list's pull has got, for the copy fetched at fetchedAt, so an offset already read isn't read again. */
  pullFlat: (pub: string) => `published/pulls/${enc(pub)}/flat.json`,
  /** A page being read, by its sha256 (with erased records already nulled), deleted once read in full. */
  pullPage: (pub: string, sha?: string) => `published/pulls/${enc(pub)}/page/${sha ? enc(sha) : ""}`,
  /** What an erased record left: its id, kind, publisher, when and why. Listed for mirrors at GET /erasures, by the id's hash. */
  erasure: (id?: string) => `published/erasures/${id ? `${enc(id)}.json` : ""}`,
  /**
   * An identifier (nmls:/npn:) a publisher may not publish a person profile with again, because a profile carrying it
   * was erased at the person's request. Named by a hash of the publisher and identifier, so the key list holds neither.
   */
  closedIdentifier: (hash: string) => `published/erased-identifiers/${hash}.json`,
};

/**
 * Workers' limits (developers.cloudflare.com/workers/platform/limits, dateModified 2026-11-25, checked 2026-12-02): on
 * the Paid plan (this Worker sets limits.cpu_ms, a Paid setting) an invocation may make 10,000 subrequests, and every
 * R2 binding call (get, head, put, list, delete) counts as one; at most six connections wait for response headers at
 * once, and R2 calls count toward that while they connect. So records are read six at a time (more would only queue),
 * and a scan reads at most READ_BUDGET records, leaving room for the listings, registrations and cache calls around it.
 */
const READ_CONCURRENCY = 6, READ_BUDGET = 4000;
/** Maps over items with at most `limit` calls in flight, keeping their order. */
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } }));
  return out;
}
/**
 * 0.83.0: ingests a batch of a pull's records, INGEST_CONCURRENCY at a time, looking each publisher's registration up
 * once for the batch rather than once a record. Records with the same id run in order, one after another, so two
 * revisions of one record land as they would one at a time. Results keep the batch's order.
 */
const INGEST_CONCURRENCY = 8;
async function ingestAll(env: RegistryEnv, items: readonly { rec: unknown; rid: string }[]): Promise<Awaited<ReturnType<typeof ingest>>[]> {
  const regs = new Map<string, Promise<Registration | undefined>>();
  const regOf = (id: string) => { let r = regs.get(id); if (!r) { r = currentRegistration(env, id); regs.set(id, r); } return r; };
  const after = new Map<string, Promise<unknown>>();
  return mapLimit(items, INGEST_CONCURRENCY, (x) => {
    const run = (after.get(x.rid) ?? Promise.resolve()).then(() => ingest(env, x.rec, regOf));
    if (x.rid) after.set(x.rid, run.catch(() => undefined));
    return run;
  });
}
const sha256Hex = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
/**
 * How GET /erasures names an erased record: "sha256:" and the hex SHA-256 of its id's UTF-8 bytes. Ids can carry a
 * person's name (example:jordan-lee), so the list never shows them; a mirror that holds a record hashes its id to find
 * it, or asks GET /erasures?id=<id>.
 */
export const erasureIdHash = async (id: string) => `sha256:${await sha256Hex(id)}`;
/**
 * How GET /erasures names an erased record's publisher: hashed the way erasureIdHash hashes the id ("sha256:" and the
 * hex SHA-256 of its UTF-8 bytes; that function uses no domain-separation input, so neither does this). A vouched
 * publisherId can carry a person's name; a mirror hashes the publishers it holds, or asks GET /erasures?publisher=<id>.
 */
export const erasurePublisherHash = async (publisherId: string) => `sha256:${await sha256Hex(publisherId)}`;
const identifierHash = (publisherId: string, i: { scheme: string; value: string }) => sha256Hex(`${publisherId}\n${i.scheme}:${i.value}`);
/** Stores only when nothing is at the key yet; R2 checks this atomically, so of two racing creates one gets null. */
const absent = () => new Headers({ "if-none-match": "*" });
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
async function readJson<T>(env: RegistryEnv, key: string): Promise<{ value: T; etag: string } | undefined> {
  const o = await env.DATA.get(key);
  return o ? { value: (await o.json()) as T, etag: o.etag } : undefined;
}
const put = (env: RegistryEnv, key: string, value: unknown, onlyIf?: R2Conditional | Headers) =>
  env.DATA.put(key, JSON.stringify(value), { httpMetadata: { contentType: "application/json" }, ...(onlyIf ? { onlyIf } : {}) });
/** Writes a registration only if it hasn't changed since it was read (its etag), or doesn't exist yet: a refresh racing an approval can't undo it. */
const putRegistration = async (env: RegistryEnv, reg: Registration, etag: string | undefined) =>
  !!(await put(env, `published/publishers/${encodeURIComponent(reg.publisherId)}.json`, reg, etag ? { etagMatches: etag } : absent()));
const RACED = { error: "the registration changed while this request was handled; try again" };

const REGISTRY_AGENT = "registry.personalfinanceprotocol.org";
/** The registry's delivery key, from REGISTRY_DELIVERY_KEY: what it signs alerts with, and the public half its manifest lists. */
export function deliveryKeyOf(env: { REGISTRY_DELIVERY_KEY?: string }): { key: KeyObject; kid: string; publicJwk: Record<string, unknown> } | undefined {
  if (!env.REGISTRY_DELIVERY_KEY) return undefined;
  try {
    const jwk = JSON.parse(env.REGISTRY_DELIVERY_KEY) as { kid?: string; kty?: string; crv?: string };
    if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.kid) return undefined;
    const key = createPrivateKey({ key: jwk as never, format: "jwk" }), pub = createPublicKey(key).export({ format: "jwk" }) as { x: string; y: string };
    return { key, kid: jwk.kid, publicJwk: { kty: "EC", crv: "P-256", x: pub.x, y: pub.y } };
  } catch { return undefined; }
}

/**
 * Posts a key-change alert to each address (0.71.0), signed with the registry's delivery key (RFC 9421), and returns
 * what happened to each, for the publisher's public notices. One try, three seconds each: the notice is the record.
 */
/**
 * Why the registry won't post to an alert webhook, or undefined when it will (0.71.1): only https on the default port,
 * to a host name (never an IP literal, which could reach an internal address), with no credentials in the URL, since
 * the address is published in notices. A receiver relies on the registry's signature, not a secret in the URL.
 */
export function alertUrlIssue(url: string): string | undefined {
  let u: URL;
  try { u = new URL(url); } catch { return "not a URL"; }
  if (u.protocol !== "https:") return "not https";
  if (u.username || u.password) return "it carries credentials";
  if (u.port) return "it names a port";
  if (/^\[|^\d{1,3}(\.\d{1,3}){3}$/.test(u.hostname) || !u.hostname.includes(".")) return "its host isn't a domain name";
  return undefined;
}
/** The address as shown publicly: never with credentials. */
const shownUrl = (url: string) => { try { const u = new URL(url); u.username = ""; u.password = ""; return u.toString(); } catch { return "(not a URL)"; } };

/**
 * 0.89.0: a publisher's alerts go only to its own domain (or a subdomain), or its managed host's: a webhook elsewhere
 * would have the registry post signed requests to a third party of the publisher's choosing.
 */
export const alertDomainIssue = (url: string, domains: (string | undefined)[]) => {
  let h: string;
  try { h = new URL(url).hostname.toLowerCase(); } catch { return "not a URL"; }
  return domains.some((d) => d && (h === d.toLowerCase() || h.endsWith(`.${d.toLowerCase()}`))) ? undefined : `it isn't on the publisher's domain or its managed host's`;
};

async function sendKeyAlert(env: RegistryEnv, publisherId: string, a: KeyAlert, at: string, domains: (string | undefined)[]): Promise<KeyNotice[]> {
  const to = [...new Set(a.to.filter((u): u is string => !!u))];
  const api = env.APP_ENV === "staging" ? "https://api-staging.personalfinanceprotocol.org" : "https://api.personalfinanceprotocol.org";
  const base = { at, status: a.status, set: a.set, ...(a.how ? { how: a.how } : {}) };
  if (!to.length) return [{ ...base, to: null, result: "not sent: the publisher names no keyAlerts webhook" }];
  const dk = deliveryKeyOf(env);
  const body = JSON.stringify({ type: "registry.key_change", status: a.status, publisherId, set: a.set, ...(a.how ? { how: a.how } : {}), ...(a.reasons ? { reasons: a.reasons } : {}), at,
    keys: `${api}/v1/registry/publishers/${encodeURIComponent(publisherId)}/keys` });
  return Promise.all(to.map(async (url): Promise<KeyNotice> => {
    const bad = alertUrlIssue(url) ?? alertDomainIssue(url, domains);
    if (bad) return { ...base, to: shownUrl(url), result: `not sent: the webhook isn't one the registry posts to (${bad})` };
    if (!dk) return { ...base, to: url, result: "not sent: this registry has no delivery key" };
    try {
      const u = new URL(url), headers = signRequest({ method: "POST", path: u.pathname + u.search, authority: u.host, headers: { "content-type": "application/json", "agent-id": REGISTRY_AGENT, "idempotency-key": `${a.status}:${a.set}` }, body }, dk.key, dk.kid, Math.floor(Date.parse(at) / 1000));
      const r = await fetch(url, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(3000) });
      await r.body?.cancel().catch(() => {});   // only the status matters: don't leave the response stream open
      return { ...base, to: url, result: r.status >= 200 && r.status < 300 ? `delivered: HTTP ${r.status}` : `failed: HTTP ${r.status}` };
    } catch (e) { return { ...base, to: url, result: `failed: ${e instanceof Error ? e.name : "error"}` }; }
  }));
}

/** Sends an alert and records it on the registration, best effort: a write that loses a race drops only the notice. */
async function alertAndRecord(env: RegistryEnv, publisherId: string, a: KeyAlert | undefined, at: string): Promise<void> {
  if (!a) return;
  const cur = await readJson<Registration>(env, K.publisher(publisherId));
  if (!cur) return;
  const notices = await sendKeyAlert(env, publisherId, a, at, [cur.value.domain, cur.value.manifest.host?.domain]);
  const pins = pinsOf(cur.value);
  await putRegistration(env, { ...cur.value, keys: { ...pins, notices: [...(pins.notices ?? []), ...notices].slice(-20) } }, cur.etag);
}

/** An index entry: the latest revision, and what its metadata says about the record (see indexMetadata). */
type Latest = History["entries"][number] & { id: string; publisherId: string; meta: Record<string, string> };
const latestOf = (o: { key: string; customMetadata?: Record<string, string> }, kind: string): Latest | undefined => {
  const m = o.customMetadata;
  return m?.hash ? { id: decodeURIComponent(o.key.slice(K.latest(kind).length)), publisherId: m.publisherId, revision: Number(m.revision), receivedAt: m.receivedAt, hash: m.hash, meta: m } : undefined;
};

/**
 * What a record's index entry says about it beyond its revision, so lookups can pick records without reading them:
 * a person profile's identifiers ("nmls:0000001 npn:0000002"), a license's holder. Kept well under R2's 2 KB of
 * custom metadata; an entry written without them (or before they were kept) is read to decide.
 */
function indexMetadata(p: PublishedRecordT): Record<string, string> {
  const r = p.record as { identifiers?: { scheme: string; value: string }[]; holder?: { personId?: string } };
  if (p.kind === "person-profile") { const ids = (r.identifiers ?? []).map((i) => `${i.scheme}:${i.value}`).join(" "); return ids.length <= 256 ? { identifiers: ids } : {}; }
  if (p.kind === "license") { const holder = r.holder?.personId ?? ""; return holder.length <= 512 ? { personId: holder } : {}; }
  // 0.85.0: what the directory needs about an institution, so it builds from listings alone
  const d = directoryFacts(p);
  // 0.108.0: its kind, status and successor too, when it states them (R2 holds 2 KB of metadata an object)
  if (d) return { subject: d.subject.slice(0, 300), name: d.name.slice(0, 200), state: /^[A-Z]{2}$/.test(d.state) ? d.state : "", ids: d.ids.join(" ").slice(0, 800),
    ...(d.kind ? { kind: d.kind } : {}), ...(d.status ? { status: d.status } : {}), ...(d.successor ? { successor: d.successor } : {}) };
  if (p.kind === "provider-profile") return { subject: String((p.record as { institutionId?: unknown }).institutionId ?? "").slice(0, 300) };
  // 0.110.0: what search_instruments filters on, so a search reads only the instruments that fit and each one's latest price
  if (p.kind === "instrument") {
    const f = instrumentFacts(p.record as Parameters<typeof instrumentFacts>[0]);
    return Object.fromEntries(Object.entries({ assetClass: f.assetClass, treasuryKind: f.treasuryKind, maturity: f.maturity, cusip: f.cusip }).filter(([, v]) => typeof v === "string" && v.length <= 40)) as Record<string, string>;
  }
  if (p.kind === "instrument-price") {
    const r = p.record as { instrumentId?: unknown; asOf?: unknown };
    return typeof r.instrumentId === "string" && r.instrumentId.length <= 300 && typeof r.asOf === "string" ? { instrumentId: r.instrumentId, asOf: r.asOf } : {};
  }
  return {};
}

/**
 * 0.85.0: a record published before 0.85.0 has no directory metadata or identifier keys; the next time it's published
 * unchanged, they're added, so the directory fills in without a migration.
 */
/**
 * 0.110.1: keeps, for each instrument and publisher, a pointer to its newest price, so search_instruments reads one
 * small object per result instead of listing every price ever published. A price for an earlier day leaves it alone.
 */
async function notePrice(env: RegistryEnv, p: PublishedRecordT, id: string): Promise<void> {
  if (p.kind !== "instrument-price") return;
  const r = p.record as { instrumentId?: unknown; asOf?: unknown };
  if (typeof r.instrumentId !== "string" || typeof r.asOf !== "string" || r.instrumentId.length > 300) return;
  const key = K.latestPrice(p.publisherId, r.instrumentId);
  for (let tries = 0; tries < 3; tries++) {
    const head = await env.DATA.head(key), had = head?.customMetadata;
    if (had && (had.asOf > r.asOf || (had.asOf === r.asOf && had.priceId === id))) return;
    if (await env.DATA.put(key, "", { customMetadata: { priceId: id, asOf: r.asOf }, onlyIf: head ? { etagMatches: head.etag } : new Headers({ "if-none-match": "*" }) })) return;
  }
}

async function backfillDirectory(env: RegistryEnv, p: PublishedRecordT, id: string): Promise<void> {
  const d = directoryFacts(p);
  if (!d) {
    // 0.110.0: an instrument or price published before carries no search metadata; republished unchanged, it gets it
    if (p.kind !== "instrument" && p.kind !== "instrument-price") return;
    const key = K.latest(p.kind, id), head = await env.DATA.head(key), want = indexMetadata(p);
    if (head && !Object.entries(want).every(([k, v]) => head.customMetadata?.[k] === v)) await env.DATA.put(key, "", { customMetadata: { ...head.customMetadata, ...want }, onlyIf: { etagMatches: head.etag } });
    return;
  }
  const key = K.latest(p.kind, id), head = await env.DATA.head(key), want = indexMetadata(p);
  // 0.108.0: also when the index lacks what a later release reads (kind, status, new identifiers), so republishing refreshes it
  if (!head || Object.entries(want).every(([k, v]) => head.customMetadata?.[k] === v)) return;
  await env.DATA.put(key, "", { customMetadata: { ...head.customMetadata, ...want }, onlyIf: { etagMatches: head.etag } });
  await Promise.all([...d.ids.map((i) => env.DATA.put(K.byIdentifier(i, d.subject, p.publisherId), "", { customMetadata: { kind: p.kind, id } })),
    ...(p.kind === "public-record" ? [env.DATA.put(K.bySubject(d.subject, id), "")] : [])]);
}

/**
 * 0.85.0: what a record says for the directory about an institution: an institution's own record, or a public-record
 * record about one (its facts under DIRECTORY_FACT_KEYS). Identifiers carry their scheme, so numbers from different
 * registers never meet: nmls:…, fdic_cert:…, ncua_charter:…, domain:… (lowercase).
 * 0.108.0: also rssd:…, lei:… (uppercase), sba_lender_id:…, naic:… and crd:…, each kept only in its own form; and the
 * institution's kind, whether it still operates, and the institution it merged into.
 */
/** 0.108.0: the identifiers a lookup takes. */
const ID_HINT = "nmls:<digits>, fdic_cert:<digits>, ncua_charter:<digits>, rssd:<digits>, lei:<20 letters and digits>, sba_lender_id:<id>, naic:<digits>, crd:<digits> or domain:<host>";
type DirFacts = { subject: string; name: string; state: string; ids: string[]; kind: string; status: string; successor: string };
const NEW_SCHEMES = ["rssd", "lei", "sba_lender_id", "naic", "crd"] as const;
function directoryId(scheme: string, v: unknown): string {
  const s = String(v ?? "").trim();
  if (!s) return "";
  if (scheme === "domain") return `domain:${s.toLowerCase().replace(/^www\./, "")}`;
  if (!(NEW_SCHEMES as readonly string[]).includes(scheme)) return `${scheme}:${s}`;   // the schemes before 0.108.0, as they were
  const val = scheme === "lei" ? s.toUpperCase() : s, form = DIRECTORY_ID_FORMS[scheme as keyof typeof DIRECTORY_ID_FORMS];
  return form.test(val) ? `${scheme}:${val}` : "";
}
const STATUSES = ["active", "merged", "closed", "failed"];
function directoryFacts(p: PublishedRecordT): DirFacts | undefined {
  const tidy = (kind: unknown, status: unknown, successor: unknown) => ({ kind: typeof kind === "string" && /^[a-z_]{2,40}$/.test(kind) ? kind : "",
    status: typeof status === "string" && STATUSES.includes(status) ? status : "", successor: typeof successor === "string" && successor.length <= 200 ? successor : "" });
  if (p.kind === "institution") {
    const r = p.record as { id?: string; legalName?: string; kind?: string; status?: string; successorId?: string; identifiers?: { scheme: string; value: string }[]; domain?: string; headquarters?: { state?: string } };
    if (!r.id) return undefined;
    const ids = [...(r.identifiers ?? []).filter((i) => ["nmls", "fdic_cert", "ncua_charter", ...NEW_SCHEMES].includes(i.scheme)).map((i) => directoryId(i.scheme, i.value)), directoryId("domain", r.domain)].filter(Boolean);
    return { subject: r.id, name: r.legalName ?? "", state: r.headquarters?.state ?? "", ids, ...tidy(r.kind, r.status, r.successorId) };   // 0.103.0: its headquarters state, when it names one
  }
  if (p.kind === "public-record") {
    const r = p.record as { subjectInstitutionId?: string; facts?: { key: string; value: unknown }[] };
    if (!r.subjectInstitutionId) return undefined;
    const f = (k: string) => r.facts?.find((x) => x.key === k)?.value, K2 = DIRECTORY_FACT_KEYS;
    const ids = [directoryId("nmls", f(K2.nmls)), directoryId("fdic_cert", f(K2.fdic)), directoryId("ncua_charter", f(K2.ncua)), directoryId("domain", f(K2.domain)),
      directoryId("rssd", f(K2.rssd)), directoryId("lei", f(K2.lei)), directoryId("sba_lender_id", f(K2.sba)), directoryId("naic", f(K2.naic)), directoryId("crd", f(K2.crd))].filter(Boolean);
    return { subject: r.subjectInstitutionId, name: String(f(K2.name) ?? ""), state: String(f(K2.state) ?? ""), ids, ...tidy(f(K2.kind), f(K2.status), f(K2.successor)) };
  }
  return undefined;
}

/**
 * The latest revision of every hosted record of the given kinds. Each kind's index is listed (its metadata names the
 * latest revision, so no history is read); publishers `keep` turns down are asked about once each and skipped, as are
 * entries `pick` turns down from their metadata alone; then only the records left are read, six at a time, at most
 * READ_BUDGET of them. `truncated` says some weren't read.
 */
async function latestOfKind(env: RegistryEnv, kinds: readonly string[], keep: (publisherId: string) => boolean | Promise<boolean> = () => true,
  pick: (l: Latest) => boolean = () => true): Promise<{ entries: RegistryEntryT[]; truncated: boolean }> {
  const listed: (Latest & { kind: string })[] = [];
  kinds = [...new Set(kinds)];   // 0.85.1: a kind asked for twice is listed once
  for (const kind of kinds) {
    let cursor: string | undefined;
    do {
      const page = await env.DATA.list({ prefix: K.latest(kind), limit: 1000, include: ["customMetadata"], ...(cursor ? { cursor } : {}) });
      for (const o of page.objects) { const l = latestOf(o, kind); if (l) listed.push({ ...l, kind }); }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
  const publishers = [...new Set(listed.map((l) => l.publisherId))];
  const kept = new Set((await mapLimit(publishers, READ_CONCURRENCY, async (p) => ((await keep(p)) ? p : undefined))).filter((p): p is string => !!p));
  const wanted = listed.filter((l) => kept.has(l.publisherId) && pick(l));
  // 0.84.0: the read budget is shared fairly among the kinds asked for, so one kind with many records (financing
  // products) can't crowd out another (down payment assistance); what a smaller kind doesn't use goes to the others
  const byKind = kinds.map((k) => wanted.filter((l) => l.kind === k)).sort((a, b) => a.length - b.length);
  let left = READ_BUDGET;
  const chosen = byKind.flatMap((ls, i) => { const share = Math.floor(left / (byKind.length - i)), take = ls.slice(0, share); left -= take.length; return take; });
  const entries = await mapLimit(chosen, READ_CONCURRENCY, (l) => entryOf(env, l));
  return { entries: entries.filter((e): e is RegistryEntryT => !!e), truncated: wanted.length > chosen.length };
}

/**
 * 0.89.0: the distribution's files (index.json, and the gzipped question sets and limit-table shards) kept in the isolate
 * for ten minutes, so a search doesn't fetch and decompress them again every time. The distribution changes when it's
 * republished, which a ten-minute copy follows soon enough; a file that couldn't be read isn't kept.
 */
const DIST_TTL_MS = 10 * 60_000, distCache = new Map<string, { at: number; value: unknown }>();
async function distJson<T>(env: RegistryEnv, path: string, gzip: boolean): Promise<T | undefined> {
  const hit = distCache.get(path);
  if (hit && Date.now() - hit.at < DIST_TTL_MS) return hit.value as T;
  const obj = await env.DATA.get(path);
  if (!obj) return undefined;
  const value = gzip ? await new Response(obj.body.pipeThrough(new DecompressionStream("gzip"))).json() : await obj.json();
  if (distCache.size >= 500) distCache.delete(distCache.keys().next().value!);
  distCache.set(path, { at: Date.now(), value });
  return value as T;
}

/**
 * The project's question sets, from the distribution beside the registry (index.json and its gzipped files), which
 * insurance products' questionnaires build on. None when the distribution can't be read: a product that builds on a
 * set is then screened on its own questions, and its screening's `questions.issues` names the set it couldn't find.
 */
async function projectQuestionSets(env: RegistryEnv): Promise<QuestionSetT[]> {
  try {
    const index = await distJson<{ entries?: { kind: string; files: { full: { path: string } } }[] }>(env, "index.json", false);
    const sets = await mapLimit((index?.entries ?? []).filter((e) => e.kind === "question-set"), READ_CONCURRENCY, async (e) => {
      const raw = await distJson<unknown>(env, e.files.full.path, true);
      const s = QuestionSet.safeParse(raw);
      return s.success ? s.data : undefined;
    });
    return sets.filter((s): s is QuestionSetT => !!s);
  } catch { return []; }
}

/**
 * 0.84.0: the project's limit tables in force on a date, for a scenario's state: each table's shard for the state (FIPS
 * prefix of the county or tract, or the state's code for VA's residual income table), or its national figure. Search
 * screens with them, so an income limit (a loan's, or down payment assistance's) and a county loan limit are checked
 * rather than reported unknown. None when the distribution can't be read or the scenario names no place.
 */
async function projectLimitTables(env: RegistryEnv, asOf: string, geo: { state?: string; county?: string; tract?: string } | undefined): Promise<LimitTableT[]> {
  try {
    const fips = (geo?.county ?? geo?.tract)?.slice(0, 2);
    if (!fips && !geo?.state) return [];
    type IndexEntry = { kind: string; id: string; publisher?: string; limit?: string; keyedBy?: LimitTableT["keyedBy"]; effectiveFrom?: string; effectiveTo?: string; checkedAt?: string;
      nationalCents?: number; source?: unknown; files: { shards?: Record<string, { path: string }> } };
    const index = await distJson<{ entries?: IndexEntry[] }>(env, "index.json", false);
    const inForce = (index?.entries ?? []).filter((e) => e.kind === "limit-table" && e.effectiveFrom && e.effectiveFrom <= asOf && (!e.effectiveTo || asOf <= e.effectiveTo));
    const tables = await mapLimit(inForce, READ_CONCURRENCY, async (e): Promise<LimitTableT | undefined> => {
      const base = { id: e.id, schemaVersion: "", limit: e.limit as LimitTableT["limit"], keyedBy: e.keyedBy ?? "county_units", publisher: e.publisher ?? "",
        effectiveFrom: e.effectiveFrom!, ...(e.effectiveTo ? { effectiveTo: e.effectiveTo } : {}), source: e.source as LimitTableT["source"], checkedAt: e.checkedAt ?? "" };
      if (e.nationalCents != null) return { ...base, nationalCents: e.nationalCents } as LimitTableT;
      const key = e.keyedBy === "state_household_loan_band" ? geo?.state : fips, shard = key ? e.files.shards?.[key] : undefined;
      if (!shard) return undefined;
      const amounts = (await distJson<{ amountsCents?: Record<string, number> }>(env, shard.path, true))?.amountsCents;
      return amounts ? ({ ...base, amountsCents: amounts } as LimitTableT) : undefined;
    });
    return tables.filter((t): t is LimitTableT => !!t);
  } catch { return []; }
}

/**
 * Points a record's index entry at a revision, unless it already names a later one: two publishes finishing out of
 * order can't move it back. Called after the history is written; publishing the same record again repairs an entry
 * a failed call left behind.
 */
async function markLatest(env: RegistryEnv, kind: string, publisherId: string, id: string, e: History["entries"][number], about: Record<string, string> = {}): Promise<void> {
  const key = K.latest(kind, id);
  for (let attempt = 0; attempt < 5; attempt++) {
    const head = await env.DATA.head(key);
    if (head && Number(head.customMetadata?.revision) >= e.revision) return;
    const ok = await env.DATA.put(key, "", { customMetadata: { ...about, publisherId, revision: String(e.revision), receivedAt: e.receivedAt, hash: e.hash }, onlyIf: head ? { etagMatches: head.etag } : absent() });
    if (ok) return;
  }
}

async function fetchManifest(host: string): Promise<{ manifest: StoredManifest } | { error: string }> {
  const url = `https://${host}/.well-known/personal-finance.json`;
  let res: Response;
  // Redirects aren't followed: the manifest must be served at the domain itself (Workers' fetch has no redirect: "error").
  try { res = await fetch(url, { headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(5000) }); }
  catch (e) { return { error: `couldn't fetch ${url}: ${e instanceof Error ? e.message : String(e)}` }; }
  if (res.status >= 300 && res.status < 400) return { error: `${url} redirects; the manifest must be served at the domain itself` };
  if (!res.ok) { await res.body?.cancel(); return { error: `${url} returned HTTP ${res.status}` }; }
  let text: string | undefined;
  // 0.89.0: streamed with a cap, so a compressed bomb stops at the cap. REG-H1: a body that fails partway (stalled past
  // the timeout) is a failed fetch, so currentRegistration keeps the stored copy rather than answering 500
  try { text = await readCapped(res, MAX_MANIFEST); }
  catch (e) { return { error: `couldn't read ${url}: ${e instanceof Error ? e.message : String(e)}` }; }
  if (text === undefined) return { error: `${url} is over ${MAX_MANIFEST} bytes` };
  let body: unknown;
  try { body = JSON.parse(text); } catch { return { error: `${url} isn't JSON` }; }
  const m = Manifest.safeParse(body);
  return m.success ? { manifest: m.data } : { error: `${url} isn't a valid manifest: ${m.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` };
}

/** Problems with a manifest for a publisher: it names the institution, and lists keys or a managed host. */
function manifestIssues(m: StoredManifest, publisherId: string, host: string): string[] {
  if (m.publisher.institutionId !== publisherId) return [`the manifest at ${host} is for ${m.publisher.institutionId ?? "no institution"}, not ${publisherId}`];
  if (!m.recordKeys?.length && !m.host) return [`the manifest at ${host} lists no record keys and no managed host`];
  return [];
}

/** A public key's identity, whatever its kid: an EC key's coordinates or an ML-DSA key's bytes. */
const keyId = (k: { jwk: unknown }) => { const j = k.jwk as { x?: string; y?: string; pub?: string }; return j.pub ?? `${j.x}.${j.y}`; };
/** What a manifest lets sign records: its record keys and its managed host, compared as one value. */
const signingSetOf = (m: StoredManifest) => canonicalHash({ recordKeys: (m.recordKeys ?? []).map(keyId).sort(), host: m.host ? { domain: m.host.domain, keys: m.host.keys.map(keyId).sort(), kinds: [...m.host.kinds].sort() } : null });

/** A registration's pinned history; one from before 0.69.0 starts with the keys it registered with. */
const pinsOf = (r: Registration): KeyPins => r.keys ?? { history: [pinSet(r.manifest, r.registeredAt, "registered")] };

/**
 * Key pinning (0.69.0, src/protocol/keyPinning.ts): a freshly fetched manifest's signing keys are adopted when they're
 * unchanged, only narrow the pinned set, or come with a keyChange the pinned keys signed. Otherwise the registration
 * keeps its pinned keys (the rest of the manifest is taken) and the change waits for the operator, visible to anyone.
 */
type KeyAlert = { status: "held" | "adopted"; set: string; how?: string; reasons?: string[]; to: (string | undefined)[] };
function applyPinning(r: Registration, fresh: StoredManifest, at: string): { reg: Registration; held?: string[]; alert?: KeyAlert } {
  const pins = pinsOf(r), t = keyTransition(r.publisherId, r.manifest, fresh, at), notices = pins.notices ? { notices: pins.notices } : {};
  if (t.action === "unchanged") return { reg: { ...r, manifest: fresh, keys: { history: pins.history, ...notices } } };
  // adopted: told where alerts went before the change, and where they go now if that changed
  if (t.action === "adopt") return { reg: { ...r, manifest: fresh, keys: { history: [...pins.history, t.pinned], ...notices } },
    alert: { status: "adopted", set: t.pinned.set, how: t.pinned.how, to: [r.manifest.keyAlerts?.webhook, fresh.keyAlerts?.webhook] } };
  // held: the pinned manifest stays as it was, whole (0.70.0), so nothing in the unbelieved one takes effect
  const pending: PendingKeys = { set: t.set, recordKeys: fresh.recordKeys ?? [], ...(fresh.host ? { host: fresh.host } : {}), ...(fresh.deliveryKeys?.length ? { deliveryKeys: fresh.deliveryKeys } : {}),
    ...(fresh.keyAlerts ? { keyAlerts: fresh.keyAlerts } : {}), seenAt: pins.pending?.set === t.set ? pins.pending.seenAt : at, reasons: t.reasons };
  // held: alerted once per held set, at the address pinned before it (never one the unbelieved manifest names)
  const alert: KeyAlert | undefined = pins.pending?.set === t.set ? undefined : { status: "held", set: t.set, reasons: t.reasons, to: [r.manifest.keyAlerts?.webhook] };
  return { reg: { ...r, keys: { history: pins.history, pending, ...notices } }, held: t.reasons, ...(alert ? { alert } : {}) };
}

/** What a host signs for a host-vouched publisher: never its institution record, so who it is stays its own to say. */
const HOST_VOUCHED_KINDS = ["financing-product", "deposit-product", "insurance-product", "provider-profile", "license"];

const toRegistration = (r: Registration): PublisherRegistration => {
  const t = trustOf(r);
  if (t.level === "host_vouched")   // no keys of its own: the host signs its records, naming itself as host
    return { publisherId: r.publisherId, domain: r.domain, keys: {}, host: { domain: r.domain, kinds: HOST_VOUCHED_KINDS, keys: keysFromManifest(r.manifest.recordKeys ?? []) }, domainVerified: true };
  return { publisherId: r.publisherId, domain: r.domain, keys: keysFromManifest(r.manifest.recordKeys ?? []), host: hostFromManifest(r.manifest.host), domainVerified: true };
};

/** The registration, with its manifest fetched again if it's over an hour old. A fetch that fails keeps the copy for up to a day. */
async function currentRegistration(env: RegistryEnv, publisherId: string): Promise<Registration | undefined> {
  const read = await readJson<Registration>(env, K.publisher(publisherId)), r = read?.value;
  if (!r) return undefined;
  const t = trustOf(r);
  if (t.level === "host_vouched") {   // follows its host: the host's current keys, and nothing if the host is gone
    const host = await currentRegistration(env, t.host);
    return host && trustOf(host).level === "domain_verified" ? { ...r, domain: host.domain, manifest: host.manifest, fetchedAt: host.fetchedAt } : undefined;
  }
  const age = Date.now() - Date.parse(r.fetchedAt);
  if (age < MANIFEST_TTL_MS) return r;
  const host = r.manifestHost ?? r.domain, got = await fetchManifest(host);
  if ("manifest" in got && !manifestIssues(got.manifest, publisherId, host).length) {
    const at = nowIso();
    // 0.89.0: keys are pinned, and changes alerted, only once a publisher is approved, as at registration; before that
    // the manifest is simply taken (it publishes nothing), with its set added to the history when it changed
    if (!r.approval) {
      const pins = pinsOf(r), changed = pins.history.at(-1)?.set !== signingSetHash(got.manifest);
      const fresh: Registration = { ...r, manifest: got.manifest, fetchedAt: at, keys: { ...pins, history: changed ? [...pins.history, pinSet(got.manifest, at, "registered")] : pins.history } };
      if (await putRegistration(env, fresh, read!.etag)) return fresh;
      return (await readJson<Registration>(env, K.publisher(publisherId)))?.value;
    }
    const applied = applyPinning(r, got.manifest, at), fresh = { ...applied.reg, fetchedAt: at };
    if (await putRegistration(env, fresh, read!.etag)) { await alertAndRecord(env, publisherId, applied.alert, at); return (await readJson<Registration>(env, K.publisher(publisherId)))?.value ?? fresh; }
    return (await readJson<Registration>(env, K.publisher(publisherId)))?.value;   // someone else wrote it first: theirs stands
  }
  return age < MANIFEST_STALE_MS ? r : undefined;
}

const RegisterBody = z.object({
  publisherId: RecordId,
  domain: Hostname,
  manifestHost: Hostname.optional(),
  /** The publisher agrees its records are published under this registry's license, so anyone may mirror them. */
  acceptLicense: z.literal(LICENSE),
}).refine((b) => !b.manifestHost || b.manifestHost === b.domain || b.manifestHost.endsWith(`.${b.domain}`), { path: ["manifestHost"], message: "the manifest host is the domain or one of its subdomains" })
  // 0.90.0: a public suffix (github.io, co.uk) is no one's domain to prove, so its subdomains can't register it
  .refine((b) => getPublicSuffix(b.domain, { allowPrivateDomains: true }) !== b.domain, { path: ["domain"], message: "the domain is a public suffix, not one organization's domain" });

async function bodyJson(c: { req: { raw: Request } }, max: number): Promise<{ body: unknown } | { error: string; status: 400 | 413 }> {
  let text: string | undefined;
  try { text = await readCapped(c.req.raw, max); }   // 0.89.0: streamed with a cap, never read whole first
  catch { return { error: "the body couldn't be read", status: 400 }; }   // REG-H1: a body that fails partway is the caller's, not a 500
  if (text === undefined) return { error: `the body is over ${max} bytes`, status: 413 };
  try { return { body: JSON.parse(text) }; } catch { return { error: "the body isn't JSON", status: 400 }; }
}

async function limited(env: RegistryEnv, ip: string | undefined, limiter = env.PUBLISH_LIMITER): Promise<boolean> {
  if (!limiter) return false;
  return !(await limiter.limit({ key: clientKey(ip) })).success;   // 0.89.0: an IPv6 address counts by its /64
}
type Ctx = { env: RegistryEnv; req: { header: (n: string) => string | undefined }; header: (n: string, v: string) => void; json: (b: unknown, s: 429) => Response };
/** The reads that scan a kind are limited per address, as writes are; undefined when the call may go ahead. */
async function searchLimited(c: Ctx): Promise<Response | undefined> {
  if (!(await limited(c.env, c.req.header("cf-connecting-ip"), c.env.SEARCH_LIMITER))) return undefined;
  c.header("retry-after", "60");
  return c.json({ error: "too many searches from this address; try again in a minute" }, 429);
}

/** A publisher's registration and approval, read once per request however often a scan asks. */
function publisherLookup(env: RegistryEnv): (pub: string) => Promise<{ reg?: Registration; ok?: Approval }> {
  const seen = new Map<string, Promise<{ reg?: Registration; ok?: Approval }>>();
  return (pub) => {
    if (!seen.has(pub)) seen.set(pub, (async () => { const reg = (await readJson<Registration>(env, K.publisher(pub)))?.value; return { reg, ok: await approved(env, reg) }; })());
    return seen.get(pub)!;
  };
}

async function entryOf(env: RegistryEnv, e: History["entries"][number]): Promise<RegistryEntryT | undefined> {
  const rec = (await readJson<PublishedRecordT>(env, K.record(e.hash)))?.value;
  return rec && { revision: e.revision, receivedAt: e.receivedAt, published: rec };
}

/**
 * Why a person profile can't be published: a profile from the same publisher carrying one of its identifiers was erased
 * at the person's request. Erasing by id alone would let the employer bring the person back under a new id.
 */
async function closedIdentifierIssue(env: RegistryEnv, p: PublishedRecordT): Promise<string | undefined> {
  if (p.kind !== "person-profile") return undefined;
  for (const i of (p.record as { identifiers?: { scheme: string; value: string }[] }).identifiers ?? []) {
    const closed = (await readJson<{ erasedAt: string }>(env, K.closedIdentifier(await identifierHash(p.publisherId, i))))?.value;
    if (closed) return `a person profile carrying ${i.scheme}:${i.value} from ${p.publisherId} was erased at ${closed.erasedAt} at the person's request; it can't be published again, under any id`;
  }
  return undefined;
}

/**
 * Publishes one signed record, pushed or pulled: the publisher is registered and approved, the record passes every
 * check (checkPublish), and it becomes the next revision of its id, or nothing new if it's the same as the latest.
 */
async function ingest(env: RegistryEnv, body: unknown, regOf: (id: string) => Promise<Registration | undefined> = (id) => currentRegistration(env, id)): Promise<{ json: Record<string, unknown>; status: 200 | 201 | 409 | 422 }> {
  const publisherId = (body as { publisherId?: unknown })?.publisherId;
  const reg = typeof publisherId === "string" ? await regOf(publisherId) : undefined;
  if (reg && !(await approved(env, reg))) return { json: { error: "refused", issues: [`${String(publisherId)} is awaiting this registry's approval`] }, status: 422 };
  const at = nowIso();
  const checked = checkPublish(body, () => (reg ? toRegistration(reg) : undefined), at, HOSTED);
  if (!checked.ok) return { json: { error: "refused", issues: checked.issues }, status: 422 };
  const p = checked.published, id = recordIdOf(p.kind, p.record);
  // 0.103.0: promptness only for a provider that joined (its profile is here)
  const profile = p.kind === "promptness-attestation" ? await env.DATA.head(K.latest("provider-profile", `${String(p.record.institutionId)}/profile`)) : null;
  const joined = participationIssue(p, () => profile !== null);
  if (joined) return { json: { error: "refused", issues: [joined] }, status: 422 };
  const closed = await closedIdentifierIssue(env, p);
  if (closed) return { json: { error: "refused", issues: [closed] }, status: 409 };
  // append to the history, retrying if another publish of the same id lands first
  for (let attempt = 0; attempt < 3; attempt++) {
    const cur = await readJson<History>(env, K.history(id));
    const erased = erasureIssue(cur?.value.erased, p);
    if (erased) return { json: { error: "refused", issues: [erased] }, status: 409 };
    const lastRef = cur?.value.entries.at(-1);
    const last = lastRef ? await entryOf(env, lastRef) : undefined;
    const next = nextRevision(last, (cur?.value.entries.length ?? 0) + (cur?.value.erased?.revisions ?? 0), p, at);
    if (!next.ok) return { json: { error: "refused", issues: next.issues }, status: 409 };
    if (!next.added) {
      if (lastRef) { await markLatest(env, p.kind, p.publisherId, id, lastRef, indexMetadata(p)); await backfillDirectory(env, p, id); await notePrice(env, p, id); }
      return { json: { entry: next.entry, added: false }, status: 200 };
    }
    const hash = canonicalHash(p);
    await put(env, K.record(hash), p);
    const updated: History = { id, kind: p.kind, publisherId: p.publisherId, ...(cur?.value.erased ? { erased: cur.value.erased } : {}), entries: [...(cur?.value.entries ?? []), { revision: next.entry.revision, receivedAt: at, hash }] };
    // the first revision is written only if no other publish created the history meanwhile, a later one only over
    // the history it read: the loser reads again and becomes the next revision rather than overwriting
    const ok = await put(env, K.history(id), updated, cur ? { etagMatches: cur.etag } : absent());
    if (!ok) continue;
    if (!cur) await env.DATA.put(K.byPublisher(p.publisherId, id), "");
    await markLatest(env, p.kind, p.publisherId, id, updated.entries.at(-1)!, indexMetadata(p));
    await notePrice(env, p, id);
    // 0.85.0: exact lookups by identifier, and public records by the institution they're about; hints, checked on read
    const d = directoryFacts(p);
    if (d) await Promise.all([...d.ids.map((i) => env.DATA.put(K.byIdentifier(i, d.subject, p.publisherId), "", { customMetadata: { kind: p.kind, id } })),
      ...(p.kind === "public-record" ? [env.DATA.put(K.bySubject(d.subject, id), "")] : [])]);
    return { json: { entry: next.entry, added: true }, status: 201 };
  }
  return { json: { error: "the record changed while publishing; try again" }, status: 409 };
}

/** The most a hosted record list may weigh. */
const PRICE_SCAN_PAGES = 5;   // 0.110.1: at most 5,000 price index entries listed for instruments with no latest-price pointer yet
const MAX_HOSTED_LIST = 8 * 1024 * 1024, PULL_BATCH = 100, PULL_COOLDOWN_MS = 5 * 60_000;
/** Fetches a publisher's hosted record list: no redirects (it must be served where the manifest says), JSON, size-capped. */
async function fetchHosted(url: string): Promise<{ body: unknown } | { error: string }> {
  const got = await fetchHostedText(url);
  if ("error" in got) return got;
  try { return { body: JSON.parse(got.text) }; } catch { return { error: `${url} isn't JSON` }; }
}
/** The same fetch, returning the text, for a page whose bytes are checked against the sha256 its index names. */
async function fetchHostedText(url: string): Promise<{ text: string } | { error: string }> {
  let res: Response;
  try { res = await fetch(url, { headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(10000) }); }
  catch (e) { return { error: `couldn't fetch ${url}: ${e instanceof Error ? e.message : String(e)}` }; }
  if (res.status >= 300 && res.status < 400) return { error: `${url} redirects; the records must be served where the manifest says` };
  if (!res.ok) { await res.body?.cancel(); return { error: `${url} returned HTTP ${res.status}` }; }
  let text: string | undefined;
  // 0.89.0: streamed with a cap. REG-H1: a body that fails partway is a failed fetch, remembered for PULL_COOLDOWN_MS
  try { text = await readCapped(res, MAX_HOSTED_LIST); }
  catch (e) { return { error: `couldn't read ${url}: ${e instanceof Error ? e.message : String(e)}` }; }
  if (text === undefined) return { error: `${url} is over ${MAX_HOSTED_LIST} bytes` };
  return { text };
}

/**
 * 0.90.0: the erasures, read once a minute per isolate rather than on every fetch (an erase here clears the copy at
 * once). Erasures are few; the list is read in pages until done. The keys listed are kept too, so a write can check
 * afterwards that no erasure has landed since (putWithoutErased): the copy is a shortcut, never trusted alone.
 */
type Erasures = { map: Map<string, Erasure>; keys: Set<string> };
let erasureCache: (Erasures & { at: number }) | undefined;
async function erasureMap(env: RegistryEnv): Promise<Erasures> {
  if (erasureCache && Date.now() - erasureCache.at < 60_000) return erasureCache;
  const map = new Map<string, Erasure>(), keys = new Set<string>();
  let cursor: string | undefined;
  do {
    const listed = await env.DATA.list({ prefix: K.erasure(), limit: 1000, ...(cursor ? { cursor } : {}) });
    for (const o of listed.objects) keys.add(o.key);
    for (const e of await mapLimit(listed.objects, READ_CONCURRENCY, async (o) => (await readJson<Erasure>(env, o.key))?.value)) if (e) map.set(e.id, e);
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
  erasureCache = { at: Date.now(), map, keys };
  return erasureCache;
}
/** REG-H2: whether an erasure note `known` doesn't hold is in storage now: one listing per 1000 erasures, no reads. */
async function erasuresSince(env: RegistryEnv, known: Erasures): Promise<boolean> {
  let cursor: string | undefined;
  do {
    const listed = await env.DATA.list({ prefix: K.erasure(), limit: 1000, ...(cursor ? { cursor } : {}) });
    if (listed.objects.some((o) => !known.keys.has(o.key))) return true;
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
  return false;
}

/**
 * A fetched record list with every record an erasure still refuses replaced by null, before it's stored: the stored
 * copy never holds an erased person's data, and positions stay the same so a pull can resume at `from`. Identifiers
 * closed at a person's request are checked whether or not any erasure is known (REG-H2).
 */
async function withoutErased(env: RegistryEnv, body: unknown, erasures: Map<string, Erasure>): Promise<unknown> {
  if (!Array.isArray(body)) return body;
  return mapLimit(body, READ_CONCURRENCY, async (r) => {
    const p = r as PublishedRecordT;
    const id = p && typeof p === "object" && typeof p.kind === "string" && p.record && typeof p.record === "object" ? recordIdOf(p.kind, p.record) : "";
    if (!id) return r;
    return erasureIssue(erasures.get(id), p) || (await closedIdentifierIssue(env, p)) ? null : r;
  });
}

/**
 * REG-H2: stores a fetched list filtered by withoutErased, then lists the erasure notes again. A note written since the
 * filter ran, by an erase here or in another isolate (whose copy of the erasures may be a minute old), means the list
 * is filtered again with the erasures read fresh, and written again. An erase writes its note before it deletes stored
 * copies (eraseHistory, then finishErase), so a write landing before the note is one that delete removes. Erasures
 * still landing after three tries leave no stored copy.
 */
async function putWithoutErased<T>(env: RegistryEnv, key: string, body: unknown, wrap: (filtered: unknown) => T): Promise<T> {
  let known = await erasureMap(env);
  for (let tries = 0; ; tries++) {
    const value = wrap(await withoutErased(env, body, known.map));
    await put(env, key, value);
    if (!(await erasuresSince(env, known))) return value;
    erasureCache = undefined;
    known = await erasureMap(env);
    if (tries === 2) { await env.DATA.delete(key); return wrap(await withoutErased(env, body, known.map)); }
  }
}

/**
 * Deletes what an erased record left behind: every revision's content, its index entries, the publisher's last pulled
 * list, and the snapshot in this location's edge cache. Safe to run again; a retry finishes a partial erase. The note at
 * published/erasures/ keeps the revisions' hashes, which aren't content, so a retry knows what to delete.
 */
async function finishErase(env: RegistryEnv, e: Erasure, hashes?: string[]): Promise<void> {
  erasureCache = undefined;   // 0.90.0: this isolate's copy of the erasures is stale now
  const known = hashes ?? (await readJson<Erasure & { hashes?: string[] }>(env, K.erasure(e.id)))?.value.hashes ?? [];
  await Promise.all(known.map((h) => env.DATA.delete(K.record(h))));
  await env.DATA.delete(K.latest(e.kind, e.id));
  await env.DATA.delete(K.byPublisher(e.publisherId, e.id));
  await env.DATA.delete(K.pull(e.publisherId));   // the publisher's hosted list as last pulled may hold a copy
  await env.DATA.delete(K.pullPages(e.publisherId));   // 0.82.1: and the pages read, so none is skipped as unchanged and no erased id is remembered
  await env.DATA.delete(K.pullFlat(e.publisherId));
  // so may a page being read (0.81.0); and its pages are read again, so the erased record's id isn't skipped as unchanged
  let pc: string | undefined;
  do {
    const listed = await env.DATA.list({ prefix: K.pullPage(e.publisherId), limit: 1000, ...(pc ? { cursor: pc } : {}) });
    await Promise.all(listed.objects.map((o) => env.DATA.delete(o.key)));
    pc = listed.truncated ? listed.cursor : undefined;
  } while (pc);
  const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  await cache?.delete(new Request("https://api.personalfinanceprotocol.org/v1/registry/snapshot"));
  await cache?.delete(new Request("https://api-staging.personalfinanceprotocol.org/v1/registry/snapshot"));
}

/**
 * Erases every revision of the record a history holds: the note first (the history, then published/erasures/), then
 * the content, so a step that fails is finished by calling again. Undefined if the history changed meanwhile.
 */
async function eraseHistory(env: RegistryEnv, cur: { value: History; etag: string }, reason: ErasureReason): Promise<Erasure | undefined> {
  const h = cur.value, hashes = h.entries.map((e) => e.hash);
  const erased: Erasure = { id: h.id, kind: h.kind, publisherId: h.publisherId, erasedAt: nowIso(), reason, revisions: h.entries.length + (h.erased?.revisions ?? 0) };
  if (!(await put(env, K.history(h.id), { id: h.id, kind: h.kind, publisherId: h.publisherId, entries: [], erased } satisfies History, { etagMatches: cur.etag }))) return undefined;
  await put(env, K.erasure(h.id), { ...erased, idHash: await erasureIdHash(h.id), hashes });
  await finishErase(env, erased, hashes);
  return erased;
}

/**
 * What else goes when a person asks for their profile to be erased: every identifier the profile carried is closed to
 * its publisher (closedIdentifierIssue), and the licenses that publisher published for the person (holder.personId) are
 * erased with it. Runs before the profile itself is erased, and is safe to run again.
 */
async function eraseWithPerson(env: RegistryEnv, h: History): Promise<Erasure[]> {
  const revisions = await mapLimit(h.entries, READ_CONCURRENCY, (e) => entryOf(env, e));
  const identifiers = new Map<string, { scheme: string; value: string }>();
  for (const r of revisions) for (const i of (r?.published.record as { identifiers?: { scheme: string; value: string }[] } | undefined)?.identifiers ?? []) identifiers.set(`${i.scheme}:${i.value}`, i);
  const at = nowIso();
  await mapLimit([...identifiers.values()], READ_CONCURRENCY, async (i) => put(env, K.closedIdentifier(await identifierHash(h.publisherId, i)), { erasedAt: at, reason: "person_request" }));
  // the publisher's licenses, picked by the holder their index entries name, or read when an entry doesn't say
  const { entries } = await latestOfKind(env, ["license"], (pub) => pub === h.publisherId, (l) => l.meta.personId === undefined || l.meta.personId === h.id);
  const held = entries.filter((e) => (e.published.record.holder as { personId?: string } | undefined)?.personId === h.id).map((e) => recordIdOf(e.published.kind, e.published.record));
  const out: Erasure[] = [];
  for (const id of held) {
    const cur = await readJson<History>(env, K.history(id));
    if (!cur) continue;
    if (!cur.value.entries.length && cur.value.erased) { await finishErase(env, cur.value.erased); out.push(cur.value.erased); continue; }
    const e = await eraseHistory(env, cur, "person_request");
    if (e) out.push(e);
  }
  return out;
}

/** Whether the registry's admin token was given: undefined when it was, else why not. Compared as SHA-256 digests. */
async function adminDenied(env: RegistryEnv, authorization: string | undefined): Promise<{ error: string; status: 401 | 503 } | undefined> {
  if (!env.REGISTRY_ADMIN_TOKEN) return { error: "the registry's admin actions aren't set up here", status: 503 };
  const enc8 = (x: string) => new TextEncoder().encode(x);
  const [a, b] = [new Uint8Array(await crypto.subtle.digest("SHA-256", enc8(authorization?.replace(/^Bearer\s+/, "") ?? ""))), new Uint8Array(await crypto.subtle.digest("SHA-256", enc8(env.REGISTRY_ADMIN_TOKEN)))];
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0 ? undefined : { error: "not authorized", status: 401 };
}

/**
 * A pull from a record index (0.81.0): reads one page per call, PULL_BATCH records at a time, from `?page=`, or else
 * from the first page whose sha256 isn't the one last read in full. A page is fetched once, checked against its index
 * entry (bytes, sha256, count) and kept by its hash until read, so a page that changed while being read is refused
 * rather than mixed. A record id is on one page: one already on another page of the index is refused.
 *
 * 0.82.1: where reading a page has got to is this registry's, not the caller's: each call reads on from the offset it
 * last reached on that version of the page, starting at 0, and a page is marked read only once every record on it has
 * been. A fetch that fails is remembered for PULL_COOLDOWN_MS like the index's, so calls can't multiply fetches.
 */
async function pullPage(c: Context<{ Bindings: RegistryEnv }>, publisherId: string, source: string, fetchedAt: string, pages: HostedPageT[], started = Date.now()) {
  type Progress = { sha256: string; from: number; deferred?: boolean };
  // v 2 (0.109.0): ids carry the page hash they were read from. A state from before is read again from the start once,
  // keeping its ids, so pages finished with records refused as doubled (that had only moved) are read again
  // retry: a page with a record refused as on another page, by the page hash and the index copy (fetchedAt) it was read
  // under: skipped for the rest of that copy, so a pull still ends, and read again from the next copy of the index
  type State = { v?: number; done: Record<string, string>; ids: Record<string, string>; at: Record<string, Progress>; retry?: Record<string, { sha256: string; fetchedAt: string }> };
  const bare = <T,>(o: Record<string, T> | undefined): Record<string, T> => Object.assign(Object.create(null) as Record<string, T>, o ?? {});
  const own = <T,>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);
  // REG-H2: the erasures known before the state is read, so the write at the end can tell if one landed meanwhile
  const env = c.env, knownAtStart = await erasureMap(env), storedRead = await readJson<Partial<State>>(env, K.pullPages(publisherId)), stored = storedRead?.value;
  const current = stored?.v === 2;
  const state: State = { v: 2, done: bare(current ? stored?.done : undefined), ids: bare(stored?.ids), at: bare(current ? stored?.at : undefined), retry: bare(current ? stored?.retry : undefined) };
  const live = new Set(pages.map((p) => p.url));
  // 0.109.0: each id is kept with the page and the page's hash it was read from ("url\nsha256"); one written before has the url alone
  const where = (v: string) => { const [url, sha256] = v.split("\n"); return { url, sha256 }; };
  const shaNow = new Map(pages.map((p) => [p.url, p.sha256]));
  for (const [id, v] of Object.entries(state.ids)) if (!live.has(where(v).url)) delete state.ids[id];
  for (const url of Object.keys(state.at)) if (!live.has(url)) delete state.at[url];
  for (const url of Object.keys(state.done)) if (!live.has(url)) delete state.done[url];
  for (const url of Object.keys(state.retry!)) if (!live.has(url)) delete state.retry![url];
  const isDone = (p: HostedPageT) => { const r = own(state.retry!, p.url); return own(state.done, p.url) === p.sha256 || (!!r && r.sha256 === p.sha256 && r.fetchedAt === fetchedAt); };
  const pending = (after = -1) => pages.findIndex((p, i) => i > after && !isDone(p));
  const asked = c.req.query("page"), n = asked === undefined ? pending() : Math.max(0, Number(asked) | 0);
  const skipped = pages.filter(isDone).length;
  // 0.84.1: every answer says when the index was fetched and until when that copy is used, and how long the call took,
  // so "every page already read" can't be mistaken for an empty publisher
  const base = { publisherId, source, fetchedAt, indexCachedUntil: new Date(Date.parse(fetchedAt) + PULL_COOLDOWN_MS).toISOString().replace(/\.\d{3}Z$/, "Z"), pages: pages.length, unchangedPages: skipped };
  const timed = () => ({ elapsedMs: Date.now() - started });
  if (n < 0 || n >= pages.length) return c.json({ ...base, page: null, added: [], unchanged: [], refused: [], next: null, ...timed() });
  const page = pages[n], out: PullResult = { added: [], unchanged: [], refused: [] };
  const nextAfterThis = () => { const m = pending(n); return m >= 0 ? { page: m, from: 0 } : null; };
  // a page asked for by number is read even when it's waiting to be retried; only a finished page is skipped
  if (asked === undefined ? isDone(page) : own(state.done, page.url) === page.sha256) return c.json({ ...base, page: n, ...out, next: nextAfterThis(), ...timed() });
  const progress = own(state.at, page.url), from = progress?.sha256 === page.sha256 ? progress.from : 0;
  type Cached = unknown[] | { failed: string[]; at: string };
  let cached = (await readJson<Cached>(env, K.pullPage(publisherId, page.sha256)))?.value;
  if (cached && !Array.isArray(cached) && Date.now() - Date.parse(cached.at) >= PULL_COOLDOWN_MS) cached = undefined;
  let fetchedNow = false;
  if (!cached) {
    fetchedNow = true;
    const got = await fetchHostedText(page.url);
    const checked = "error" in got ? { ok: false as const, issues: [got.error] } : hostedPage(got.text, page);
    if (checked.ok) cached = await putWithoutErased(env, K.pullPage(publisherId, page.sha256), checked.records, (f) => f as unknown[]);
    else { cached = { failed: checked.issues, at: nowIso() }; await put(env, K.pullPage(publisherId, page.sha256), cached); }
  }
  if (!Array.isArray(cached)) {
    c.header("retry-after", String(Math.max(1, Math.ceil((Date.parse(cached.at) + PULL_COOLDOWN_MS - Date.now()) / 1000))));
    return c.json({ ...base, page: n, ...out, refused: [{ index: -1, page: page.url, issues: cached.failed }], next: nextAfterThis(), ...timed() }, 422);
  }
  // 0.108.2: a call that fetched and checked a large page stops there, before verifying any of its records: fetching,
  // hashing and checking a page of hundreds of records and then verifying a batch's hybrid signatures in one call ran
  // past a Worker's CPU limit. A small page is read and ingested in the same call, as before.
  if (fetchedNow && cached.length > PULL_BATCH) return c.json({ ...base, page: n, total: cached.length, from, ...out, next: { page: n, from }, ...timed() });
  const records = cached, batch = records.slice(from, from + PULL_BATCH);
  // checks that need no storage first, then the rest ingested together (0.83.0), then the results in the page's order
  const todo: { index: number; rec: unknown; rid: string }[] = [];
  let deferred = false;   // 0.109.0: a record refused as on another page: the page is read again on a later pull, when that page may have moved on
  for (const [i, rec] of batch.entries()) {
    const index = from + i, refuse = (issues: string[], id?: string) => out.refused.push({ index, page: page.url, ...(id ? { id } : {}), issues });
    const pub = (rec as { publisherId?: unknown })?.publisherId;
    if (pub !== publisherId) { refuse([`the record is ${String(pub)}'s, not ${publisherId}'s`]); continue; }
    const kindIssue = pageKindIssue(page, rec);
    if (kindIssue) { refuse([kindIssue]); continue; }
    if (new TextEncoder().encode(JSON.stringify(rec)).length > MAX_RECORD) { refuse([`the record is over ${MAX_RECORD} bytes`]); continue; }
    const pr = rec as { kind?: unknown; record?: unknown };
    const rid = typeof pr.kind === "string" && pr.record && typeof pr.record === "object" ? recordIdOf(pr.kind, pr.record as Record<string, unknown>) : "";
    // a record is on one page only, judged against the other page's current content: when that page changed since the
    // record was read from it (a feed that re-split its pages, or a record that moved), the record has moved, not doubled
    const seen = rid ? own(state.ids, rid) : undefined, elsewhere = seen ? where(seen) : undefined;
    if (elsewhere && elsewhere.url !== page.url && live.has(elsewhere.url) && elsewhere.sha256 === shaNow.get(elsewhere.url)) { refuse([`${rid} is also on ${elsewhere.url}: a record is on one page only`], rid); deferred = true; continue; }
    todo.push({ index, rec, rid });
  }
  const done = await ingestAll(env, todo);
  todo.forEach(({ index, rid }, k) => {
    const r = done[k];
    const id = (r.json.entry as RegistryEntryT | undefined) ? recordIdOf((r.json.entry as RegistryEntryT).published.kind, (r.json.entry as RegistryEntryT).published.record) : undefined;
    if (r.status === 201) out.added.push(id!);
    else if (r.status === 200) out.unchanged.push(id!);
    else { out.refused.push({ index, page: page.url, issues: (r.json.issues as string[] | undefined) ?? [String(r.json.error)] }); return; }
    if (rid) state.ids[rid] = `${page.url}\n${page.sha256}`;
  });
  out.refused.sort((x, y) => x.index - y.index);
  let next: { page: number; from: number } | null;
  const reached = from + batch.length, held = deferred || !!progress?.deferred;
  if (reached < records.length) { state.at[page.url] = { sha256: page.sha256, from: reached, ...(held ? { deferred: true } : {}) }; next = { page: n, from: reached }; }
  else if (held) { delete state.at[page.url]; state.retry![page.url] = { sha256: page.sha256, fetchedAt }; next = nextAfterThis(); }
  else { state.done[page.url] = page.sha256; delete state.at[page.url]; delete state.retry![page.url]; await env.DATA.delete(K.pullPage(publisherId, page.sha256)); next = nextAfterThis(); }
  // 0.90.0: written only over the copy this call read; a pull that finished meanwhile is merged in, not overwritten
  let mine: State = { v: 2, done: { ...state.done }, ids: { ...state.ids }, at: { ...state.at }, retry: { ...state.retry } }, etag = storedRead?.etag;
  for (let tries = 0; tries < 3; tries++) {
    if (await put(env, K.pullPages(publisherId), mine, etag ? { etagMatches: etag } : absent())) {
      // REG-H2: an erase that wrote its note after this call began may have deleted the state before this write; the
      // state goes again, so the erased id isn't remembered and every page is read again
      if (await erasuresSince(env, knownAtStart)) { erasureCache = undefined; await env.DATA.delete(K.pullPages(publisherId)); }
      break;
    }
    const theirs = await readJson<Partial<State>>(env, K.pullPages(publisherId));
    // REG-H2: the state this call read is gone: an erase deleted it (finishErase), so it isn't written back
    if (storedRead && !theirs) break;
    etag = theirs?.etag;
    const fresh = theirs?.value?.v === 2;
    const t: State = { v: 2, done: bare(fresh ? theirs?.value?.done : undefined), ids: bare(theirs?.value?.ids), at: bare(fresh ? theirs?.value?.at : undefined), retry: bare(fresh ? theirs?.value?.retry : undefined) };
    const at = { ...t.at };
    for (const [u, pr] of Object.entries(mine.at)) { const o = own(at, u); if (!o || o.sha256 !== pr.sha256 || o.from < pr.from) at[u] = pr; }
    const done = { ...t.done, ...mine.done };
    for (const [u, sha] of Object.entries(done)) if (own(at, u)?.sha256 === sha) delete at[u];   // 0.90.1: only progress on the very version finished
    mine = { v: 2, done, ids: { ...t.ids, ...mine.ids }, at, retry: { ...t.retry, ...mine.retry } };
  }
  return c.json({ ...base, page: n, total: records.length, from, ...out, next, ...timed() });
}

/**
 * 0.85.0: the directory: every institution an institution record or public-record facts describe, as compact rows built
 * from index metadata alone (no record reads), so 25,000 institutions cost about 25 listings. Stored as one object and
 * rebuilt at most every DIRECTORY_TTL_MS when a name search needs it, never while ingesting; exact lookups use the
 * identifier index instead, which is current. Each parsed copy is kept in memory for a minute.
 */
const DIRECTORY_TTL_MS = 10 * 60_000;
/** 0.108.0: k is its kind, x whether it still operates, su the institution it merged into, each when stated. */
type DirRow = { s: string; n: string; st: string; i: string[]; p: string; own: boolean; k?: string; x?: string; su?: string };
type Dir = { builtAt: string; rows: DirRow[] };
let dirCache: { at: number; dir: Dir; lower: string[] } | undefined;
/** 0.108.0: the directory's coverage counts, for the snapshot they were counted from. */
let statsCache: { builtAt: string; body: unknown } | undefined;
let dirLoading: Promise<{ dir: Dir; lower: string[] }> | undefined;
/** 0.85.1: concurrent searches in one isolate share one load or rebuild. */
function directory(env: RegistryEnv): Promise<{ dir: Dir; lower: string[] }> {
  if (dirCache && Date.now() - dirCache.at < 60_000) return Promise.resolve(dirCache);
  dirLoading ??= loadDirectory(env).finally(() => { dirLoading = undefined; });
  return dirLoading;
}
async function loadDirectory(env: RegistryEnv): Promise<{ dir: Dir; lower: string[] }> {
  let dir = (await readJson<Dir>(env, K.directory))?.value;
  if (!dir || Date.now() - Date.parse(dir.builtAt) >= DIRECTORY_TTL_MS) {
    const rows: DirRow[] = [];
    for (const kind of ["institution", "public-record"]) {
      let cursor: string | undefined;
      do {
        const page = await env.DATA.list({ prefix: K.latest(kind), limit: 1000, include: ["customMetadata"], ...(cursor ? { cursor } : {}) });
        for (const o of page.objects) {
          const m = o.customMetadata;
          if (m?.subject && m.publisherId) rows.push({ s: m.subject, n: m.name ?? "", st: m.state ?? "", i: m.ids ? m.ids.split(" ") : [], p: m.publisherId, own: kind === "institution" && m.subject === m.publisherId,
            ...(m.kind ? { k: m.kind } : {}), ...(m.status ? { x: m.status } : {}), ...(m.successor ? { su: m.successor } : {}) });
        }
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
    }
    dir = { builtAt: nowIso(), rows };
    await put(env, K.directory, dir);
  }
  dirCache = { at: Date.now(), dir, lower: dir.rows.map((r) => r.n.toLowerCase()) };
  return dirCache;
}

/** An institution's own record and approval, when it may take a listing over: approved and domain-verified, the record its own. */
type OwnFacts = { ids: Set<string>; reg: Registration; ok: Approval };
function ownerChecker(env: RegistryEnv, lookup: ReturnType<typeof publisherLookup>): (s: string) => Promise<OwnFacts | undefined> {
  const seen = new Map<string, Promise<OwnFacts | undefined>>();
  return (s) => {
    if (!seen.has(s)) seen.set(s, (async () => {
      const l = await lookup(s);
      if (!l.ok || !l.reg || trustOf(l.reg).level !== "domain_verified") return undefined;
      const rec = await latestRecord(env, "institution", s), d = rec ? directoryFacts(rec) : undefined;
      return d && d.subject === s ? { ids: new Set(d.ids), reg: l.reg, ok: l.ok } : undefined;   // the index is a hint; the record decides
    })());
    return seen.get(s)!;
  };
}
/**
 * 0.90.0: every identifier is one the registry checked: the domain proved, or the NMLS id, FDIC certificate or NCUA
 * charter the operator recorded at approval. One the approval doesn't record takes nothing over: from 0.108.0 that
 * includes an RSSD id, LEI, SBA lender id, NAIC code or CRD number, which find a listing but never transfer it.
 */
function holds(idf: string, o: OwnFacts): boolean {
  return o.ids.has(idf) && (
    idf.startsWith("domain:") ? idf === `domain:${o.reg.domain.toLowerCase().replace(/^www\./, "")}`
    : idf.startsWith("nmls:") ? !!o.ok.nmlsId && idf === `nmls:${o.ok.nmlsId}`
    : idf.startsWith("fdic_cert:") ? !!o.ok.fdicCert && idf === `fdic_cert:${o.ok.fdicCert}`
    : idf.startsWith("ncua_charter:") ? !!o.ok.ncuaCharter && idf === `ncua_charter:${o.ok.ncuaCharter}` : false);
}

/** The latest revision of a record, by kind and id, from its index entry. */
async function latestRecord(env: RegistryEnv, kind: string, id: string): Promise<PublishedRecordT | undefined> {
  const head = await env.DATA.head(K.latest(kind, id));
  const hash = head?.customMetadata?.hash;
  return hash ? (await readJson<PublishedRecordT>(env, K.record(hash)))?.value : undefined;
}

export const registry = new Hono<{ Bindings: RegistryEnv }>()
  /** What this registry is: what it hosts, that it lists every valid signed record, keeps history, and its license. */
  .get("/", (c) => c.json({ hosts: HOSTED, listing: "every_valid_signed_record", history: "append_only", license: LICENSE,
    snapshots: new URL("/v1/registry/snapshot", c.req.url).toString(),
    endpoints: ["POST /v1/registry/publishers", "POST /v1/registry/publishers/vouched", "GET /v1/registry/publishers", "POST /v1/registry/records", "POST /v1/registry/publishers/:id/pull", "GET /v1/registry/directory/stats", "GET /v1/registry/records?publisherId=&kind=", "GET /v1/registry/records/:id?revision=",
      "GET /v1/registry/records/:id/history", "GET /v1/registry/publishers/:id", "GET /v1/registry/publishers/:id/keys", "POST /v1/registry/publishers/:id/keys/approve", "GET /v1/registry/snapshot", "POST /v1/registry/letters/verify",
      "GET /v1/registry/providers?requestType=&vertical=&state=[&amountCents=&creditScore=&purpose=&feature=]", "POST /v1/registry/products/search", "POST /v1/registry/instruments/search", "POST /v1/registry/investment-products/search", "GET /v1/registry/institutions/:id/facts", "GET /v1/registry/lenders?q=|identifier=[&state=&limit=]", "GET /v1/registry/people?identifier=nmls:<digits>|npn:<digits>", "GET /v1/registry/erasures[?id=|?publisher=]"] }))

  .post("/publishers", async (c) => {
    if (await limited(c.env, c.req.header("cf-connecting-ip"))) { c.header("retry-after", "60"); return c.json({ error: "too many requests from this address" }, 429); }
    const b = await bodyJson(c, 4096);
    if ("error" in b) return c.json({ error: b.error }, b.status);
    const p = RegisterBody.safeParse(b.body);
    if (!p.success) return c.json({ error: "invalid registration", details: p.error.issues }, 400);
    const { publisherId, domain, manifestHost } = p.data, host = manifestHost ?? domain, ns = namespaceOf(publisherId);
    const bound = (await readJson<{ domain: string }>(c.env, K.namespace(ns)))?.value;   // bound when the operator approves
    if (bound && bound.domain !== domain) return c.json({ error: `the namespace ${ns} belongs to ${bound.domain}` }, 409);
    const got = await fetchManifest(host);
    if ("error" in got) return c.json({ error: got.error }, 422);
    const issues = manifestIssues(got.manifest, publisherId, host);
    if (issues.length) return c.json({ error: issues[0] }, 422);
    const priorRead = await readJson<Registration>(c.env, K.publisher(publisherId)), prior = priorRead?.value;
    // 0.89.0: a vouched publisher's registration is its host's to change; anyone can read its domain and address, so
    // resending them here must not turn it into an unapproved domain registration its host can't then repair
    if (prior && trustOf(prior).level === "host_vouched") return c.json({ error: `${publisherId} is vouched for by its host, ${(trustOf(prior) as { host: string }).host}; its host changes its registration` }, 409);
    // Moving a registered publisher's manifest to another subdomain replaces its keys, and a subdomain (a forgotten
    // CNAME, a host's customer subdomain) proves less than the registration it would replace. So the move needs the
    // domain itself: as the new host, or serving a manifest with the same record keys and managed host as the new one.
    // (Listing the current public keys proves nothing: anyone can copy a public key.)
    const priorHost = prior && trustOf(prior).level === "domain_verified" ? prior.manifestHost ?? prior.domain : undefined;
    if (priorHost && priorHost !== host && host !== domain) {
      const apex = await fetchManifest(domain);
      // 0.89.0: and it names the new host (manifestHost): a subdomain can copy the domain's public keys, so matching keys alone don't show the domain chose it
      if ("error" in apex || manifestIssues(apex.manifest, publisherId, domain).length || signingSetOf(apex.manifest) !== signingSetOf(got.manifest) || (apex.manifest as { manifestHost?: string }).manifestHost !== host)
        return c.json({ error: `${publisherId} is registered with its manifest at ${priorHost}. To move it to ${host}, serve a manifest at ${domain} itself with the same record keys and managed host, naming ${host} as its manifestHost` }, 409);
    }
    // an approval is for one domain: a registration from another replaces only one that's still awaiting approval
    if (prior?.approval && prior.domain !== domain) return c.json({ error: `${publisherId} is approved for ${prior.domain}` }, 409);
    const at = nowIso(), base: Registration = { publisherId, domain, ...(manifestHost ? { manifestHost } : {}), manifest: got.manifest, fetchedAt: at, registeredAt: prior?.registeredAt ?? at, license: LICENSE,
      ...(prior?.approval && prior.domain === domain ? { approval: prior.approval } : {}) };
    // An approved publisher's keys are pinned: registering again can't swap them in unless the pinned keys sign for it,
    // and a held change leaves the registration as it was, manifest host included. Before approval nothing is published,
    // so the keys it proves now are taken, but the history stays append-only: a revoked and re-registered publisher
    // keeps every set it had, which mirrors need for the records it signed then (0.70.0).
    const pinned = prior?.approval && prior.domain === domain && trustOf(prior).level === "domain_verified"
      ? applyPinning({ ...prior, ...base, manifest: prior.manifest }, got.manifest, at)
      : { reg: { ...base, keys: { history: [...(prior ? pinsOf(prior).history : []), pinSet(got.manifest, at, "registered")] } } as Registration, held: undefined };
    const reg: Registration = pinned.held ? { ...pinned.reg, manifestHost: prior!.manifestHost } : pinned.reg;
    if (!reg.manifestHost) delete reg.manifestHost;
    if (!(await putRegistration(c.env, reg, priorRead?.etag))) return c.json(RACED, 409);
    await alertAndRecord(c.env, publisherId, (pinned as { alert?: KeyAlert }).alert, at);
    return c.json({ publisherId, domain, manifestHost: reg.manifestHost ?? null, keys: (reg.manifest.recordKeys ?? []).map((k) => k.kid),
      host: reg.manifest.host ? { domain: reg.manifest.host.domain, kinds: reg.manifest.host.kinds } : null, approval: approvalOf(reg.approval), license: LICENSE,
      ...(pinned.held ? { keyChange: { status: "held", set: reg.keys!.pending!.set, reasons: pinned.held } } : {}) }, pinned.held ? 202 : prior ? 200 : 201);
  })

  /**
   * The registry operator approves a publisher, for the domain its registration proved: who it is was checked (legal
   * name, NMLS id) and how. Approval binds its namespace to that domain. Needs the admin token; the approver's label
   * must be one the registry lists. Sending `revoke: true` withdraws an approval.
   */
  .post("/publishers/approve", async (c) => {
    const denied = await adminDenied(c.env, c.req.header("authorization"));   // one constant-time check for every admin action
    if (denied) return c.json({ error: denied.status === 401 ? "not authorized to approve" : "approvals aren't set up on this registry" }, denied.status);
    const b = await bodyJson(c, 4096);
    if ("error" in b) return c.json({ error: b.error }, b.status);
    const q = z.object({ publisherId: RecordId, domain: Hostname, approvedBy: z.string().min(1), revoke: z.literal(true).optional(),
      legalName: z.string().min(1).optional(), nmlsId: z.string().regex(/^\d{1,12}$/).optional(), fdicCert: z.string().regex(/^\d{1,12}$/).optional(), ncuaCharter: z.string().regex(/^\d{1,12}$/).optional(), method: z.string().min(1).optional(), checkedAt: IsoDate.optional(), note: z.string().max(500).optional() })
      .refine((x) => x.revoke || (x.legalName && x.method && x.checkedAt), { message: "an approval says who the publisher is (legalName), how it was checked (method), and when (checkedAt)" }).safeParse(b.body);
    if (!q.success) return c.json({ error: "invalid approval", details: q.error.issues }, 400);
    const approvers = (c.env.REGISTRY_APPROVERS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    if (!approvers.includes(q.data.approvedBy)) return c.json({ error: "that approver isn't one this registry lists" }, 403);
    const regRead = await readJson<Registration>(c.env, K.publisher(q.data.publisherId)), reg = regRead?.value;
    if (!reg || trustOf(reg).level !== "domain_verified") return c.json({ error: `${q.data.publisherId} has no domain-verified registration to approve` }, 404);
    if (reg.domain !== q.data.domain) return c.json({ error: `the registration on file is for ${reg.domain}, not ${q.data.domain}` }, 409);
    const ns = namespaceOf(reg.publisherId), bound = (await readJson<{ domain: string }>(c.env, K.namespace(ns)))?.value;
    if (q.data.revoke) {
      const { approval: _a, ...rest } = reg;
      if (!(await putRegistration(c.env, rest, regRead!.etag))) return c.json(RACED, 409);
      return c.json({ publisherId: reg.publisherId, approval: approvalOf(undefined) });
    }
    if (bound && bound.domain !== reg.domain) return c.json({ error: `the namespace ${ns} belongs to ${bound.domain}` }, 409);
    const approval: Approval = { approvedAt: nowIso(), approvedBy: q.data.approvedBy, legalName: q.data.legalName!, ...(q.data.nmlsId ? { nmlsId: q.data.nmlsId } : {}), ...(q.data.fdicCert ? { fdicCert: q.data.fdicCert } : {}), ...(q.data.ncuaCharter ? { ncuaCharter: q.data.ncuaCharter } : {}), method: q.data.method!, checkedAt: q.data.checkedAt!, ...(q.data.note ? { note: q.data.note } : {}) };
    // bound only if no one bound it first: two approvals racing for one namespace can't both win
    if (!bound && !(await put(c.env, K.namespace(ns), { namespace: ns, domain: reg.domain, boundAt: approval.approvedAt }, absent()))) {
      const now = (await readJson<{ domain: string }>(c.env, K.namespace(ns)))?.value;
      if (now?.domain !== reg.domain) return c.json({ error: `the namespace ${ns} belongs to ${now?.domain}` }, 409);
    }
    if (!(await putRegistration(c.env, { ...reg, approval }, regRead!.etag))) return c.json(RACED, 409);
    return c.json({ publisherId: reg.publisherId, domain: reg.domain, approval: approvalOf(approval) });
  })

  /**
   * A domain-verified host vouches for a party that can't prove a domain (a small broker, a loan officer): it signs a
   * vouch (src/protocol/vouch.ts) saying how it checked them. The party is registered in the host's namespace with
   * trust "host_vouched", and the host signs its records on its behalf.
   */
  .post("/publishers/vouched", async (c) => {
    if (await limited(c.env, c.req.header("cf-connecting-ip"))) { c.header("retry-after", "60"); return c.json({ error: "too many requests from this address" }, 429); }
    const b = await bodyJson(c, 32 * 1024);   // room for ML-DSA cosignatures (an ML-DSA-87 signature is 4,627 bytes)
    if ("error" in b) return c.json({ error: b.error }, b.status);
    const body = b.body as { publisherId?: string; hostPublisherId?: string; method?: string; nmlsId?: string; checkedAt?: string };
    const host = typeof body?.hostPublisherId === "string" ? await currentRegistration(c.env, body.hostPublisherId) : undefined;
    if (!host || trustOf(host).level !== "domain_verified") return c.json({ error: "the host must be a registered, domain-verified publisher" }, 422);
    // 0.89.0: and approved: an unapproved registration vouches for no one, so it can't fill the registry with registrations
    if (!(await approved(c.env, host))) return c.json({ error: "the host must be approved by this registry before it vouches for anyone" }, 422);
    const issues = verifyVouch(b.body, keysFromManifest(host.manifest.recordKeys ?? []));
    if (issues.length) return c.json({ error: "refused", issues }, 422);
    if (namespaceOf(body.publisherId!) !== namespaceOf(host.publisherId)) return c.json({ error: `a vouched publisher lives in its host's namespace (${namespaceOf(host.publisherId)}:...)` }, 422);
    // its own address under the host's domain, if the vouch names one: the manifest there must be the party's, hosted by this host
    const mh = (body as { manifestHost?: string }).manifestHost;
    if (mh) {
      if (!underHostDomain(mh, host.domain)) return c.json({ error: `${mh} isn't under ${host.domain}; a vouched party's address is a subdomain of its host's domain` }, 422);
      const got = await fetchManifest(mh);
      if ("error" in got) return c.json({ error: got.error }, 422);
      if (got.manifest.publisher.institutionId !== body.publisherId) return c.json({ error: `the manifest at ${mh} is for ${got.manifest.publisher.institutionId ?? "no institution"}, not ${body.publisherId}` }, 422);
      if (got.manifest.host?.domain !== host.domain) return c.json({ error: `the manifest at ${mh} must name ${host.domain} as its managed host` }, 422);
    }
    const priorRead = await readJson<Registration>(c.env, K.publisher(body.publisherId!)), prior = priorRead?.value;
    if (prior && trustOf(prior).level === "domain_verified") return c.json({ error: "that publisher already proved a domain" }, 409);
    // a vouch is a signed statement anyone can resend: one checked before the vouch on file is a replay, and would
    // undo what the host said since (a changed method, NMLS id or address)
    const priorTrust = prior ? trustOf(prior) : undefined;
    if (priorTrust?.level === "host_vouched" && Date.parse(body.checkedAt!) < Date.parse(priorTrust.checkedAt))
      return c.json({ error: `the vouch on file for ${body.publisherId} was checked at ${priorTrust.checkedAt}; one checked earlier (${body.checkedAt}) can't replace it` }, 409);
    const reg: Registration = { publisherId: body.publisherId!, domain: host.domain, ...(mh ? { manifestHost: mh } : {}), manifest: host.manifest, fetchedAt: host.fetchedAt, registeredAt: prior?.registeredAt ?? nowIso(), license: LICENSE,
      trust: { level: "host_vouched", host: host.publisherId, method: body.method!, ...(body.nmlsId ? { nmlsId: body.nmlsId } : {}), checkedAt: body.checkedAt! } };
    if (!(await putRegistration(c.env, reg, priorRead?.etag))) return c.json(RACED, 409);
    return c.json({ publisherId: reg.publisherId, trust: reg.trust, manifestHost: reg.manifestHost ?? null, license: LICENSE }, prior ? 200 : 201);
  })

  /** Every registered publisher: its id, domain, manifest host, and when it registered. */
  .get("/publishers", async (c) => {
    const slow = await searchLimited(c);   // 0.89.0: a page reads up to 100 registrations and their approvals
    if (slow) return slow;
    const cursor = c.req.query("cursor");
    const listed = await c.env.DATA.list({ prefix: "published/publishers/", limit: 100, ...(cursor ? { cursor } : {}) });
    const out = await mapLimit(listed.objects, READ_CONCURRENCY, async (o) => {
      const r = (await readJson<Registration>(c.env, o.key))?.value;
      // 0.109.2: what its manifest says it does for others (serviceRoles), so a directory can group it; read from the stored manifest, no extra read
      return r && { publisherId: r.publisherId, domain: r.domain, manifestHost: r.manifestHost ?? null, registeredAt: r.registeredAt, trust: trustOf(r), approval: approvalOf(await approved(c.env, r)),
        serviceRoles: (r.manifest as { serviceRoles?: string[] }).serviceRoles ?? null, capabilities: (r.manifest.capabilities ?? []).map((x) => x.name) };   // capabilities: 0.110.0
    });
    return c.json({ publishers: out.filter(Boolean), cursor: listed.truncated ? listed.cursor : null });
  })

  .get("/publishers/:id", async (c) => {
    const r = (await readJson<Registration>(c.env, K.publisher(c.req.param("id"))))?.value;
    if (!r) return c.json({ error: "not registered" }, 404);
    const t = trustOf(r);
    return c.json({ publisherId: r.publisherId, domain: r.domain, manifestHost: r.manifestHost ?? null, registeredAt: r.registeredAt, manifestFetchedAt: r.fetchedAt,
      trust: t, approval: approvalOf(await approved(c.env, r)), serviceRoles: (r.manifest as { serviceRoles?: string[] }).serviceRoles ?? null, capabilities: (r.manifest.capabilities ?? []).map((x) => x.name),   // 0.109.3, capabilities 0.110.0: as the list gives them
      recordKeys: t.level === "host_vouched" ? [] : r.manifest.recordKeys ?? [], host: t.level === "host_vouched" ? { domain: r.domain, kinds: HOST_VOUCHED_KINDS } : r.manifest.host ?? null, license: r.license,
      ...(t.level === "domain_verified" ? { pinnedSet: signingSetHash(r.manifest), keyChangePending: !!r.keys?.pending } : {}) });
  })

  /**
   * A publisher's pinned signing sets (0.69.0): every set adopted, when and how (registered, narrowed, signed by the
   * pinned keys, or approved by the operator), and a change the registry is holding. A mirror verifies a record against
   * the set pinned when the registry received it.
   */
  .get("/publishers/:id/keys", async (c) => {
    const r = (await readJson<Registration>(c.env, K.publisher(c.req.param("id"))))?.value;
    if (!r) return c.json({ error: "not registered" }, 404);
    if (trustOf(r).level !== "domain_verified") return c.json({ error: `${r.publisherId} is vouched for by its host and has no keys of its own; see the host's keys` }, 404);
    const pins = pinsOf(r);
    // who approved a change stays private, as it does for publisher approvals; the note is public
    return c.json({ publisherId: r.publisherId, current: signingSetHash(r.manifest), history: pins.history.map(({ approvedBy: _a, ...h }) => h), pending: pins.pending ?? null, notices: pins.notices ?? [] });
  })

  /**
   * The operator adopts a held key change, after checking it with the publisher out of band (a lost key, a move to a new
   * host). Needs the admin token and a listed approver, as approvals do, and names the held set so a newer change that
   * replaced it can't be approved by mistake.
   */
  .post("/publishers/:id/keys/approve", async (c) => {
    const denied = await adminDenied(c.env, c.req.header("authorization"));
    if (denied) return c.json({ error: denied.status === 401 ? "not authorized to approve" : "approvals aren't set up on this registry" }, denied.status);
    const b = await bodyJson(c, 4096);
    if ("error" in b) return c.json({ error: b.error }, b.status);
    // how the operator verified the change with the publisher, and when (0.71.0), as a publisher approval records it
    const q = z.object({ set: z.string().min(1), approvedBy: z.string().min(1), method: z.string().min(1).max(200), checkedAt: IsoDate, note: z.string().max(500).optional() }).safeParse(b.body);
    if (!q.success) return c.json({ error: "invalid approval", details: q.error.issues }, 400);
    const approvers = (c.env.REGISTRY_APPROVERS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    if (!approvers.includes(q.data.approvedBy)) return c.json({ error: "that approver isn't one this registry lists" }, 403);
    const read = await readJson<Registration>(c.env, K.publisher(c.req.param("id"))), r = read?.value;
    if (!r) return c.json({ error: "not registered" }, 404);
    const pins = pinsOf(r);
    if (!pins.pending) return c.json({ error: "no key change is waiting" }, 404);
    if (pins.pending.set !== q.data.set) return c.json({ error: `the change waiting is ${pins.pending.set}, not ${q.data.set}` }, 409);
    const manifest = { ...r.manifest, recordKeys: pins.pending.recordKeys, host: pins.pending.host, deliveryKeys: pins.pending.deliveryKeys, keyAlerts: pins.pending.keyAlerts } as StoredManifest;
    if (!manifest.host) delete manifest.host;
    if (!manifest.deliveryKeys) delete manifest.deliveryKeys;
    if (!manifest.keyAlerts) delete manifest.keyAlerts;
    const at = nowIso(), adopted: PinnedSetT = { ...pinSet(manifest, at, "approved"), verification: { method: q.data.method, checkedAt: q.data.checkedAt }, approvedBy: q.data.approvedBy, ...(q.data.note ? { note: q.data.note } : {}) };
    if (!(await putRegistration(c.env, { ...r, manifest, keys: { history: [...pins.history, adopted], ...(pins.notices ? { notices: pins.notices } : {}) } }, read!.etag))) return c.json(RACED, 409);
    // the publisher is told at the address pinned before, and the new one if it changed: an approval obtained by deceit is loud
    await alertAndRecord(c.env, r.publisherId, { status: "adopted", set: adopted.set, how: "approved", to: [r.manifest.keyAlerts?.webhook, manifest.keyAlerts?.webhook] }, at);
    const { approvedBy: _a, ...shown } = adopted;
    return c.json({ publisherId: r.publisherId, adopted: shown });
  })

  .post("/records", async (c) => {
    if (await limited(c.env, c.req.header("cf-connecting-ip"))) { c.header("retry-after", "60"); return c.json({ error: "too many requests from this address" }, 429); }
    const b = await bodyJson(c, MAX_RECORD);
    if ("error" in b) return c.json({ error: b.error }, b.status);
    const r = await ingest(c.env, b.body);
    return c.json(r.json, r.status);
  })

  /**
   * Fetches a publisher's own record list from where its manifest says it hosts it (records: https, on its domain or a
   * subdomain of it) and publishes each record with the same checks as a push. Anyone may ask: every record must be
   * signed by the publisher, so a pull adds only what the publisher published. Records missing from the list stay.
   */
  .post("/publishers/:id/pull", async (c) => {
    const started = Date.now();   // 0.83.0: the response says how long the registry took (elapsedMs)
    if (await limited(c.env, c.req.header("cf-connecting-ip"))) { c.header("retry-after", "60"); return c.json({ error: "too many requests from this address" }, 429); }
    const publisherId = c.req.param("id");
    const reg = await currentRegistration(c.env, publisherId);
    if (!reg) return c.json({ error: `${publisherId} isn't registered` }, 404);
    if (trustOf(reg).level !== "domain_verified") return c.json({ error: "a host-vouched publisher's records are pushed by its host" }, 422);
    if (!(await approved(c.env, reg))) return c.json({ error: `${publisherId} is awaiting this registry's approval` }, 422);
    const where = hostedRecordsUrl(reg.manifest.records, reg.domain);
    if ("error" in where) return c.json({ error: where.error }, 422);
    // Fetched from the lender at most once per PULL_COOLDOWN_MS whoever asks, failures included, so calls from many
    // addresses can't turn this registry into traffic at a lender's site. Calls in between use the stored copy.
    type Pulled = { url: string; fetchedAt: string; body?: unknown; error?: string };
    const prev = (await readJson<Pulled>(c.env, K.pull(publisherId)))?.value;
    let pulled: Pulled;
    if (prev && prev.url === where.url && Date.now() - Date.parse(prev.fetchedAt) < PULL_COOLDOWN_MS) pulled = prev;
    else {
      const got = await fetchHosted(where.url);
      // 0.90.0: a single signed page is expanded to its records first, so the erasure filter sees them before anything is stored
      let body = "error" in got ? undefined : got.body;
      if (body && typeof body === "object" && !Array.isArray(body) && "batch" in body) { const ex = hostedListing(body, reg.domain, where.url); if (ex.ok && "records" in ex) body = ex.records; }
      const fetchedAt = nowIso();
      if ("error" in got) { pulled = { url: where.url, fetchedAt, error: got.error }; await put(c.env, K.pull(publisherId), pulled); }
      else pulled = await putWithoutErased(c.env, K.pull(publisherId), body, (b): Pulled => ({ url: where.url, fetchedAt, body: b }));   // REG-H2: checked again after the write
    }
    if (pulled.error) {
      c.header("retry-after", String(Math.max(1, Math.ceil((Date.parse(pulled.fetchedAt) + PULL_COOLDOWN_MS - Date.now()) / 1000))));
      return c.json({ error: pulled.error, fetchedAt: pulled.fetchedAt }, 422);
    }
    const listing = hostedListing(pulled.body, reg.domain, where.url);
    if (!listing.ok) return c.json({ error: listing.issues[0] }, 422);
    if ("pages" in listing) return pullPage(c, publisherId, where.url, pulled.fetchedAt, listing.pages, started);
    const list = listing;
    // At most PULL_BATCH records per call, from the offset `from`, so one call stays within a Worker's subrequests; `next` says where to resume.
    // 0.90.0: never before where a pull of this copy has already got, so the same records aren't ingested again and again
    const flat = (await readJson<{ fetchedAt: string; from: number }>(c.env, K.pullFlat(publisherId)))?.value;
    const reachedBefore = flat?.fetchedAt === pulled.fetchedAt ? flat.from : 0;
    // 0.90.1: nor past it: the caller's ?from= is ignored, as a page's pull ignores it, so no one can mark a list read unread-through
    const from = reachedBefore, batch = list.records.slice(from, from + PULL_BATCH);
    const out: PullResult = { added: [], unchanged: [], refused: [] };
    const todo: { index: number; rec: unknown; rid: string }[] = [];
    for (const [i, rec] of batch.entries()) {
      const index = from + i;
      const pub = (rec as { publisherId?: unknown })?.publisherId;
      if (pub !== publisherId) { out.refused.push({ index, issues: [`the record is ${String(pub)}'s, not ${publisherId}'s`] }); continue; }
      if (new TextEncoder().encode(JSON.stringify(rec)).length > MAX_RECORD) { out.refused.push({ index, issues: [`the record is over ${MAX_RECORD} bytes`] }); continue; }
      const pr = rec as { kind?: unknown; record?: unknown };
      todo.push({ index, rec, rid: typeof pr.kind === "string" && pr.record && typeof pr.record === "object" ? recordIdOf(pr.kind, pr.record as Record<string, unknown>) : "" });
    }
    const done = await ingestAll(c.env, todo);
    todo.forEach(({ index }, k) => {
      const r = done[k];
      const id = (r.json.entry as RegistryEntryT | undefined) ? recordIdOf((r.json.entry as RegistryEntryT).published.kind, (r.json.entry as RegistryEntryT).published.record) : undefined;
      if (r.status === 201) out.added.push(id!);
      else if (r.status === 200) out.unchanged.push(id!);
      else out.refused.push({ index, issues: (r.json.issues as string[] | undefined) ?? [String(r.json.error)] });
    });
    out.refused.sort((x, y) => x.index - y.index);
    const next = from + PULL_BATCH < list.records.length ? from + PULL_BATCH : null;
    const reached = Math.min(from + PULL_BATCH, list.records.length);
    if (reached > reachedBefore) await put(c.env, K.pullFlat(publisherId), { fetchedAt: pulled.fetchedAt, from: reached });
    return c.json({ publisherId, source: where.url, fetchedAt: pulled.fetchedAt, indexCachedUntil: new Date(Date.parse(pulled.fetchedAt) + PULL_COOLDOWN_MS).toISOString().replace(/\.\d{3}Z$/, "Z"), total: list.records.length, ...out, next, elapsedMs: Date.now() - started });
  })

  .get("/records", async (c) => {
    const q = z.object({ publisherId: RecordId.optional(), kind: z.enum(HOSTED).optional(), cursor: z.string().optional() }).safeParse(c.req.query());
    if (!q.success) return c.json({ error: "invalid query", details: q.error.issues }, 400);
    const slow = await searchLimited(c);
    if (slow) return slow;
    if (q.data.kind && !q.data.publisherId) {   // one kind: its index names each latest revision, no history read
      const listed = await c.env.DATA.list({ prefix: K.latest(q.data.kind), limit: 100, include: ["customMetadata"], ...(q.data.cursor ? { cursor: q.data.cursor } : {}) });
      const out = (await mapLimit(listed.objects, READ_CONCURRENCY, async (o) => { const l = latestOf(o, q.data.kind!); return l ? entryOf(c.env, l) : undefined; })).filter(Boolean);
      return c.json({ records: out, cursor: listed.truncated ? listed.cursor : null });
    }
    const prefix = q.data.publisherId ? K.byPublisher(q.data.publisherId) : "published/history/";
    const listed = await c.env.DATA.list({ prefix, limit: 100, ...(q.data.cursor ? { cursor: q.data.cursor } : {}) });
    const ids = listed.objects.map((o) => decodeURIComponent(o.key.slice(prefix.length).replace(/\.json$/, "")));
    const out = await mapLimit(ids, READ_CONCURRENCY, async (id) => {
      const h = (await readJson<History>(c.env, K.history(id)))?.value;
      return !h || !h.entries.length || (q.data.kind && h.kind !== q.data.kind) ? undefined : entryOf(c.env, h.entries.at(-1)!);
    });
    return c.json({ records: out.filter(Boolean), cursor: listed.truncated ? listed.cursor : null });
  })

  /**
   * The registry operator erases every revision of a record about one person (a person profile), when the person or
   * their employer asks, or the law requires it. Needs the admin token and a listed approver, as approvals do. What's
   * left is a note that the record was erased, listed at GET /erasures so mirrors can erase their copies; a registry
   * can't make them. A copy someone kept can't be published again; a record published after the erasure can, unless the
   * person asked: then the id, and every nmls:/npn: identifier the profile carried, stay closed to that publisher, and
   * the licenses it published for the person (holder.personId) are erased too.
   */
  .post("/records/:id/erase", async (c) => {
    const denied = await adminDenied(c.env, c.req.header("authorization"));
    if (denied) return c.json({ error: denied.error }, denied.status);
    const b = await bodyJson(c, 4096);
    if ("error" in b) return c.json({ error: b.error }, b.status);
    const q = z.object({ reason: z.enum(["person_request", "publisher_request", "legal"]), approvedBy: z.string().min(1) }).safeParse(b.body);
    if (!q.success) return c.json({ error: "invalid erasure", details: q.error.issues }, 400);
    const approvers = (c.env.REGISTRY_APPROVERS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    if (!approvers.includes(q.data.approvedBy)) return c.json({ error: "that approver isn't one this registry lists" }, 403);
    const id = c.req.param("id"), cur = await readJson<History>(c.env, K.history(id));
    // an erase that stopped partway (the note written, some content not yet deleted) finishes when called again
    if (cur && !cur.value.entries.length && cur.value.erased) {
      // REG-H2: a note the erase stopped before writing is written now, before the copies go, so pulls and mirrors see it
      if (!(await c.env.DATA.head(K.erasure(id)))) await put(c.env, K.erasure(id), { ...cur.value.erased, idHash: await erasureIdHash(id), hashes: [] });
      await finishErase(c.env, cur.value.erased);
      return c.json({ erased: cur.value.erased, finished: true });
    }
    if (!cur || !cur.value.entries.length) return c.json({ error: `${id} isn't held` }, 404);
    if (!(ERASABLE as readonly string[]).includes(cur.value.kind)) return c.json({ error: `${cur.value.kind} records aren't erased; they're about institutions, not people` }, 422);
    // at the person's request, their identifiers close to this publisher and the licenses it published for them go too
    const licenses = q.data.reason === "person_request" && cur.value.kind === "person-profile" ? await eraseWithPerson(c.env, cur.value) : [];
    const erased = await eraseHistory(c.env, cur, q.data.reason as ErasureReason);
    if (!erased) return c.json({ error: "the record changed while erasing; try again" }, 409);
    return c.json({ erased, ...(licenses.length ? { alsoErased: licenses } : {}) });
  })

  /**
   * What has been erased, for mirrors: each record's id and publisher as hashes (erasureIdHash, erasurePublisherHash),
   * its kind, when and why, and no content. A mirror hashes the ids or publishers it holds to find them, or asks about
   * one with ?id=<id> or ?publisher=<publisherId>. The publisher filter applies to each page of the list, so a page can
   * be empty with a cursor to the next.
   */
  .get("/erasures", async (c) => {
    const slow = await searchLimited(c);   // 0.89.0
    if (slow) return slow;
    type Note = Erasure & { hashes?: string[]; idHash?: string };
    const shown = async (v: Note) => ({ idHash: v.idHash ?? await erasureIdHash(v.id), kind: v.kind, publisherIdHash: await erasurePublisherHash(v.publisherId), erasedAt: v.erasedAt, reason: v.reason, revisions: v.revisions });
    const id = c.req.query("id"), publisher = c.req.query("publisher");
    if (id !== undefined) {
      const v = (await readJson<Note>(c.env, K.erasure(id)))?.value;
      return c.json({ erasures: v && (publisher === undefined || v.publisherId === publisher) ? [await shown(v)] : [], cursor: null });
    }
    const cursor = c.req.query("cursor");
    const listed = await c.env.DATA.list({ prefix: K.erasure(), limit: 100, ...(cursor ? { cursor } : {}) });   // 0.89.0: 100 a page
    const notes = await mapLimit(listed.objects, READ_CONCURRENCY, async (o) => { const v = (await readJson<Note>(c.env, o.key))?.value; return v && (publisher === undefined || v.publisherId === publisher) ? shown(v) : undefined; });
    return c.json({ erasures: notes.filter(Boolean), cursor: listed.truncated ? listed.cursor : null });
  })

  .get("/records/:id/history", async (c) => {
    // 0.89.0: limited like a search, read a few at a time, and paged: at most 100 revisions from ?from= (a revision number)
    const slow = await searchLimited(c);
    if (slow) return slow;
    const h = (await readJson<History>(c.env, K.history(c.req.param("id"))))?.value;
    if (!h) return c.json({ error: "not found" }, 404);
    if (!h.entries.length && h.erased) return c.json({ error: "erased", erased: h.erased }, 410);
    const from = Number(c.req.query("from") ?? 1), page = h.entries.filter((e) => e.revision >= (Number.isFinite(from) ? from : 1)).slice(0, 100);
    const after = h.entries.find((e) => e.revision > (page.at(-1)?.revision ?? Infinity));
    return c.json({ id: h.id, ...(h.erased ? { erased: h.erased } : {}), revisions: (await mapLimit(page, READ_CONCURRENCY, (e) => entryOf(c.env, e))).filter(Boolean), ...(after ? { next: after.revision } : {}) });
  })

  .get("/records/:id", async (c) => {
    const h = (await readJson<History>(c.env, K.history(c.req.param("id"))))?.value;
    if (!h) return c.json({ error: "not found" }, 404);
    if (!h.entries.length && h.erased) return c.json({ error: "erased", erased: h.erased }, 410);
    const rev = c.req.query("revision");
    const e = rev ? h.entries.find((x) => x.revision === Number(rev)) : h.entries.at(-1);
    if (!e) return c.json({ error: `no revision ${rev}` }, 404);
    return c.json(await entryOf(c.env, e));
  })

  /**
   * Providers by what they accept: a request type (anonymous quote requests, applications, prequalification,
   * preapproval) for a vertical in a state, and optionally an amount, a credit score, a purpose, and a feature.
   */
  .get("/providers", async (c) => {
    const q = z.object({ requestType: z.enum(["quote_request", "application", "prequalification", "preapproval", "competing_offer"]), vertical: z.string().min(1), state: z.string().length(2),
      amountCents: z.coerce.number().int().optional(), creditScore: z.coerce.number().int().optional(), creditModel: CreditModel.optional(), purpose: z.string().optional(),
      feature: z.enum(["letters", "native_signatures", "shared_documents", "participants"]).optional() }).safeParse(c.req.query());
    if (!q.success) return c.json({ error: "invalid query", details: q.error.issues }, 400);
    const slow = await searchLimited(c);
    if (slow) return slow;
    const f = q.data, out = [], lookup = publisherLookup(c.env);
    const scanned = await latestOfKind(c.env, ["provider-profile"]);
    for (const e of scanned.entries) {
      const p = ProviderProfile.safeParse(e.published.record);
      if (!p.success) continue;
      const accepts = p.data.accepts.filter((a) => a.requestType === f.requestType && a.verticals.includes(f.vertical) && a.states.includes(f.state)
        && (!f.purpose || !a.purposes || a.purposes.includes(f.purpose))
        && (f.amountCents == null || ((a.loanAmountCents?.min ?? 0) <= f.amountCents && f.amountCents <= (a.loanAmountCents?.max ?? Infinity)))
        // a score meets a minimum only on the same scale: an SBSS score never meets a consumer minimum, or the reverse
        && (f.creditScore == null || meetsMinimumScore(a, f.creditScore, f.creditModel)));
      const feat = p.data.features;
      const hasFeature = !f.feature || (f.feature === "letters" ? feat.letters : f.feature === "native_signatures" ? feat.signatures.native : f.feature === "shared_documents" ? feat.sharedDocuments : feat.participants);
      // with no registration on file, or no approval, there's nothing to say who the publisher is, so it isn't listed
      const { reg, ok } = accepts.length && hasFeature ? await lookup(e.published.publisherId) : {};
      if (reg && ok) out.push({ institutionId: p.data.institutionId, trust: trustOf(reg), approval: approvalOf(ok), accepts, responseChannels: p.data.responseChannels, commitments: p.data.commitments, features: feat, languages: p.data.languages });
    }
    return c.json({ providers: out, ...(scanned.truncated ? { incomplete: true } : {}) });
  })

  /**
   * Products a scenario qualifies for: every hosted financing, deposit or insurance product (by default, those of the
   * scenario's family), screened against the anonymous scenario, eligible first, each with the reasons. Insurance
   * products are screened with the project's question sets. Investment products have no screening engine and aren't
   * searched. The scenario stays anonymous; nothing is stored.
   */
  .post("/products/search", async (c) => {
    const slow = await searchLimited(c);
    if (slow) return slow;
    const b = await bodyJson(c, 64 * 1024);
    if ("error" in b) return c.json({ error: b.error }, b.status);
    const q = OPERATIONS.discover_products.request.safeParse(b.body);
    if (!q.success) return c.json({ error: "invalid search", details: q.error.issues.slice(0, 20) }, 400);
    const { scenario, limit } = q.data, kinds = [...new Set(q.data.kinds ?? defaultDiscoveryKinds(scenario.family))];
    const sets = kinds.includes("insurance-product") ? await projectQuestionSets(c.env) : [];
    // 0.84.0: the project's limit tables for the scenario's state, so income and loan limits are checked, not unknown
    const limits = kinds.some((k) => k === "financing-product" || k === "down-payment-assistance") ? await projectLimitTables(c.env, scenario.asOf ?? nowIso().slice(0, 10), scenario.geo) : [];
    const rank = { eligible: 0, needs_info: 1, ineligible: 2 } as Record<string, number>;
    const results = [];
    const lookup = publisherLookup(c.env);
    // 0.83.0: a down payment assistance program's participating lenders are found among the financing products, searched for them or not
    const dpaAsked = kinds.includes("down-payment-assistance"), scanKinds = dpaAsked && !kinds.includes("financing-product") ? [...kinds, "financing-product" as const] : kinds;
    const scanned = await latestOfKind(c.env, scanKinds, async (pub) => !!(await lookup(pub)).ok);   // only publishers this registry approved
    const parsed = scanned.entries.map((e) => ({ e, fp: e.published.kind === "financing-product" ? FinancingProduct.safeParse(e.published.record) : undefined }));
    // 0.84.0: a program someone else published gives way to the administrator's own record of it
    const programs = scanned.entries.flatMap((e) => { if (e.published.kind !== "down-payment-assistance") return []; const x = DownPaymentAssistance.safeParse(e.published.record); return x.success ? [{ id: recordIdOf(e.published.kind, e.published.record), record: x.data }] : []; });
    // only an approved, domain-verified administrator's own record replaces a copy (host-vouched publishers don't)
    const trusted = new Set<string>();
    for (const x of programs) if (!x.record.administrator) { const l = await lookup(x.record.institutionId); if (l.ok && l.reg && trustOf(l.reg).level === "domain_verified") trusted.add(x.record.institutionId); }
    const replaced = replacedPrograms(programs, (pub) => trusted.has(pub));
    const offeredBy = dpaAsked ? programOffers(parsed.flatMap((x) => (x.fp?.success ? [x.fp.data] : [])), replaced) : new Map<string, string[]>();
    for (const { e, fp } of parsed) {
      const rec = e.published.record;
      if (e.published.kind === "financing-product" && !kinds.includes("financing-product")) continue;
      if (e.published.kind === "down-payment-assistance" && replaced.has(recordIdOf(e.published.kind, rec))) continue;
      const dp = e.published.kind === "deposit-product" ? DepositProduct.safeParse(rec) : undefined;
      const ip = e.published.kind === "insurance-product" ? InsuranceProduct.safeParse(rec) : undefined;
      const ap = e.published.kind === "down-payment-assistance" ? DownPaymentAssistance.safeParse(rec) : undefined;
      const aev = ap?.success ? screenDownPaymentAssistance(ap.data, { scenario, limits }) : undefined;
      const ev = fp?.success ? screenFinancingProduct(fp.data, { scenario, limits }) : dp?.success ? screenDepositProduct(dp.data, { scenario })
        : ip?.success ? screenInsuranceProduct(ip.data, { scenario }, sets) : aev;
      const id = recordIdOf(e.published.kind, rec), ext = fp?.success && fp.data.extension.vertical === "mortgage" ? fp.data.extension.downPaymentAssistance : undefined;
      if (ev) results.push({ productId: id, institutionId: String(rec.institutionId), kind: e.published.kind, decision: ev.decision, messages: ev.messages, revision: e.revision,
        ...(ext ? { downPaymentAssistance: ext } : {}), ...(aev ? { assistance: aev.assistance, participatingProducts: offeredBy.get(id) ?? [] } : {}) });
    }
    results.sort((a, b) => (rank[a.decision] ?? 3) - (rank[b.decision] ?? 3));
    return c.json({ results: results.slice(0, limit), searched: results.length, ...(scanned.truncated ? { incomplete: true } : {}) });
  })

  /**
   * 0.110.0: search_instruments. Instruments that fit, from approved publishers, each with its latest signed price from
   * the same publisher, ordered by maturity. The index metadata (assetClass, treasuryKind, maturity, cusip; a price's
   * instrumentId and asOf) narrows what's read; an instrument indexed before 0.110.0 is read and judged from its record.
   */
  .post("/instruments/search", async (c) => {
    const slow = await searchLimited(c);
    if (slow) return slow;
    const b = await bodyJson(c, 4096);
    if ("error" in b) return c.json({ error: b.error }, b.status);
    const q = OPERATIONS.search_instruments.request.safeParse(b.body);
    if (!q.success) return c.json({ error: "invalid search", details: q.error.issues.slice(0, 20) }, 400);
    const lookup = publisherLookup(c.env), approvedPub = async (pub: string) => (!q.data.publisherId || pub === q.data.publisherId) && !!(await lookup(pub)).ok;
    const metaFacts = (m: Record<string, string>): InstrumentFacts | undefined => (m.assetClass ? { assetClass: m.assetClass, treasuryKind: m.treasuryKind, maturity: m.maturity, cusip: m.cusip } : undefined);
    const today = nowIso().slice(0, 10);
    const scanned = await latestOfKind(c.env, ["instrument"], approvedPub, (l) => { const f = metaFacts(l.meta); return !f || instrumentFits(f, q.data, today); });
    const found = scanned.entries.flatMap((e) => { const r = Instrument.safeParse(e.published.record); return r.success && instrumentFits(instrumentFacts(r.data), q.data, today) ? [{ e, r: r.data }] : []; });
    found.sort((x, y) => (instrumentFacts(x.r).maturity ?? "9999").localeCompare(instrumentFacts(y.r).maturity ?? "9999") || x.r.id.localeCompare(y.r.id));
    const shown = found.slice(0, q.data.limit);
    // each shown instrument's latest price, from the same publisher: its pointer (0.110.1), then that price's latest
    // revision. An instrument with no pointer yet (prices published before 0.110.1) is found by listing the price index,
    // at most PRICE_SCAN_PAGES pages, until its next price is published or pulled
    const pointed = await mapLimit(shown, READ_CONCURRENCY, async (x) => (await c.env.DATA.head(K.latestPrice(x.e.published.publisherId, x.r.id)))?.customMetadata?.priceId);
    const refs = new Map<string, Latest & { kind: string }>();
    await mapLimit(shown, READ_CONCURRENCY, async (x, i) => {
      const pid = pointed[i];
      if (!pid) return;
      const o = await c.env.DATA.head(K.latest("instrument-price", pid)), l = o ? latestOf({ key: K.latest("instrument-price", pid), customMetadata: o.customMetadata }, "instrument-price") : undefined;
      if (l && l.publisherId === x.e.published.publisherId) refs.set(x.r.id, { ...l, kind: "instrument-price" });
    });
    const missing = new Map(shown.filter((x, i) => !pointed[i]).map((x) => [x.r.id, x.e.published.publisherId]));
    let pricesIncomplete = false;
    if (missing.size) {
      let cursor: string | undefined, pages = 0;
      do {
        const page = await c.env.DATA.list({ prefix: K.latest("instrument-price"), limit: 1000, include: ["customMetadata"], ...(cursor ? { cursor } : {}) });
        for (const o of page.objects) {
          const l = latestOf(o, "instrument-price");
          if (!l || missing.get(l.meta.instrumentId) !== l.publisherId) continue;
          const had = refs.get(l.meta.instrumentId);
          if (!had || (l.meta.asOf ?? "") > (had.meta.asOf ?? "")) refs.set(l.meta.instrumentId, { ...l, kind: "instrument-price" });
        }
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor && ++pages < PRICE_SCAN_PAGES);
      pricesIncomplete = !!cursor;
    }
    const prices = new Map((await mapLimit([...refs.values()], READ_CONCURRENCY, (l) => entryOf(c.env, l))).flatMap((e) => {
      const p = e ? InstrumentPrice.safeParse(e.published.record) : undefined; return p?.success ? [[p.data.instrumentId, p.data] as const] : []; }));
    return c.json({ results: shown.map((x) => instrumentResult(x.r, x.e.published.publisherId, prices.get(x.r.id))), searched: found.length, ...(scanned.truncated || pricesIncomplete ? { incomplete: true } : {}) });
  })

  /** 0.110.0: search_investment_products. Approved publishers' investment products that fit, by name. */
  .post("/investment-products/search", async (c) => {
    const slow = await searchLimited(c);
    if (slow) return slow;
    const b = await bodyJson(c, 4096);
    if ("error" in b) return c.json({ error: b.error }, b.status);
    const q = OPERATIONS.search_investment_products.request.safeParse(b.body);
    if (!q.success) return c.json({ error: "invalid search", details: q.error.issues.slice(0, 20) }, 400);
    const lookup = publisherLookup(c.env);
    const scanned = await latestOfKind(c.env, ["investment-product"], async (pub) => !!(await lookup(pub)).ok);
    const found = scanned.entries.flatMap((e) => { const r = InvestmentProduct.safeParse(e.published.record); return r.success && investmentProductFits(r.data, q.data) ? [r.data] : []; })
      .sort((x, y) => x.programName.localeCompare(y.programName) || x.id.localeCompare(y.id));
    return c.json({ results: found.slice(0, q.data.limit).map(investmentProductResult), searched: found.length, ...(scanned.truncated ? { incomplete: true } : {}) });
  })

  /**
   * What's known about an institution: whether it publishes its own records here (which take precedence), and facts
   * publishers state about it from public sources, each labeled as not the institution's own, with its citation.
   */
  /**
   * The people an identifier names: every profile carrying it (nmls:<digits> or npn:<digits>, never a bare number),
   * from every employer that publishes one, each with its employer's approval, whether it's current, and the person's
   * licenses that employer published. Only approved employers' profiles are listed.
   */
  .get("/people", async (c) => {
    const id = parsePersonAddress(c.req.query("identifier") ?? "");
    if (!id) return c.json({ error: "identifier is nmls:<digits> or npn:<digits>; a bare number is ambiguous, since the two numbering systems overlap" }, 400);
    const slowed = await searchLimited(c);
    if (slowed) return slowed;
    const lookup = publisherLookup(c.env), approvalFor = async (pub: string) => (await lookup(pub)).ok;
    // index entries name each profile's identifiers and each license's holder, so only the matching records are read
    const address = `${id.scheme}:${id.value}`;
    const scanned = await latestOfKind(c.env, ["person-profile"], async (pub) => !!(await approvalFor(pub)), (l) => l.meta.identifiers === undefined || l.meta.identifiers.split(" ").includes(address));
    const profiles = scanned.entries.filter((e) => (e.published.record as PersonProfileT).identifiers?.some((i) => i.scheme === id.scheme && i.value === id.value));
    const holders = new Set(profiles.map((e) => (e.published.record as PersonProfileT).id));
    const licenseScan = profiles.length ? await latestOfKind(c.env, ["license"], (pub) => profiles.some((e) => e.published.publisherId === pub), (l) => l.meta.personId === undefined || holders.has(l.meta.personId)) : { entries: [], truncated: false };
    const licenses = licenseScan.entries;
    const today = nowIso().slice(0, 10);
    return c.json({ identifier: `${id.scheme}:${id.value}`, people: await Promise.all(profiles.map(async (e) => {
      const r = e.published.record as PersonProfileT;
      return { profile: e.published, revision: e.revision, employer: { institutionId: r.institutionId, approval: approvalOf(await approvalFor(e.published.publisherId)) }, current: personActive(r, today),
        licenses: licenses.filter((l) => l.published.publisherId === e.published.publisherId && (l.published.record.holder as { personId?: string } | undefined)?.personId === r.id).map((l) => l.published.record) };
    })), ...(scanned.truncated || licenseScan.truncated ? { incomplete: true } : {}) });
  })

  .get("/institutions/:id/facts", async (c) => {
    const slow = await searchLimited(c);
    if (slow) return slow;
    const id = c.req.param("id"), lookup = publisherLookup(c.env);
    // 0.85.0: found by the subject index, not a scan of every public record; only approved publishers' facts; and the
    // institution's own registration takes precedence only once this registry approved it
    const own = await lookup(id);
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await c.env.DATA.list({ prefix: K.bySubject(id), limit: 1000, ...(cursor ? { cursor } : {}) });
      keys.push(...page.objects.map((o) => decodeURIComponent(o.key.slice(K.bySubject(id).length))));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor && keys.length < 1000);
    const found = await mapLimit(keys.slice(0, 200), READ_CONCURRENCY, async (rid) => {
      const h = (await readJson<History>(c.env, K.history(rid)))?.value, e = h?.entries.at(-1);
      const entry = e ? await entryOf(c.env, e) : undefined;
      if (!entry || (entry.published.record as { subjectInstitutionId?: string }).subjectInstitutionId !== id) return undefined;   // the index is a hint
      return (await lookup(entry.published.publisherId)).ok ? entry : undefined;
    });
    const stated = found.filter((e): e is RegistryEntryT => !!e);
    return c.json({ institutionId: id, own: own.reg && own.ok ? { registered: true, approved: true, trust: trustOf(own.reg), note: "the institution publishes its own records here; they take precedence over facts others state" }
      : { registered: !!own.reg, approved: false },
      statedByOthers: stated.map((e) => ({ statedBy: e.published.publisherId, label: "not the institution's own", revision: e.revision, receivedAt: e.receivedAt, ...(e.published.record as object) })), ...(keys.length > 200 ? { incomplete: true } : {}) });
  })

  /**
   * 0.85.0: the lender directory. Every institution the registry knows of, by name (q, with state to narrow it) or by an
   * identifier (nmls:…, fdic_cert:…, ncua_charter:…, domain:…), each with its status:
   *   on_pfp: the institution publishes its own provider profile here, and this registry approved it;
   *   reachable_via_service: it isn't on PFP, but a service says it can reach it for a person (service-reach);
   *   listed: it isn't on PFP, and only facts others state describe it.
   * Only approved publishers' records count, so revoking a publisher removes what it said at once.
   */
  .get("/lenders", async (c) => {
    const slow = await searchLimited(c);
    if (slow) return slow;
    const p = z.object({ q: z.string().trim().min(2).max(100).optional(), identifier: z.string().regex(/^(nmls|fdic_cert|ncua_charter|rssd|naic|crd):\d{1,12}$|^lei:[a-z0-9]{20}$|^sba_lender_id:[a-z0-9-]{1,20}$|^domain:[a-z0-9.-]{3,253}$/i, ID_HINT).optional(),
      // 0.108.0: one Institution kind, or a category of them (DIRECTORY_CATEGORIES)
      kind: z.string().regex(/^[a-z_]{2,40}$/).optional(), category: z.enum(["other", ...Object.keys(DIRECTORY_CATEGORIES)] as [string, ...string[]]).optional(),
      state: z.string().regex(/^[A-Z]{2}$/).optional(), hqState: z.string().regex(/^[A-Z]{2}$/).optional(), limit: z.coerce.number().int().min(1).max(25).default(10) }).safeParse(c.req.query());
    if (!p.success) return c.json({ error: "invalid lookup", details: p.error.issues.slice(0, 5) }, 400);
    // 0.85.1: state is where the home or the person is, and scopes only which services can reach a lender there; a
    // lender's headquarters is hqState, a separate filter (an Illinois buyer still finds a lender based in Michigan)
    const { q, identifier, state, hqState, kind: wantKind, category, limit } = p.data;
    if (!q && !identifier) return c.json({ error: `give a name (q) or an identifier (${ID_HINT})` }, 400);
    const fits = (k: string | undefined) => (!wantKind || k === wantKind) && (!category || directoryCategory(k) === category);
    const lookup = publisherLookup(c.env), okPub = async (pub: string) => !!(await lookup(pub)).ok;
    // the institutions to describe, with what each row says of them
    const subjects = new Map<string, DirRow[]>();
    let incomplete = false;
    if (identifier) {
      const [scheme, ...rest] = identifier.split(":"), sch = scheme.toLowerCase(), idf = directoryId(sch, rest.join(":"));
      if (!idf) return c.json({ error: `give an identifier as ${ID_HINT}` }, 400);
      const listed = await c.env.DATA.list({ prefix: K.byIdentifier(idf), limit: 100, include: ["customMetadata"] });
      for (const o of listed.objects) {
        const [subj, pub] = o.key.slice(K.byIdentifier(idf).length).split("/").map(decodeURIComponent);
        const kind = o.customMetadata?.kind, rid = o.customMetadata?.id;
        if (!subj || !pub || !kind || !rid || !(await okPub(pub))) continue;
        const rec = await latestRecord(c.env, kind, rid), d = rec ? directoryFacts(rec) : undefined;
        if (!d || d.subject !== subj || !d.ids.includes(idf)) continue;   // the index is a hint; the record decides
        if (hqState && d.state !== hqState) continue;
        if (!fits(d.kind)) continue;
        subjects.set(subj, [...(subjects.get(subj) ?? []), { s: subj, n: d.name, st: d.state, i: d.ids, p: pub, own: kind === "institution" && subj === pub, ...(d.kind ? { k: d.kind } : {}), ...(d.status ? { x: d.status } : {}), ...(d.successor ? { su: d.successor } : {}) }]);
      }
    } else {
      // plain lowercase token matching: at most six distinct words of two or more letters, every one in the name
      const terms = [...new Set(q!.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2))].slice(0, 6);
      if (!terms.length) return c.json({ error: "give a name of two or more letters" }, 400);
      const { dir, lower } = await directory(c.env);
      for (let i = 0; i < dir.rows.length; i++) {
        const r = dir.rows[i];
        if (hqState && r.st !== hqState) continue;
        if (!terms.every((t) => lower[i].includes(t))) continue;
        if (!fits(r.k)) continue;
        if (!(await okPub(r.p))) continue;   // 0.85.1: a revoked publisher's rows never take a place (publisherLookup asks once per publisher)
        if (!subjects.has(r.s) && subjects.size >= limit * 4) { incomplete = true; continue; }
        subjects.set(r.s, [...(subjects.get(r.s) ?? []), r]);
      }
    }
    // 0.86.1: a listing names the institution by an id its publisher chose (no lender that hasn't joined has one of its
    // own), so when the lender joins, its own approved institution record, carrying one of the same identifiers (NMLS id,
    // FDIC cert, NCUA charter, domain), absorbs the listing: one entry, under the lender's own id.
    // 0.86.2: the candidates are institutions' own rows, from this lookup and the directory snapshot (no storage listing
    // per identifier), and each must hold up: approved and domain-verified (a host-vouched publisher takes nothing over),
    // its latest institution record still carrying the identifier, a domain only the one it proved, and an NMLS id the one
    // checked at approval when one was. Two institutions claiming the same listing take it over for neither.
    const candidates = new Map<string, Set<string>>();   // identifier → institutions whose own rows carry it
    const addOwn = (r: DirRow) => { if (r.own) for (const idf of r.i) candidates.set(idf, (candidates.get(idf) ?? new Set()).add(r.s)); };
    for (const rows of subjects.values()) rows.forEach(addOwn);
    const snap = identifier ? dirCache?.dir : (await directory(c.env)).dir;   // an exact lookup doesn't load the snapshot just for this
    snap?.rows.forEach(addOwn);
    const verifiedOwner = ownerChecker(c.env, lookup);
    const ownerOf = async (ids: string[]): Promise<string | undefined> => {
      const owners = new Set<string>();
      for (const idf of ids) for (const s of candidates.get(idf) ?? []) { const o = await verifiedOwner(s); if (o && holds(idf, o)) owners.add(s); }
      return owners.size === 1 ? [...owners][0] : undefined;
    };
    const merged = new Map<string, { rows: DirRow[]; aliases: Set<string> }>();
    for (const [s, rows] of [...subjects].slice(0, limit * 2)) {
      const o = rows.some((r) => r.own) ? s : ((await ownerOf([...new Set(rows.flatMap((r) => r.i))])) ?? s);
      const m = merged.get(o) ?? { rows: [], aliases: new Set([o]) };
      m.rows.push(...rows); m.aliases.add(s); merged.set(o, m);
    }
    for (const [o, m] of merged) {
      if (m.rows.some((r) => r.own) || !m.aliases.has(o) || m.aliases.size === 1) continue;
      const rec = await latestRecord(c.env, "institution", o), d = rec ? directoryFacts(rec) : undefined;   // the lender's own name and identifiers
      if (d) m.rows.unshift({ s: o, n: d.name, st: d.state, i: d.ids, p: o, own: true });
    }
    // services that say they can reach institutions not on PFP: few records, read once
    const reach = (await latestOfKind(c.env, ["service-reach"], okPub)).entries.flatMap((e) => { const r = ServiceReach.safeParse(e.published.record); return r.success && r.data.meta.status === "active" ? [r.data] : []; });
    const results = [];
    for (const [s, { rows, aliases }] of [...merged].slice(0, limit)) {
      const own = await lookup(s), profile = own.ok ? await latestRecord(c.env, "provider-profile", `${s}/profile`) : undefined;
      const prof = profile?.record as { accepts?: unknown; features?: unknown; responseChannels?: unknown } | undefined;
      const names = [...aliases];   // a service's list may name the institution by a listing's id
      const covering = prof ? [] : reach.filter((r: ServiceReachT) => (r.institutions ? names.some((a) => r.institutions!.includes(a)) : !names.some((a) => r.excludes?.includes(a))) && (!state || r.states.includes(state)) && !aliases.has(r.institutionId));
      const ownRow = rows.find((r) => r.own);
      // 0.108.0: its kind, category, and whether it still operates, from its own record first, else a listing's
      const said = <K extends "k" | "x" | "su">(f: K) => (ownRow?.[f] ?? rows.find((r) => r[f])?.[f]) as string | undefined;
      const kind = said("k"), opStatus = said("x"), successor = said("su");
      results.push({
        institutionId: s, ...(aliases.size > 1 ? { listedAs: names.filter((a) => a !== s) } : {}), name: (ownRow ?? rows.find((r) => r.n))?.n ?? "", identifiers: [...new Set(rows.flatMap((r) => r.i))], ...(rows.find((r) => r.st) ? { state: rows.find((r) => r.st)!.st } : {}),
        status: prof ? "on_pfp" : covering.length ? "reachable_via_service" : "listed",
        ...(kind ? { kind } : {}), category: directoryCategory(kind), ...(opStatus ? { institutionStatus: opStatus } : {}), ...(successor ? { successorId: successor } : {}),
        ...(prof ? { onPfp: { accepts: prof.accepts, features: prof.features, responseChannels: prof.responseChannels, note: "the institution's own signed profile; it takes precedence over what others say" } } : {}),
        statedBy: [...new Set(rows.filter((r) => !r.own).map((r) => r.p))],
        ...(covering.length ? { reachableVia: covering.map((r) => ({ serviceId: r.institutionId, serviceName: r.serviceName, mode: r.mode, states: r.states, verticals: r.verticals, requestTypes: r.requestTypes, startUrl: r.startUrl, disclosure: r.disclosure, ...(r.fee ? { fee: r.fee } : {}),
          // AI-H3: the note is the registry's own words, so the service's name (its text, not the registry's) stays in serviceName
          note: `Not on PFP itself. The service named in serviceName says it can contact this institution for you by hand and relay its answer, in ${r.states.join(", ")}; that's the service's statement, not the institution's.${state ? "" : " Give state (where the home or the person is) to see only services that work there."}` })) } : {}),
      });
    }
    return c.json({ results, ...(incomplete || merged.size > limit || subjects.size > limit * 2 ? { incomplete: true } : {}) });
  })

  /**
   * 0.108.0: how much of the directory is on PFP, by category (DIRECTORY_CATEGORIES) and status, counted as the lookup
   * labels each institution: on_pfp (its own approved profile), reachable_via_service (a service's active reach covers it,
   * in some state), listed (only facts others state). A listing its institution's own record took over counts once, as
   * the institution. The statuses are never added together. Built from the directory snapshot and kept for its lifetime.
   */
  .get("/directory/stats", async (c) => {
    const slow = await searchLimited(c);
    if (slow) return slow;
    const { dir } = await directory(c.env);
    if (statsCache?.builtAt === dir.builtAt) return c.json(statsCache.body);
    const lookup = publisherLookup(c.env), okPubs = new Map<string, boolean>();
    const okPub = async (pub: string) => { if (!okPubs.has(pub)) okPubs.set(pub, !!(await lookup(pub)).ok); return okPubs.get(pub)!; };
    const bySubject = new Map<string, DirRow[]>();
    for (const r of dir.rows) if (await okPub(r.p)) bySubject.set(r.s, [...(bySubject.get(r.s) ?? []), r]);
    // institutions' own rows, and which listings each may take over (the lookup's rule, holds)
    const verifiedOwner = ownerChecker(c.env, lookup), takes = new Map<string, Set<string>>();
    for (const [s, rows] of bySubject) if (rows.some((r) => r.own)) {
      const o = await verifiedOwner(s);
      if (o) for (const idf of new Set(rows.filter((r) => r.own).flatMap((r) => r.i))) if (holds(idf, o)) takes.set(idf, (takes.get(idf) ?? new Set()).add(s));
    }
    const reach = (await latestOfKind(c.env, ["service-reach"], okPub)).entries.flatMap((e) => { const r = ServiceReach.safeParse(e.published.record); return r.success && r.data.meta.status === "active" ? [r.data] : []; });
    const covered = (names: string[]) => reach.some((r) => (r.institutions ? names.some((a) => r.institutions!.includes(a)) : !names.some((a) => r.excludes?.includes(a))) && !names.includes(r.institutionId));
    type Count = { onPfp: number; reachableViaService: number; listed: number };
    const zero = (): Count => ({ onPfp: 0, reachableViaService: 0, listed: 0 });
    const categories = Object.fromEntries([...Object.keys(DIRECTORY_CATEGORIES), "other"].map((k) => [k, zero()])) as Record<DirectoryCategory, Count>;
    const total = zero(), absorbed = new Map<string, string[]>();
    // a listing whose identifiers exactly one verified institution holds is that institution's
    for (const [s, rows] of bySubject) {
      if (rows.some((r) => r.own)) continue;
      const owners = new Set(rows.flatMap((r) => r.i).flatMap((idf) => [...(takes.get(idf) ?? [])]));
      if (owners.size === 1) { const o = [...owners][0]; absorbed.set(o, [...(absorbed.get(o) ?? []), s]); bySubject.delete(s); }
    }
    for (const [s, rows] of bySubject) {
      const ownRow = rows.find((r) => r.own), kind = ownRow?.k ?? rows.find((r) => r.k)?.k;
      const names = [s, ...(absorbed.get(s) ?? [])];
      const own = ownRow ? await lookup(s) : undefined;
      const prof = own?.ok ? await latestRecord(c.env, "provider-profile", `${s}/profile`) : undefined;
      const status: keyof Count = prof ? "onPfp" : covered(names) ? "reachableViaService" : "listed";
      categories[directoryCategory(kind)][status]++;
      total[status]++;
    }
    const body = { builtAt: dir.builtAt, institutions: bySubject.size, total, categories,
      note: "onPfp: the institution publishes its own signed profile here. reachableViaService: a service says it can reach it, in at least one state. listed: only public records others published describe it. The three are never combined." };
    statsCache = { builtAt: dir.builtAt, body };
    return c.json(body);
  })

  /**
   * Checks a prequalification letter: signed by a key the lender's registered domain lists (or by its managed host,
   * where the lender lets the host sign letters), unaltered, and unexpired. For listing agents and sellers.
   */
  .post("/letters/verify", async (c) => {
    if (await limited(c.env, c.req.header("cf-connecting-ip"))) { c.header("retry-after", "60"); return c.json({ error: "too many requests from this address" }, 429); }
    const b = await bodyJson(c, 64 * 1024);
    if ("error" in b) return c.json({ error: b.error }, b.status);
    const providerId = (b.body as { providerId?: unknown })?.providerId;
    const reg = typeof providerId === "string" ? await currentRegistration(c.env, providerId) : undefined;
    // AI-H3: anyone can send any letter, so an unregistered id is named back only when it's short and shaped like an id
    const named = typeof providerId === "string" && providerId.length <= 100 && RecordId.safeParse(providerId).success ? providerId : "the letter's providerId";
    if (!reg) return c.json({ valid: false, issues: [`${named} isn't a registered lender`] }, 200);
    const ok = await approved(c.env, reg);
    if (!ok) return c.json({ valid: false, issues: [`${String(providerId)} isn't approved by this registry: who it is hasn't been checked`], lender: { providerId, domain: reg.domain, approval: approvalOf(undefined) } }, 200);
    const r = toRegistration(reg);
    const found = verifyLetter(b.body, r.keys, r.host, nowIso());
    const l = b.body as { lender?: { name?: string; nmlsId?: string }; level?: string; borrowers?: unknown; purchasePriceCents?: number; loanAmountCents?: number; expiresAt?: string };
    // the name and NMLS id are the ones the registry checked, not what the letter says about itself
    if (ok.nmlsId && l.lender?.nmlsId && l.lender.nmlsId !== ok.nmlsId) found.push(`the letter gives another NMLS id; the registry checked ${ok.nmlsId} for ${String(providerId)}`);
    // AI-H3: an issue can quote the letter (a field name it added), so each is capped; and an invalid letter's own words,
    // its stated name and NMLS id, aren't echoed: whoever sent it wrote them, and an agent could take them as the registry's
    const issues = found.slice(0, 10).map((i) => (i.length > 200 ? `${i.slice(0, 200)}…` : i)), valid = issues.length === 0;
    return c.json({ valid, issues, lender: { providerId, domain: reg.domain, name: ok.legalName, nmlsId: ok.nmlsId ?? null, approval: approvalOf(ok), ...(valid ? { statedName: l.lender?.name, statedNmlsId: l.lender?.nmlsId } : {}) },
      ...(valid ? { level: l.level, borrowers: l.borrowers, purchasePriceCents: l.purchasePriceCents, loanAmountCents: l.loanAmountCents, expiresAt: l.expiresAt } : {}) });
  })

  /**
   * Every revision of every record, one JSON entry per line: what a mirror copies, then checks against each publisher's
   * keys. Histories and records are read six at a time. A registry too big for one invocation's subrequests (see
   * READ_CONCURRENCY) is served in parts: a part that stops early sends `Link: <...?after=...>; rel="next"`, and the
   * mirror follows it until a part comes without one.
   */
  .get("/snapshot", async (c) => {
    const HISTORY = "published/history/", after = c.req.query("after");
    // 0.89.0: after is the only parameter, and it names a history; anything else would be a new cache key each time
    if (Object.keys(c.req.queries()).some((k) => k !== "after")) return c.json({ error: "the snapshot takes only after, the value a previous part's Link header gave" }, 400);
    if (after !== undefined && (!after.startsWith(HISTORY) || after === HISTORY)) return c.json({ error: "after is the value a previous part's Link header gave" }, 400);
    // The whole snapshot (the first part) is served from the edge cache for its five minutes, and an erasure purges it;
    // later parts aren't cached, so no copy of an erased record outlives the purge. It's limited like a search. 0.89.0:
    // cached under the bare URL, the one key the purge clears
    const cache = after === undefined ? (globalThis as { caches?: { default?: Cache } }).caches?.default : undefined;
    const cacheKey = new Request(`${new URL(c.req.url).origin}/v1/registry/snapshot`);
    const hit = await cache?.match(cacheKey);
    if (hit) return new Response(hit.body, hit);
    const slow = await searchLimited(c);
    if (slow) return slow;
    const lines: string[] = [];
    let reads = 0, startAfter = after, next: string | undefined;
    for (;;) {
      const listed = await c.env.DATA.list({ prefix: HISTORY, limit: 100, ...(startAfter ? { startAfter } : {}) });
      const histories = await mapLimit(listed.objects, READ_CONCURRENCY, async (o) => (await readJson<History>(c.env, o.key))?.value);
      reads += 1 + listed.objects.length;
      // 0.89.0: take histories while their revisions fit the budget, the first page too; a part always takes at least one
      // history, so it makes progress
      let take = 0, refsTaken = 0;
      while (take < histories.length) {
        const n = histories[take]?.entries.length ?? 0;
        if ((lines.length || take) && reads + refsTaken + n > READ_BUDGET) break;
        refsTaken += n; take++;
      }
      const refs = histories.slice(0, take).flatMap((h) => h?.entries ?? []);
      reads += refs.length;
      for (const e of await mapLimit(refs, READ_CONCURRENCY, (r) => entryOf(c.env, r))) if (e) lines.push(JSON.stringify(e));
      if (take < listed.objects.length) { next = take ? listed.objects[take - 1].key : startAfter; break; }
      if (!listed.truncated || !listed.objects.length) break;
      startAfter = listed.objects.at(-1)!.key;
    }
    const headers: Record<string, string> = { "content-type": "application/x-ndjson", "cache-control": cache ? "public, max-age=300" : "no-store" };
    if (next) headers.link = `<${new URL(`/v1/registry/snapshot?after=${encodeURIComponent(next)}`, c.req.url).toString()}>; rel="next"`;
    const res = new Response(lines.join("\n") + (lines.length ? "\n" : ""), { headers });
    await cache?.put(cacheKey, res.clone());
    return res;
  });
