/**
 * The data and lookup API (workers/api), against a distribution built from registry/ and a stand-in for the R2 bucket:
 * the signed index verifies, files match their hashes, Range requests get 206 or 416, and every lookup agrees with the
 * same lookup run directly on the registry.
 */
import { generateMlDsa } from "../src/protocol/signatures";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { gunzipSync } from "node:zlib";
import worker from "../workers/api/src/index";
import { buildDistribution } from "../scripts/build-distribution";
import { verifyRegistryIndex, fileMatches } from "../src/protocol/registryIndex";
import { GUIDELINES, REGISTRY_LIMITS } from "../src/registryData";
import { lookupLimit } from "../src/engine/limits";
import { signV4 } from "../scripts/s3";
import { SCHEMA_MINOR } from "../src/core/primitives";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

// ---- a distribution signed with a key made for this test
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const out = mkdtempSync(join(tmpdir(), "pfp-dist-"));
const indexPq = generateMlDsa("ML-DSA-65");   // 0.68.0: the index is hybrid
const index = buildDistribution(out, { key: privateKey, kid: "test-key", also: [{ key: indexPq.secretKey, kid: "test-pq" }], publishedAt: "2026-11-27T12:00:00Z" });
const jwk = publicKey.export({ format: "jwk" }) as { kty: string; crv: string; x: string; y: string };
const keys = { keys: [{ kid: "test-key", jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } }, { kid: "test-pq", jwk: indexPq.jwk }] };
report(verifyRegistryIndex(index as never, keys).length === 0, "index: the signature verifies against the public key");
report(verifyRegistryIndex({ ...index, publishedAt: "2026-11-28T00:00:00Z" } as never, keys).some((x) => x.includes("changed")), "index: a changed index fails verification");
report(!index.entries.some((e) => ["pfp:fannie-ami-2026", "pfp:freddie-ami-2026", "pfp:fhfa-ami-2026"].includes(e.id)) && index.entries.some((e) => e.id === "pfp:fhfa-conforming-2026"),
  "files: tables whose redistribution terms aren't cleared stay out of the public distribution");
const fannie = index.entries.find((e) => e.id === "pfp:hud-fha-forward-2026")!;
report(fileMatches(readFileSync(join(out, fannie.files.full.path)), fannie.files.full) && Object.keys(fannie.files.shards ?? {}).length > 50,
  "files: each file matches the sha256 the index lists; county tables are split by state");
const shard = JSON.parse(gunzipSync(readFileSync(join(out, fannie.files.shards!["17"].path))).toString());
report(Object.keys(shard.amountsCents).every((k) => k.startsWith("17")), "files: a state's split holds only that state's counties");

// ---- a stand-in for the R2 bucket, over the built files
const files = new Map<string, Uint8Array>();
const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : files.set(relative(out, p), readFileSync(p)); } };
walk(out);
const obj = (key: string, b: Uint8Array) => ({ key, size: b.length, httpEtag: `"${key.length}"`, body: new Response(b as never).body!,
  json: async () => JSON.parse(new TextDecoder().decode(b)), text: async () => new TextDecoder().decode(b), arrayBuffer: async () => b.buffer });
const DATA = {
  head: async (key: string) => (files.has(key) ? { size: files.get(key)!.length, httpEtag: `"${key.length}"` } : null),
  get: async (key: string, o?: { range?: { offset: number; length: number } }) => {
    const b = files.get(key);
    if (!b) return null;
    return obj(key, o?.range ? b.subarray(o.range.offset, o.range.offset + o.range.length) : b);
  },
};
// A stand-in for the rate-limit binding: 30 per key, never reset within a test run.
const hits = new Map<string, number>();
const COMPARE_LIMITER = { limit: async ({ key }: { key: string }) => { hits.set(key, (hits.get(key) ?? 0) + 1); return { success: hits.get(key)! <= 30 }; } };
const env = { DATA, APP_ENV: "test", COMPARE_LIMITER } as never;
const call = (url: string, init?: RequestInit) => worker.fetch(new Request(url, init), env, {} as never);
const api = async (path: string) => { const r = await call(`https://api.personalfinanceprotocol.org${path}`); return { status: r.status, body: await r.json() as Record<string, unknown>, headers: r.headers }; };

// ---- data.*
const idx = await call("https://data.personalfinanceprotocol.org/index.json");
report(idx.status === 200 && idx.headers.get("cache-control") === "public, max-age=300" && !!idx.headers.get("strict-transport-security"), "data: the index, briefly cached, with HSTS");
const filePath = fannie.files.shards!["17"].path, full = files.get(filePath)!;
const f = await call(`https://data.personalfinanceprotocol.org/${filePath}`);
report(f.status === 200 && f.headers.get("cache-control")!.includes("immutable") && f.headers.get("content-type") === "application/gzip" && !f.headers.get("content-encoding")
  && fileMatches(new Uint8Array(await f.arrayBuffer()), fannie.files.shards!["17"]),
  "data: a hashed file is cached for good, served as application/gzip with no Content-Encoding, byte for byte what the index lists");
const part = await call(`https://data.personalfinanceprotocol.org/${filePath}`, { headers: { range: "bytes=0-99" } });
report(part.status === 206 && part.headers.get("content-range") === `bytes 0-99/${full.length}` && (await part.arrayBuffer()).byteLength === 100, "data: a byte range gets 206 with only those bytes");
const tail = await call(`https://data.personalfinanceprotocol.org/${filePath}`, { headers: { range: "bytes=-10" } });
report(tail.status === 206 && (await tail.arrayBuffer()).byteLength === 10, "data: a suffix range gets the last bytes");
{ // 0.90.2: a suffix range of an empty file is unsatisfiable: 416, not a 206 with nothing in it
  const emptyPath = filePath.replace(/[^/]+$/, "empty.json.gz"); files.set(emptyPath, new Uint8Array(0));
  const r = await call(`https://data.personalfinanceprotocol.org/${emptyPath}`, { headers: { range: "bytes=-5" } });
  report(r.status === 416 || r.status === 404, "data: a suffix range of an empty file gets 416 (0.90.2)", String(r.status));
  if (r.status === 404) report(false, "data: the empty test file wasn't served at all, so the 416 case wasn't reached");
  files.delete(emptyPath);
}
for (const bad of [`bytes=${full.length + 5}-`, "bytes=50-10", "bytes=0-1,5-9", "items=0-5", "bytes=-0"]) {
  const r = await call(`https://data.personalfinanceprotocol.org/${filePath}`, { headers: { range: bad } });
  report(r.status === 416 && r.headers.get("content-range") === `bytes */${full.length}`, `data: an unsatisfiable or malformed range (${bad}) gets 416, not the whole file`);
}
report((await call("https://data.personalfinanceprotocol.org/../secrets")).status === 404 && (await call("https://data.personalfinanceprotocol.org/registry/nope.json.gz")).status === 404, "data: paths outside the distribution, and missing files, are 404");

// ---- api.*: every answer agrees with the same lookup on the registry
const direct = (limit: string, date: string, county?: string, units?: number, where = {}) => lookupLimit(REGISTRY_LIMITS, limit, date, county, units, where)?.valueCents;
const lim = await api("/v1/limits?limit=county_conforming&county=06037&units=1&date=2026-11-27");
report(lim.status === 200 && lim.body.valueCents === direct("county_conforming", "2026-11-27", "06037", 1) && lim.body.tableId === "pfp:fhfa-conforming-2026" && !!lim.body.source,
  "api: Los Angeles County's conforming limit, with its source", JSON.stringify(lim.body).slice(0, 160));
const fha = await api("/v1/limits?limit=county_fha&county=08097&units=1&date=2026-11-27");
report(fha.body.valueCents === direct("county_fha", "2026-11-27", "08097", 1), "api: Pitkin County's FHA limit");
report((await api("/v1/limits?limit=county_conforming&county=06037&units=1&date=2027-03-01")).body.tableId === "pfp:fhfa-conforming-2027", "api: a 2027 date uses the 2027 table");
report((await api("/v1/limits?limit=hecm_national_limit&date=2026-06-01")).body.valueCents === direct("hecm_national_limit", "2026-06-01"), "api: the national HECM limit");
const base = direct("conforming_baseline", "2026-11-27", "06037", 1)!, cap = direct("county_conforming", "2026-11-27", "06037", 1)!;
const classes = await Promise.all([base, base + 100, cap + 100].map((a) => api(`/v1/loan-limit-class?amount=${a}&county=06037&units=1&date=2026-11-27`)));
report(classes.map((x) => x.body.loanLimitClass).join() === "conforming,high_balance,jumbo", "api: loan limit class at the baseline, $1 over it, and $1 over the county limit");
const byCents = await api(`/v1/loan-limit-class?amountCents=${base + 100}&county=06037&units=1&date=2026-11-27`);
report(byCents.body.loanLimitClass === "high_balance" && byCents.body.amountCents === base + 100, "api: the loan limit class takes amountCents, as other money fields are named; amount still works");
report((await api("/v1/loan-limit-class?county=06037&units=1")).status === 400 && (await api(`/v1/loan-limit-class?amountCents=${base}&amount=${base + 1}&county=06037`)).status === 400,
  "api: the loan limit class needs an amount, and refuses amountCents and amount that disagree");
// a browser's preflight for a cross-origin JSON POST, on each host that takes one
for (const [host, path, method] of [["api", "/v1/registry/records", "POST"], ["api", "/mcp", "POST"], ["data", "/index.json", "GET"]]) {
  const pre = await call(`https://${host}.personalfinanceprotocol.org${path}`, { method: "OPTIONS", headers: { origin: "https://app.example", "access-control-request-method": method, "access-control-request-headers": method === "POST" ? "content-type,signature,signature-input,content-digest" : "range" } });
  const allowed = (pre.headers.get("access-control-allow-headers") ?? "").toLowerCase();
  report(pre.status === 204 && pre.headers.get("access-control-allow-origin") === "*" && (pre.headers.get("access-control-allow-methods") ?? "").includes(method)
    && (method === "POST" ? ["content-type", "signature", "signature-input", "content-digest"].every((h) => allowed.includes(h)) : allowed.includes("range")),
    `cors: a browser's preflight to ${host}${path} is answered for ${method}`, `${pre.status} ${[...pre.headers].map(([k, v]) => `${k}=${v}`).join(" ")}`);
}
const plain = await call("https://api.personalfinanceprotocol.org/health", { headers: { origin: "https://app.example" } });
report(plain.headers.get("access-control-allow-origin") === "*" && !plain.headers.get("access-control-allow-credentials") && (plain.headers.get("access-control-expose-headers") ?? "").includes("retry-after"),
  "cors: responses allow any origin, never credentials, and let pages read retry-after");
// The restricted AMI tables exist only where built locally; a sample Cook County tract id stands in otherwise.
const tract = Object.keys(REGISTRY_LIMITS.find((t) => t.id === "pfp:fannie-ami-2026")?.amountsCents ?? {}).find((k) => k.startsWith("17031")) ?? "17031010100";
report((await api(`/v1/ami?tract=${tract}&publisher=${encodeURIComponent("Fannie Mae")}&date=2026-07-01`)).status === 404, "api: AMI that isn't published isn't served");
// HUD: area median income by HUD area, and income limits by household size, as in the registry.
const hudLowT = REGISTRY_LIMITS.find((t) => t.id === "pfp:hud-il-low-2026")!, hudAmiT = REGISTRY_LIMITS.find((t) => t.id === "pfp:hud-ami-2026")!;
const il = await api("/v1/income-limit?county=17031&householdSize=4&date=2026-11-27");
report(il.status === 200 && il.body.lowCents === hudLowT.amountsCents!["1703199999-4"] && il.body.veryLowCents === REGISTRY_LIMITS.find((t) => t.id === "pfp:hud-il-very-low-2026")!.amountsCents!["1703199999-4"]
  && (il.body.sources as { checkedAt?: string }[]).every((x) => !!x.checkedAt), "api: HUD's income limits for Cook County, 4 people, with their sources", JSON.stringify(il.body).slice(0, 200));
const hudAmiR = await api(`/v1/ami?county=01001&publisher=HUD&date=2026-11-27`);
report(hudAmiR.status === 200 && hudAmiR.body.amiCents === hudAmiT.amountsCents!["0100199999"] && hudAmiR.body.pct80Cents === undefined && String(hudAmiR.body.incomeLimits).startsWith("/v1/income-limit"),
  "api: HUD's area median income for a county, pointing to HUD's own limits rather than computing 80% of it");
const maTown = Object.keys(hudAmiT.amountsCents!).find((k) => k.startsWith("25") && !k.endsWith("99999"))!;
const townIl = await api(`/v1/income-limit?county=${maTown.slice(0, 5)}&subdivision=${maTown.slice(5)}&householdSize=2&level=low&date=2026-11-27`);
report(townIl.status === 200 && townIl.body.lowCents === hudLowT.amountsCents![`${maTown}-2`] && townIl.body.veryLowCents === undefined, "api: a New England town's limit by its subdivision, one level asked for");
const noTown = await api(`/v1/income-limit?county=${maTown.slice(0, 5)}&householdSize=2&date=2026-11-27`);
report(noTown.status === 404 && String(noTown.body.error).includes("subdivision"), "api: a New England county without the town is 404 and says to give it");
report((await api("/v1/income-limit?county=17031&householdSize=9")).status === 400 && (await api("/v1/income-limit?county=17031&householdSize=4&level=middle")).status === 400,
  "api: a household of nine or an unknown level is 400");
const ffiecT = REGISTRY_LIMITS.find((t) => t.id === "pfp:ffiec-ami-2026")!, ffiecTract = Object.keys(ffiecT.amountsCents!).find((k) => k.startsWith("06037"))!;
const ffiecR = await api(`/v1/ami?tract=${ffiecTract}&publisher=FFIEC&date=2026-11-27`);
report(ffiecR.status === 200 && ffiecR.body.amiCents === ffiecT.amountsCents![ffiecTract] && ffiecR.body.pct80Cents === Math.round(ffiecT.amountsCents![ffiecTract] * 0.8),
  "api: FFIEC's median family income for a tract, with 80% and 50% of it");
const qs = await api("/v1/question-sets/resolve?set=pfp:auto&state=IL");
report(qs.status === 200 && (qs.body.questions as { attributeId: string }[]).some((q) => q.attributeId === "years_licensed"), "api: a question set resolved for a state");
// Guidelines: list, fetch, one cell of the matrix, and a product compared with one.
const GID = "pfp:fannie-mae-conventional-du";
const gl = await api("/v1/guidelines");
report(gl.status === 200 && (gl.body.guidelines as { id: string; rules: number }[]).some((g) => g.id === GID && g.rules > 0), "api: guidelines are listed with their rule counts");
const gfull = await api(`/v1/guidelines/${GID}`);
report(gfull.status === 200 && JSON.stringify(gfull.body) === JSON.stringify(GUIDELINES.find((g) => g.id === GID)), "api: a guideline as published, identical to the registry's");
const cellQ = (q: string) => api(`/v1/guidelines/${GID}/cell?${q}`);
const inv2 = await cellQ("occupancy=investment&units=2&purpose=purchase&rateType=fixed&firstTimeBuyer=false&loanLimitClass=conforming");
report(inv2.status === 200 && (inv2.body.caps as { maxLtv: number }).maxLtv === 75 && (inv2.body.rules as { source: unknown }[]).every((r) => !!r.source),
  "api: a cell's limits (investment, two units, purchase: 75%), with the rules and sources behind them", JSON.stringify(inv2.body.caps));
const hbc = await cellQ("occupancy=primary&units=2&purpose=purchase&rateType=fixed&firstTimeBuyer=true&loanLimitClass=high_balance");
report((hbc.body.caps as { maxLtv: number }).maxLtv === 85 && JSON.stringify(hbc.body.exclusiveCaps) === '["maxLtv"]', "api: a cell with a less-than limit says so");
report((await cellQ("occupancy=second_home&units=3&purpose=purchase&rateType=fixed&firstTimeBuyer=true&loanLimitClass=conforming")).body.decision === "ineligible", "api: a cell the guideline doesn't allow");
const partial = await cellQ("occupancy=primary");
report(partial.body.decision === "needs_info" && (partial.body.needs as string[]).includes("units"), "api: a cell with fields missing names what the rules need");
report((await cellQ("occupancy=castle")).status === 400 && (await cellQ("notAField=1")).status === 400 && (await api("/v1/guidelines/pfp:nope")).status === 404, "api: a bad cell is 400; an unknown guideline is 404");
const fixture = JSON.parse(readFileSync("conformance/financing-product.json", "utf8")).valid.find((x: { name: string }) => x.name === "conventionalWithOverlay").record;
const cmp = await call(`https://api.personalfinanceprotocol.org/v1/guidelines/${GID}/compare`, { method: "POST", body: JSON.stringify(fixture), headers: { "content-type": "application/json" } });
const cmpBody = await cmp.json() as { terms: { key: string; relation: string }[]; regions: { summary: string }[]; cellsCompared: number };
report(cmp.status === 200 && cmpBody.terms.find((t) => t.key === "max-dti")?.relation === "stricter" && cmpBody.cellsCompared > 0 && cmpBody.regions.length > 0,
  "api: a product compared with a guideline, term by term and in regions", cmpBody.regions?.[0]?.summary);
const badCmp = await call(`https://api.personalfinanceprotocol.org/v1/guidelines/${GID}/compare`, { method: "POST", body: JSON.stringify({ id: "x" }) });
report(badCmp.status === 400, "api: comparing something that isn't a financing product is 400");
// Rules over many fields multiply the combinations; past the limit the API says so instead of computing.
// Ten numeric fields in rules that all cap DTI: one group whose combinations multiply (3^10 cells × 10 rules).
const wide = { ...fixture, rules: ["dti", "creditScore", "reservesMonths", "financedProperties", "ltv", "occupiedMonths", "cltv", "termMonths", "incomeDocMonths", "newAccounts24mo"].map((f, i) => ({
  key: `w${i}`, when: { field: f, checks: [{ op: "gte", value: 10 + i }] }, effect: "cap", caps: { maxDti: 40 } })) };
const tooBig = await call(`https://api.personalfinanceprotocol.org/v1/guidelines/${GID}/compare`, { method: "POST", body: JSON.stringify(wide), headers: { "cf-connecting-ip": "203.0.113.9" } });
report(tooBig.status === 422 && ((await tooBig.json()) as { ruleChecks: number }).ruleChecks > 250000, "api: a comparison over the work limit is 422, not computed");
// Rate limit: 30 compares a minute per address, then 429 with Retry-After; another address is unaffected.
const burst = [];
for (let i = 0; i < 31; i++) burst.push((await call(`https://api.personalfinanceprotocol.org/v1/guidelines/${GID}/compare`, { method: "POST", body: "{}", headers: { "cf-connecting-ip": "198.51.100.7" } })));
const last = burst[30];
report(burst.slice(0, 30).every((r) => r.status === 400) && last.status === 429 && last.headers.get("retry-after") === "60" && !!last.headers.get("strict-transport-security"),
  "api: the 31st compare in a minute from one address is 429 with Retry-After", `${last.status}`);
report((await call(`https://api.personalfinanceprotocol.org/v1/guidelines/${GID}/compare`, { method: "POST", body: "{}", headers: { "cf-connecting-ip": "198.51.100.8" } })).status === 400, "api: the limit is per address");
report((await api("/v1/limits?limit=county_conforming&county=6037&units=1")).status === 400 && (await api("/v1/ami?publisher=FHFA")).status === 400
  && (await api("/v1/limits?limit=county_conforming&county=99999&units=1&date=2026-11-27")).status === 404, "api: bad parameters are 400; an unknown county is 404");
report(!!(await api("/health")).headers.get("strict-transport-security"), "api: responses carry HSTS");
for (const url of ["https://data.personalfinanceprotocol.org/robots.txt", "https://data.personalfinanceprotocol.org/nope", "https://api.personalfinanceprotocol.org/robots.txt", "https://api.personalfinanceprotocol.org/nope"]) {
  const r = await call(url);
  report(r.headers.get("strict-transport-security") === "max-age=63072000; includeSubDomains; preload", `headers: HSTS on ${new URL(url).host}${new URL(url).pathname} (HTTP ${r.status})`);
}
report((await call("https://data.personalfinanceprotocol.org/robots.txt")).status === 200 && (await api("/")).status === 200, "robots.txt on the data host, and a root document on the API");

// ---- uploads: the S3 signer reproduces AWS's documented Signature Version 4 example (GET Object, us-east-1)
const sig = signV4("GET", "https://examplebucket.s3.amazonaws.com/test.txt", { range: "bytes=0-9" }, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1" }, "20130524T000000Z"); // pragma: allowlist secret (AWS's published example key)
report(sig.authorization.endsWith("Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"), "uploads: the S3 signer matches AWS's documented example");

// ---- the website on the bare domain: behind a password until launch, and the protocol's own paths never are
const ASSETS = { fetch: async (req: Request) => new Response(`<!doctype html>${new URL(req.url).pathname}`, { headers: { "content-type": "text/html" } }) };
const PW = "preview-pass-0001"; // pragma: allowlist secret (a test value)
const siteCall = (path: string, e: Record<string, unknown>, headers: Record<string, string> = {}) =>
  worker.fetch(new Request(`https://personalfinanceprotocol.org${path}`, { headers }), { DATA, APP_ENV: "test", ASSETS, ...e } as never, {} as never);
const basic = (pw: string) => ({ authorization: `Basic ${btoa(`preview:${pw}`)}` });
const html = { accept: "text/html,application/xhtml+xml" };
let r = await siteCall("/spec/", {});
report(r.status === 404 && (await siteCall("/", {}, html)).headers.get("content-type")!.includes("json"), "site: with no password and not public, there's no website, and / is the JSON it was");
r = await siteCall("/spec/", { SITE_PASSWORD: PW });
report(r.status === 401 && r.headers.get("www-authenticate")!.startsWith("Basic"), "site: before launch, a page asks for the password");
report((await siteCall("/spec/", { SITE_PASSWORD: PW }, basic("wrong"))).status === 401, "site: a wrong password is refused");
r = await siteCall("/spec/", { SITE_PASSWORD: PW }, basic(PW));
report(r.status === 200 && (await r.text()).endsWith("/spec/") && r.headers.get("x-robots-tag")!.includes("noindex") && r.headers.get("cache-control") === "private, no-store",
  "site: the right password opens it, not indexed and not cached");
report(r.headers.get("content-security-policy")!.includes("default-src 'self'"), "site: nothing loads from another origin (CSP)");
report((await siteCall("/.well-known/personal-finance.json", { SITE_PASSWORD: PW })).status === 200 && (await siteCall("/", { SITE_PASSWORD: PW }, { accept: "application/json" })).status === 200,
  "site: the manifest and / for agents stay open while the website is closed");
r = await siteCall("/.well-known/security.txt", {});
let txt = await r.text();
report(r.status === 200 && /^Contact: mailto:maintainers@personalfinanceprotocol\.org$/m.test(txt) && !txt.includes("Policy:"), "site: security.txt is open even with the website closed (RFC 9116), without a Policy link to a closed page");
txt = await (await siteCall("/.well-known/security.txt", { SITE_PUBLIC: "true" })).text();
report(txt.includes("Policy: https://personalfinanceprotocol.org/security/"), "site: at launch security.txt links its policy page");
report((await siteCall(`/schema/v${SCHEMA_MINOR}/quote-request.schema.json`, { SITE_PASSWORD: PW })).status === 401, "site: the schema files open with the site, not before");
r = await siteCall("/", { SITE_PUBLIC: "true", APP_ENV: "production" }, html);
report(r.status === 200 && (await r.text()).startsWith("<!doctype html>") && !r.headers.get("x-robots-tag"), "site: at launch (SITE_PUBLIC) it's open to all and indexable");
// staging opened to people is still never indexed, on any of its hosts
r = await siteCall("/", { SITE_PUBLIC: "true", APP_ENV: "staging" }, html);
report(r.status === 200 && (await r.text()).startsWith("<!doctype html>") && r.headers.get("x-robots-tag")?.includes("noindex") === true, "staging: open without a password, and every page says noindex");
const stagingRobots = await Promise.all(["https://staging.personalfinanceprotocol.org", "https://api-staging.personalfinanceprotocol.org", "https://data-staging.personalfinanceprotocol.org"]
  .map((origin) => worker.fetch(new Request(`${origin}/robots.txt`), { DATA, APP_ENV: "staging", ASSETS, SITE_PUBLIC: "true" } as never, {} as never)));
report((await Promise.all(stagingRobots.map((x) => x.text()))).every((t) => t.includes("Disallow: /\n") && !t.includes("Allow: /\n")) && stagingRobots.every((x) => x.headers.get("strict-transport-security")),
  "staging: robots.txt disallows everything on the site, the API and the data host");
const apiStaging = await worker.fetch(new Request("https://api-staging.personalfinanceprotocol.org/health"), { DATA, APP_ENV: "staging" } as never, {} as never);
report(apiStaging.status === 200 && apiStaging.headers.get("x-robots-tag")?.includes("noindex") === true, "staging: the API says noindex too");
const prodRobots = await (await worker.fetch(new Request("https://api.personalfinanceprotocol.org/robots.txt"), { DATA, APP_ENV: "production" } as never, {} as never)).text();
report(prodRobots.includes("Disallow: /v1/"), "production: robots.txt is its own, unchanged");
// ---- the website from the app (apps/site) over the SITE binding: the gate and its headers stay this Worker's, and the
// app's own policy, which names a nonce for the page's starting data, passes through
{
  const APP_CSP = "default-src 'self'; script-src 'self' 'nonce-test0001'";
  const asked: string[] = [], credentials: (string | null)[] = [];
  const SITE = { fetch: async (req: Request) => { const path = new URL(req.url).pathname; asked.push(path); credentials.push(req.headers.get("authorization"));
    return new Response(`<!doctype html>app${path}`, { headers: { "content-type": path.endsWith(".json") ? "application/json" : "text/html", ...(path.endsWith("/") ? { "content-security-policy": APP_CSP } : {}) } }); } };
  let a = await siteCall("/spec/", { SITE, SITE_PASSWORD: PW }, basic(PW));
  report(a.status === 200 && (await a.text()) === "<!doctype html>app/spec/" && a.headers.get("content-security-policy") === APP_CSP,
    "site: with the app bound, a page comes from it, with the app's own policy");
  report(credentials.length > 0 && credentials.every((x) => x === null), "site: the gate's password isn't passed on to the app");
  report(a.headers.get("x-robots-tag")!.includes("noindex") && a.headers.get("cache-control") === "private, no-store" && a.headers.get("access-control-allow-origin") === "*"
    && a.headers.get("strict-transport-security")!.includes("max-age") && a.headers.get("x-content-type-options") === "nosniff",
    "site: the app's pages keep this Worker's headers: not indexed or cached while gated, CORS, HSTS, nosniff");
  report((await siteCall("/spec/", { SITE, SITE_PASSWORD: PW })).status === 401 && (await siteCall("/spec/", { SITE, SITE_PASSWORD: PW }, basic("wrong"))).status === 401,
    "site: the app is behind the same password, checked here before it is asked");
  a = await siteCall(`/schema/v${SCHEMA_MINOR}/quote-request.schema.json`, { SITE, SITE_PUBLIC: "true" });
  report(a.headers.get("access-control-allow-origin") === "*" && a.headers.get("content-security-policy")!.startsWith("default-src 'self'"),
    "site: a schema file from the app may be fetched from any site, and a file with no policy of its own gets the site's");
  a = await siteCall("/spec/", { SITE, SITE_SOURCE: "files", SITE_PASSWORD: PW }, basic(PW));
  report((await a.text()) === "<!doctype html>/spec/", "site: SITE_SOURCE \"files\" serves the old build's files, with the app still bound");
  asked.length = 0;
  for (const path of ["/.well-known/personal-finance.json", "/.well-known/ucp", "/.well-known/security.txt"]) await siteCall(path, { SITE, SITE_PUBLIC: "true" });
  await siteCall("/", { SITE, SITE_PUBLIC: "true" }, { accept: "application/json" });
  report(asked.length === 0, "site: the protocol's own documents, and / for agents, are answered here and never reach the app");
  report((await siteCall("/", { SITE, SITE_PUBLIC: "true" }, html)).status === 200 && asked.includes("/"), "site: / for a browser is the app's home page");
}
// ---- the videos' files: from the bucket under media/ (scripts/deploy-videos.ts), behind the same password as the pages
{
  const name = "three-quotes.0123456789ab.webm", bytes = new Uint8Array(1000).map((_, i) => i % 251);
  files.set(`media/${name}`, bytes);
  let m = await siteCall(`/media/${name}`, { SITE_PASSWORD: PW });
  report(m.status === 401, "media: a video file is behind the password until launch, as the pages are");
  m = await siteCall(`/media/${name}`, { SITE_PASSWORD: PW }, basic(PW));
  report(m.status === 200 && m.headers.get("content-type") === "video/webm" && (await m.arrayBuffer()).byteLength === 1000 && m.headers.get("cache-control") === "private, no-store"
    && m.headers.get("x-content-type-options") === "nosniff", "media: with the password, a video file comes from the bucket, as a video, not cached while gated");
  m = await siteCall(`/media/${name}`, { SITE_PUBLIC: "true" }, { range: "bytes=100-199" });
  const part = new Uint8Array(await m.arrayBuffer());
  report(m.status === 206 && m.headers.get("content-range") === "bytes 100-199/1000" && part.length === 100 && part[0] === 100 && m.headers.get("accept-ranges") === "bytes"
    && m.headers.get("cache-control")!.includes("immutable"), "media: a byte range, so a player can seek, and kept for a year once the site is open");
  report((await siteCall(`/media/${name}`, { SITE_PUBLIC: "true" }, { range: "bytes=5000-" })).status === 416, "media: a range past the end is refused");
  m = await siteCall("/media/three-quotes.ffffffffffff.webm", { SITE_PUBLIC: "true" });
  const plain = await siteCall("/media/three-quotes.webm", { SITE_PUBLIC: "true" });
  report((await m.text()) === "<!doctype html>/media/three-quotes.ffffffffffff.webm" && (await plain.text()) === "<!doctype html>/media/three-quotes.webm",
    "media: a name the bucket lacks, or one without a hash, goes on to the site like any address");
  report((await call(`https://data.personalfinanceprotocol.org/media/${name}`)).status === 404, "media: data.* serves the registry only, not the website's videos");
  files.delete(`media/${name}`);
}
{
  // the integration checker, behind its rate limit; a value that isn't a domain fails without fetching anything
  const noDomain = await call("https://api.personalfinanceprotocol.org/v1/check");
  const notOne = await call("https://api.personalfinanceprotocol.org/v1/check?domain=not%20a%20domain");
  report(noDomain.status === 400 && notOne.status === 400, "check: needs a domain name, and refuses a value that isn't one before checking anything");
  const limited = await worker.fetch(new Request("https://api.personalfinanceprotocol.org/v1/check?domain=lender.example"), { ...(env as object), CHECK_LIMITER: { limit: async () => ({ success: false }) } } as never, {} as never);
  report(limited.status === 429, "check: limited per address");
}
report((await worker.fetch(new Request("https://api.personalfinanceprotocol.org/spec/"), { DATA, APP_ENV: "test", ASSETS, SITE_PUBLIC: "true" } as never, {} as never)).status === 404,
  "site: only the bare domain serves it, not api.");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
