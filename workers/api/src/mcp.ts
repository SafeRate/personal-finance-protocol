/**
 * The public Personal Finance Protocol connector: an MCP server (streamable HTTP, JSON responses, stateless) over the
 * project's registry, at api.personalfinanceprotocol.org/mcp. Open and read-only: any assistant can find lenders by what
 * they accept, screen products against an anonymous scenario, check a prequalification letter, and read lenders' signed
 * records. It sends nothing to lenders and stores nothing; quote requests and applications go through a shopping
 * service. Every tool calls the registry's own endpoints, so the connector and the API never disagree.
 */
import { Hono } from "hono";
import { SCHEMA_VERSION } from "../../../src/core/primitives";
import { DISCOVERABLE_PRODUCTS } from "../../../src/protocol/protocol";

type Env = { DATA: R2Bucket; APP_ENV: string; MCP_LIMITER?: RateLimit };
type Call = (path: string, init?: RequestInit) => Promise<unknown>;

const SERVER = { name: "personal-finance-protocol", title: "Personal Finance Protocol", version: SCHEMA_VERSION };   // one version, set in src/core/primitives.ts
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
/** The most messages one POST may carry, for clients on protocol versions that still batch. */
const MAX_BATCH = 10;
const INSTRUCTIONS = [
  "The open Personal Finance Protocol registry: lenders' own signed records. Every valid signed record is listed; a listing is not an endorsement, and results come in no ranked or paid order.",
  "Identify lenders by name and NMLS id where their records give one. Product screening says whether a scenario fits a product's published terms; it isn't approval, a quote, or a rate.",
  "Scenarios are anonymous: never put a person's name, contact details, or account numbers in one. To get quotes or apply, the person uses a shopping service that speaks the protocol.",
].join(" ");

const scenarioSchema = {
  type: "object", description: "An anonymous scenario, as the protocol defines it (json-schema/core/scenario.schema.json): family, vertical, purpose, geo.state, amountCents, termMonths, creditScore, occupancy, collateral... No names or contact details.",
  properties: { id: { type: "string" }, asOf: { type: "string" }, family: { type: "string" }, vertical: { type: "string" }, geo: { type: "object" } }, required: ["id", "asOf", "family", "vertical", "geo"],
};
const TOOLS = [
  { name: "find_lenders", title: "Find lenders",
    description: "Lenders and other providers that accept a kind of request (anonymous quote requests, applications, prequalification, preapproval) for a vertical in a state, optionally for an amount, a credit score, a purpose, or with a feature (letters, native signatures, shared documents, participants). From their own published profiles.",
    inputSchema: { type: "object", properties: {
      requestType: { type: "string", enum: ["quote_request", "application", "prequalification", "preapproval", "competing_offer"] }, vertical: { type: "string", description: "e.g. mortgage, heloc, auto, cd, savings" },
      state: { type: "string", description: "Two-letter state" }, amountCents: { type: "integer" }, creditScore: { type: "integer" }, purpose: { type: "string" },
      feature: { type: "string", enum: ["letters", "native_signatures", "shared_documents", "participants"] } }, required: ["requestType", "vertical", "state"] },
    annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "find_providers", title: "Find providers",
    description: "The protocol's find_providers operation (find_lenders is the same tool). Lenders and other providers that accept a kind of request (anonymous quote requests, applications, prequalification, preapproval) for a vertical in a state, optionally for an amount, a credit score, a purpose, or with a feature (letters, native signatures, shared documents, participants). From their own published profiles.",
    inputSchema: { type: "object", properties: {
      requestType: { type: "string", enum: ["quote_request", "application", "prequalification", "preapproval", "competing_offer"] }, vertical: { type: "string", description: "e.g. mortgage, heloc, auto, cd, savings" },
      state: { type: "string", description: "Two-letter state" }, amountCents: { type: "integer" }, creditScore: { type: "integer" }, purpose: { type: "string" },
      feature: { type: "string", enum: ["letters", "native_signatures", "shared_documents", "participants"] } }, required: ["requestType", "vertical", "state"] },
    annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "discover_products", title: "Discover products",
    description: "Screens an anonymous scenario against every loan, deposit account or insurance policy providers have published, eligible first, each with the reasons (what fits, what doesn't, what's needed to decide). By default it searches the scenario's family: financing products for loans, deposit products for savings, insurance products for insurance and annuities (give the line, e.g. homeowners or auto, as the vertical). Investment products aren't searched. Not approval, a quote, a premium, or a rate.",
    inputSchema: { type: "object", properties: { scenario: scenarioSchema, kinds: { type: "array", items: { type: "string", enum: [...DISCOVERABLE_PRODUCTS] } }, limit: { type: "integer", minimum: 1, maximum: 100 } }, required: ["scenario"] },
    annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "verify_letter", title: "Verify a prequalification letter",
    description: "Checks a prequalification or preapproval letter: signed by a key the lender's registered domain lists (or its managed host, if allowed), unaltered, and unexpired. For listing agents and sellers. Figures are echoed only for a valid letter.",
    inputSchema: { type: "object", properties: { letter: { type: "object", description: "The letter record (schema prequal-letter), as the buyer shared it." } }, required: ["letter"] },
    annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "get_lender", title: "Get a lender",
    description: "A registered lender's registration (its proven domain, keys, managed host) and its published provider profile (what it accepts, how it responds, its commitments and features).",
    inputSchema: { type: "object", properties: { institutionId: { type: "string", description: "e.g. acme:inst_acme" } }, required: ["institutionId"] },
    annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "find_person", title: "Find a loan officer or agent",
    description: "The signed profiles of the person an NMLS id or NPN names, from each employer that publishes one, with whether each is current and the licences the employer published for them. Give the scheme with the number: nmls:0000001 or npn:0000001.",
    inputSchema: { type: "object", properties: { identifier: { type: "string", pattern: "^(nmls|npn):\\d{1,12}$", description: "nmls:<digits> or npn:<digits>" } }, required: ["identifier"] },
    annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "get_record", title: "Get a record",
    description: "A published record by id (a product, profile, institution, or license), the latest revision or a given one, with the lender's signature, so it can be checked against the lender's keys.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, revision: { type: "integer", minimum: 1 } }, required: ["id"] },
    annotations: { readOnlyHint: true, openWorldHint: false } },
];

async function runTool(name: string, args: Record<string, unknown>, call: Call): Promise<unknown> {
  const q = (o: Record<string, unknown>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)] as [string, string])).toString();
  const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  switch (name) {
    case "find_lenders": case "find_providers": return call(`/v1/registry/providers?${q(args)}`);
    case "discover_products": return call("/v1/registry/products/search", json(args));
    case "verify_letter": return call("/v1/registry/letters/verify", json(args.letter));
    case "get_lender": {
      const id = encodeURIComponent(String(args.institutionId));
      return { registration: await call(`/v1/registry/publishers/${id}`), profile: await call(`/v1/registry/records/${encodeURIComponent(`${String(args.institutionId)}/profile`)}`) };
    }
    case "find_person": return call(`/v1/registry/people?${q({ identifier: args.identifier })}`);
    case "get_record": return call(`/v1/registry/records/${encodeURIComponent(String(args.id))}${args.revision ? `?revision=${Number(args.revision)}` : ""}`);
    default: throw new Error(`unknown tool ${name}`);
  }
}

type Rpc = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: Record<string, unknown> };
const reply = (id: Rpc["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const fail = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** Handles one JSON-RPC message; undefined for a notification (no reply). */
async function handle(m: Rpc, call: Call): Promise<unknown> {
  if (!m || typeof m !== "object" || Array.isArray(m)) return fail(null, -32600, "invalid request");
  if (m.jsonrpc !== "2.0" || typeof m.method !== "string") return fail(m.id, -32600, "invalid request");
  const isNotification = m.id === undefined;
  switch (m.method) {
    case "initialize": {
      const asked = String(m.params?.protocolVersion ?? "");
      return reply(m.id, { protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: SERVER, instructions: INSTRUCTIONS });
    }
    case "notifications/initialized": case "notifications/cancelled": return undefined;
    case "ping": return reply(m.id, {});
    case "tools/list": return reply(m.id, { tools: TOOLS });
    case "tools/call": {
      const name = String(m.params?.name ?? ""), args = (m.params?.arguments ?? {}) as Record<string, unknown>;
      if (!TOOLS.some((t) => t.name === name)) return fail(m.id, -32602, `unknown tool ${name}`);
      try {
        const result = await runTool(name, args, call);
        const isError = !!(result && typeof result === "object" && "error" in result && !("records" in result));
        return reply(m.id, { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result, isError });
      } catch (e) { return reply(m.id, { content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true }); }
    }
    default: return isNotification ? undefined : fail(m.id, -32601, `method not found: ${m.method}`);
  }
}

/** Mounted at /mcp on api.*: `call` reaches the API's own routes in-process. */
export function mcpApp(call: (env: Env, ctx: ExecutionContext) => Call) {
  return new Hono<{ Bindings: Env }>()
    .get("/", (c) => c.json({ error: "this MCP server answers POSTed JSON-RPC (streamable HTTP, JSON responses); it has no event stream" }, 405, { allow: "POST" }))
    .post("/", async (c) => {
      const ip = c.req.header("cf-connecting-ip") ?? "unknown";
      const tooMany = () => { c.header("retry-after", "60"); return c.json(fail(null, -32000, "too many requests from this address; try again in a minute"), 429); };
      if (c.env.MCP_LIMITER && !(await c.env.MCP_LIMITER.limit({ key: ip })).success) return tooMany();
      const text = await c.req.text();
      if (text.length > 128 * 1024) return c.json(fail(null, -32600, "message too large"), 413);
      let body: Rpc | Rpc[];
      try { body = JSON.parse(text); } catch { return c.json(fail(null, -32700, "parse error"), 400); }
      const invoke = call(c.env, c.executionCtx as ExecutionContext);
      const messages = Array.isArray(body) ? body : [body];
      // Batches (dropped from MCP in 2025-06-18, still sent by older clients) are capped, and every message after the
      // first counts against the address's rate limit, so one POST can't carry hundreds of tool calls.
      if (messages.length > MAX_BATCH) return c.json(fail(null, -32600, `a batch carries at most ${MAX_BATCH} messages`), 400);
      if (c.env.MCP_LIMITER) for (let i = 1; i < messages.length; i++) if (!(await c.env.MCP_LIMITER.limit({ key: ip })).success) return tooMany();
      const replies = (await Promise.all(messages.map((m) => handle(m, invoke)))).filter((r) => r !== undefined);
      if (!replies.length) return c.body(null, 202);
      return c.json(Array.isArray(body) ? replies : replies[0]);
    });
}
