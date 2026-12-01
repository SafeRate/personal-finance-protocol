/**
 * The integration checker: given a provider's domain, it reads what the provider serves and says, check by check,
 * whether an agent, a router and a registry could work with it. It covers the PFP manifest, signing keys, the hosted
 * profile and records, request signing on credentialed calls, MCP, UCP, and Poppy with this protocol's mandate
 * extension. Every check passes, fails, warns, or is skipped with the reason, in plain words.
 *
 * It only reads, except for one deliberate unsigned request to a credentialed operation, to see it refused. It follows
 * no redirects, caps every response, and times out. `fetch` is passed in, so the same code runs from the command line
 * (scripts/check-integration.ts), from the API, and in tests.
 */
import { Manifest, OPERATIONS } from "../protocol/protocol";
import { OPERATION_ACCESS } from "../protocol/security";
import { PublishedRecord, keysFromManifest, hostFromManifest, verifyPublished, hostedRecordList, hostedRecordsUrl } from "../protocol/registry";
import { ProviderProfile } from "../protocol/providers";
import { ucpProfileIssues, UCP_SERVICE } from "../protocol/ucp";
import { PoppyMandateExtensionEntry, POPPY_MANDATE_EXTENSION } from "../protocol/poppy";
import { Hostname } from "../core/primitives";

export type CheckStatus = "pass" | "fail" | "warn" | "skip";
export type Check = { id: string; title: string; status: CheckStatus; detail: string };
export type IntegrationReport = { domain: string; checkedAt: string; summary: Record<CheckStatus, number>; checks: Check[] };
/** What the checker needs from fetch: a URL and init in, a Response out. */
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const MAX_BYTES = 2 * 1024 * 1024, TIMEOUT_MS = 8000;

/** Fetches with no redirects, a timeout and a size cap; JSON parsed when it parses. */
async function get(f: Fetcher, url: string, init: RequestInit = {}): Promise<{ status: number; json?: unknown; text: string; error?: string }> {
  let res: Response;
  try { res = await f(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json", ...(init.headers ?? {}) } }); }
  catch (e) { return { status: 0, text: "", error: `couldn't reach ${url}: ${e instanceof Error ? e.message : String(e)}` }; }
  if (res.status >= 300 && res.status < 400) return { status: res.status, text: "", error: `${url} redirects to ${res.headers.get("location") ?? "somewhere else"}; it must be served at that address` };
  const text = await res.text();
  if (text.length > MAX_BYTES) return { status: res.status, text: "", error: `${url} is over ${MAX_BYTES} bytes` };
  let json: unknown;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
}

/** Runs every check against a domain. */
export async function checkIntegration(domainInput: string, f: Fetcher, now: string = new Date().toISOString()): Promise<IntegrationReport> {
  const checks: Check[] = [];
  const add = (id: string, title: string, status: CheckStatus, detail: string) => checks.push({ id, title, status, detail });
  const domain = domainInput.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const done = (): IntegrationReport => ({ domain, checkedAt: now, checks,
    summary: { pass: checks.filter((c) => c.status === "pass").length, fail: checks.filter((c) => c.status === "fail").length, warn: checks.filter((c) => c.status === "warn").length, skip: checks.filter((c) => c.status === "skip").length } });
  if (!Hostname.safeParse(domain).success) { add("domain", "A domain to check", "fail", `${domainInput} isn't a domain name, such as lender.example`); return done(); }
  // Only the checked domain and its subdomains are contacted: a manifest can't point the checker at someone else's server.
  const onDomain = (url: string) => { try { const u = new URL(url); return u.protocol === "https:" && (u.hostname === domain || u.hostname.endsWith(`.${domain}`)); } catch { return false; } };
  const offDomain = (url: string) => `${url} isn't on ${domain} or a subdomain of it over https, so it wasn't contacted`;

  // 1. the manifest
  const m = await get(f, `https://${domain}/.well-known/personal-finance.json`);
  if (m.error || m.status !== 200) { add("manifest", "PFP manifest", "fail", m.error ?? `https://${domain}/.well-known/personal-finance.json returned HTTP ${m.status}`); return done(); }
  const parsed = Manifest.safeParse(m.json);
  if (!parsed.success) { add("manifest", "PFP manifest", "fail", `the manifest isn't valid: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`); return done(); }
  const man = parsed.data;
  add("manifest", "PFP manifest", "pass", `valid, with ${man.capabilities.length} capabilit${man.capabilities.length === 1 ? "y" : "ies"}: ${man.capabilities.map((c) => c.name.split(".").at(-1)).join(", ")}`);
  add("institution", "Names its institution", man.publisher.institutionId ? "pass" : "warn",
    man.publisher.institutionId ? `publishes as ${man.publisher.institutionId}` : "the manifest names no publisher.institutionId, so a registry can't tie records to it");

  // 2. keys
  const keys = keysFromManifest(man.recordKeys ?? []), host = hostFromManifest(man.host);
  if (!man.recordKeys?.length && !man.host) add("keys", "Signing keys", "warn", "no recordKeys and no managed host: it can't publish signed records");
  else add("keys", "Signing keys", "pass", [man.recordKeys?.length ? `${man.recordKeys.length} record key${man.recordKeys.length === 1 ? "" : "s"}` : "", man.host ? `managed host ${man.host.domain}` : ""].filter(Boolean).join(", "));

  // 3. hosted profile
  if (!man.profile) add("profile", "Hosted provider profile", "skip", "the manifest doesn't point to a hosted profile");
  else {
    const h = new URL(man.profile).hostname;
    if (h !== domain && !h.endsWith(`.${domain}`)) add("profile", "Hosted provider profile", "fail", `the profile is on ${h}, not ${domain} or a subdomain of it`);
    else {
      const p = await get(f, man.profile);
      const pub = PublishedRecord.safeParse(p.json);
      if (p.error || p.status !== 200 || !pub.success) add("profile", "Hosted provider profile", "fail", p.error ?? (p.status !== 200 ? `HTTP ${p.status}` : "it isn't a signed published record"));
      else {
        const bad = [...verifyPublished(pub.data, keys, host, now), ...(ProviderProfile.safeParse(pub.data.record).success ? [] : ["the record isn't a valid provider profile"])];
        add("profile", "Hosted provider profile", bad.length ? "fail" : "pass", bad.length ? bad.join("; ") : "signed with a listed key, and valid");
      }
    }
  }

  // 4. hosted records
  if (!man.records) add("records", "Hosted records", "skip", "the manifest doesn't point to hosted records");
  else {
    const where = hostedRecordsUrl(man.records, domain);
    if ("error" in where) add("records", "Hosted records", "fail", where.error);
    else {
      const r = await get(f, where.url), list = r.json === undefined ? undefined : hostedRecordList(r.json);
      if (r.error || r.status !== 200 || !list?.ok) add("records", "Hosted records", "fail", r.error ?? (r.status !== 200 ? `HTTP ${r.status}` : list && !list.ok ? list.issues[0] : "not JSON"));
      else {
        const bad = list.records.map((x, i) => { const p = PublishedRecord.safeParse(x); return p.success ? verifyPublished(p.data, keys, host, now).map((e) => `#${i}: ${e}`) : [`#${i}: not a published record`]; }).flat();
        add("records", "Hosted records", bad.length ? "fail" : "pass", bad.length ? `${bad.length} problem${bad.length === 1 ? "" : "s"}: ${bad.slice(0, 3).join("; ")}` : `${list.records.length} record${list.records.length === 1 ? "" : "s"}, every one signed with a listed key`);
      }
    }
  }

  // 5. request signing on a credentialed REST operation: an unsigned call must be refused
  const rest = man.bindings.find((b) => b.transport === "rest");
  const listed = new Set(man.capabilities.map((c) => c.name as string));
  const credentialed = (Object.entries(OPERATIONS) as [keyof typeof OPERATIONS, { capability: string; rest: string }][])
    .find(([name, o]) => listed.has(o.capability) && !OPERATION_ACCESS[name].open && !o.rest.includes("{"));
  if (!rest || !credentialed) add("signing", "Unsigned calls refused", "skip", !rest ? "no REST binding" : "no credentialed operation without a path parameter to try");
  else if (!onDomain(rest.endpoint)) add("signing", "Unsigned calls refused", "warn", offDomain(rest.endpoint));
  else {
    const [method, path] = credentialed[1].rest.split(" ");
    const r = await get(f, `${rest.endpoint.replace(/\/$/, "")}${path}`, { method, headers: { "content-type": "application/json" }, body: "{}" });
    if (r.error) add("signing", "Unsigned calls refused", "fail", r.error);
    else add("signing", "Unsigned calls refused", r.status === 400 || r.status === 401 || r.status === 403 ? "pass" : "fail",
      r.status === 400 || r.status === 401 || r.status === 403 ? `${method} ${path} without a signature was refused with HTTP ${r.status}` : `${method} ${path} without a signature returned HTTP ${r.status}; it should be refused`);
  }

  // 6. MCP
  const mcp = man.bindings.find((b) => b.transport === "mcp");
  if (!mcp) add("mcp", "MCP endpoint", "skip", "no MCP binding in the manifest");
  else if (!onDomain(mcp.endpoint)) add("mcp", "MCP endpoint", "warn", offDomain(mcp.endpoint));
  else {
    const rpc = (id: number, method: string, params: object) => get(f, mcp.endpoint, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
    const init = await rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "pfp-integration-check", version: "1" } });
    const tools = init.error || init.status !== 200 ? undefined : await rpc(2, "tools/list", {});
    const list = (tools?.json as { result?: { tools?: { name: string }[] } } | undefined)?.result?.tools;
    if (init.error || init.status !== 200) add("mcp", "MCP endpoint", "fail", init.error ?? `initialize returned HTTP ${init.status}`);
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
    const declares = JSON.stringify((u.json as { ucp?: { services?: unknown } }).ucp?.services ?? {}).includes(UCP_SERVICE);
    add("ucp", "UCP profile", issues.length ? "fail" : declares ? "pass" : "warn", issues.length ? issues.slice(0, 3).join("; ") : declares ? `valid, and declares ${UCP_SERVICE}` : `valid, but doesn't declare the PFP service ${UCP_SERVICE}`);
  }

  // 8. Poppy, and this protocol's mandate extension
  const pp = await get(f, `https://${domain}/.well-known/poppy.json`);
  if (pp.status === 404 || (pp.error && pp.status === 0)) add("poppy", "Poppy", "skip", "no /.well-known/poppy.json");
  else if (pp.error || pp.status !== 200 || !pp.json) add("poppy", "Poppy", "fail", pp.error ?? `poppy.json returned HTTP ${pp.status}`);
  else {
    const doc = pp.json as { protocol_version?: string; organization?: { domain?: string }; extensions?: Record<string, unknown[]> };
    const orgOk = doc.organization?.domain === domain;
    add("poppy", "Poppy", doc.protocol_version && orgOk ? "pass" : "fail",
      !doc.protocol_version ? "poppy.json has no protocol_version" : !orgOk ? `poppy.json's organization.domain is ${doc.organization?.domain ?? "missing"}, not ${domain}` : `poppy.json is served, protocol ${doc.protocol_version}`);
    const entries = doc.extensions?.[POPPY_MANDATE_EXTENSION];
    const takesMandates = !!man.mandates;
    if (!entries) add("poppy-mandate", "Mandates over Poppy", takesMandates ? "warn" : "skip",
      takesMandates ? `the manifest takes mandates, but poppy.json doesn't list ${POPPY_MANDATE_EXTENSION}, so Poppy agents can't send them` : "the provider doesn't take mandates");
    else {
      const v1 = Array.isArray(entries) ? entries.find((e) => (e as { version?: string })?.version === "1") : undefined;
      const ok = v1 && PoppyMandateExtensionEntry.safeParse(v1).success;
      add("poppy-mandate", "Mandates over Poppy", ok ? "pass" : "fail", ok ? `lists ${POPPY_MANDATE_EXTENSION} version 1` : `${POPPY_MANDATE_EXTENSION} is listed, but without a valid version 1 entry (version, formats, manifest)`);
    }
  }
  return done();
}
