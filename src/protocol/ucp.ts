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
import { z } from "zod";
import { Manifest, OPERATIONS, CAPABILITIES, CAPABILITY_VERSION, Envelope, ProtocolError, type Capability, type OperationName } from "./protocol";
import { CONNECTOR_TOOLS, toolInputSchema, toolOutputSchema } from "./connector";
import { OPERATION_ACCESS, jwkThumbprint } from "./security";

export const UCP_VERSION = "2026-08-25";
export const UCP_SERVICE = "org.personalfinanceprotocol.finance";
export const UCP_SCHEMA_BASE = `https://personalfinanceprotocol.org/ucp/${UCP_VERSION}`;
const SPEC_BASE = "https://personalfinanceprotocol.org/spec";

/** org.personalfinanceprotocol.products → org.personalfinanceprotocol.finance.products */
export const ucpCapabilityName = (c: Capability) => `${UCP_SERVICE}.${c.split(".").at(-1)}`;

/** A JWK's RFC 7638 thumbprint, from security.ts, where Web Bot Auth's directory uses it too. */
export { jwkThumbprint };

export const UCP_IDENTITY_LINKING = "dev.ucp.common.identity_linking";

/**
 * The identity-linking scopes for a manifest's capabilities: for each listed capability with operations that need
 * sign-in, one scope per PFP OAuth scope those operations need, e.g. org.personalfinanceprotocol.finance.applications:apply.
 * Operations not gated stay open, as UCP intends (guest access beside signed-in access).
 */
export function ucpScopes(m: z.infer<typeof Manifest>): Record<string, { description: { plain: string } }> {
  const out: Record<string, { description: { plain: string } }> = {};
  for (const c of m.capabilities) for (const [name, o] of Object.entries(OPERATIONS)) {
    if (o.capability !== c.name) continue;
    const a = OPERATION_ACCESS[name as OperationName];
    if (a.open) continue;
    const verb = a.scope.split(":")[1];
    out[`${ucpCapabilityName(c.name)}:${verb}`] = { description: { plain: `${CAPABILITIES[c.name]} (PFP scope ${a.scope})` } };
  }
  return out;
}

/**
 * The UCP business profile for a PFP manifest: PFP as a service, each capability, the publisher's keys, and, when a
 * binding takes sign-in, identity linking with the scopes that gate credentialed operations.
 *
 * One entry per transport, since UCP's examples show one and it defines no way to choose among several or to mark an
 * endpoint as needing sign-in: per transport, a binding where sign-in is optional is preferred (it serves everyone,
 * and signed-in callers too), then an open one, then one that requires sign-in. A binding with no auth marker takes
 * sign-in when the manifest says how to get credentials at the top level (`auth`), as the example manifest does: it is
 * treated as optional, since open operations stay open. Identity linking is declared only when a binding the profile
 * actually lists takes sign-in: signing in for an endpoint that ignores it would do nothing. Platforms sign in by
 * discovering the business's own authorization server (RFC 9728 protected-resource metadata, then RFC 8414), so the
 * publisher serves those at its domain; the profile lists no providers.
 *
 * `openRpc` is the publisher's own OpenRPC document for its MCP endpoint, when it serves one (describing tools beyond
 * the protocol's, say). UCP gives each transport's schema in its service entry's `schema`, and an MCP transport's is
 * OpenRPC ("MCP: OpenRPC (JSON format)", UCP 2026-08-25 overview, Services, read 2026-12-02), so it goes there, in
 * place of the project's document. Without it, the entry names the project's.
 */
export function ucpProfile(input: z.input<typeof Manifest>, now: string = new Date().toISOString(), opts: { openRpc?: string } = {}) {
  if (opts.openRpc !== undefined && !/^https:\/\/[^\s]+$/.test(opts.openRpc)) throw new Error("openRpc is an https URL");
  const m = Manifest.parse(input);
  const authOf = (b: (typeof m.bindings)[number]) => b.auth ?? (m.auth ? "optional" : "none");
  const rank = (a: string) => ({ optional: 0, none: 1, required: 2 } as Record<string, number>)[a];
  const chosen = [...new Map([...m.bindings].sort((x, y) => rank(authOf(x)) - rank(authOf(y))).reverse().map((b) => [b.transport, b])).values()];
  const signIn = !!m.auth && chosen.some((b) => authOf(b) !== "none");
  const scopes = signIn ? ucpScopes(m) : {};
  const transports = chosen.map((b) => ({
    version: UCP_VERSION, spec: `${SPEC_BASE}/${CAPABILITY_VERSION}/`, transport: b.transport, endpoint: b.endpoint,
    ...(b.transport === "rest" ? { schema: `${UCP_SCHEMA_BASE}/services/finance/rest.openapi.json` } : b.transport === "mcp" ? { schema: opts.openRpc ?? `${UCP_SCHEMA_BASE}/services/finance/mcp.openrpc.json` } : {}),
  }));
  const capabilities: Record<string, { version: string; spec: string; schema: string; config?: unknown }[]> = Object.fromEntries(m.capabilities.map((c) => [ucpCapabilityName(c.name), [{
    version: c.version, spec: c.spec, schema: `${UCP_SCHEMA_BASE}/schemas/${c.name.split(".").at(-1)}.json`,
  }]]));
  if (signIn && Object.keys(scopes).length) capabilities[UCP_IDENTITY_LINKING] = [{ version: UCP_VERSION, spec: `https://ucp.dev/${UCP_VERSION}/specification/common/identity-linking/`,
    schema: `https://ucp.dev/${UCP_VERSION}/schemas/common/identity_linking.json`, config: { scopes } }];
  // only keys that can sign now: a retired, expired or compromised key isn't offered to platforms. UCP's keys are ES256
  // JWKs whose kid is the RFC 7638 thumbprint, so ML-DSA keys stay in the PFP manifest only, where verifiers find them.
  const t = Date.parse(now), current = (k: { validFrom?: string; validUntil?: string; compromised?: boolean }) =>
    !k.compromised && !(k.validFrom && Date.parse(k.validFrom) > t) && !(k.validUntil && Date.parse(k.validUntil) <= t);
  const keys = [...(m.recordKeys ?? []), ...(m.deliveryKeys ?? [])].filter(current).flatMap((k) => (k.jwk.kty === "EC" ? [{ ...k, jwk: k.jwk }] : [])).map((k) => ({ kid: jwkThumbprint(k.jwk), kty: k.jwk.kty, crv: k.jwk.crv, x: k.jwk.x, y: k.jwk.y, use: "sig", alg: "ES256" }));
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
  const nameOk = (n: string) => /^[a-z0-9_-]+(\.[a-z0-9_-]+){2,}$/.test(n);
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
    for (const e of entries) {
      if (!date.test(e.version)) out.push(`${name}: versions are dates`);
      if (!https(e.spec)) out.push(`${name}: spec is https`);
      if (!https(e.schema)) out.push(`${name}: schema is https`);
      else if (!boundTo(e.schema, name)) out.push(`${name}: the schema's host must reverse to a prefix of the name (dev.ucp.* schemas come from ucp.dev)`);
    }
  }
  // identity linking: scopes are {capability}:{scope}, for capabilities the profile lists (platforms ignore the rest)
  const il = (p.ucp.capabilities?.[UCP_IDENTITY_LINKING]?.[0] as { config?: { scopes?: Record<string, unknown> } } | undefined)?.config?.scopes ?? {};
  for (const s of Object.keys(il)) {
    const m = s.match(/^([a-z0-9_-]+(?:\.[a-z0-9_-]+)+):([a-z][a-z0-9_]*)$/);
    if (!m) out.push(`${s}: identity-linking scopes are {capability}:{scope}`);
    else if (!p.ucp.capabilities?.[m[1]]) out.push(`${s}: names a capability the profile doesn't list, so platforms ignore it`);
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

/** A field a query string can carry: a scalar, or an array of scalars (repeated, form style). Objects and arrays of objects can't be. */
const queryable = (s: unknown): boolean => {
  const x = s as { type?: string | string[]; enum?: unknown[]; items?: unknown; anyOf?: unknown[]; oneOf?: unknown[]; const?: unknown };
  if (x.enum || x.const !== undefined) return true;
  if (x.anyOf || x.oneOf) return (x.anyOf ?? x.oneOf)!.every(queryable);
  const t = Array.isArray(x.type) ? x.type : [x.type];
  return t.every((y) => y === "string" || y === "integer" || y === "number" || y === "boolean" || y === "null"
    || (y === "array" && !!x.items && (x.items as { type?: string }).type !== "array" && queryable(x.items)));
};

/**
 * The REST binding as OpenAPI 3.1: each operation at its path, with its path parameters, the headers of PROTOCOL.md
 * section 3 (all but Request-Id and Protocol-Version optional on an open operation), its query parameters (a GET's
 * scalar request fields), its request body, and the bearer token it needs unless it's open. A 200 is the protocol's
 * envelope with the operation's response as `data` (business outcomes are 200 with a status and messages); protocol
 * problems are 4xx with the protocol-error body (PROTOCOL.md, Errors). A GET request field a query string can't carry
 * (an object, or an array of objects) isn't offered as a parameter; the operation's description names it.
 */
export function ucpOpenApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  const header = (name: string, required: boolean, description: string) => ({ name, in: "header", required, description, schema: { type: "string" } });
  const problem = (r: string) => ({ $ref: `#/components/responses/${r}` });
  for (const [name, o] of Object.entries(OPERATIONS)) {
    const [method, path] = o.rest.split(" ");
    const cap = o.capability.split(".").at(-1);
    const open = !!OPERATION_ACCESS[name as OperationName]?.open;
    const inPath = [...path.matchAll(/\{([A-Za-z.]+)\}/g)].map((m) => m[1]);
    const req = (method === "GET" ? z.toJSONSchema(o.request, { io: "input", unrepresentable: "any" }) : {}) as { properties?: Record<string, unknown>; required?: string[] };
    const fields = Object.entries(req.properties ?? {}).filter(([f]) => !inPath.includes(f));
    const required = new Set(req.required ?? []);
    const unqueryable = fields.filter(([, s]) => !queryable(s)).map(([f]) => f);
    const parameters = [
      ...inPath.map((p) => ({ name: p, in: "path", required: true, schema: { type: "string" } })),
      ...fields.filter(([, s]) => queryable(s)).map(([f, schema]) => ({ name: f, in: "query", required: required.has(f), schema, ...((schema as { type?: string }).type === "array" ? { style: "form", explode: true } : {}) })),
      header("Request-Id", true, "Echoed in every response."),
      header("Protocol-Version", true, `The capability version the caller expects (${CAPABILITY_VERSION}).`),
      header("Agent-Id", !open, "The calling agent."),
      header("Signature-Input", !open, "RFC 9421 signature parameters (ecdsa-p256-sha256)."),
      header("Signature", !open, "RFC 9421 signature."),
      ...(method === "GET" ? [] : [header("Content-Digest", !open, "RFC 9530 SHA-256 of the body.")]),
      ...(o.mutating ? [header("Idempotency-Key", true, "Required on every state-changing operation; scoped per agent.")] : []),
    ];
    paths[path] = { ...(paths[path] ?? {}), [method.toLowerCase()]: {
      operationId: name, summary: CAPABILITIES[o.capability as Capability], parameters,
      ...(unqueryable.length ? { description: `Request fields a query string can't carry, so not offered here: ${unqueryable.join(", ")}. The MCP binding carries them as arguments.`, "x-pfp-unqueryable": unqueryable } : {}),
      security: open ? [{}, { bearer: [] }] : [{ bearer: [] }],
      ...(method === "GET" ? {} : { requestBody: { required: true, content: { "application/json": { schema: { $ref: `${UCP_SCHEMA_BASE}/schemas/${cap}.json#/$defs/${name}.request` } } } } }),
      responses: {
        "200": { description: "The protocol's envelope; `data` is the operation's response.", content: { "application/json": { schema: { allOf: [{ $ref: "#/components/schemas/Envelope" },
          { type: "object", properties: { data: { $ref: `${UCP_SCHEMA_BASE}/schemas/${cap}.json#/$defs/${name}.response` } } }] } } } },
        "400": problem("BadRequest"),
        ...(open ? {} : { "401": problem("Unauthorized"), "403": problem("Forbidden") }),
        "404": problem("NotFound"),
        ...(o.mutating ? { "409": problem("Conflict") } : {}),
      },
    } };
  }
  const err = (description: string) => ({ description, content: { "application/json": { schema: { $ref: "#/components/schemas/ProtocolError" } } } });
  return { openapi: "3.1.0", info: { title: "Personal Finance Protocol (REST)", version: CAPABILITY_VERSION }, paths,
    components: {
      schemas: { Envelope: z.toJSONSchema(Envelope(z.unknown()), { io: "output", unrepresentable: "any" }), ProtocolError: z.toJSONSchema(ProtocolError, { io: "output", unrepresentable: "any" }) },
      responses: {
        BadRequest: err("A missing header, a bad signature, an invalid request, or an unsupported version (protocol.missing_header, protocol.invalid_signature, protocol.invalid_request, protocol.unsupported_version)."),
        Unauthorized: err("No credentials (protocol.unauthorized)."),
        Forbidden: err("The wrong role, scope or owner (protocol.forbidden)."),
        NotFound: err("No such resource or operation (protocol.not_found, protocol.unknown_operation)."),
        Conflict: err("The same Idempotency-Key with a different body (protocol.idempotency_conflict)."),
      },
      securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "OAuth bearer token: the caller's role, subject and scopes." } } } };
}

/**
 * The MCP binding as OpenRPC: one method per tool the project's connector serves at
 * https://api.personalfinanceprotocol.org/mcp (src/protocol/connector.ts), with its arguments and its structured result.
 */
export function ucpOpenRpc() {
  const strip = (s: Record<string, unknown>) => { const { $schema: _s, ...rest } = s; return rest; };
  return { openrpc: "1.3.2", info: { title: "Personal Finance Protocol (MCP)", version: CAPABILITY_VERSION },
    servers: [{ name: "Personal Finance Protocol public connector", url: "https://api.personalfinanceprotocol.org/mcp" }],
    methods: CONNECTOR_TOOLS.map((t) => ({ name: t.name, summary: t.title, description: t.description, paramStructure: "by-name",
      params: [{ name: "arguments", required: true, schema: strip(toolInputSchema(t)) }], result: { name: "structuredContent", schema: strip(toolOutputSchema(t)) } })) };
}

/** Every UCP document the project serves under /ucp/<version>/, by path. */
export function ucpDocuments(): Record<string, unknown> {
  return {
    "services/finance/rest.openapi.json": ucpOpenApi(),
    "services/finance/mcp.openrpc.json": ucpOpenRpc(),
    ...Object.fromEntries((Object.keys(CAPABILITIES) as Capability[]).map((c) => [`schemas/${c.split(".").at(-1)}.json`, ucpCapabilitySchema(c)])),
  };
}
