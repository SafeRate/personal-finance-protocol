/**
 * The website's WebMCP script (scripts/browser/webmcp-site.ts): it builds for the browser with nothing from node, does
 * nothing on a page without document.modelContext, and otherwise registers the three registry tools, each answered by
 * a tools/call to the public MCP connector.
 */
import { join } from "node:path";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

const built = await Bun.build({ entrypoints: [join(import.meta.dir, "../scripts/browser/webmcp-site.ts")], target: "browser", format: "iife", minify: true });
report(built.success, "site WebMCP: builds for the browser", built.logs.map(String).join("; "));
const code = built.success ? await built.outputs[0].text() : "";
report(!/node:|require\(/.test(code), "site WebMCP: imports nothing from node");
report(code.length < 20_000, "site WebMCP: stays small", `${code.length} bytes`);

type Tool = { name: string; execute: (i: Record<string, unknown>) => Promise<unknown> };
const run = (document: unknown, hostname: string, fetch: unknown, navigator: unknown = {}) => new Function("document", "location", "fetch", "navigator", code)(document, { hostname }, fetch, navigator);
const tick = () => new Promise((r) => setTimeout(r, 10));

// a page without WebMCP: nothing is registered and nothing is fetched
let fetched = 0;
run({}, "personalfinanceprotocol.org", () => { fetched++; });
await tick();
report(fetched === 0, "site WebMCP: a browser without document.modelContext is left alone");

// a page with WebMCP: three tools, each a tools/call to the connector
const tools: Tool[] = [], calls: { url: string; body: { method: string; params: { name: string; arguments: unknown } }; version: string | null }[] = [];
const fakeFetch = async (url: string, init: RequestInit) => {
  const body = JSON.parse(String(init.body));
  calls.push({ url, body, version: new Headers(init.headers).get("mcp-protocol-version") });
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: "{}" }], structuredContent: { providers: [] }, isError: false } }));
};
run({ modelContext: { registerTool: async (t: Tool) => { tools.push(t); } } }, "staging.personalfinanceprotocol.org", fakeFetch);
await tick();
report(JSON.stringify(tools.map((t) => t.name).sort()) === JSON.stringify(["discover_products", "find_providers", "verify_letter"]), "site WebMCP: registers the three tools the connector serves", tools.map((t) => t.name).join());
const out = await tools.find((t) => t.name === "find_providers")!.execute({ state: "IL" });
const c = calls[0];
report(c?.url === "https://api-staging.personalfinanceprotocol.org/mcp" && c.body.method === "tools/call" && c.body.params.name === "find_providers" && c.version === "2025-11-25",
  "site WebMCP: a tool calls the connector's tools/call, on staging from the staging site", JSON.stringify(c));
report(JSON.stringify(out) === JSON.stringify({ providers: [] }), "site WebMCP: the tool returns the structured result");

// an early preview that puts it on navigator
const onNav: Tool[] = [];
run({}, "personalfinanceprotocol.org", fakeFetch, { modelContext: { registerTool: async (t: Tool) => { onNav.push(t); } } });
await tick();
report(onNav.length === 3, "site WebMCP: a browser with navigator.modelContext instead gets the tools too");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
