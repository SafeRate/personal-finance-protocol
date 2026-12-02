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
 *
 * A publisher registers by naming its institution id and domain (and the subdomain serving its manifest, if any). The
 * registry fetches the manifest from there, which proves the domain, and keeps its keys and managed host. A namespace is
 * bound to the first domain that proves it, so no one else can publish under it. The manifest is fetched again at most
 * hourly when the publisher publishes, so rotated keys and ended grants take effect.
 *
 * Publishing needs no API key: the record's signature, by a key the publisher's own domain lists, is the credential.
 * It's rate-limited per client address. Reads are open.
 */
import { Hono } from "hono";
import { z } from "zod";
import { checkPublish, nextRevision, keysFromManifest, hostFromManifest, namespaceOf, recordIdOf, hostedRecordsUrl, hostedRecordList, erasureIssue, ERASABLE, type PublisherRegistration, type PullResult, type Erasure, type ErasureReason } from "../../../src/protocol/registry";
import { PUBLISHABLE, type RegistryEntryT, type PublishedRecordT } from "../../../src/protocol/registryRecords";
import { Manifest, OPERATIONS, defaultDiscoveryKinds } from "../../../src/protocol/protocol";
import { canonicalHash } from "../../../src/protocol/mandates";
import { Hostname, IsoDate, RecordId } from "../../../src/core/primitives";
import { verifyLetter } from "../../../src/protocol/prequal";
import { verifyVouch, underHostDomain } from "../../../src/protocol/vouch";
import { ProviderProfile } from "../../../src/protocol/providers";
import { parsePersonAddress, personActive, type PersonProfileT } from "../../../src/protocol/people";
import { FinancingProduct } from "../../../src/core/financingProduct";
import { DepositProduct } from "../../../src/core/depositProduct";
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
export type RegistryEnv = { DATA: R2Bucket; APP_ENV: string; PUBLISH_LIMITER?: RateLimit; SEARCH_LIMITER?: RateLimit; REGISTRY_ADMIN_TOKEN?: string; REGISTRY_APPROVERS?: string };

/** What this registry hosts: providers' own records. Guidelines, limit tables and question sets are the project's. */
export const HOSTED = ["financing-product", "deposit-product", "insurance-product", "provider-profile", "institution", "license", "public-record", "person-profile"] as const satisfies readonly (typeof PUBLISHABLE)[number][];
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
type Approval = { approvedAt: string; approvedBy: string; legalName: string; nmlsId?: string; method: string; checkedAt: string; note?: string };
type Registration = { publisherId: string; domain: string; manifestHost?: string; manifest: StoredManifest; fetchedAt: string; registeredAt: string; license: string; trust?: Trust; approval?: Approval };
const trustOf = (r: Registration): Trust => r.trust ?? { level: "domain_verified" };
/** What the public sees of an approval: when, how, and what was checked; never who approved. */
const approvalOf = (a?: Approval) => (a ? { status: "approved", approvedAt: a.approvedAt, legalName: a.legalName, ...(a.nmlsId ? { nmlsId: a.nmlsId } : {}), method: a.method, checkedAt: a.checkedAt } : { status: "awaiting_approval" });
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
  /** A publisher's hosted record list as last fetched (or why the fetch failed), so it's fetched at most once per PULL_COOLDOWN_MS. */
  pull: (pub: string) => `published/pulls/${enc(pub)}.json`,
  /** What an erased record left: its id, kind, publisher, when and why. Listed for mirrors at GET /erasures. */
  erasure: (id?: string) => `published/erasures/${id ? `${enc(id)}.json` : ""}`,
};
/** Stores only when nothing is at the key yet; R2 checks this atomically, so of two racing creates one gets null. */
const absent = () => new Headers({ "if-none-match": "*" });
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
async function readJson<T>(env: RegistryEnv, key: string): Promise<{ value: T; etag: string } | undefined> {
  const o = await env.DATA.get(key);
  return o ? { value: (await o.json()) as T, etag: o.etag } : undefined;
}
const put = (env: RegistryEnv, key: string, value: unknown, onlyIf?: R2Conditional | Headers) =>
  env.DATA.put(key, JSON.stringify(value), { httpMetadata: { contentType: "application/json" }, ...(onlyIf ? { onlyIf } : {}) });

type Latest = History["entries"][number] & { id: string; publisherId: string };
const latestOf = (o: { key: string; customMetadata?: Record<string, string> }, kind: string): Latest | undefined => {
  const m = o.customMetadata;
  return m?.hash ? { id: decodeURIComponent(o.key.slice(K.latest(kind).length)), publisherId: m.publisherId, revision: Number(m.revision), receivedAt: m.receivedAt, hash: m.hash } : undefined;
};

/**
 * The latest revision of every hosted record of the given kinds: lists each kind's index and reads only those
 * records, skipping publishers `keep` turns down before their records are read. One read per record listed.
 */
async function latestOfKind(env: RegistryEnv, kinds: readonly string[], keep: (publisherId: string) => boolean | Promise<boolean> = () => true): Promise<RegistryEntryT[]> {
  const out: RegistryEntryT[] = [];
  for (const kind of kinds) {
    let cursor: string | undefined;
    do {
      const listed = await env.DATA.list({ prefix: K.latest(kind), limit: 1000, include: ["customMetadata"], ...(cursor ? { cursor } : {}) });
      for (const o of listed.objects) {
        const l = latestOf(o, kind);
        if (!l || !(await keep(l.publisherId))) continue;
        const e = await entryOf(env, l);
        if (e) out.push(e);
      }
      cursor = listed.truncated ? listed.cursor : undefined;
    } while (cursor);
  }
  return out;
}

/**
 * The project's question sets, from the distribution beside the registry (index.json and its gzipped files), which
 * insurance products' questionnaires build on. None when the distribution can't be read: a product that builds on a
 * set is then screened on its own questions, and its screening's `questions.issues` names the set it couldn't find.
 */
async function projectQuestionSets(env: RegistryEnv): Promise<QuestionSetT[]> {
  try {
    const index = await (await env.DATA.get("index.json"))?.json() as { entries?: { kind: string; files: { full: { path: string } } }[] } | undefined;
    const sets = await Promise.all((index?.entries ?? []).filter((e) => e.kind === "question-set").map(async (e) => {
      const obj = await env.DATA.get(e.files.full.path);
      const raw = obj ? await new Response(obj.body.pipeThrough(new DecompressionStream("gzip"))).json() : undefined;
      const s = QuestionSet.safeParse(raw);
      return s.success ? s.data : undefined;
    }));
    return sets.filter((s): s is QuestionSetT => !!s);
  } catch { return []; }
}

/**
 * Points a record's index entry at a revision, unless it already names a later one: two publishes finishing out of
 * order can't move it back. Called after the history is written; publishing the same record again repairs an entry
 * a failed call left behind.
 */
async function markLatest(env: RegistryEnv, kind: string, publisherId: string, id: string, e: History["entries"][number]): Promise<void> {
  const key = K.latest(kind, id);
  for (let attempt = 0; attempt < 5; attempt++) {
    const head = await env.DATA.head(key);
    if (head && Number(head.customMetadata?.revision) >= e.revision) return;
    const ok = await env.DATA.put(key, "", { customMetadata: { publisherId, revision: String(e.revision), receivedAt: e.receivedAt, hash: e.hash }, onlyIf: head ? { etagMatches: head.etag } : absent() });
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
  if (!res.ok) return { error: `${url} returned HTTP ${res.status}` };
  const text = await res.text();
  if (text.length > MAX_MANIFEST) return { error: `${url} is over ${MAX_MANIFEST} bytes` };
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

const toRegistration = (r: Registration): PublisherRegistration => {
  const t = trustOf(r);
  if (t.level === "host_vouched")   // no keys of its own: the host signs its records, naming itself as host
    return { publisherId: r.publisherId, domain: r.domain, keys: {}, host: { domain: r.domain, kinds: ["financing-product", "deposit-product", "insurance-product", "provider-profile", "license"], keys: keysFromManifest(r.manifest.recordKeys ?? []) }, domainVerified: true };
  return { publisherId: r.publisherId, domain: r.domain, keys: keysFromManifest(r.manifest.recordKeys ?? []), host: hostFromManifest(r.manifest.host), domainVerified: true };
};

/** The registration, with its manifest fetched again if it's over an hour old. A fetch that fails keeps the copy for up to a day. */
async function currentRegistration(env: RegistryEnv, publisherId: string): Promise<Registration | undefined> {
  const r = (await readJson<Registration>(env, K.publisher(publisherId)))?.value;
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
    const fresh = { ...r, manifest: got.manifest, fetchedAt: nowIso() };
    await put(env, K.publisher(publisherId), fresh);
    return fresh;
  }
  return age < MANIFEST_STALE_MS ? r : undefined;
}

const RegisterBody = z.object({
  publisherId: RecordId,
  domain: Hostname,
  manifestHost: Hostname.optional(),
  /** The publisher agrees its records are published under this registry's licence, so anyone may mirror them. */
  acceptLicense: z.literal(LICENSE),
}).refine((b) => !b.manifestHost || b.manifestHost === b.domain || b.manifestHost.endsWith(`.${b.domain}`), { path: ["manifestHost"], message: "the manifest host is the domain or one of its subdomains" });

async function bodyJson(c: { req: { text: () => Promise<string> } }, max: number): Promise<{ body: unknown } | { error: string; status: 400 | 413 }> {
  const text = await c.req.text();
  if (new TextEncoder().encode(text).length > max) return { error: `the body is over ${max} bytes`, status: 413 };
  try { return { body: JSON.parse(text) }; } catch { return { error: "the body isn't JSON", status: 400 }; }
}

async function limited(env: RegistryEnv, ip: string | undefined, limiter = env.PUBLISH_LIMITER): Promise<boolean> {
  if (!limiter) return false;
  return !(await limiter.limit({ key: ip ?? "unknown" })).success;
}
type Ctx = { env: RegistryEnv; req: { header: (n: string) => string | undefined }; header: (n: string, v: string) => void; json: (b: unknown, s: 429) => Response };
/** The reads that scan a kind are limited per address, as writes are; undefined when the call may go ahead. */
async function searchLimited(c: Ctx): Promise<Response | undefined> {
  if (!(await limited(c.env, c.req.header("cf-connecting-ip"), c.env.SEARCH_LIMITER))) return undefined;
  c.header("retry-after", "60");
  return c.json({ error: "too many searches from this address; try again in a minute" }, 429);
}

async function entryOf(env: RegistryEnv, e: History["entries"][number]): Promise<RegistryEntryT | undefined> {
  const rec = (await readJson<PublishedRecordT>(env, K.record(e.hash)))?.value;
  return rec && { revision: e.revision, receivedAt: e.receivedAt, published: rec };
}

/**
 * Publishes one signed record, pushed or pulled: the publisher is registered and approved, the record passes every
 * check (checkPublish), and it becomes the next revision of its id, or nothing new if it's the same as the latest.
 */
async function ingest(env: RegistryEnv, body: unknown): Promise<{ json: Record<string, unknown>; status: 200 | 201 | 409 | 422 }> {
  const publisherId = (body as { publisherId?: unknown })?.publisherId;
  const reg = typeof publisherId === "string" ? await currentRegistration(env, publisherId) : undefined;
  if (reg && !(await approved(env, reg))) return { json: { error: "refused", issues: [`${String(publisherId)} is awaiting this registry's approval`] }, status: 422 };
  const at = nowIso();
  const checked = checkPublish(body, () => (reg ? toRegistration(reg) : undefined), at, HOSTED);
  if (!checked.ok) return { json: { error: "refused", issues: checked.issues }, status: 422 };
  const p = checked.published, id = recordIdOf(p.kind, p.record);
  // append to the history, retrying if another publish of the same id lands first
  for (let attempt = 0; attempt < 3; attempt++) {
    const cur = await readJson<History>(env, K.history(id));
    const erased = erasureIssue(cur?.value.erased, p);
    if (erased) return { json: { error: "refused", issues: [erased] }, status: 409 };
    const lastRef = cur?.value.entries.at(-1);
    const last = lastRef ? await entryOf(env, lastRef) : undefined;
    const next = nextRevision(last, (cur?.value.entries.length ?? 0) + (cur?.value.erased?.revisions ?? 0), p, at);
    if (!next.ok) return { json: { error: "refused", issues: next.issues }, status: 409 };
    if (!next.added) { if (lastRef) await markLatest(env, p.kind, p.publisherId, id, lastRef); return { json: { entry: next.entry, added: false }, status: 200 }; }
    const hash = canonicalHash(p);
    await put(env, K.record(hash), p);
    const updated: History = { id, kind: p.kind, publisherId: p.publisherId, ...(cur?.value.erased ? { erased: cur.value.erased } : {}), entries: [...(cur?.value.entries ?? []), { revision: next.entry.revision, receivedAt: at, hash }] };
    // the first revision is written only if no other publish created the history meanwhile, a later one only over
    // the history it read: the loser reads again and becomes the next revision rather than overwriting
    const ok = await put(env, K.history(id), updated, cur ? { etagMatches: cur.etag } : absent());
    if (!ok) continue;
    if (!cur) await env.DATA.put(K.byPublisher(p.publisherId, id), "");
    await markLatest(env, p.kind, p.publisherId, id, updated.entries.at(-1)!);
    return { json: { entry: next.entry, added: true }, status: 201 };
  }
  return { json: { error: "the record changed while publishing; try again" }, status: 409 };
}

/** The most a hosted record list may weigh. */
const MAX_HOSTED_LIST = 8 * 1024 * 1024, PULL_BATCH = 100, PULL_COOLDOWN_MS = 5 * 60_000;
/** Fetches a publisher's hosted record list: no redirects (it must be served where the manifest says), JSON, size-capped. */
async function fetchHosted(url: string): Promise<{ body: unknown } | { error: string }> {
  let res: Response;
  try { res = await fetch(url, { headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(10000) }); }
  catch (e) { return { error: `couldn't fetch ${url}: ${e instanceof Error ? e.message : String(e)}` }; }
  if (res.status >= 300 && res.status < 400) return { error: `${url} redirects; the records must be served where the manifest says` };
  if (!res.ok) return { error: `${url} returned HTTP ${res.status}` };
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_HOSTED_LIST) return { error: `${url} is over ${MAX_HOSTED_LIST} bytes` };
  const text = await res.text();
  if (text.length > MAX_HOSTED_LIST) return { error: `${url} is over ${MAX_HOSTED_LIST} bytes` };
  try { return { body: JSON.parse(text) }; } catch { return { error: `${url} isn't JSON` }; }
}

/**
 * A fetched record list with every record an erasure still refuses replaced by null, before it's stored: the stored
 * copy never holds an erased person's data, and positions stay the same so a pull can resume at `from`.
 */
async function withoutErased(env: RegistryEnv, body: unknown): Promise<unknown> {
  if (!Array.isArray(body)) return body;
  const erasures = new Map<string, Erasure>();
  let cursor: string | undefined;
  do {
    const listed = await env.DATA.list({ prefix: K.erasure(), limit: 1000, ...(cursor ? { cursor } : {}) });
    for (const o of listed.objects) { const e = (await readJson<Erasure>(env, o.key))?.value; if (e) erasures.set(e.id, e); }
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
  if (!erasures.size) return body;
  return body.map((r) => {
    const p = r as PublishedRecordT;
    const id = p && typeof p === "object" && typeof p.kind === "string" && p.record && typeof p.record === "object" ? recordIdOf(p.kind, p.record) : "";
    return id && erasureIssue(erasures.get(id), p) ? null : r;
  });
}

/**
 * Deletes what an erased record left behind: every revision's content, its index entries, the publisher's last pulled
 * list, and the snapshot in this location's edge cache. Safe to run again; a retry finishes a partial erase. The note at
 * published/erasures/ keeps the revisions' hashes, which aren't content, so a retry knows what to delete.
 */
async function finishErase(env: RegistryEnv, e: Erasure, hashes?: string[]): Promise<void> {
  const known = hashes ?? (await readJson<Erasure & { hashes?: string[] }>(env, K.erasure(e.id)))?.value.hashes ?? [];
  await Promise.all(known.map((h) => env.DATA.delete(K.record(h))));
  await env.DATA.delete(K.latest(e.kind, e.id));
  await env.DATA.delete(K.byPublisher(e.publisherId, e.id));
  await env.DATA.delete(K.pull(e.publisherId));   // the publisher's hosted list as last pulled may hold a copy
  const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  await cache?.delete(new Request("https://api.personalfinanceprotocol.org/v1/registry/snapshot"));
  await cache?.delete(new Request("https://api-staging.personalfinanceprotocol.org/v1/registry/snapshot"));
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

export const registry = new Hono<{ Bindings: RegistryEnv }>()
  /** What this registry is: what it hosts, that it lists every valid signed record, keeps history, and its licence. */
  .get("/", (c) => c.json({ hosts: HOSTED, listing: "every_valid_signed_record", history: "append_only", license: LICENSE,
    snapshots: new URL("/v1/registry/snapshot", c.req.url).toString(),
    endpoints: ["POST /v1/registry/publishers", "POST /v1/registry/publishers/vouched", "GET /v1/registry/publishers", "POST /v1/registry/records", "POST /v1/registry/publishers/:id/pull", "GET /v1/registry/records?publisherId=&kind=", "GET /v1/registry/records/:id?revision=",
      "GET /v1/registry/records/:id/history", "GET /v1/registry/publishers/:id", "GET /v1/registry/snapshot", "POST /v1/registry/letters/verify",
      "GET /v1/registry/providers?requestType=&vertical=&state=[&amountCents=&creditScore=&purpose=&feature=]", "POST /v1/registry/products/search", "GET /v1/registry/institutions/:id/facts", "GET /v1/registry/people?identifier=nmls:<digits>|npn:<digits>", "GET /v1/registry/erasures"] }))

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
    const prior = (await readJson<Registration>(c.env, K.publisher(publisherId)))?.value;
    // Moving a registered publisher's manifest to another subdomain replaces its keys, and a subdomain (a forgotten
    // CNAME, a host's customer subdomain) proves less than the registration it would replace. So the move needs the
    // domain itself: as the new host, or serving a manifest with the same record keys and managed host as the new one.
    // (Listing the current public keys proves nothing: anyone can copy a public key.)
    const priorHost = prior && trustOf(prior).level === "domain_verified" ? prior.manifestHost ?? prior.domain : undefined;
    if (priorHost && priorHost !== host && host !== domain) {
      const apex = await fetchManifest(domain);
      if ("error" in apex || manifestIssues(apex.manifest, publisherId, domain).length || signingSetOf(apex.manifest) !== signingSetOf(got.manifest))
        return c.json({ error: `${publisherId} is registered with its manifest at ${priorHost}. To move it to ${host}, serve a manifest with the same record keys and managed host at ${domain} itself` }, 409);
    }
    // an approval is for one domain: a registration from another replaces only one that's still awaiting approval
    if (prior?.approval && prior.domain !== domain) return c.json({ error: `${publisherId} is approved for ${prior.domain}` }, 409);
    const reg: Registration = { publisherId, domain, ...(manifestHost ? { manifestHost } : {}), manifest: got.manifest, fetchedAt: nowIso(), registeredAt: prior?.registeredAt ?? nowIso(), license: LICENSE,
      ...(prior?.approval && prior.domain === domain ? { approval: prior.approval } : {}) };
    await put(c.env, K.publisher(publisherId), reg);
    return c.json({ publisherId, domain, manifestHost: manifestHost ?? null, keys: (got.manifest.recordKeys ?? []).map((k) => k.kid),
      host: got.manifest.host ? { domain: got.manifest.host.domain, kinds: got.manifest.host.kinds } : null, approval: approvalOf(reg.approval), license: LICENSE }, prior ? 200 : 201);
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
      legalName: z.string().min(1).optional(), nmlsId: z.string().regex(/^\d{1,12}$/).optional(), method: z.string().min(1).optional(), checkedAt: IsoDate.optional(), note: z.string().max(500).optional() })
      .refine((x) => x.revoke || (x.legalName && x.method && x.checkedAt), { message: "an approval says who the publisher is (legalName), how it was checked (method), and when (checkedAt)" }).safeParse(b.body);
    if (!q.success) return c.json({ error: "invalid approval", details: q.error.issues }, 400);
    const approvers = (c.env.REGISTRY_APPROVERS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    if (!approvers.includes(q.data.approvedBy)) return c.json({ error: "that approver isn't one this registry lists" }, 403);
    const reg = (await readJson<Registration>(c.env, K.publisher(q.data.publisherId)))?.value;
    if (!reg || trustOf(reg).level !== "domain_verified") return c.json({ error: `${q.data.publisherId} has no domain-verified registration to approve` }, 404);
    if (reg.domain !== q.data.domain) return c.json({ error: `the registration on file is for ${reg.domain}, not ${q.data.domain}` }, 409);
    const ns = namespaceOf(reg.publisherId), bound = (await readJson<{ domain: string }>(c.env, K.namespace(ns)))?.value;
    if (q.data.revoke) {
      const { approval: _a, ...rest } = reg;
      await put(c.env, K.publisher(reg.publisherId), rest);
      return c.json({ publisherId: reg.publisherId, approval: approvalOf(undefined) });
    }
    if (bound && bound.domain !== reg.domain) return c.json({ error: `the namespace ${ns} belongs to ${bound.domain}` }, 409);
    const approval: Approval = { approvedAt: nowIso(), approvedBy: q.data.approvedBy, legalName: q.data.legalName!, ...(q.data.nmlsId ? { nmlsId: q.data.nmlsId } : {}), method: q.data.method!, checkedAt: q.data.checkedAt!, ...(q.data.note ? { note: q.data.note } : {}) };
    // bound only if no one bound it first: two approvals racing for one namespace can't both win
    if (!bound && !(await put(c.env, K.namespace(ns), { namespace: ns, domain: reg.domain, boundAt: approval.approvedAt }, absent()))) {
      const now = (await readJson<{ domain: string }>(c.env, K.namespace(ns)))?.value;
      if (now?.domain !== reg.domain) return c.json({ error: `the namespace ${ns} belongs to ${now?.domain}` }, 409);
    }
    await put(c.env, K.publisher(reg.publisherId), { ...reg, approval });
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
    const prior = (await readJson<Registration>(c.env, K.publisher(body.publisherId!)))?.value;
    if (prior && trustOf(prior).level === "domain_verified") return c.json({ error: "that publisher already proved a domain" }, 409);
    const reg: Registration = { publisherId: body.publisherId!, domain: host.domain, ...(mh ? { manifestHost: mh } : {}), manifest: host.manifest, fetchedAt: host.fetchedAt, registeredAt: prior?.registeredAt ?? nowIso(), license: LICENSE,
      trust: { level: "host_vouched", host: host.publisherId, method: body.method!, ...(body.nmlsId ? { nmlsId: body.nmlsId } : {}), checkedAt: body.checkedAt! } };
    await put(c.env, K.publisher(body.publisherId!), reg);
    return c.json({ publisherId: reg.publisherId, trust: reg.trust, manifestHost: reg.manifestHost ?? null, license: LICENSE }, prior ? 200 : 201);
  })

  /** Every registered publisher: its id, domain, manifest host, and when it registered. */
  .get("/publishers", async (c) => {
    const cursor = c.req.query("cursor");
    const listed = await c.env.DATA.list({ prefix: "published/publishers/", limit: 100, ...(cursor ? { cursor } : {}) });
    const out = [];
    for (const o of listed.objects) {
      const r = (await readJson<Registration>(c.env, o.key))?.value;
      if (r) out.push({ publisherId: r.publisherId, domain: r.domain, manifestHost: r.manifestHost ?? null, registeredAt: r.registeredAt, trust: trustOf(r), approval: approvalOf(await approved(c.env, r)) });
    }
    return c.json({ publishers: out, cursor: listed.truncated ? listed.cursor : null });
  })

  .get("/publishers/:id", async (c) => {
    const r = (await readJson<Registration>(c.env, K.publisher(c.req.param("id"))))?.value;
    if (!r) return c.json({ error: "not registered" }, 404);
    const t = trustOf(r);
    return c.json({ publisherId: r.publisherId, domain: r.domain, manifestHost: r.manifestHost ?? null, registeredAt: r.registeredAt, manifestFetchedAt: r.fetchedAt,
      trust: t, approval: approvalOf(await approved(c.env, r)), recordKeys: t.level === "host_vouched" ? [] : r.manifest.recordKeys ?? [], host: t.level === "host_vouched" ? { domain: r.domain, signsFor: "everything" } : r.manifest.host ?? null, license: r.license });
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
      pulled = { url: where.url, fetchedAt: nowIso(), ...("error" in got ? { error: got.error } : { body: await withoutErased(c.env, got.body) }) };
      await put(c.env, K.pull(publisherId), pulled);
    }
    if (pulled.error) {
      c.header("retry-after", String(Math.max(1, Math.ceil((Date.parse(pulled.fetchedAt) + PULL_COOLDOWN_MS - Date.now()) / 1000))));
      return c.json({ error: pulled.error, fetchedAt: pulled.fetchedAt }, 422);
    }
    const list = hostedRecordList(pulled.body);
    if (!list.ok) return c.json({ error: list.issues[0] }, 422);
    // At most PULL_BATCH records per call, from the offset `from`, so one call stays within a Worker's subrequests; `next` says where to resume.
    const from = Math.max(0, Number(c.req.query("from") ?? 0) | 0), batch = list.records.slice(from, from + PULL_BATCH);
    const out: PullResult = { added: [], unchanged: [], refused: [] };
    for (const [i, rec] of batch.entries()) {
      const index = from + i;
      const pub = (rec as { publisherId?: unknown })?.publisherId;
      if (pub !== publisherId) { out.refused.push({ index, issues: [`the record is ${String(pub)}'s, not ${publisherId}'s`] }); continue; }
      if (new TextEncoder().encode(JSON.stringify(rec)).length > MAX_RECORD) { out.refused.push({ index, issues: [`the record is over ${MAX_RECORD} bytes`] }); continue; }
      const r = await ingest(c.env, rec);
      const id = (r.json.entry as RegistryEntryT | undefined) ? recordIdOf((r.json.entry as RegistryEntryT).published.kind, (r.json.entry as RegistryEntryT).published.record) : undefined;
      if (r.status === 201) out.added.push(id!);
      else if (r.status === 200) out.unchanged.push(id!);
      else out.refused.push({ index, issues: (r.json.issues as string[] | undefined) ?? [String(r.json.error)] });
    }
    const next = from + PULL_BATCH < list.records.length ? from + PULL_BATCH : null;
    return c.json({ publisherId, source: where.url, fetchedAt: pulled.fetchedAt, total: list.records.length, ...out, next });
  })

  .get("/records", async (c) => {
    const q = z.object({ publisherId: RecordId.optional(), kind: z.enum(HOSTED).optional(), cursor: z.string().optional() }).safeParse(c.req.query());
    if (!q.success) return c.json({ error: "invalid query", details: q.error.issues }, 400);
    const slow = await searchLimited(c);
    if (slow) return slow;
    if (q.data.kind && !q.data.publisherId) {   // one kind: its index names each latest revision, no history read
      const listed = await c.env.DATA.list({ prefix: K.latest(q.data.kind), limit: 100, include: ["customMetadata"], ...(q.data.cursor ? { cursor: q.data.cursor } : {}) });
      const out = (await Promise.all(listed.objects.map((o) => { const l = latestOf(o, q.data.kind!); return l ? entryOf(c.env, l) : undefined; }))).filter(Boolean);
      return c.json({ records: out, cursor: listed.truncated ? listed.cursor : null });
    }
    const prefix = q.data.publisherId ? K.byPublisher(q.data.publisherId) : "published/history/";
    const listed = await c.env.DATA.list({ prefix, limit: 100, ...(q.data.cursor ? { cursor: q.data.cursor } : {}) });
    const ids = listed.objects.map((o) => decodeURIComponent(o.key.slice(prefix.length).replace(/\.json$/, "")));
    const out: RegistryEntryT[] = [];
    for (const id of ids) {
      const h = (await readJson<History>(c.env, K.history(id)))?.value;
      if (!h || !h.entries.length || (q.data.kind && h.kind !== q.data.kind)) continue;
      const e = await entryOf(c.env, h.entries.at(-1)!);
      if (e) out.push(e);
    }
    return c.json({ records: out, cursor: listed.truncated ? listed.cursor : null });
  })

  /**
   * The registry operator erases every revision of a record about one person (a person profile), when the person or
   * their employer asks, or the law requires it. Needs the admin token and a listed approver, as approvals do. What's
   * left is a note that the record was erased, listed at GET /erasures so mirrors can erase their copies; a registry
   * can't make them. A copy someone kept can't be published again; a record published after the erasure can.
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
      await finishErase(c.env, cur.value.erased);
      return c.json({ erased: cur.value.erased, finished: true });
    }
    if (!cur || !cur.value.entries.length) return c.json({ error: `${id} isn't held` }, 404);
    if (!(ERASABLE as readonly string[]).includes(cur.value.kind)) return c.json({ error: `${cur.value.kind} records aren't erased; they're about institutions, not people` }, 422);
    const h = cur.value;
    const erased: Erasure = { id, kind: h.kind, publisherId: h.publisherId, erasedAt: nowIso(), reason: q.data.reason as ErasureReason, revisions: h.entries.length + (h.erased?.revisions ?? 0) };
    // the note first, then the content: if a step fails, calling again finishes the job
    if (!(await put(c.env, K.history(id), { id, kind: h.kind, publisherId: h.publisherId, entries: [], erased } satisfies History, { etagMatches: cur.etag })))
      return c.json({ error: "the record changed while erasing; try again" }, 409);
    await put(c.env, K.erasure(id), { ...erased, hashes: h.entries.map((e) => e.hash) });
    await finishErase(c.env, erased, h.entries.map((e) => e.hash));
    return c.json({ erased });
  })

  /** What has been erased: ids, kinds, publishers, when and why, and no content. Mirrors erase their copies of these. */
  .get("/erasures", async (c) => {
    const cursor = c.req.query("cursor");
    const listed = await c.env.DATA.list({ prefix: K.erasure(), limit: 1000, ...(cursor ? { cursor } : {}) });
    const out = (await Promise.all(listed.objects.map(async (o) => { const v = (await readJson<Erasure & { hashes?: string[] }>(c.env, o.key))?.value; if (!v) return undefined; const { hashes: _h, ...note } = v; return note; }))).filter(Boolean);
    return c.json({ erasures: out, cursor: listed.truncated ? listed.cursor : null });
  })

  .get("/records/:id/history", async (c) => {
    const h = (await readJson<History>(c.env, K.history(c.req.param("id"))))?.value;
    if (!h) return c.json({ error: "not found" }, 404);
    if (!h.entries.length && h.erased) return c.json({ error: "erased", erased: h.erased }, 410);
    return c.json({ id: h.id, ...(h.erased ? { erased: h.erased } : {}), revisions: (await Promise.all(h.entries.map((e) => entryOf(c.env, e)))).filter(Boolean) });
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
      amountCents: z.coerce.number().int().optional(), creditScore: z.coerce.number().int().optional(), purpose: z.string().optional(),
      feature: z.enum(["letters", "native_signatures", "shared_documents", "participants"]).optional() }).safeParse(c.req.query());
    if (!q.success) return c.json({ error: "invalid query", details: q.error.issues }, 400);
    const slow = await searchLimited(c);
    if (slow) return slow;
    const f = q.data, out = [];
    for (const e of await latestOfKind(c.env, ["provider-profile"])) {
      const p = ProviderProfile.safeParse(e.published.record);
      if (!p.success) continue;
      const accepts = p.data.accepts.filter((a) => a.requestType === f.requestType && a.verticals.includes(f.vertical) && a.states.includes(f.state)
        && (!f.purpose || !a.purposes || a.purposes.includes(f.purpose))
        && (f.amountCents == null || ((a.loanAmountCents?.min ?? 0) <= f.amountCents && f.amountCents <= (a.loanAmountCents?.max ?? Infinity)))
        && (f.creditScore == null || a.minCreditScore == null || f.creditScore >= a.minCreditScore));
      const feat = p.data.features;
      const hasFeature = !f.feature || (f.feature === "letters" ? feat.letters : f.feature === "native_signatures" ? feat.signatures.native : f.feature === "shared_documents" ? feat.sharedDocuments : feat.participants);
      const reg = accepts.length && hasFeature ? (await readJson<Registration>(c.env, K.publisher(e.published.publisherId)))?.value : undefined;
      // with no registration on file, or no approval, there's nothing to say who the publisher is, so it isn't listed
      const ok = reg ? await approved(c.env, reg) : undefined;
      if (reg && ok) out.push({ institutionId: p.data.institutionId, trust: trustOf(reg), approval: approvalOf(ok), accepts, responseChannels: p.data.responseChannels, commitments: p.data.commitments, features: feat, languages: p.data.languages });
    }
    return c.json({ providers: out });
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
    const { scenario, limit } = q.data, kinds = q.data.kinds ?? defaultDiscoveryKinds(scenario.family);
    const sets = kinds.includes("insurance-product") ? await projectQuestionSets(c.env) : [];
    const rank = { eligible: 0, needs_info: 1, ineligible: 2 } as Record<string, number>;
    const results = [];
    const approvals = new Map<string, boolean>();
    const isApproved = async (pub: string) => { if (!approvals.has(pub)) approvals.set(pub, !!(await approved(c.env, (await readJson<Registration>(c.env, K.publisher(pub)))?.value))); return approvals.get(pub)!; };
    for (const e of await latestOfKind(c.env, kinds, isApproved)) {   // only publishers this registry approved
      const rec = e.published.record;
      const fp = e.published.kind === "financing-product" ? FinancingProduct.safeParse(rec) : undefined, dp = e.published.kind === "deposit-product" ? DepositProduct.safeParse(rec) : undefined;
      const ip = e.published.kind === "insurance-product" ? InsuranceProduct.safeParse(rec) : undefined;
      const ev = fp?.success ? screenFinancingProduct(fp.data, { scenario }) : dp?.success ? screenDepositProduct(dp.data, { scenario })
        : ip?.success ? screenInsuranceProduct(ip.data, { scenario }, sets) : undefined;
      if (ev) results.push({ productId: recordIdOf(e.published.kind, rec), institutionId: String(rec.institutionId), kind: e.published.kind, decision: ev.decision, messages: ev.messages, revision: e.revision });
    }
    results.sort((a, b) => (rank[a.decision] ?? 3) - (rank[b.decision] ?? 3));
    return c.json({ results: results.slice(0, limit), searched: results.length });
  })

  /**
   * What's known about an institution: whether it publishes its own records here (which take precedence), and facts
   * publishers state about it from public sources, each labelled as not the institution's own, with its citation.
   */
  /**
   * The people an identifier names: every profile carrying it (nmls:<digits> or npn:<digits>, never a bare number),
   * from every employer that publishes one, each with its employer's approval, whether it's current, and the person's
   * licences that employer published. Only approved employers' profiles are listed.
   */
  .get("/people", async (c) => {
    const id = parsePersonAddress(c.req.query("identifier") ?? "");
    if (!id) return c.json({ error: "identifier is nmls:<digits> or npn:<digits>; a bare number is ambiguous, since the two numbering systems overlap" }, 400);
    const slowed = await searchLimited(c);
    if (slowed) return slowed;
    const approvals = new Map<string, Awaited<ReturnType<typeof approved>>>();
    const approvalFor = async (pub: string) => { if (!approvals.has(pub)) approvals.set(pub, await approved(c.env, (await readJson<Registration>(c.env, K.publisher(pub)))?.value)); return approvals.get(pub); };
    const profiles = (await latestOfKind(c.env, ["person-profile"], async (pub) => !!(await approvalFor(pub))))
      .filter((e) => (e.published.record as PersonProfileT).identifiers?.some((i) => i.scheme === id.scheme && i.value === id.value));
    const licences = profiles.length ? await latestOfKind(c.env, ["license"], (pub) => profiles.some((e) => e.published.publisherId === pub)) : [];
    const today = nowIso().slice(0, 10);
    return c.json({ identifier: `${id.scheme}:${id.value}`, people: await Promise.all(profiles.map(async (e) => {
      const r = e.published.record as PersonProfileT;
      return { profile: e.published, revision: e.revision, employer: { institutionId: r.institutionId, approval: approvalOf(await approvalFor(e.published.publisherId)) }, current: personActive(r, today),
        licences: licences.filter((l) => l.published.publisherId === e.published.publisherId && (l.published.record.holder as { personId?: string } | undefined)?.personId === r.id).map((l) => l.published.record) };
    })) });
  })

  .get("/institutions/:id/facts", async (c) => {
    const slow = await searchLimited(c);
    if (slow) return slow;
    const id = c.req.param("id");
    const reg = (await readJson<Registration>(c.env, K.publisher(id)))?.value;
    const stated = (await latestOfKind(c.env, ["public-record"])).filter((e) => (e.published.record as { subjectInstitutionId?: string }).subjectInstitutionId === id);
    return c.json({ institutionId: id, own: reg ? { registered: true, trust: trustOf(reg), note: "the institution publishes its own records here; they take precedence over facts others state" } : { registered: false },
      statedByOthers: stated.map((e) => ({ statedBy: e.published.publisherId, label: "not the institution's own", revision: e.revision, receivedAt: e.receivedAt, ...(e.published.record as object) })) });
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
    if (!reg) return c.json({ valid: false, issues: [`${String(providerId)} isn't a registered lender`] }, 200);
    const ok = await approved(c.env, reg);
    if (!ok) return c.json({ valid: false, issues: [`${String(providerId)} isn't approved by this registry: who it is hasn't been checked`], lender: { providerId, domain: reg.domain, approval: approvalOf(undefined) } }, 200);
    const r = toRegistration(reg);
    const issues = verifyLetter(b.body, r.keys, r.host, nowIso());
    const l = b.body as { lender?: { name?: string; nmlsId?: string }; level?: string; borrowers?: unknown; purchasePriceCents?: number; loanAmountCents?: number; expiresAt?: string };
    // the name and NMLS id are the ones the registry checked, not what the letter says about itself
    if (ok.nmlsId && l.lender?.nmlsId && l.lender.nmlsId !== ok.nmlsId) issues.push(`the letter gives NMLS ${l.lender.nmlsId}; the registry checked ${ok.nmlsId} for ${String(providerId)}`);
    return c.json({ valid: issues.length === 0, issues, lender: { providerId, domain: reg.domain, name: ok.legalName, nmlsId: ok.nmlsId ?? null, approval: approvalOf(ok), statedName: l.lender?.name, statedNmlsId: l.lender?.nmlsId },
      ...(issues.length ? {} : { level: l.level, borrowers: l.borrowers, purchasePriceCents: l.purchasePriceCents, loanAmountCents: l.loanAmountCents, expiresAt: l.expiresAt }) });
  })

  /** Every revision of every record, one JSON entry per line: what a mirror copies, then checks against each publisher's keys. */
  .get("/snapshot", async (c) => {
    // It reads every revision, so it's served from the edge cache for its five minutes, and limited like a search.
    const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
    const hit = await cache?.match(c.req.raw);
    if (hit) return new Response(hit.body, hit);
    const slow = await searchLimited(c);
    if (slow) return slow;
    const lines: string[] = [];
    let cursor: string | undefined;
    do {
      const listed = await c.env.DATA.list({ prefix: "published/history/", limit: 1000, ...(cursor ? { cursor } : {}) });
      for (const o of listed.objects) {
        const h = (await readJson<History>(c.env, o.key))?.value;
        for (const e of h?.entries ?? []) { const entry = await entryOf(c.env, e); if (entry) lines.push(JSON.stringify(entry)); }
      }
      cursor = listed.truncated ? listed.cursor : undefined;
    } while (cursor);
    const res = new Response(lines.join("\n") + (lines.length ? "\n" : ""), { headers: { "content-type": "application/x-ndjson", "cache-control": "public, max-age=300" } });
    await cache?.put(c.req.raw, res.clone());
    return res;
  });
