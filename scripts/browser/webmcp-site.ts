/**
 * The website's own WebMCP tools: on a browser with document.modelContext, the registry's read-only tools are offered
 * to an agent in the page, answered by the public MCP connector. Anywhere else, it does nothing.
 *
 * Only the tools the connector serves: find_providers, discover_products and verify_letter. They're anonymous and read
 * only, so nothing about the visitor is sent, and no cookie or storage is used.
 */
import { registerWebMcpTools, type ModelContextLike, type WebMcpOperation } from "../../src/webmcp";

const API = location.hostname.startsWith("staging.") ? "https://api-staging.personalfinanceprotocol.org" : "https://api.personalfinanceprotocol.org";
const VERSION = "2025-11-25";   // a revision with structured results, opened without a session
const OPS: WebMcpOperation[] = ["find_providers", "discover_products", "verify_letter"];

let id = 0;
async function call(name: WebMcpOperation, args: Record<string, unknown>, { signal }: { signal?: AbortSignal }): Promise<unknown> {
  const r = await fetch(`${API}/mcp`, {
    method: "POST", signal,
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": VERSION },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }),
  });
  const body = await r.json() as { result?: { structuredContent?: unknown; content?: { text?: string }[]; isError?: boolean }; error?: { message: string } };
  if (body.error) throw new Error(body.error.message);
  const res = body.result ?? {};
  const text = res.content?.[0]?.text;
  if (res.isError) throw new Error(text ?? `${name} failed`);
  return res.structuredContent ?? (text ? JSON.parse(text) : null);
}

// the draft puts it on document; some early browser previews put it on navigator
const modelContext = (document as { modelContext?: ModelContextLike }).modelContext ?? (navigator as { modelContext?: ModelContextLike }).modelContext;
if (modelContext && typeof modelContext.registerTool === "function")
  registerWebMcpTools(call, { ops: OPS, modelContext }).catch(() => { /* a browser that refuses the tools leaves the page as it was */ });
