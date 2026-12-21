/**
 * WebMCP tools for a web page: personal-finance-protocol/webmcp. A publisher's or lender's site registers the
 * protocol's anonymous, read-only operations with the browser, so an agent working in the page calls them as tools
 * instead of scraping the page. Zero dependencies and nothing from node: the tool definitions are plain data
 * (webmcp.data.ts), generated from the connector's (src/protocol/connector.ts), so MCP and WebMCP describe each
 * operation identically.
 *
 * Written against the WebMCP Draft Community Group Report of 1 December 2026
 * (https://webmachinelearning.github.io/webmcp/, read 2026-12-02): `document.modelContext.registerTool(tool, { signal })`,
 * where a tool is { name, title, description, inputSchema, execute, annotations } and aborting the signal unregisters
 * it. execute(input, { signal }) returns a promise of a JSON-serializable result. It is a draft and may change.
 *
 * The boundary: only discover_products, search_products, estimate, verify_letter and find_providers are offered. They
 * are anonymous and commit no one. Entering an SSN, authorizing a credit pull and signing need the person present
 * (humanPresent, with their passkey) and are never tools.
 */
import { WEBMCP_TOOL_DEFINITIONS } from "./webmcp.data";

export type WebMcpOperation = (typeof WEBMCP_TOOL_DEFINITIONS)[number]["name"];
export const WEBMCP_OPERATIONS: readonly WebMcpOperation[] = WEBMCP_TOOL_DEFINITIONS.map((t) => t.name);

/** Runs an operation for the page: usually a fetch to the publisher's own PFP REST endpoint, or a call into its own code. */
export type WebMcpExecutor = (operation: WebMcpOperation, input: Record<string, unknown>, options: { signal?: AbortSignal }) => Promise<unknown>;

/** A WebMCP tool, as the draft's ModelContextTool dictionary describes it. */
export type WebMcpTool = {
  name: WebMcpOperation; title: string; description: string; inputSchema: Record<string, unknown>;
  /** readOnlyHint: nothing changes. untrustedContentHint: results carry text providers published, which an agent shouldn't take as instructions. */
  annotations: { readOnlyHint: true; untrustedContentHint: true };
  execute: (input: Record<string, unknown>, options?: { signal?: AbortSignal }) => Promise<unknown>;
};

/**
 * 0.91.0: the fields an input carries that a closed object in its schema (additionalProperties false, as a scenario is)
 * doesn't name, by path. A scenario holding a name or an email under a field of its own is refused in the page, before
 * the executor sends it anywhere.
 */
export function unknownFields(schema: unknown, value: unknown, path = ""): string[] {
  const s = schema as { type?: string; properties?: Record<string, unknown>; additionalProperties?: unknown } | undefined;
  if (!s || s.type !== "object" || !value || typeof value !== "object" || Array.isArray(value)) return [];
  const props = s.properties ?? {}, out: string[] = [];
  for (const [k, v] of Object.entries(value)) {
    const at = path ? `${path}.${k}` : k;
    if (Object.hasOwn(props, k)) out.push(...unknownFields(props[k], v, at));
    else if (s.additionalProperties === false) out.push(at);
  }
  return out;
}

/** The tools for the operations given (all five by default), each calling the executor. An operation outside the five throws. */
export function webMcpTools(executor: WebMcpExecutor, ops: readonly WebMcpOperation[] = WEBMCP_OPERATIONS): WebMcpTool[] {
  for (const op of ops) if (!WEBMCP_OPERATIONS.includes(op)) throw new Error(`${String(op)} isn't offered over WebMCP: only ${WEBMCP_OPERATIONS.join(", ")}`);
  return WEBMCP_TOOL_DEFINITIONS.filter((t) => ops.includes(t.name)).map((t) => ({
    name: t.name, title: t.title, description: t.description, inputSchema: JSON.parse(JSON.stringify(t.inputSchema)) as Record<string, unknown>,
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute: (input, options = {}) => {
      const extra = unknownFields(t.inputSchema, input ?? {});
      if (extra.length) return Promise.reject(new Error(`${t.name} doesn't take ${extra.slice(0, 5).join(", ")}: a scenario carries only the protocol's own fields, never a name, contact details or an account number`));
      return executor(t.name, input ?? {}, options.signal ? { signal: options.signal } : {});
    },
  }));
}

/** The part of the draft's ModelContext this helper uses. */
export type ModelContextLike = { registerTool: (tool: WebMcpTool, options?: { signal?: AbortSignal }) => Promise<unknown> };

/**
 * Registers the tools with the page's model context (document.modelContext by default) and returns an AbortController:
 * abort it to unregister them all. Throws when the browser has no model context.
 */
export async function registerWebMcpTools(executor: WebMcpExecutor, opts: { ops?: readonly WebMcpOperation[]; modelContext?: ModelContextLike } = {}): Promise<AbortController> {
  // the draft puts it on document; some early browser previews put it on navigator
  const g = globalThis as { document?: { modelContext?: ModelContextLike }; navigator?: { modelContext?: ModelContextLike } };
  const mc = opts.modelContext ?? g.document?.modelContext ?? g.navigator?.modelContext;
  if (!mc || typeof mc.registerTool !== "function") throw new Error("this page has no document.modelContext: the browser doesn't support WebMCP");
  const controller = new AbortController();
  try { for (const tool of webMcpTools(executor, opts.ops)) await mc.registerTool(tool, { signal: controller.signal }); }
  catch (e) { controller.abort(); throw e; }   // none left half-registered
  return controller;
}
