/**
 * The integration checker: given a provider's domain, it reads what the provider serves and says, check by check,
 * whether an agent, a router and a registry could work with it. It covers the PFP manifest, signing keys, the hosted
 * profile and records, request signing on credentialed calls, MCP, UCP, an A2A Agent Card, Poppy with this protocol's
 * mandate extension, and, for information, Poppy's UCP extension and a Web Bot Auth key directory. Every check passes,
 * fails, warns, or is skipped with the reason, in plain words.
 *
 * It only reads, except for one deliberate unsigned request to a credentialed operation, to see it refused. It follows
 * no redirects, caps every response, and times out. `fetch` is passed in, so the same code runs from the command line
 * (scripts/check-integration.ts), from the API, and in tests.
 */
import { PQ_REQUIRED_FROM } from "../protocol/signatures";
import { recordKeyFieldIssues } from "../protocol/jwkCheck";
import { readCapped } from "../protocol/capped";
import { hasLivePqKey } from "../protocol/keyPinning";
import { Manifest, OPERATIONS } from "../protocol/protocol";
import { OPERATION_ACCESS } from "../protocol/security";
import { MAX_HOSTED_PAGE_BYTES, PublishedRecord, keysFromManifest, hostFromManifest, hostedListing, hostedPage, pageKindIssue, hostedRecordsUrl, checkPublish } from "../protocol/registry";
/** The most pages of a record index the live check reads (0.81.0). */
const MAX_PAGES_CHECKED = 3;
/** 0.90.0: the most records a check verifies, in a flat list or on each page: each is a signature check (ML-DSA included). */
const MAX_RECORDS_CHECKED = 200;
import { windowIssue } from "../protocol/signatures";
import { ProviderProfile } from "../protocol/providers";
import { ucpProfileIssues, UCP_SERVICE } from "../protocol/ucp";
import { a2aAgentCardIssues } from "../protocol/a2a";
import { httpMessageSignaturesDirectoryIssues, HTTP_SIGNATURES_DIRECTORY_PATH, HTTP_SIGNATURES_DIRECTORY_MEDIA_TYPE } from "../protocol/security";
import { PoppyMandateExtensionEntry, POPPY_MANDATE_EXTENSION } from "../protocol/poppy";
import { POPPY_UCP_EXTENSION, POPPY_UCP_VERSION, poppyUcpProfileUrl } from "../protocol/poppyBridges";
import { Hostname } from "../core/primitives";

export type CheckStatus = "pass" | "fail" | "warn" | "skip";
export type Check = { id: string; title: string; status: CheckStatus; detail: string };
export type IntegrationReport = { domain: string; checkedAt: string; summary: Record<CheckStatus, number>; checks: Check[] };
/** What the checker needs from fetch: a URL and init in, a Response out. */
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const MAX_BYTES = 2 * 1024 * 1024, TIMEOUT_MS = 8000;


/** Fetches with no redirects, a timeout and a size cap in bytes; JSON parsed when it parses. A GET or HEAD carries no body. */
/** A redirect target that looks like a login page (Cloudflare Access, an SSO provider): the path is gated, not missing. */
export const looksLikeLoginGate = (location: string | null | undefined): boolean =>
  !!location && /cloudflareaccess\.com|\/cdn-cgi\/access\/|okta\.com|auth0\.com|accounts\.google\.com|login\.microsoftonline\.com|\/(login|signin|sso|oauth2?\/authorize)\b/i.test(location);
const GATE_HINT = ": that looks like a login gate (Cloudflare Access or similar). A registry and agents fetch without logging in, so exempt this path from the gate; a path-exact exemption is enough";

async function get(f: Fetcher, url: string, init: RequestInit = {}, maxBytes = MAX_BYTES): Promise<{ status: number; json?: unknown; text: string; error?: string; contentType?: string; location?: string }> {
  let res: Response;
  const method = (init.method ?? "GET").toUpperCase(), { body, ...rest } = init;
  try { res = await f(url, { ...rest, ...(method === "GET" || method === "HEAD" ? {} : { body }), method, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json", ...(init.headers ?? {}) } }); }
  catch (e) { return { status: 0, text: "", error: `couldn't reach ${url}: ${e instanceof Error ? e.message : String(e)}` }; }
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel();
    const location = res.headers.get("location") ?? undefined;
    return { status: res.status, text: "", location, error: `${url} redirects to ${location ?? "somewhere else"}${looksLikeLoginGate(location) ? GATE_HINT : "; it must be served at that address"}` };
  }
  // the body can stall or break after the headers, and the timeout fires mid-read: that's a failed check, not an exception
  let text: string | undefined;
  try { text = await readCapped(res, maxBytes); }
  catch (e) { return { status: 0, text: "", error: `couldn't read ${url}: ${e instanceof Error ? e.message : String(e)}` }; }
  if (text === undefined) return { status: res.status, text: "", error: `${url} is over ${maxBytes} bytes` };
  let json: unknown;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, contentType: res.headers.get("content-type") ?? undefined };
}

/** Runs every check against a domain. */
/** The domain a check is for: lowercased, without a scheme, path or trailing dot. Undefined when it isn't a domain name. */
export function checkedDomain(input: string): string | undefined {
  const d = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
  // 0.90.0: never a name only a local network answers (RFC 6761's localhost, RFC 6762's local, the internal and home.arpa conventions)
  if (/(^|\.)(localhost|local|internal|home\.arpa)$/.test(d)) return undefined;
  return Hostname.safeParse(d).success ? d : undefined;
}

/**
 * Runs every check against a domain. `allowDeep`, when given, is asked once the manifest is found valid, before the
 * checks that send several requests: the API uses it to charge the domain's budget only for a full check.
 */
export async function checkIntegration(domainInput: string, f: Fetcher, now: string = new Date().toISOString(), opts: { allowDeep?: () => Promise<boolean> } = {}): Promise<IntegrationReport> {
  const checks: Check[] = [];
  const add = (id: string, title: string, status: CheckStatus, detail: string) => checks.push({ id, title, status, detail });
  const domain = checkedDomain(domainInput) ?? domainInput.trim();
  const done = (): IntegrationReport => ({ domain, checkedAt: now, checks,
    summary: { pass: checks.filter((c) => c.status === "pass").length, fail: checks.filter((c) => c.status === "fail").length, warn: checks.filter((c) => c.status === "warn").length, skip: checks.filter((c) => c.status === "skip").length } });
  if (!Hostname.safeParse(domain).success) { add("domain", "A domain to check", "fail", `${domainInput} isn't a domain name, such as lender.example`); return done(); }
  // Only the checked domain and its subdomains are contacted: a manifest can't point the checker at someone else's server.
  // https on the default port, no credentials in the URL
  const onDomain = (url: string) => { try { const u = new URL(url); return u.protocol === "https:" && u.port === "" && !u.username && !u.password && (u.hostname === domain || u.hostname.endsWith(`.${domain}`)); } catch { return false; } };
  const offDomain = (url: string) => `${url} isn't on ${domain} or a subdomain of it, over https on the default port and without credentials, so it wasn't contacted`;

  // 1. the manifest
  const m = await get(f, `https://${domain}/.well-known/personal-finance.json`);
  if (m.error || m.status !== 200) { add("manifest", "PFP manifest", "fail", m.error ?? `https://${domain}/.well-known/personal-finance.json returned HTTP ${m.status}`); return done(); }
  const parsed = Manifest.safeParse(m.json);
  if (!parsed.success) { add("manifest", "PFP manifest", "fail", `the manifest isn't valid: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`); return done(); }
  const man = parsed.data;
  if (opts.allowDeep && !(await opts.allowDeep())) { add("limit", "Full check", "skip", `the manifest is valid, but ${domain} has been checked in full too often in the last minute; try again shortly`); return done(); }
  // 0.96.4: a misspelt key window field (valid_until) is dropped by every reader, leaving a retired key valid
  {
    const raw = (m.json ?? {}) as Record<string, unknown>, host = raw.host && typeof raw.host === "object" ? (raw.host as Record<string, unknown>).keys : undefined;
    const misspelt = [...recordKeyFieldIssues(raw.recordKeys).misspelt, ...recordKeyFieldIssues(raw.deliveryKeys, "deliveryKeys").misspelt, ...recordKeyFieldIssues(host, "host.keys").misspelt];
    if (misspelt.length) add("keyfields", "Record key fields", "fail", misspelt.slice(0, 6).join("; "));
  }
  if (!man.capabilities.length) add("manifest", "PFP manifest", "pass", "valid, and publishes keys only: no capabilities, as a signing service's manifest may");
  else add("manifest", "PFP manifest", "pass", `valid, with ${man.capabilities.length} capabilit${man.capabilities.length === 1 ? "y" : "ies"}: ${man.capabilities.map((c) => c.name.split(".").at(-1)).join(", ")}`);
  // 0.95.0: a manifest that only publishes keys (a signing service's) has no records to tie to an institution
  if (!man.publisher.institutionId && !man.capabilities.length && !man.records) add("institution", "Names its institution", "skip", "publishes keys only, with no records, so it needs no publisher.institutionId");
  else add("institution", "Names its institution", man.publisher.institutionId ? "pass" : "warn",
    man.publisher.institutionId ? `publishes as ${man.publisher.institutionId}` : "the manifest names no publisher.institutionId, so a registry can't tie records to it");

  // 2. keys
  const keys = keysFromManifest(man.recordKeys ?? []), host = hostFromManifest(man.host);
  // keys that can sign now: inside their validity window (a compromised key's window ends when the leak may have started)
  const usable = Object.entries(keys).filter(([kid, k]) => !windowIssue(k, kid, now)).length;
  const hostUsable = !!host && (!host.validUntil || Date.parse(host.validUntil) > Date.parse(now)) && Object.entries(host.keys).some(([kid, k]) => !windowIssue(k, kid, now));
  if (!man.recordKeys?.length && !man.host) add("keys", "Signing keys", "warn", "no recordKeys and no managed host: it can't publish signed records");
  else if (!usable && !hostUsable) add("keys", "Signing keys", "fail", "every record key and the managed host's keys are expired, retired or compromised: nothing new can be signed");
  else add("keys", "Signing keys", usable < (man.recordKeys?.length ?? 0) ? "warn" : "pass",
    [man.recordKeys?.length ? `${usable} of ${man.recordKeys.length} record key${man.recordKeys.length === 1 ? "" : "s"} valid now` : "", man.host ? `managed host ${man.host.domain}${hostUsable ? "" : ", not valid now"}` : ""].filter(Boolean).join(", "));
  // 0.68.0: every signature is hybrid. The publisher's own keys and its managed host's are judged separately (0.70.0).
  const lists: [string, typeof man.recordKeys & {}][] = [...(man.recordKeys?.length ? [["its record keys", man.recordKeys] as [string, typeof man.recordKeys & {}]] : []), ...(man.host ? [[`its managed host's keys`, man.host.keys] as [string, typeof man.recordKeys & {}]] : [])];
  if (lists.length) {
    const missing = lists.filter(([, keys]) => !hasLivePqKey(keys, now)).map(([label]) => label);
    add("pq", "Post-quantum key", missing.length ? "fail" : "pass", missing.length
      ? `no ML-DSA-65 or ML-DSA-87 key valid now in ${missing.join(" or ")}: from ${PQ_REQUIRED_FROM} a signature by ES256 alone is refused, so nothing signed with them would verify. Add an AKP key and cosign with it (PROTOCOL.md section 11a)`
      : `${lists.map(([label]) => label).join(" and ")} include an ML-DSA key valid now: records can be signed hybrid`);
  }
  // what a registry would check before storing a record from this publisher: schema, namespace, owner, date, signature
  const inst = man.publisher.institutionId;
  const asRegistry = (x: unknown) => !inst ? ["the manifest names no institution, so its records can't be checked as its own"]
    : (() => { const r = checkPublish(x, (id) => (id === inst ? { publisherId: inst, domain, keys, host, domainVerified: true } : undefined), now); return r.ok ? [] : r.issues; })();

  // 3. hosted profile
  if (!man.profile) add("profile", "Hosted provider profile", "skip", "the manifest doesn't point to a hosted profile");
  else {
    if (!onDomain(man.profile)) add("profile", "Hosted provider profile", "fail", offDomain(man.profile));
    else {
      const p = await get(f, man.profile);
      const pub = PublishedRecord.safeParse(p.json);
      if (p.error || p.status !== 200 || !pub.success) add("profile", "Hosted provider profile", "fail", p.error ?? (p.status !== 200 ? `HTTP ${p.status}` : "it isn't a signed published record"));
      else {
        const bad = [...(pub.data.kind === "provider-profile" ? [] : [`it's a ${pub.data.kind} record, not a provider profile`]), ...asRegistry(p.json),
          ...(ProviderProfile.safeParse(pub.data.record).success ? [] : ["the record isn't a valid provider profile"])];
        add("profile", "Hosted provider profile", bad.length ? "fail" : "pass", bad.length ? bad.join("; ") : `${inst}'s own profile, signed with a listed key, and valid`);
      }
    }
  }

  // 4. hosted records
  if (!man.records) add("records", "Hosted records", "skip", "the manifest doesn't point to hosted records");
  else {
    const where = hostedRecordsUrl(man.records, domain);
    if ("error" in where) add("records", "Hosted records", "fail", where.error);
    else {
      const r = await get(f, where.url), listing = r.json === undefined ? undefined : hostedListing(r.json, domain, where.url);
      // 0.81.0: an index of pages. The check reads the first few pages, each against its index entry, and says so
      if (listing?.ok && "pages" in listing) {
        const shown = listing.pages.slice(0, MAX_PAGES_CHECKED), total = listing.pages.reduce((n, p) => n + p.count, 0), bad: string[] = [];
        for (const page of shown) {
          const pr = await get(f, page.url, {}, MAX_HOSTED_PAGE_BYTES);
          const got = pr.error || pr.status !== 200 ? { ok: false as const, issues: [pr.error ?? `${page.url}: HTTP ${pr.status}`] } : hostedPage(pr.text, page);
          if (!got.ok) { bad.push(got.issues[0]); continue; }
          got.records.slice(0, MAX_RECORDS_CHECKED).forEach((x, i) => { const k = pageKindIssue(page, x); for (const e of [...(k ? [k] : []), ...asRegistry(x)]) bad.push(`${page.url} #${i}: ${e}`); });
        }
        add("records", "Hosted records", bad.length ? "fail" : "pass", bad.length ? `${bad.length} problem${bad.length === 1 ? "" : "s"}: ${bad.slice(0, 3).join("; ")}`
          : `an index of ${listing.pages.length} page${listing.pages.length === 1 ? "" : "s"} (${total} records); ${shown.length === listing.pages.length ? "every page" : `the first ${shown.length}`} checked: each matches its index entry, and each record is ${inst}'s own, valid, and signed with a listed key`);
      } else if (r.error || r.status !== 200 || !listing?.ok || !("records" in listing)) add("records", "Hosted records", "fail", r.error ?? (r.status !== 200 ? `HTTP ${r.status}` : listing && !listing.ok ? listing.issues[0] : "not JSON"));
      else {
        const list = listing, checked = list.records.slice(0, MAX_RECORDS_CHECKED); const bad = checked.map((x, i) => asRegistry(x).map((e) => `#${i}: ${e}`)).flat();
        const which = checked.length === list.records.length ? "each" : `the first ${checked.length} checked, each`;
        add("records", "Hosted records", bad.length ? "fail" : "pass", bad.length ? `${bad.length} problem${bad.length === 1 ? "" : "s"}: ${bad.slice(0, 3).join("; ")}` : `${list.records.length} record${list.records.length === 1 ? "" : "s"}, ${which} ${inst}'s own, valid, and signed with a listed key`);
      }
    }
  }

  // 5. request signing on a credentialed REST operation: an unsigned call must be refused
  const rest = man.bindings.find((b) => b.transport === "rest");
  const listed = new Set(man.capabilities.map((c) => c.name as string));
  // a POST if there is one, so the request is a plain unsigned write
  const candidates = (Object.entries(OPERATIONS) as [keyof typeof OPERATIONS, { capability: string; rest: string }][])
    .filter(([name, o]) => listed.has(o.capability) && !OPERATION_ACCESS[name].open && !o.rest.includes("{"));
  const credentialed = candidates.find(([, o]) => o.rest.startsWith("POST ")) ?? candidates[0];
  if (!rest || !credentialed) add("signing", "Unsigned calls refused", "skip", !rest ? "no REST binding" : "no credentialed operation without a path parameter to try");
  else if (!onDomain(rest.endpoint)) add("signing", "Unsigned calls refused", "warn", offDomain(rest.endpoint));
  else {
    const [method, path] = credentialed[1].rest.split(" ");
    const r = await get(f, `${rest.endpoint.replace(/\/$/, "")}${path}`, { method, headers: { "content-type": "application/json" }, body: "{}" });
    // refused for the right reason: 401 or 403, or a 400 whose protocol error says a header or signature is missing.
    // Any other 400 may be the API rejecting the empty body, which says nothing about whether it checks signatures.
    const code = (r.json as { error?: { code?: string } } | undefined)?.error?.code;
    const forSignature = r.status === 401 || r.status === 403 || (r.status === 400 && (code === "protocol.missing_header" || code === "protocol.invalid_signature"));
    if (r.error) add("signing", "Unsigned calls refused", "fail", r.error);
    else if (forSignature) add("signing", "Unsigned calls refused", "pass", `${method} ${path} without a signature was refused with HTTP ${r.status}${code ? ` (${code})` : ""}`);
    else if (r.status === 400) add("signing", "Unsigned calls refused", "warn", `${method} ${path} without a signature got HTTP 400${code ? ` (${code})` : ""}, but not for a missing signature, so it's unclear that signatures are checked`);
    else add("signing", "Unsigned calls refused", "fail", `${method} ${path} without a signature returned HTTP ${r.status}; it should be refused`);
  }

  // 6. MCP
  const mcp = man.bindings.find((b) => b.transport === "mcp");
  if (!mcp) add("mcp", "MCP endpoint", "skip", "no MCP binding in the manifest");
  else if (!onDomain(mcp.endpoint)) add("mcp", "MCP endpoint", "warn", offDomain(mcp.endpoint));
  else {
    const rpc = (id: number, method: string, params: object) => get(f, mcp.endpoint, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
    // a reply is JSON, or a text/event-stream whose data lines carry the JSON-RPC message (streamable HTTP)
    const message = (r: { json?: unknown; text: string }): { result?: Record<string, unknown>; error?: { message?: string } } | undefined => {
      if (r.json !== undefined) return r.json as never;
      const data = r.text.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).filter(Boolean);
      for (const d of data.reverse()) { try { return JSON.parse(d); } catch { /* not JSON */ } }
      return undefined;
    };
    const init = await rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "pfp-integration-check", version: "1" } });
    const initMsg = init.error || init.status !== 200 ? undefined : message(init);
    const tools = initMsg?.result ? await rpc(2, "tools/list", {}) : undefined;
    const list = tools ? (message(tools)?.result as { tools?: { name: string }[] } | undefined)?.tools : undefined;
    if (init.error || init.status !== 200) add("mcp", "MCP endpoint", "fail", init.error ?? `initialize returned HTTP ${init.status}`);
    else if (!initMsg?.result) add("mcp", "MCP endpoint", "fail", initMsg?.error ? `initialize returned an error: ${initMsg.error.message ?? "no message"}` : "initialize didn't return a JSON-RPC result");
    else if (!list) add("mcp", "MCP endpoint", "fail", "initialize answered, but tools/list didn't return a list of tools");
    else add("mcp", "MCP endpoint", "pass", `answers initialize and lists ${list.length} tool${list.length === 1 ? "" : "s"}${list.length ? `: ${list.slice(0, 6).map((t) => t.name).join(", ")}` : ""}`);
  }

  // 7. UCP
  const ucpUrl = man.ucp ?? `https://${domain}/.well-known/ucp`;
  const u = onDomain(ucpUrl) ? await get(f, ucpUrl) : { status: 0, text: "", error: offDomain(ucpUrl), json: undefined };
  if (!onDomain(ucpUrl)) add("ucp", "UCP profile", "warn", offDomain(ucpUrl));
  else if (!man.ucp && (u.status === 404 || u.error)) add("ucp", "UCP profile", "skip", "no UCP profile: the manifest names none and /.well-known/ucp isn't served");
  else if (u.error || u.status !== 200 || !u.json) add("ucp", "UCP profile", "fail", u.error ?? `${ucpUrl} returned HTTP ${u.status}`);
  else {
    const issues = ucpProfileIssues(u.json as never);
    const services = (u.json as { ucp?: { services?: unknown } }).ucp?.services;
    const declares = !!services && typeof services === "object" && Object.hasOwn(services, UCP_SERVICE);
    add("ucp", "UCP profile", issues.length ? "fail" : declares ? "pass" : "warn", issues.length ? issues.slice(0, 3).join("; ") : declares ? `valid, and declares ${UCP_SERVICE}` : `valid, but doesn't declare the PFP service ${UCP_SERVICE}`);
  }

  // 7b. A2A: the Agent Card the manifest names, checked against A2A 1.0's required members
  if (!man.a2a) add("a2a", "A2A Agent Card", "skip", "the manifest names no A2A Agent Card");
  else if (!onDomain(man.a2a)) add("a2a", "A2A Agent Card", "warn", offDomain(man.a2a));
  else {
    const a = await get(f, man.a2a);
    const issues = a.error || a.status !== 200 || a.json === undefined ? undefined : a2aAgentCardIssues(a.json);
    if (!issues) add("a2a", "A2A Agent Card", "fail", a.error ?? (a.status !== 200 ? `${man.a2a} returned HTTP ${a.status}` : `${man.a2a} isn't JSON`));
    else {
      const skills = (a.json as { skills?: { id?: string }[] }).skills ?? [];
      add("a2a", "A2A Agent Card", issues.length ? "fail" : "pass", issues.length ? issues.slice(0, 3).join("; ") : `valid for A2A 1.0, with ${skills.length} skill${skills.length === 1 ? "" : "s"}${skills.length ? `: ${skills.slice(0, 6).map((s) => s.id).join(", ")}` : ""}`);
    }
  }

  // 7c. Web Bot Auth, for information: a key directory, if the domain publishes one, is a JWK Set its bots sign with
  const dirUrl = `https://${domain}${HTTP_SIGNATURES_DIRECTORY_PATH}`;
  const wd = await get(f, dirUrl, { headers: { accept: `${HTTP_SIGNATURES_DIRECTORY_MEDIA_TYPE}, application/json` } });
  if (looksLikeLoginGate(wd.location)) add("web-bot-auth", "Web Bot Auth key directory", "skip", `${HTTP_SIGNATURES_DIRECTORY_PATH} isn't served: it redirects to a login gate (fine if the domain doesn't publish one)`);
  else if (wd.status === 404 || (wd.error && wd.status === 0)) add("web-bot-auth", "Web Bot Auth key directory", "skip", `no ${HTTP_SIGNATURES_DIRECTORY_PATH}: only needed by a domain whose agents sign requests to websites`);
  else if (wd.error || wd.status !== 200 || wd.json === undefined) add("web-bot-auth", "Web Bot Auth key directory", "warn", wd.error ?? (wd.status !== 200 ? `${dirUrl} returned HTTP ${wd.status}` : `${dirUrl} isn't JSON`));
  else {
    const issues = httpMessageSignaturesDirectoryIssues(wd.json, Math.floor(Date.parse(now) / 1000));
    const type = (wd.contentType ?? "").split(";")[0].trim().toLowerCase();
    if (type !== HTTP_SIGNATURES_DIRECTORY_MEDIA_TYPE) issues.push(`it's served as ${type || "no media type"}, not ${HTTP_SIGNATURES_DIRECTORY_MEDIA_TYPE}`);
    const n = ((wd.json as { keys?: unknown[] }).keys ?? []).length;
    add("web-bot-auth", "Web Bot Auth key directory", issues.length ? "warn" : "pass", issues.length ? issues.slice(0, 3).join("; ") : `a JWK Set of ${n} key${n === 1 ? "" : "s"}, each kid its thumbprint, served as ${HTTP_SIGNATURES_DIRECTORY_MEDIA_TYPE}`);
  }

  // 8. Poppy, and this protocol's mandate extension
  const pp = await get(f, `https://${domain}/.well-known/poppy.json`);
  if (looksLikeLoginGate(pp.location)) add("poppy", "Poppy", "skip", "/.well-known/poppy.json isn't served: it redirects to a login gate (fine if the domain doesn't offer Poppy)");
  else if (pp.status === 404 || (pp.error && pp.status === 0)) add("poppy", "Poppy", "skip", "no /.well-known/poppy.json");
  else if (pp.error || pp.status !== 200 || !pp.json) add("poppy", "Poppy", "fail", pp.error ?? `poppy.json returned HTTP ${pp.status}`);
  else {
    const doc = pp.json as { protocol_version?: string; organization?: { name?: string; domain?: string }; agent?: unknown; apis?: unknown; web?: unknown; extensions?: Record<string, unknown[]> };
    // Poppy 1.0's poppy.schema.json: protocol_version and organization (name and domain) are required, and at least one of agent, apis and web
    const poppyProblems = [
      ...(doc.protocol_version ? [] : ["poppy.json has no protocol_version"]),
      ...(typeof doc.organization?.name === "string" && doc.organization.name ? [] : ["poppy.json has no organization.name"]),
      ...(doc.organization?.domain === domain ? [] : [`poppy.json's organization.domain is ${doc.organization?.domain ?? "missing"}, not ${domain}`]),
      ...(doc.agent != null || doc.apis != null || doc.web != null ? [] : ["poppy.json lists none of agent, apis and web"]),
    ];
    add("poppy", "Poppy", poppyProblems.length ? "fail" : "pass", poppyProblems.length ? poppyProblems.join("; ") : `poppy.json is served, protocol ${doc.protocol_version}`);
    // 8a. For information: Poppy's ucp extension (1.0, section 2) puts the UCP profile at organization.domain's
    // /.well-known/ucp, so a poppy.json that lists it should agree with the profile the PFP manifest names and serves
    if (!doc.extensions?.[POPPY_UCP_EXTENSION]) add("poppy-ucp", "UCP over Poppy", "skip", `poppy.json doesn't list the ${POPPY_UCP_EXTENSION} extension`);
    else {
      const want = poppyUcpProfileUrl(doc.organization?.domain ?? domain), served = ucpUrl === want && u.status === 200 && !!u.json;
      const ucpProblems = [
        ...((doc.extensions[POPPY_UCP_EXTENSION] ?? []).some((e) => (e as { version?: string })?.version === POPPY_UCP_VERSION) ? [] : [`it lists ${POPPY_UCP_EXTENSION} without a version ${POPPY_UCP_VERSION} entry`]),
        ...(ucpUrl !== want ? [`the PFP manifest's UCP profile is ${ucpUrl}, but Poppy agents fetch it at ${want}`] : served ? [] : [`no valid UCP profile is served at ${want}`]),
      ];
      add("poppy-ucp", "UCP over Poppy", ucpProblems.length ? "warn" : "pass", ucpProblems.length ? ucpProblems.join("; ") : `lists ${POPPY_UCP_EXTENSION} version ${POPPY_UCP_VERSION}, and the UCP profile is served at ${want}`);
    }
    const entries = doc.extensions?.[POPPY_MANDATE_EXTENSION];
    const takesMandates = !!man.mandates;
    if (!entries) add("poppy-mandate", "Mandates over Poppy", takesMandates ? "warn" : "skip",
      takesMandates ? `the manifest takes mandates, but poppy.json doesn't list ${POPPY_MANDATE_EXTENSION}, so Poppy agents can't send them` : "the provider doesn't take mandates");
    else {
      const v1 = Array.isArray(entries) ? entries.find((e) => (e as { version?: string })?.version === "1") : undefined;
      const parsedEntry = v1 ? PoppyMandateExtensionEntry.safeParse(v1) : undefined;
      if (!parsedEntry?.success) add("poppy-mandate", "Mandates over Poppy", "fail", `${POPPY_MANDATE_EXTENSION} is listed, but without a valid version 1 entry (version, formats, manifest)`);
      else {
        const e = parsedEntry.data, taken = man.mandates?.formats.map((x) => x.replace(/-es256$/, "")) ?? [];
        const problems = [
          ...(onDomain(e.manifest) ? [] : [`its manifest, ${e.manifest}, isn't on ${domain}`]),
          // the extension's claims ride in Poppy operations, so the provider must also offer the Operations extension, version 3
          ...((doc.extensions?.operations ?? []).some((o) => (o as { version?: string })?.version === "3") ? [] : ["poppy.json doesn't list the operations extension, version 3, which carries the claims to sign"]),
          ...(!taken.length ? ["the PFP manifest doesn't take mandates"] : e.formats.filter((x) => !taken.includes(x)).map((x) => `it lists ${x}, which the PFP manifest doesn't take`)),
        ];
        add("poppy-mandate", "Mandates over Poppy", problems.length ? "fail" : "pass", problems.length ? problems.join("; ") : `lists ${POPPY_MANDATE_EXTENSION} version 1, with formats the PFP manifest takes`);
      }
    }
  }
  return done();
}
