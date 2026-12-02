/**
 * Declaring PFP in a Universal Commerce Protocol profile (UCP 2026-08-25): a PFP manifest maps to a UCP business profile
 * with PFP as the service org.personalfinanceprotocol.finance, each capability under it, the schemas served from
 * personalfinanceprotocol.org (the host UCP binds the namespace to), and the publisher's keys as thumbprinted JWKs.
 * The project serves its own profile and the schemas.
 */
import { readFileSync } from "node:fs";
import worker from "../workers/api/src/index";
import { ucpProfile, ucpProfileIssues, ucpCapabilityName, jwkThumbprint, ucpDocuments, ucpOpenApi, ucpOpenRpc, UCP_VERSION, UCP_SERVICE } from "../src/protocol/ucp";
import { Manifest, OPERATIONS, CAPABILITIES } from "../src/protocol/protocol";
import { a2aAgentCard, a2aAgentCardIssues, A2A_PROTOCOL_VERSION, A2A_PFP_BINDINGS, A2A_WORKFLOWS, type A2aAgentCard } from "../src/protocol/a2a";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

const manifest = JSON.parse(readFileSync("examples/well-known/personal-finance.json", "utf8"));
report(Manifest.safeParse(manifest).success, "setup: the example PFP manifest is valid");
const profile = ucpProfile({ ...manifest, recordKeys: [{ kid: "records-1", jwk: { kty: "EC", crv: "P-256", x: "f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU", y: "x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0" } }] });

// ---- 1. the profile
report(ucpProfileIssues(profile).length === 0, "profile: a valid UCP 2026-08-25 business profile", ucpProfileIssues(profile).join("; "));
report(profile.ucp.version === UCP_VERSION && Object.keys(profile.ucp.services)[0] === UCP_SERVICE, "profile: PFP is the service org.personalfinanceprotocol.finance");
const transports = profile.ucp.services[UCP_SERVICE].map((s) => s.transport);
report(manifest.bindings.every((b: { transport: string }) => transports.includes(b.transport as never)), "profile: each PFP binding is a transport of the service");
report(profile.ucp.services[UCP_SERVICE].filter((s) => s.transport === "rest" || s.transport === "mcp").every((s) => "schema" in s && s.schema), "profile: REST and MCP transports give their schemas (OpenAPI, OpenRPC)");
const pfpCaps = Object.entries(profile.ucp.capabilities).filter(([n]) => n !== "dev.ucp.common.identity_linking");
report(pfpCaps.every(([n]) => n.startsWith(`${UCP_SERVICE}.`)) && Object.keys(profile.ucp.capabilities).includes(ucpCapabilityName("org.personalfinanceprotocol.products")),
  "profile: capabilities are {reverse-domain}.{service}.{capability}, e.g. org.personalfinanceprotocol.finance.products");
report(pfpCaps.flatMap(([, c]) => c).every((c) => new URL(c.schema).hostname === "personalfinanceprotocol.org"), "profile: schemas live on personalfinanceprotocol.org, the host the namespace binds to");
{ // the example manifest describes sign-in at the top level (auth), with no marker on its bindings: they take sign-in
  const scopes = Object.keys((profile.ucp.capabilities["dev.ucp.common.identity_linking"]?.[0] as { config?: { scopes?: object } } | undefined)?.config?.scopes ?? {});
  report(manifest.bindings.every((b: { auth?: string }) => !b.auth) && scopes.includes("org.personalfinanceprotocol.finance.applications:apply") && ucpProfileIssues(profile).length === 0,
    "identity linking: a manifest whose sign-in is described at the top level gets it, for its gated scopes", scopes.join(", "));
}
report(profile.keys.length === 1 && profile.keys[0].kid === jwkThumbprint(profile.keys[0] as never) && profile.keys[0].kid.length === 43 && profile.keys[0].alg === "ES256",
  "profile: the publisher's keys, as JWKs with RFC 7638 thumbprint kids");
report(JSON.stringify(profile.ucp.payment_handlers) === "{}", "profile: payment handlers, required by UCP, are empty: PFP moves no payments");

// ---- 2. what the checker refuses
report(ucpProfileIssues({ ...profile, ucp: { ...profile.ucp, capabilities: { "dev.ucp.finance.products": profile.ucp.capabilities[ucpCapabilityName("org.personalfinanceprotocol.products")] } } }).some((x) => x.includes("dev.ucp.* schemas come from ucp.dev")),
  "checker: PFP can't pass its capabilities off as dev.ucp.*: the schema host wouldn't bind");
report(ucpProfileIssues({ ...profile, ucp: { ...profile.ucp, capabilities: { [`${UCP_SERVICE}.products`]: [{ version: "2026-11-18", spec: "https://x.example/spec", schema: "https://evil.example/products.json" }] } } }).some((x) => x.includes("reverse to a prefix")),
  "checker: a schema on another host doesn't bind to the name");
report(ucpProfileIssues({ ...profile, ucp: { ...profile.ucp, payment_handlers: undefined } }).some((x) => x.includes("payment_handlers")), "checker: payment handlers are required, even empty");

// ---- 3. sign-in: binding auth markers and UCP identity linking
const caps = (names: string[]) => names.map((n) => ({ name: `org.personalfinanceprotocol.${n}`, version: "2026-11-18", spec: `https://personalfinanceprotocol.org/spec/2026-11-18/${n}` }));
const base = { protocol: "personal-finance", schemaVersion: "0.61.1", publisher: { name: "Example Publisher", url: "https://publisher.example" }, capabilities: caps(["estimates", "applications"]),
  auth: { issuer: "https://publisher.example", scopes: ["finance:apply", "finance:read"] }, mandates: { formats: ["webauthn"], keyDiscovery: "person-key-binding" } };
report(!Manifest.safeParse({ ...base, auth: undefined, capabilities: caps(["estimates"]), bindings: [{ transport: "mcp", endpoint: "https://publisher.example/mcp", auth: "optional" }] }).success, "bindings: one that takes sign-in needs auth");
const two = ucpProfile({ ...base, bindings: [{ transport: "mcp", endpoint: "https://publisher.example/mcp/account", auth: "required" }, { transport: "mcp", endpoint: "https://publisher.example/mcp", auth: "none" }] } as never);
const mcpEntries = two.ucp.services[UCP_SERVICE].filter((s) => s.transport === "mcp");
report(mcpEntries.length === 1 && mcpEntries[0].endpoint === "https://publisher.example/mcp", "two endpoints: one MCP entry, the open one, since UCP can't say an endpoint needs sign-in");
report(!two.ucp.capabilities["dev.ucp.common.identity_linking"], "two endpoints: the chosen one is open, so the profile declares no identity linking (signing in there would do nothing)");
const one = ucpProfile({ ...base, bindings: [{ transport: "mcp", endpoint: "https://publisher.example/mcp/account", auth: "required" }, { transport: "mcp", endpoint: "https://publisher.example/mcp", auth: "optional" }] } as never);
const il = (one.ucp.capabilities["dev.ucp.common.identity_linking"]?.[0] as { config: { scopes: Record<string, unknown> } } | undefined)?.config.scopes ?? {};
report(Object.keys(il).includes("org.personalfinanceprotocol.finance.applications:apply") && !Object.keys(il).some((s) => s.includes(".estimates:")),
  "identity linking: applications are gated by a scope; estimates stay open (guest access)", Object.keys(il).join(", "));
report(ucpProfileIssues(one).length === 0, "identity linking: the profile is valid, with UCP's own capability (schema on ucp.dev)", ucpProfileIssues(one).join("; "));
report(one.ucp.services[UCP_SERVICE].length === 1 && one.ucp.services[UCP_SERVICE][0].endpoint === "https://publisher.example/mcp" && !!one.ucp.capabilities["dev.ucp.common.identity_linking"],
  "one endpoint, sign-in optional: it's the entry, and identity linking says how to sign in for the gated scopes");
const onlyRequired = ucpProfile({ ...base, bindings: [{ transport: "mcp", endpoint: "https://publisher.example/mcp/account", auth: "required" }] } as never);
report(!!onlyRequired.ucp.capabilities["dev.ucp.common.identity_linking"], "identity linking: declared when the only endpoint requires sign-in");
const open = ucpProfile({ ...base, capabilities: caps(["estimates"]) as never, auth: undefined, mandates: undefined, bindings: [{ transport: "mcp", endpoint: "https://publisher.example/mcp", auth: "none" }] } as never);
report(!open.ucp.capabilities["dev.ucp.common.identity_linking"], "open only: no identity linking");
report(ucpProfileIssues({ ...one, ucp: { ...one.ucp, capabilities: { ...one.ucp.capabilities, "dev.ucp.common.identity_linking": [{ ...one.ucp.capabilities["dev.ucp.common.identity_linking"][0], config: { scopes: { "org.personalfinanceprotocol.finance.watches:read": {} } } }] } } } as never).some((x) => x.includes("doesn't list")),
  "checker: a scope for a capability the profile doesn't list is flagged (platforms would ignore it)");

// ---- 4. the documents
const docs = ucpDocuments();
const products = docs["schemas/products.json"] as { $id: string; $defs: Record<string, unknown> };
report(products.$id.endsWith("/schemas/products.json") && "search_products.request" in products.$defs && "search_products.response" in products.$defs, "documents: each capability's schema has its operations' requests and responses");
const openapi = ucpOpenApi() as { paths: Record<string, Record<string, { operationId: string }>> };
report(Object.keys(OPERATIONS).every((op) => Object.values(openapi.paths).some((p) => Object.values(p).some((m) => m.operationId === op))), "documents: the OpenAPI binding has every operation");
{ // every path placeholder is declared, headers are listed, and only open operations go without a token
  type Op = { operationId: string; parameters: { name: string; in: string; required: boolean }[]; security: object[] };
  const ops = Object.entries(openapi.paths).flatMap(([path, methods]) => Object.values(methods as unknown as Record<string, Op>).map((m) => ({ path, ...m })));
  const undeclared = ops.filter((o) => [...o.path.matchAll(/\{([A-Za-z.]+)\}/g)].some((m) => !o.parameters.some((p) => p.in === "path" && p.name === m[1] && p.required)));
  const search = ops.find((o) => o.operationId === "search_products")!, getApp = ops.find((o) => o.operationId === "get_application")!, lock = ops.find((o) => o.operationId === "request_lock")!;
  const req = (o: Op, n: string) => o.parameters.find((p) => p.in === "header" && p.name === n)?.required;
  report(!undeclared.length && req(search, "Signature") === false && req(getApp, "Signature") === true && req(lock, "Idempotency-Key") === true && req(getApp, "Idempotency-Key") === undefined
    && search.security.some((x) => !Object.keys(x).length) && !getApp.security.some((x) => !Object.keys(x).length) && ops.find((o) => o.operationId === "get_record")!.parameters.some((p) => p.in === "query" && p.name === "revision")
    && !getApp.parameters.some((p) => p.in === "query" && p.name === "applicationId"),
    "documents: OpenAPI declares path, query and header parameters, and a token except on open operations", JSON.stringify(undeclared.map((o) => o.operationId)));
}

{ // responses: the envelope around the operation's response, and protocol errors as 4xx with the protocol-error body
  type Resp = { $ref?: string; content?: { "application/json": { schema: { allOf?: { $ref?: string; properties?: { data?: { $ref: string } } }[] } } } };
  type Op = { operationId: string; parameters: { name: string; in: string; schema: { type?: string } }[]; responses: Record<string, Resp>; description?: string };
  const full = ucpOpenApi() as unknown as { paths: Record<string, Record<string, Op>>; components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[] }>; responses: Record<string, Resp> } };
  const ops = Object.values(full.paths).flatMap((p) => Object.values(p));
  const ok = (o: Op) => o.responses["200"].content!["application/json"].schema.allOf!;
  const env = full.components.schemas.Envelope, perr = full.components.schemas.ProtocolError;
  report(ops.every((o) => ok(o)[0].$ref === "#/components/schemas/Envelope" && ok(o)[1].properties!.data!.$ref.endsWith(`#/$defs/${o.operationId}.response`))
    && ["protocol", "requestId", "status"].every((k) => env.required?.includes(k)) && !!env.properties?.messages,
    "OpenAPI: every 200 is the protocol's envelope, with the operation's response as data");
  const getApp = ops.find((o) => o.operationId === "get_application")!, search = ops.find((o) => o.operationId === "search_products")!, lock = ops.find((o) => o.operationId === "request_lock")!;
  report(!!perr.properties?.error && ["400", "401", "403", "404"].every((s) => getApp.responses[s]?.$ref) && !search.responses["401"] && !!lock.responses["409"] && !getApp.responses["409"]
    && Object.values(full.components.responses).every((r) => (r.content!["application/json"].schema as { $ref?: string }).$ref === "#/components/schemas/ProtocolError"),
    "OpenAPI: 4xx responses carry the protocol-error body; 401/403 only where credentials are needed, 409 only where an idempotency key is");
  const closing = ops.find((o) => o.operationId === "get_closing")!;
  const queryObjects = ops.flatMap((o) => o.parameters.filter((p) => p.in === "query" && (p.schema.type === "object" || (p.schema.type === "array" && (p.schema as { items?: { type?: string } }).items?.type === "object"))).map((p) => `${o.operationId}.${p.name}`));
  report(!queryObjects.length && !closing.parameters.some((p) => p.name === "loanEstimateFees") && String(closing.description).includes("loanEstimateFees"),
    "OpenAPI: no object or array-of-object field is a GET query parameter; one that can't be is named in the description", queryObjects.join(", "));
  const rpc = ucpOpenRpc() as unknown as { methods: { name: string; params: { schema: { type: string } }[]; result: { schema: { type?: string; properties?: object } } }[] };
  const mcpEnv = { DATA: {}, APP_ENV: "test" } as never;
  const listed = await (await worker.fetch(new Request("https://api.personalfinanceprotocol.org/mcp", { method: "POST", headers: { "content-type": "application/json", "mcp-protocol-version": "2025-11-25" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }), mcpEnv, {} as never)).json() as { result: { tools: { name: string; outputSchema: unknown }[] } };
  report(rpc.methods.map((m) => m.name).join() === listed.result.tools.map((t) => t.name).join() && !rpc.methods.some((m) => m.name === "create_application")
    && rpc.methods.every((m) => m.result.schema.type === "object" && !!m.result.schema.properties && m.params[0].schema.type === "object"),
    "OpenRPC: lists exactly the tools /mcp serves, each with its result schema", rpc.methods.map((m) => m.name).join());
}

// ---- 5. served from personalfinanceprotocol.org
const env = { DATA: {}, APP_ENV: "test" } as never;
const get = (path: string) => worker.fetch(new Request(`https://personalfinanceprotocol.org${path}`), env, {} as never);
const wk = await get("/.well-known/ucp");
const served = await wk.json() as typeof profile;
report(wk.status === 200 && ucpProfileIssues(served).length === 0 && served.ucp.services[UCP_SERVICE].some((s) => s.endpoint === "https://api.personalfinanceprotocol.org/mcp"),
  "site: the project's own UCP profile points UCP agents at the public connector");
report(wk.headers.get("strict-transport-security") === "max-age=63072000; includeSubDomains; preload", "site: with HSTS, like every response");
const pfp = await (await get("/.well-known/personal-finance.json")).json() as { ucp: string };
report(Manifest.safeParse(pfp).success && pfp.ucp === "https://personalfinanceprotocol.org/.well-known/ucp", "site: the project's PFP manifest names its UCP profile");
for (const url of [...new Set(Object.values(served.ucp.capabilities).flat().map((c) => c.schema))].slice(0, 3)) {
  const r = await get(new URL(url).pathname);
  report(r.status === 200 && r.headers.get("content-type")?.includes("application/json") === true, `site: ${new URL(url).pathname} is served directly, no redirect`);
}
report((await get(`/ucp/${UCP_VERSION}/schemas/nothing.json`)).status === 404, "site: unknown schemas are 404");

{
  // only keys that can sign now are offered to platforms
  const jwk = { kty: "EC" as const, crv: "P-256" as const, x: "f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU", y: "x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0" };
  const p2 = ucpProfile({ ...manifest, recordKeys: [{ kid: "old", jwk, validUntil: "2026-01-01T00:00:00Z", compromised: true }] }, "2026-12-01T00:00:00Z");
  const p3 = ucpProfile({ ...manifest, recordKeys: [{ kid: "retired", jwk, validUntil: "2026-06-01T00:00:00Z" }] }, "2026-12-01T00:00:00Z");
  report(p2.keys.length === 0 && p3.keys.length === 0 && profile.keys.length === 1, "keys: a compromised or retired key isn't in the UCP profile");
}

{
  // a publisher's own OpenRPC document goes where UCP puts an MCP transport's schema; without one, the project's
  const own = ucpProfile(manifest, undefined, { openRpc: "https://publisher.example/mcp.openrpc.json" });
  const mcpSchema = (p: typeof profile) => p.ucp.services[UCP_SERVICE].find((s) => s.transport === "mcp")?.schema;
  report(mcpSchema(own) === "https://publisher.example/mcp.openrpc.json" && mcpSchema(profile)?.endsWith("/services/finance/mcp.openrpc.json") === true && ucpProfileIssues(own).length === 0,
    "openRpc: a publisher's OpenRPC document is its MCP transport's schema");
  let threw = false; try { ucpProfile(manifest, undefined, { openRpc: "http://publisher.example/x.json" }); } catch { threw = true; }
  report(threw, "openRpc: it's an https URL");
}

// ---- 6. A2A Agent Card (A2A 1.0)
{
  const card = a2aAgentCard(manifest);
  report(a2aAgentCardIssues(card).length === 0, "a2a: the example manifest's card has A2A 1.0's required members", a2aAgentCardIssues(card).join("; "));
  report(card.supportedInterfaces.every((i) => i.protocolVersion === A2A_PROTOCOL_VERSION) && card.supportedInterfaces.some((i) => i.protocolBinding === A2A_PFP_BINDINGS.mcp),
    "a2a: without an a2a binding, its REST and MCP bindings are listed under PFP's binding URIs");
  const ids = card.skills.map((s) => s.id);
  report(["product_discovery", "quote_requests"].every((id) => ids.includes(id)) && !ids.includes("closing") && card.skills.every((s) => s.tags.length > 0 && (s.examples?.length ?? 0) > 0),
    "a2a: a skill per workflow its capabilities support, with tags and examples, and none it doesn't", ids.join());
  const disc = card.skills.find((s) => s.id === "product_discovery")!;
  report(disc.description.includes("search_products") && disc.description.includes("Open"), "a2a: a skill names its operations and whether they need sign-in", disc.description);
  report(card.capabilities.streaming === false && card.capabilities.pushNotifications === false && card.capabilities.extendedAgentCard === false
    && card.capabilities.extensions?.[0].params?.manifest === "https://publisher.example/.well-known/personal-finance.json", "a2a: nothing claimed it doesn't do, and the PFP extension names the manifest");
  const withA2a = a2aAgentCard({ ...manifest, bindings: [...manifest.bindings, { transport: "a2a", endpoint: "https://publisher.example/a2a" }] }, { protocolBinding: "HTTP+JSON", streaming: true });
  report(withA2a.supportedInterfaces[0].url === "https://publisher.example/a2a" && withA2a.supportedInterfaces[0].protocolBinding === "HTTP+JSON" && withA2a.capabilities.streaming === true,
    "a2a: an a2a binding is the first (preferred) interface, in the binding it speaks");
  const allCaps = Object.keys(CAPABILITIES).map((name) => ({ name, version: "2026-11-18", spec: `https://personalfinanceprotocol.org/spec/2026-11-18/${name.split(".").at(-1)}` }));
  const full = a2aAgentCard({ ...manifest, capabilities: allCaps });
  report(A2A_WORKFLOWS.every((w) => full.skills.some((s) => s.id === w.id)) && full.skills.find((s) => s.id === "closing")!.description.includes("sign-in"),
    "a2a: every workflow (discovery, quote requests, prequalification, underwriting conditions, closing, records) maps to a skill");
  report(a2aAgentCardIssues({ ...card, supportedInterfaces: [] }).length > 0 && a2aAgentCardIssues({ ...card, skills: [{ id: "x", name: "x", description: "x" }] }).some((x) => x.includes("tags"))
    && a2aAgentCardIssues({ ...card, supportedInterfaces: [{ url: "http://x.example", protocolBinding: "JSONRPC", protocolVersion: "1.0.0" }] }).length === 2,
    "a2a: the checker catches no interfaces, a skill without tags, and an http URL or a patch version");
  const served = await get("/.well-known/agent-card.json");
  const servedCard = await served.json() as A2aAgentCard;
  const pfpManifest = await (await get("/.well-known/personal-finance.json")).json() as { a2a?: string };
  report(served.status === 200 && a2aAgentCardIssues(servedCard).length === 0 && servedCard.skills.map((s) => s.id).join() === "product_discovery"
    && servedCard.skills[0].description.includes("Open: no sign-in") && servedCard.supportedInterfaces.every((i) => i.url.startsWith("https://api.personalfinanceprotocol.org/"))
    && pfpManifest.a2a === "https://personalfinanceprotocol.org/.well-known/agent-card.json",
    "site: the registry's card is valid, offers only open product discovery on its own endpoints, and its manifest names it", JSON.stringify(servedCard.skills.map((s) => s.id)));
  report((await get("/.well-known/http-message-signatures-directory")).status === 404, "site: no Web Bot Auth directory: the project signs no outgoing requests");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
