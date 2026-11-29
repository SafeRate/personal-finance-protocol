/**
 * Declaring the Personal Finance Protocol in a Universal Commerce Protocol (UCP) profile, so a publisher can speak both
 * from one place: UCP for commerce, PFP for personal finance. Written against UCP 2026-08-25
 * (https://ucp.dev/2026-08-25/specification/overview/, read 2026-11-29).
 *
 * UCP's rules that shape this:
 *  - A business profile at /.well-known/ucp is { ucp: { version, services, capabilities, payment_handlers }, keys }.
 *  - Names are {reverse-domain}.{service}.{capability}; dev.ucp.* is UCP's own; a vendor uses its own reverse-domain
 *    namespace, with no central registry. PFP is the service org.personalfinanceprotocol.finance, and each PFP
 *    capability is org.personalfinanceprotocol.finance.<capability>.
 *  - A capability's schema URL must be https, with no redirects, on a host whose reversed labels prefix its name: so
 *    PFP's schemas are served from https://personalfinanceprotocol.org. Spec URLs may be on any https host.
 *  - Versions are YYYY-MM-DD dates; PFP's capability versions already are.
 *  - Signing keys are JWKs in the top-level keys[], each kid the key's RFC 7638 thumbprint.
 *
 * PFP's own manifest stays the authority for PFP; the UCP profile points UCP-speaking agents at it.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { Manifest, OPERATIONS, CAPABILITIES, CAPABILITY_VERSION, mcpTools, type Capability } from "./protocol";

export const UCP_VERSION = "2026-08-25";
export const UCP_SERVICE = "org.personalfinanceprotocol.finance";
export const UCP_SCHEMA_BASE = `https://personalfinanceprotocol.org/ucp/${UCP_VERSION}`;
const SPEC_BASE = "https://personalfinanceprotocol.org/spec";

/** org.personalfinanceprotocol.products → org.personalfinanceprotocol.finance.products */
export const ucpCapabilityName = (c: Capability) => `${UCP_SERVICE}.${c.split(".").at(-1)}`;

/** A JWK's RFC 7638 thumbprint: base64url sha256 of its required members, sorted, without whitespace. */
export function jwkThumbprint(jwk: { kty: string; crv: string; x: string; y: string }): string {
  return createHash("sha256").update(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })).digest("base64url");
}

/** The UCP business profile for a PFP manifest: PFP as a service with its transports, each capability, and the publisher's keys. */
export function ucpProfile(input: z.input<typeof Manifest>) {
  const m = Manifest.parse(input);
  const transports = m.bindings.map((b) => ({
    version: UCP_VERSION, spec: `${SPEC_BASE}/${CAPABILITY_VERSION}/`, transport: b.transport, endpoint: b.endpoint,
    ...(b.transport === "rest" ? { schema: `${UCP_SCHEMA_BASE}/services/finance/rest.openapi.json` } : b.transport === "mcp" ? { schema: `${UCP_SCHEMA_BASE}/services/finance/mcp.openrpc.json` } : {}),
  }));
  const capabilities = Object.fromEntries(m.capabilities.map((c) => [ucpCapabilityName(c.name), [{
    version: c.version, spec: c.spec, schema: `${UCP_SCHEMA_BASE}/schemas/${c.name.split(".").at(-1)}.json`,
  }]]));
  const keys = [...(m.recordKeys ?? []), ...(m.deliveryKeys ?? [])].map((k) => ({ kid: jwkThumbprint(k.jwk), kty: k.jwk.kty, crv: k.jwk.crv, x: k.jwk.x, y: k.jwk.y, use: "sig", alg: "ES256" }));
  return { ucp: { version: UCP_VERSION, services: { [UCP_SERVICE]: transports }, capabilities, payment_handlers: {} }, keys: [...new Map(keys.map((k) => [k.kid, k])).values()] };
}
export type UcpProfile = ReturnType<typeof ucpProfile>;

/** Problems with a UCP profile under UCP's rules: names, https, schema hosts bound to names, versions, and required members. */
export function ucpProfileIssues(p: { ucp?: { version?: string; services?: Record<string, { version: string; spec: string; transport: string; endpoint?: string; schema?: string }[]>;
  capabilities?: Record<string, { version: string; spec: string; schema: string; extends?: string | string[] }[]>; payment_handlers?: unknown }; keys?: unknown[] }): string[] {
  const out: string[] = [], date = /^\d{4}-\d{2}-\d{2}$/;
  if (!p.ucp) return ["a profile has a ucp member"];
  if (!p.ucp.version || !date.test(p.ucp.version)) out.push("ucp.version is a YYYY-MM-DD date");
  if (!p.ucp.services) out.push("ucp.services is required");
  if (!p.ucp.payment_handlers) out.push("ucp.payment_handlers is required (it may be empty)");
  const nameOk = (n: string) => /^[a-z0-9-]+(\.[a-z0-9-]+){2,}$/.test(n);
  const https = (u: string) => { try { const x = new URL(u); return x.protocol === "https:" && !x.username && !x.password; } catch { return false; } };
  const boundTo = (schema: string, name: string) => { const host = new URL(schema).hostname.split(".").reverse().join("."); return name === host || name.startsWith(`${host}.`); };
  for (const [name, entries] of Object.entries(p.ucp.services ?? {})) {
    if (!nameOk(name)) out.push(`${name}: names are reverse-domain`);
    for (const e of entries) {
      if (!date.test(e.version)) out.push(`${name}: versions are dates`);
      if (!https(e.spec)) out.push(`${name}: spec is https`);
      if (!["rest", "mcp", "a2a", "embedded"].includes(e.transport)) out.push(`${name}: transport is rest, mcp, a2a, or embedded`);
      if (["rest", "mcp", "embedded"].includes(e.transport) && !e.schema) out.push(`${name}: a ${e.transport} binding gives its schema`);
      if (e.endpoint && !https(e.endpoint)) out.push(`${name}: endpoints are https`);
    }
  }
  for (const [name, entries] of Object.entries(p.ucp.capabilities ?? {})) {
    if (!nameOk(name)) out.push(`${name}: names are {reverse-domain}.{service}.{capability}`);
    if (name.startsWith("dev.ucp.")) out.push(`${name}: dev.ucp.* belongs to UCP's governing body`);
    for (const e of entries) {
      if (!date.test(e.version)) out.push(`${name}: versions are dates`);
      if (!https(e.spec)) out.push(`${name}: spec is https`);
      if (!https(e.schema)) out.push(`${name}: schema is https`);
      else if (!boundTo(e.schema, name)) out.push(`${name}: the schema's host must reverse to a prefix of the name`);
    }
  }
  return out;
}

/** A capability's UCP schema: the request and response of each of its operations, as JSON Schema. */
export function ucpCapabilitySchema(c: Capability) {
  const ops = Object.entries(OPERATIONS).filter(([, o]) => o.capability === c);
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema", $id: `${UCP_SCHEMA_BASE}/schemas/${c.split(".").at(-1)}.json`,
    title: ucpCapabilityName(c), description: CAPABILITIES[c],
    $defs: Object.fromEntries(ops.flatMap(([name, o]) => [
      [`${name}.request`, z.toJSONSchema(o.request, { io: "input", unrepresentable: "any" })],
      [`${name}.response`, z.toJSONSchema(o.response, { io: "output", unrepresentable: "any" })],
    ])),
  };
}

/** The REST binding as OpenAPI 3.1: each operation at its path, with its request and response. */
export function ucpOpenApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [name, o] of Object.entries(OPERATIONS)) {
    const [method, path] = o.rest.split(" ");
    const cap = o.capability.split(".").at(-1);
    paths[path] = { ...(paths[path] ?? {}), [method.toLowerCase()]: {
      operationId: name, summary: CAPABILITIES[o.capability as Capability],
      ...(method === "GET" ? {} : { requestBody: { required: true, content: { "application/json": { schema: { $ref: `${UCP_SCHEMA_BASE}/schemas/${cap}.json#/$defs/${name}.request` } } } } }),
      responses: { "200": { description: "OK", content: { "application/json": { schema: { $ref: `${UCP_SCHEMA_BASE}/schemas/${cap}.json#/$defs/${name}.response` } } } } },
    } };
  }
  return { openapi: "3.1.0", info: { title: "Personal Finance Protocol (REST)", version: CAPABILITY_VERSION }, paths };
}

/** The MCP binding as OpenRPC: one method per tool. */
export function ucpOpenRpc() {
  return { openrpc: "1.3.2", info: { title: "Personal Finance Protocol (MCP)", version: CAPABILITY_VERSION },
    methods: mcpTools().map((t) => ({ name: t.name, summary: t.description, params: [{ name: "arguments", required: true, schema: t.inputSchema }], result: { name: "result", schema: {} } })) };
}

/** Every UCP document the project serves under /ucp/<version>/, by path. */
export function ucpDocuments(): Record<string, unknown> {
  return {
    "services/finance/rest.openapi.json": ucpOpenApi(),
    "services/finance/mcp.openrpc.json": ucpOpenRpc(),
    ...Object.fromEntries((Object.keys(CAPABILITIES) as Capability[]).map((c) => [`schemas/${c.split(".").at(-1)}.json`, ucpCapabilitySchema(c)])),
  };
}
