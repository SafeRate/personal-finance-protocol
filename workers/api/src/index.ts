/**
 * The Personal Finance Protocol's data and lookup API, on Cloudflare Workers (Hono).
 *
 * data.* serves the published distribution from a private R2 bucket: index.json (signed) and keys.json briefly cached,
 * and every other file, whose path carries a hash of its content, cached for good. Files ending .gz are gzipped JSON or
 * CSV, served as application/gzip for the client to decompress. Range requests are parsed: one
 * satisfiable byte range gets a 206; anything else gets a 416 (a raw Range header passed to R2 can return the whole
 * object instead).
 *
 * api.* answers lookups with the protocol's own lookup code, from the same files: the index says which tables are in
 * force, and each lookup fetches only the state it needs. Guidelines: list, fetch, the limits in one cell of a
 * guideline's matrix, and a product compared with a guideline, term by term and cell by cell.
 */
import { Hono } from "hono";
import { readCapped } from "../../../src/protocol/capped";
import { clientKey } from "../../../src/protocol/clientKey";
import { cors } from "hono/cors";
import { z } from "zod";
import { lookupLimit, TABLE_LIMITS } from "../../../src/engine/limits";
import { CAPABILITY_VERSION } from "../../../src/protocol/protocol";
import { openApiDocument } from "../../../src/protocol/openapi";
/** The OpenAPI document per origin, made once per isolate: it changes only with a deploy. */
const openApiCache = new Map<string, ReturnType<typeof openApiDocument>>();
import type { LimitTableT } from "../../../src/core/limits";
import { resolveQuestionnaire, type QuestionSetT } from "../../../src/extensions/questionSets";
import { Guideline, type GuidelineT } from "../../../src/core/guideline";
import { FinancingProduct } from "../../../src/core/financingProduct";
import { FIELDS, type FieldDef } from "../../../src/core/fields";
import { ComparisonTooLarge, compareRules, compareToGuideline } from "../../../src/engine/guidelines";
import { evaluateRules } from "../../../src/engine/evaluate";
import { registry, deliveryKeyOf } from "./registry";
import { mcpApp } from "./mcp";
import { ucpDocuments, ucpProfile, UCP_VERSION } from "../../../src/protocol/ucp";
import { a2aAgentCard } from "../../../src/protocol/a2a";
import { SCHEMA_VERSION } from "../../../src/core/primitives";
import { checkIntegration, checkedDomain } from "../../../src/check/integration";
import { getDomain } from "tldts";
import { MEDIA, MEDIA_NAME, kindOf, mediaKey } from "./media";

/** COMPARE_LIMITER: Workers rate limiting for POST compare, per client IP (namespace 8101 production, 8102 staging). */
/** CHECK_LIMITER: integration checks, per client IP (namespace 8109 production, 8110 staging). */
type Env = { DATA: R2Bucket; APP_ENV: string; COMPARE_LIMITER?: RateLimit; PUBLISH_LIMITER?: RateLimit; SEARCH_LIMITER?: RateLimit; MCP_LIMITER?: RateLimit; CHECK_LIMITER?: RateLimit;
  REGISTRY_ADMIN_TOKEN?: string; REGISTRY_APPROVERS?: string;   // publisher approvals (registry.ts); secrets from Doppler
  REGISTRY_DELIVERY_KEY?: string;   // signs key-change alerts (registry.ts); a secret from Doppler
  // The website: the app (apps/site, the pfp-site Worker), reached over the SITE service binding, or the old build's
  // static files (out/site, built by scripts/build-site.ts) as ASSETS. SITE_SOURCE "files" serves the old build even
  // with the app bound, to go back without a redeploy of the app. Until launch it's behind SITE_PASSWORD (any user
  // name); SITE_PUBLIC "true" opens it. With neither, the bare domain serves only its JSON, as before the site existed.
  ASSETS?: Fetcher; SITE?: Fetcher; SITE_SOURCE?: string; SITE_PASSWORD?: string; SITE_PUBLIC?: string };
type FileRef = { path: string; sha256: string; bytes: number };
type Entry = { kind: string; id: string; publisher?: string; limit?: string; keyedBy?: LimitTableT["keyedBy"]; effectiveFrom?: string; effectiveTo?: string;
  checkedAt?: string; version?: string; nationalCents?: number; source?: unknown; files: { full: FileRef; csv?: FileRef; shards?: Record<string, FileRef> } };
type Index = { publishedAt: string; entries: Entry[] };

const SECURITY = { "strict-transport-security": "max-age=63072000; includeSubDomains; preload", "x-content-type-options": "nosniff" };
const today = () => new Date().toISOString().slice(0, 10);

// ---- reading the distribution, with a short in-memory cache per isolate
let indexCache: { at: number; index: Index } | undefined;
const shardCache = new Map<string, unknown>();
async function gunzipJson<T>(obj: R2ObjectBody): Promise<T> {
  return (await new Response(obj.body.pipeThrough(new DecompressionStream("gzip"))).json()) as T;
}
async function loadIndex(env: Env): Promise<Index> {
  if (indexCache && Date.now() - indexCache.at < 60_000) return indexCache.index;
  const obj = await env.DATA.get("index.json");
  if (!obj) throw new Error("the distribution has no index");
  indexCache = { at: Date.now(), index: (await obj.json()) as Index };
  return indexCache.index;
}
async function loadFile<T>(env: Env, path: string): Promise<T | undefined> {
  if (shardCache.has(path)) return shardCache.get(path) as T;
  const obj = await env.DATA.get(path);
  if (!obj) return undefined;
  const v = await gunzipJson<T>(obj);
  if (shardCache.size > 200) shardCache.delete(shardCache.keys().next().value!);
  shardCache.set(path, v);
  return v;
}

/** The tables for a limit in force on a date, each with only the state the key falls in. */
async function tablesFor(env: Env, limit: string, date: string, key: string | undefined, f: { publisher?: string; keyedBy?: string } = {}): Promise<{ tables: LimitTableT[]; entries: Entry[] }> {
  const index = await loadIndex(env);
  const entries = index.entries.filter((e) => e.kind === "limit-table" && e.limit === limit && (!f.publisher || e.publisher === f.publisher)
    && (!f.keyedBy || e.keyedBy === f.keyedBy) && e.effectiveFrom! <= date && (!e.effectiveTo || date <= e.effectiveTo));
  const tables: LimitTableT[] = [];
  for (const e of entries) {
    const shard = key && e.files.shards?.[key.slice(0, 2)];
    const amounts = shard ? (await loadFile<{ amountsCents: Record<string, number> }>(env, shard.path))?.amountsCents : undefined;
    tables.push({ id: e.id, schemaVersion: "", limit: e.limit as LimitTableT["limit"], keyedBy: e.keyedBy ?? "county_units", publisher: e.publisher ?? "",
      effectiveFrom: e.effectiveFrom!, ...(e.effectiveTo ? { effectiveTo: e.effectiveTo } : {}), source: e.source as LimitTableT["source"], checkedAt: e.checkedAt ?? "",
      ...(e.nationalCents != null ? { nationalCents: e.nationalCents } : { amountsCents: amounts ?? {} }) });
  }
  return { tables, entries };
}
const sourceOf = (entries: Entry[], tableId: string) => { const e = entries.find((x) => x.id === tableId); return e && { tableId, publisher: e.publisher, source: e.source, checkedAt: e.checkedAt }; };

/** Security headers on every response, errors and robots.txt included. */
const secure = async (c: { res: Response }, next: () => Promise<void>) => { await next(); for (const [k, v] of Object.entries({ ...SECURITY, "access-control-allow-origin": "*" })) c.res.headers.set(k, v); };
/**
 * Browsers may call the API from any page: a preflight (OPTIONS) is answered for the methods and headers callers send,
 * signed requests' headers included. No cookies are used, so no credentials are allowed. Authorization isn't among the
 * headers: the one route that takes it, publisher approval, is for the operator's command line, not a web page.
 */
const corsFor = (methods: string[], headers: string[]) => cors({ origin: "*", allowMethods: [...methods, "OPTIONS"], allowHeaders: headers,
  exposeHeaders: ["retry-after", "etag", "content-range", "accept-ranges", "content-length"], maxAge: 86400 });
const API_HEADERS = ["content-type", "accept", "signature", "signature-input", "content-digest", "mcp-protocol-version", "mcp-session-id", "mcp-method", "mcp-name"];   // MCP 2026-07-28 adds Mcp-Method and Mcp-Name

/**
 * One object of the bucket, as a GET or HEAD asks for it: whole, or the one byte range a Range header names. Undefined
 * when the bucket has no such object. `headers` are the response's own; the object's ETag and Accept-Ranges are added.
 */
async function fromBucket(bucket: R2Bucket, key: string, method: string, rangeHeader: string | undefined, own: Record<string, string>): Promise<Response | undefined> {
  const head = await bucket.head(key);
  if (!head) return undefined;
  const headers = { ...own, etag: head.httpEtag, "accept-ranges": "bytes" };
  let range: { offset: number; length: number } | undefined;
  if (rangeHeader) {
    const m = rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
    const start = m?.[1] ? Number(m[1]) : undefined, end = m?.[2] ? Number(m[2]) : undefined;
    const ok = m && (start !== undefined || end !== undefined) && (start === undefined || start < head.size) && (start === undefined || end === undefined || end >= start) && (start !== undefined || (end! > 0 && head.size > 0));   // 0.90.2: a suffix range of an empty object is unsatisfiable (RFC 9110 14.1.2)
    if (!ok) return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${head.size}` } });
    range = start === undefined ? { offset: Math.max(0, head.size - end!), length: Math.min(end!, head.size) }
      : { offset: start, length: Math.min(end ?? head.size - 1, head.size - 1) - start + 1 };
  }
  if (method === "HEAD") return new Response(null, { status: 200, headers: { ...headers, "content-length": String(head.size) } });
  const obj = await bucket.get(key, range ? { range } : undefined);
  if (!obj) return undefined;
  if (range) return new Response(obj.body, { status: 206, headers: { ...headers, "content-range": `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}`, "content-length": String(range.length) } });
  return new Response(obj.body, { status: 200, headers: { ...headers, "content-length": String(head.size) } });
}

// ---- data.*: the files
const data = new Hono<{ Bindings: Env }>();
data.use("*", secure);
data.use("*", corsFor(["GET", "HEAD"], ["range", "if-none-match", "if-match", "if-modified-since"]));
data.get("/robots.txt", (c) => c.text("User-agent: *\nAllow: /\n"));
data.on(["GET", "HEAD"], "/*", async (c) => {
  let key: string;
  try { key = decodeURIComponent(new URL(c.req.url).pathname.slice(1)) || "index.json"; } catch { return c.json({ error: "not found" }, 404); }
  if (!/^(index\.json|keys\.json|registry\/[a-z0-9./-]+)$/.test(key)) return c.json({ error: "not found" }, 404);
  const headers: Record<string, string> = { ...SECURITY, "access-control-allow-origin": "*",
    "cache-control": key === "index.json" || key === "keys.json" ? "public, max-age=300" : "public, max-age=31536000, immutable",
    // A .gz file is served as the file it is (application/gzip, no Content-Encoding), so a client gets exactly the bytes
    // whose sha256 the index lists, and a byte range is a range of that file. With Content-Encoding: gzip, the Workers
    // runtime would compress the body again.
    "content-type": key.endsWith(".gz") ? "application/gzip" : "application/json" };
  return (await fromBucket(c.env.DATA, key, c.req.method, c.req.header("range"), headers)) ?? c.json({ error: "not found" }, 404);
});

// ---- api.*: lookups
const ZDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const ZCounty = z.string().regex(/^\d{5}$/);
const ZQueryLimits = z.object({ limit: z.enum(TABLE_LIMITS), county: ZCounty.optional(), units: z.coerce.number().int().min(1).max(4).optional(), date: ZDate });
// amountCents, as the API's other money fields are named; amount, its first name, is still accepted
const ZQueryClass = z.object({ amountCents: z.coerce.number().int().positive().optional(), amount: z.coerce.number().int().positive().optional(), county: ZCounty, units: z.coerce.number().int().min(1).max(4).default(1), date: ZDate })
  .refine((q) => (q.amountCents ?? q.amount) !== undefined, { message: "give amountCents, the loan amount in cents", path: ["amountCents"] })
  .refine((q) => q.amountCents === undefined || q.amount === undefined || q.amountCents === q.amount, { message: "amountCents and amount disagree; give amountCents only", path: ["amount"] });
const ZSubdivision = z.string().regex(/^\d{5}$/, "a five-digit county subdivision FIPS");
const ZQueryAmi = z.object({ tract: z.string().regex(/^\d{11}$/).optional(), county: ZCounty.optional(), subdivision: ZSubdivision.optional(), publisher: z.string().min(1), date: ZDate })
  .refine((q) => !!q.tract !== !!q.county, { message: "give a tract or a county, not both" })
  .refine((q) => !q.subdivision || !!q.county, { message: "a subdivision goes with its county" });
const LEVELS = { low: "income_limit_low", very_low: "income_limit_very_low", extremely_low: "income_limit_extremely_low" } as const;
const ZQueryIncomeLimit = z.object({ county: ZCounty, subdivision: ZSubdivision.optional(), householdSize: z.coerce.number().int().min(1).max(8),
  level: z.enum(["low", "very_low", "extremely_low"]).optional(), publisher: z.string().min(1).default("HUD"), date: ZDate });
const ZQueryResolve = z.object({ set: z.string().min(1), state: z.string().length(2) });
/** A cell of a guideline's matrix: any dictionary fields its rules test, as query parameters, typed by the dictionary. */
function cellFrom(query: Record<string, string>): { cell: Record<string, unknown> } | { error: string } {
  const cell: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(query)) {
    const def = Object.hasOwn(FIELDS, k) ? (FIELDS as Record<string, FieldDef>)[k] : undefined;   // 0.90.0: own fields only, not "constructor"
    if (!def) return { error: `${k} isn't a field in the dictionary` };
    if (def.values && !def.values.includes(v)) return { error: `${k} is one of ${def.values.join(", ")}` };
    if (def.type === "boolean") { if (v !== "true" && v !== "false") return { error: `${k} is true or false` }; cell[k] = v === "true"; }
    else if (["integer", "number", "pct", "cents", "ratio"].includes(def.type)) { const n = Number(v); if (!Number.isFinite(n)) return { error: `${k} is a number` }; cell[k] = n; }
    else cell[k] = v;
  }
  return { cell };
}
async function loadGuidelines(env: Env): Promise<GuidelineT[]> {
  const index = await loadIndex(env);
  return (await Promise.all(index.entries.filter((e) => e.kind === "guideline").map((e) => loadFile<GuidelineT>(env, e.files.full.path)))).filter(Boolean) as GuidelineT[];
}
const MAX_BODY = 256 * 1024;

const api = new Hono<{ Bindings: Env }>()
  .use("*", secure)
  .use("*", corsFor(["GET", "HEAD", "POST"], API_HEADERS))
  .get("/robots.txt", (c) => c.text("User-agent: *\nDisallow: /v1/\n"))
  // 0.86.0: the registry's public operations as OpenAPI 3.1, from the same definitions the MCP tools use
  .get("/openapi.json", (c) => { const o = new URL(c.req.url).origin; let d = openApiCache.get(o); if (!d) { d = openApiDocument(o); openApiCache.set(o, d); } return c.json(d, 200, { "cache-control": "public, max-age=300" }); })
  .get("/", (c) => c.json({
    name: "Personal Finance Protocol lookup API", docs: "https://personalfinanceprotocol.org", data: "https://data.personalfinanceprotocol.org/index.json",
    endpoints: ["/v1/limits?limit=&county=&units=&date=", "/v1/loan-limit-class?amountCents=&county=&units=&date=", "/v1/ami?tract=|county=[&subdivision=]&publisher=&date=", "/v1/income-limit?county=[&subdivision=]&householdSize=[&level=low|very_low|extremely_low]&date=",
      "/v1/question-sets/resolve?set=&state=", "/v1/guidelines", "/v1/guidelines/:id", "/v1/guidelines/:id/cell?<field>=<value>...",
      "POST /v1/guidelines/:id/compare (body: a financing product)", "/v1/index", "/health",
      "/v1/registry (lenders' signed records: register, publish, read, history, snapshot)", "/openapi.json (the registry's public operations, OpenAPI 3.1)",
      "POST /mcp (the public MCP connector: find lenders, discover products, verify letters, read records)"],
  }))
  .get("/health", (c) => c.json({ ok: true, env: c.env.APP_ENV }))
  .get("/v1/index", async (c) => c.json(await loadIndex(c.env)))
  .get("/v1/limits", async (c) => {
    const p = ZQueryLimits.safeParse(c.req.query());
    if (!p.success) return c.json({ error: "Invalid query parameters", details: p.error.format() }, 400);
    const { limit, county, units, date = today() } = p.data;
    if (limit !== "hecm_national_limit" && (!county || units === undefined)) return c.json({ error: "county and units are required for a county limit" }, 400);
    const { tables, entries } = await tablesFor(c.env, limit, date, county);
    const hit = lookupLimit(tables, limit, date, county, units);
    if (!hit) return c.json({ error: `no ${limit} table covers ${county ?? "the country"} on ${date}` }, 404);
    return c.json({ limit, date, ...(county ? { county, units } : {}), valueCents: hit.valueCents, key: hit.key, ...sourceOf(entries, hit.tableId) });
  })
  .get("/v1/loan-limit-class", async (c) => {
    const p = ZQueryClass.safeParse(c.req.query());
    if (!p.success) return c.json({ error: "Invalid query parameters", details: p.error.format() }, 400);
    const { county, units, date = today() } = p.data, amount = (p.data.amountCents ?? p.data.amount)!;
    const [b, cap] = await Promise.all([tablesFor(c.env, "conforming_baseline", date, county), tablesFor(c.env, "county_conforming", date, county)]);
    const base = lookupLimit(b.tables, "conforming_baseline", date, county, units), limit = lookupLimit(cap.tables, "county_conforming", date, county, units);
    if (!base || !limit) return c.json({ error: `no conforming limits cover ${county} on ${date}` }, 404);
    const loanLimitClass = amount <= base.valueCents ? "conforming" : amount <= limit.valueCents ? "high_balance" : "jumbo";
    return c.json({ amountCents: amount, county, units, date, loanLimitClass, baselineCents: base.valueCents, countyLimitCents: limit.valueCents,
      sources: [sourceOf(b.entries, base.tableId), sourceOf(cap.entries, limit.tableId)] });
  })
  .get("/v1/ami", async (c) => {
    const p = ZQueryAmi.safeParse(c.req.query());
    if (!p.success) return c.json({ error: "Invalid query parameters", details: p.error.format() }, 400);
    const { tract, county, subdivision, publisher, date = today() } = p.data;
    // HUD's medians are by HUD area (a county, or a town in New England); other county tables are by county.
    const index = await loadIndex(c.env);
    const byArea = !tract && index.entries.some((e) => e.kind === "limit-table" && e.limit === "area_median_income" && e.publisher === publisher && e.keyedBy === "area");
    const keyedBy = tract ? "census_tract" : byArea ? "area" : "county";
    const { tables, entries } = await tablesFor(c.env, "area_median_income", date, tract ?? county, { publisher, keyedBy });
    const hit = lookupLimit(tables, "area_median_income", date, county, undefined, { keyedBy, tract, publisher, subdivision });
    if (!hit) return c.json({ error: `no ${publisher} area median income covers ${tract ?? county}${subdivision ? ` subdivision ${subdivision}` : ""} on ${date}${byArea && !subdivision ? " (in New England, give the town as subdivision)" : ""}` }, 404);
    // HUD's 80% and 50% limits are adjusted and capped, not the median times a percentage: point to them instead.
    const shares = byArea ? { incomeLimits: `/v1/income-limit?county=${county}${subdivision ? `&subdivision=${subdivision}` : ""}&householdSize=4` }
      : { pct80Cents: Math.round(hit.valueCents * 0.8), pct50Cents: Math.round(hit.valueCents * 0.5) };
    return c.json({ ...(tract ? { tract } : { county, ...(subdivision ? { subdivision } : {}) }), publisher, date, amiCents: hit.valueCents,
      ...shares, ...sourceOf(entries, hit.tableId) });
  })
  .get("/v1/income-limit", async (c) => {
    const p = ZQueryIncomeLimit.safeParse(c.req.query());
    if (!p.success) return c.json({ error: "Invalid query parameters", details: p.error.format() }, 400);
    const { county, subdivision, householdSize, level, publisher, date = today() } = p.data;
    const levels = level ? [level] : (Object.keys(LEVELS) as (keyof typeof LEVELS)[]);
    const out: Record<string, unknown> = {}, sources: unknown[] = [];
    for (const l of levels) {
      const { tables, entries } = await tablesFor(c.env, LEVELS[l], date, county, { publisher, keyedBy: "area_household" });
      const hit = lookupLimit(tables, LEVELS[l], date, county, undefined, { keyedBy: "area_household", publisher, subdivision, householdSize });
      if (!hit) return c.json({ error: `no ${publisher} ${l.replace("_", " ")} income limit covers county ${county}${subdivision ? ` subdivision ${subdivision}` : ""} for ${householdSize} people on ${date}${!subdivision ? " (in New England, give the town as subdivision)" : ""}` }, 404);
      out[`${l.replace(/_([a-z])/g, (_, x: string) => x.toUpperCase())}Cents`] = hit.valueCents;
      sources.push({ level: l, key: hit.key, ...sourceOf(entries, hit.tableId) });
    }
    return c.json({ county, ...(subdivision ? { subdivision } : {}), householdSize, publisher, date, ...out, sources });
  })
  .get("/v1/question-sets/resolve", async (c) => {
    const p = ZQueryResolve.safeParse(c.req.query());
    if (!p.success) return c.json({ error: "Invalid query parameters", details: p.error.format() }, 400);
    const index = await loadIndex(c.env);
    const sets = (await Promise.all(index.entries.filter((e) => e.kind === "question-set").map((e) => loadFile<QuestionSetT>(c.env, e.files.full.path)))).filter(Boolean) as QuestionSetT[];
    const set = sets.find((s) => s.id === p.data.set);
    if (!set) return c.json({ error: `unknown question set ${p.data.set}` }, 404);
    const r = resolveQuestionnaire({ basedOn: { setId: set.id, version: set.version }, items: [] }, sets, p.data.state.toUpperCase());
    return c.json({ set: set.id, version: set.version, state: p.data.state.toUpperCase(), questions: r.items, notPermitted: r.dropped.map(({ attributeId, source }) => ({ attributeId, source })) });
  })
  .get("/v1/guidelines", async (c) => c.json({ guidelines: (await loadGuidelines(c.env)).map((g) => ({
    id: g.id, version: g.version, title: g.title, vertical: g.vertical, effectiveDate: g.effectiveDate, terms: g.terms.length, rules: g.rules?.length ?? 0 })) }))
  .get("/v1/guidelines/:id", async (c) => {
    const g = (await loadGuidelines(c.env)).find((x) => x.id === c.req.param("id"));
    return g ? c.json(g) : c.json({ error: `unknown guideline ${c.req.param("id")}` }, 404);
  })
  .get("/v1/guidelines/:id/cell", async (c) => {
    const g = (await loadGuidelines(c.env)).find((x) => x.id === c.req.param("id"));
    if (!g) return c.json({ error: `unknown guideline ${c.req.param("id")}` }, 404);
    const parsed = cellFrom(c.req.query());
    if ("error" in parsed) return c.json({ error: "Invalid query parameters", details: parsed.error }, 400);
    const ev = evaluateRules((g.rules ?? []) as never, { inputs: parsed.cell });
    const missing = [...new Set(ev.messages.filter((m) => m.code === "eligibility.needs_field").map((m) => m.field))];
    const applied = (g.rules ?? []).filter((r) => ev.messages.some((m) => m.path === `rules[key=${r.key}]` && m.code !== "eligibility.needs_field"));
    // An adjustment moves the limit in force, a rule's cap or the guideline's own term, as screening does.
    const caps = { ...ev.caps };
    let exclusiveCaps = ev.exclusiveCaps;
    const termOf: Record<string, string> = { maxLtv: "collateral[kind=real_property].ltv.max", maxCltv: "collateral[kind=real_property].cltv.max" };
    for (const [cap, adj] of Object.entries(ev.adjustments ?? {})) {
      const t = g.terms.find((x) => x.path === termOf[cap])?.value, own = typeof t === "number" ? t : Infinity, rule = caps[cap] ?? Infinity;
      if (!Number.isFinite(Math.min(own, rule))) continue;
      if (own < rule) exclusiveCaps = exclusiveCaps?.filter((x) => x !== cap);
      caps[cap] = Math.min(own, rule) + adj;
    }
    return c.json({ guideline: g.id, version: g.version, cell: parsed.cell, decision: ev.decision, caps, ...(exclusiveCaps?.length ? { exclusiveCaps } : {}),
      ...(ev.adjustments ? { adjustments: ev.adjustments } : {}),
      ...(missing.length ? { needs: missing } : {}), rules: applied.map((r) => ({ key: r.key, effect: r.effect, caps: r.caps, ...(r.adjust ? { adjust: r.adjust } : {}), note: r.note, source: r.source, checkedAt: r.checkedAt })),
      terms: g.terms.map((t) => ({ key: t.key, path: t.path, value: t.value, direction: t.direction })) });
  })
  .post("/v1/guidelines/:id/compare", async (c) => {
    // The one route that computes per request: limited per client IP before any work, 30 a minute. Cloudflare counts
    // per machine and syncs lazily, so a burst can get past the number; sustained traffic is held to it.
    if (c.env.COMPARE_LIMITER) {
      const { success } = await c.env.COMPARE_LIMITER.limit({ key: clientKey(c.req.header("cf-connecting-ip")) });
      if (!success) { c.header("retry-after", "60"); return c.json({ error: "too many comparisons from this address; try again in a minute" }, 429); }
    }
    const g = (await loadGuidelines(c.env)).find((x) => x.id === c.req.param("id"));
    if (!g) return c.json({ error: `unknown guideline ${c.req.param("id")}` }, 404);
    let text: string | undefined;
    try { text = await readCapped(c.req.raw, MAX_BODY); }   // 0.89.0: streamed with a cap
    catch { return c.json({ error: "the body couldn't be read" }, 400); }   // 0.91.0: a body that fails partway
    if (text === undefined) return c.json({ error: `the body is over ${MAX_BODY} bytes` }, 413);
    let body: unknown;
    try { body = JSON.parse(text); } catch { return c.json({ error: "the body isn't JSON" }, 400); }
    const p = FinancingProduct.safeParse(body);
    if (!p.success) return c.json({ error: "the body isn't a valid financing product", details: p.error.issues.slice(0, 20) }, 400);
    let cells;
    try { cells = compareRules(p.data, Guideline.parse(g)); }
    catch (e) { if (e instanceof ComparisonTooLarge) return c.json({ error: e.message, combinations: e.cells, ruleChecks: e.work, limit: e.maxWork }, 422); throw e; }
    return c.json({ guideline: g.id, version: g.version, product: p.data.id, terms: compareToGuideline(p.data, g),
      cellsCompared: cells.cellsCompared, regions: cells.regions, ...(c.req.query("cells") === "true" ? { cells: cells.differences.slice(0, 2000), ...(cells.differences.length > 2000 ? { cellsTruncated: cells.differences.length } : {}) } : {}) });   // 0.90.0: at most 2,000 cells
  })
  /**
   * The integration checker (src/check/integration.ts) run against a provider's domain, for the website's check page.
   * Limited per client IP, 10 a minute, and each domain's report is served from the edge cache for a minute, so the
   * checker can't be used to send a lender a stream of requests.
   */
  .get("/v1/check", async (c) => {
    // normalized and validated first, so the cache and the limits see one domain however it's written
    const domain = checkedDomain(c.req.query("domain") ?? "");
    if (!domain) return c.json({ error: "give a domain name: /v1/check?domain=lender.example" }, 400);
    const cacheKey = new Request(`https://api.personalfinanceprotocol.org/v1/check?domain=${encodeURIComponent(domain)}`);
    const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
    const hit = await cache?.match(cacheKey);
    if (hit) return new Response(hit.body, hit);
    if (c.env.CHECK_LIMITER && !(await c.env.CHECK_LIMITER.limit({ key: clientKey(c.req.header("cf-connecting-ip")) })).success) {
      c.header("retry-after", "60"); return c.json({ error: "too many checks from this address; try again in a minute" }, 429);
    }
    // and per registrable domain (Public Suffix List, tldts, MIT, private suffixes included), charged only for a full
    // check, once a valid manifest is found: a domain without one costs a single request, and someone else checking
    // made-up subdomains can't use up the budget of a domain that really serves PFP
    const base = getDomain(domain, { allowPrivateDomains: true }) ?? domain;
    const allowDeep = async () => !c.env.CHECK_LIMITER || (await c.env.CHECK_LIMITER.limit({ key: `domain:${base}` })).success;
    const r = await checkIntegration(domain, (url, init) => fetch(url, { ...init, headers: { ...(init?.headers ?? {}), "user-agent": "pfp-integration-check/1 (+https://personalfinanceprotocol.org/check/)" } }), undefined, { allowDeep });
    // a report spoiled by a network failure or the domain's limit isn't kept: the next check runs afresh
    const transient = r.checks.some((x) => x.detail.startsWith("couldn't reach") || x.id === "limit");
    const res = c.json(r, 200, { "cache-control": transient ? "no-store" : "public, max-age=60" });
    if (!transient) await cache?.put(cacheKey, res.clone());
    return res;
  })
  .route("/v1/registry", registry)
  .notFound((c) => c.json({ error: "not found" }, 404))
  // The cause goes to the Worker's logs, not to the caller.
  .onError((err, c) => { console.error(err); return c.json({ error: "internal error" }, 500); });

/** The public connector at /mcp on the api host: its tools call the API's own routes in-process (its own rate limit stands in for theirs). */
const mcp = new Hono<{ Bindings: Env }>().use("*", secure).use("*", corsFor(["GET", "POST"], API_HEADERS)).route("/mcp", mcpApp((env, ctx) => async (path: string, init?: RequestInit): Promise<unknown> => {
  const res: Response = await api.fetch(new Request(`https://api.personalfinanceprotocol.org${path}`, init), { ...env, PUBLISH_LIMITER: undefined, COMPARE_LIMITER: undefined, SEARCH_LIMITER: undefined }, ctx);
  return res.json();
}));

// ---- personalfinanceprotocol.org: the project's own manifest, its UCP profile, and the UCP schemas PFP capabilities name
const PROJECT_MANIFEST = {
  protocol: "personal-finance", schemaVersion: SCHEMA_VERSION, publisher: { name: "Personal Finance Protocol registry", url: "https://personalfinanceprotocol.org" },
  capabilities: [{ name: "org.personalfinanceprotocol.discovery", version: CAPABILITY_VERSION, spec: `https://personalfinanceprotocol.org/spec/${CAPABILITY_VERSION}/discovery` }],
  // a REST operation is the endpoint plus its path: /v1 + GET /registry/providers
  bindings: [{ transport: "mcp", endpoint: "https://api.personalfinanceprotocol.org/mcp", auth: "none" }, { transport: "rest", endpoint: "https://api.personalfinanceprotocol.org/v1", auth: "none" }],
  ucp: "https://personalfinanceprotocol.org/.well-known/ucp",
  a2a: "https://personalfinanceprotocol.org/.well-known/agent-card.json",
} as const;
/**
 * The registry's A2A Agent Card: what the manifest lists, and nothing more. The registry has no A2A endpoint, so its
 * interfaces are its MCP and REST bindings under PFP's binding URIs (an A2A client that doesn't know them skips them),
 * and its one skill is product discovery, open and read-only. No streaming, push notifications or extended card.
 * Web Bot Auth: the project signs no outgoing requests, so it has no key directory to publish and serves none.
 */
const AGENT_CARD = a2aAgentCard(PROJECT_MANIFEST as never, {
  description: "The Personal Finance Protocol's public registry: finds providers by what they accept, and screens an anonymous scenario against the products providers have published. Read-only and open; it holds no borrower data and takes no applications.",
});
// ---- the website on the bare domain: static files, nothing loaded from another origin
const SITE_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' https://api.personalfinanceprotocol.org https://api-staging.personalfinanceprotocol.org; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
/** RFC 9116. The Policy line points at /security/, so it's listed only once the website is open to everyone. */
const securityTxt = (env: Env) => [
  "Contact: mailto:maintainers@personalfinanceprotocol.org",
  "Expires: 2027-12-01T00:00:00.000Z",
  "Preferred-Languages: en",
  "Canonical: https://personalfinanceprotocol.org/.well-known/security.txt",
  ...(env.SITE_PUBLIC === "true" ? ["Policy: https://personalfinanceprotocol.org/security/"] : []),
  "",
].join("\n");
/** Where the website comes from: the app, when it's bound and not set aside, else the old build's files. */
const siteFrom = (env: Env): Fetcher | undefined => (env.SITE && env.SITE_SOURCE !== "files" ? env.SITE : env.ASSETS);
const siteOn = (env: Env) => !!siteFrom(env) && (env.SITE_PUBLIC === "true" || !!env.SITE_PASSWORD);
/** Basic auth against SITE_PASSWORD, any user name, compared as SHA-256 digests in constant time. */
async function passwordOk(header: string | undefined, password: string): Promise<boolean> {
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/.exec(header ?? "");
  if (!m) return false;
  let given: string;
  try { given = atob(m[1]); } catch { return false; }
  const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [a, b] = await Promise.all([digest(given.slice(given.indexOf(":") + 1)), digest(password)]);
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
async function website(c: { env: Env; req: { raw: Request; header: (n: string) => string | undefined } }): Promise<Response> {
  const open = c.env.SITE_PUBLIC === "true";
  if (!open && !(await passwordOk(c.req.header("authorization"), c.env.SITE_PASSWORD!)))
    return new Response("A password is needed until launch.", { status: 401, headers: { ...SECURITY, "www-authenticate": 'Basic realm="Personal Finance Protocol preview", charset="UTF-8"', "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" } });
  // The videos' files, published to the bucket (scripts/deploy-videos.ts) under names that carry their content's hash,
  // so one may be kept for a year once the site is open. A name the bucket lacks goes on to the site like any address.
  const media = /^\/media\/([^/]+)$/.exec(new URL(c.req.raw.url).pathname)?.[1];
  if (media && MEDIA_NAME.test(media)) {
    const r = await fromBucket(c.env.DATA, mediaKey(media), c.req.raw.method, c.req.header("range"), { ...SECURITY, "content-type": MEDIA[kindOf(media)],
      "content-security-policy": SITE_CSP, ...(open ? { "cache-control": "public, max-age=31536000, immutable" } : { "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow" }) });
    if (r) return r;
  }
  // the site never needs the gate's credentials: the password stops here, not in the app's Worker or its logs
  const forwarded = new Request(c.req.raw);
  forwarded.headers.delete("authorization");
  const r = await siteFrom(c.env)!.fetch(forwarded);
  const res = new Response(r.body, r);
  // The app sends its own policy with each page, naming a nonce for the scripts that carry the page's starting data;
  // this one has no nonce and would block them, so it is set only where the response has none (every old-build file,
  // and the app's own static files).
  if (!res.headers.has("content-security-policy")) res.headers.set("content-security-policy", SITE_CSP);
  res.headers.set("referrer-policy", "strict-origin-when-cross-origin");
  if (!open) { res.headers.set("cache-control", "private, no-store"); res.headers.set("x-robots-tag", "noindex, nofollow"); }
  return res;
}
const UCP_DOCS = ucpDocuments();
const site = new Hono<{ Bindings: Env }>()
  .use("*", secure)
  // the registry's delivery key, when it has one, signs key-change alerts: listed here so publishers can verify them (0.71.0)
  .get("/.well-known/personal-finance.json", (c) => { const dk = deliveryKeyOf(c.env as never);
    return c.json(dk ? { ...PROJECT_MANIFEST, deliveryKeys: [{ kid: dk.kid, jwk: dk.publicJwk }] } : PROJECT_MANIFEST, 200, { "cache-control": "public, max-age=300" }); })
  .get("/.well-known/ucp", (c) => c.json(ucpProfile(PROJECT_MANIFEST as never), 200, { "cache-control": "public, max-age=300" }))
  .get("/.well-known/agent-card.json", (c) => c.json(AGENT_CARD, 200, { "cache-control": "public, max-age=300" }))
  // RFC 9116. Open before launch too, so a vulnerability can always be reported. Expires must be renewed by the date it names.
  .get("/.well-known/security.txt", (c) => c.text(securityTxt(c.env), 200, { "cache-control": "public, max-age=86400" }))
  .get(`/ucp/${UCP_VERSION}/*`, (c) => {
    const name = new URL(c.req.url).pathname.slice(`/ucp/${UCP_VERSION}/`.length), doc = Object.hasOwn(UCP_DOCS, name) ? UCP_DOCS[name as keyof typeof UCP_DOCS] : undefined;   // 0.90.0: own entries only
    return doc ? c.json(doc, 200, { "cache-control": "public, max-age=3600" }) : c.json({ error: "not found" }, 404);
  })
  .get("/", (c) => siteOn(c.env) && /text\/html/.test(c.req.header("accept") ?? "") ? website(c)
    : c.json({ name: "Personal Finance Protocol", manifest: "/.well-known/personal-finance.json", ucp: "/.well-known/ucp", agentCard: "/.well-known/agent-card.json", registry: "https://api.personalfinanceprotocol.org/v1/registry", connector: "https://api.personalfinanceprotocol.org/mcp" }))
  .on(["GET", "HEAD"], "*", (c) => (siteOn(c.env) ? website(c) : c.json({ error: "not found" }, 404)))
  .notFound((c) => c.json({ error: "not found" }, 404));

/**
 * Anything but production is never indexed: every staging host answers robots.txt with "Disallow: /" and sends
 * X-Robots-Tag on every response, whether or not the site's gate is up, so staging can be opened to people without
 * being found by search engines or competing with the live site.
 */
const NOINDEX = "noindex, nofollow, noarchive";
function unindexed(req: Request, res: Response): Response {
  if (new URL(req.url).pathname === "/robots.txt")
    return new Response("User-agent: *\nDisallow: /\n", { status: 200, headers: { ...SECURITY, "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-robots-tag": NOINDEX } });
  const out = new Response(res.body, res);
  out.headers.set("x-robots-tag", NOINDEX);
  return out;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(req.url);
    const app = url.hostname.startsWith("data") ? data
      : url.hostname === "personalfinanceprotocol.org" || url.hostname === "staging.personalfinanceprotocol.org" ? site
      : url.pathname === "/mcp" || url.pathname.startsWith("/mcp/") ? mcp : api;
    const res = await app.fetch(req, env, ctx);
    return env.APP_ENV === "production" ? res : unindexed(req, res);
  },
};
export { api, data };
