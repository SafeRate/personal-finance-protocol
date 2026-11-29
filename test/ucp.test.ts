/**
 * Declaring PFP in a Universal Commerce Protocol profile (UCP 2026-08-25): a PFP manifest maps to a UCP business profile
 * with PFP as the service org.personalfinanceprotocol.finance, each capability under it, the schemas served from
 * personalfinanceprotocol.org (the host UCP binds the namespace to), and the publisher's keys as thumbprinted JWKs.
 * The project serves its own profile and the schemas.
 */
import { readFileSync } from "node:fs";
import worker from "../workers/api/src/index";
import { ucpProfile, ucpProfileIssues, ucpCapabilityName, jwkThumbprint, ucpDocuments, ucpOpenApi, UCP_VERSION, UCP_SERVICE } from "../src/protocol/ucp";
import { Manifest, OPERATIONS } from "../src/protocol/protocol";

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
report(Object.keys(profile.ucp.capabilities).every((n) => n.startsWith(`${UCP_SERVICE}.`)) && Object.keys(profile.ucp.capabilities).includes(ucpCapabilityName("org.personalfinanceprotocol.products")),
  "profile: capabilities are {reverse-domain}.{service}.{capability}, e.g. org.personalfinanceprotocol.finance.products");
report(Object.values(profile.ucp.capabilities).flat().every((c) => new URL(c.schema).hostname === "personalfinanceprotocol.org"), "profile: schemas live on personalfinanceprotocol.org, the host the namespace binds to");
report(profile.keys.length === 1 && profile.keys[0].kid === jwkThumbprint(profile.keys[0] as never) && profile.keys[0].kid.length === 43 && profile.keys[0].alg === "ES256",
  "profile: the publisher's keys, as JWKs with RFC 7638 thumbprint kids");
report(JSON.stringify(profile.ucp.payment_handlers) === "{}", "profile: payment handlers, required by UCP, are empty: PFP moves no payments");

// ---- 2. what the checker refuses
report(ucpProfileIssues({ ...profile, ucp: { ...profile.ucp, capabilities: { "dev.ucp.finance.products": profile.ucp.capabilities[ucpCapabilityName("org.personalfinanceprotocol.products")] } } }).some((x) => x.includes("governing body")), "checker: dev.ucp.* isn't ours");
report(ucpProfileIssues({ ...profile, ucp: { ...profile.ucp, capabilities: { [`${UCP_SERVICE}.products`]: [{ version: "2026-11-18", spec: "https://x.example/spec", schema: "https://evil.example/products.json" }] } } }).some((x) => x.includes("reverse to a prefix")),
  "checker: a schema on another host doesn't bind to the name");
report(ucpProfileIssues({ ...profile, ucp: { ...profile.ucp, payment_handlers: undefined } }).some((x) => x.includes("payment_handlers")), "checker: payment handlers are required, even empty");

// ---- 3. the documents
const docs = ucpDocuments();
const products = docs["schemas/products.json"] as { $id: string; $defs: Record<string, unknown> };
report(products.$id.endsWith("/schemas/products.json") && "search_products.request" in products.$defs && "search_products.response" in products.$defs, "documents: each capability's schema has its operations' requests and responses");
const openapi = ucpOpenApi() as { paths: Record<string, Record<string, { operationId: string }>> };
report(Object.keys(OPERATIONS).every((op) => Object.values(openapi.paths).some((p) => Object.values(p).some((m) => m.operationId === op))), "documents: the OpenAPI binding has every operation");

// ---- 4. served from personalfinanceprotocol.org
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

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
