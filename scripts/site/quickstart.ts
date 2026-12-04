/**
 * The quickstart says what each of its commands answers, in blocks named "Response". This checks each answer against
 * the code that gives it, so the page cannot drift from what a reader will see: the manifest and the connector's tools
 * are asked of the API Worker itself, in this process, and the record is checked as the page's own snippet checks it.
 * A "Response" block is checked against the command in the block before it. One after a command this doesn't know
 * stops the build, so a new one is checked or not written.
 */
import { readFileSync } from "node:fs";

type Block = { info: string; text: string };
const blocks = (md: string): Block[] => [...md.matchAll(/^```([^\n]*)\n([\s\S]*?)\n```$/gm)].map((m) => ({ info: m[1].trim(), text: m[2] }));
const label = (b: Block) => b.info.slice(/^\S*/.exec(b.info)![0].length).trim();

/** Whether `shown` is `real` with some of its fields left out: every field shown is there, with the same value. */
function within(shown: unknown, real: unknown): boolean {
  if (Array.isArray(shown)) return Array.isArray(real) && shown.length === real.length && shown.every((x, i) => within(x, real[i]));
  if (shown && typeof shown === "object") return !!real && typeof real === "object" && Object.entries(shown).every(([k, v]) => within(v, (real as Record<string, unknown>)[k]));
  return shown === real;
}

/** The problems with the responses a page shows, or none. `md` is the page with its values filled in. */
export async function responseIssues(md: string, src: string): Promise<string[]> {
  const { default: worker } = await import("../../workers/api/src/index");
  const ask = (req: Request) => worker.fetch(req, { APP_ENV: "site-build" } as never, { waitUntil() {}, passThroughOnException() {} } as never);
  const all = blocks(md), issues: string[] = [];
  for (const [i, b] of all.entries()) {
    if (!label(b).startsWith("Response")) continue;
    const command = all.slice(0, i).reverse().find((x) => !label(x).startsWith("Response"))?.text ?? "";
    if (command.includes("/.well-known/personal-finance.json")) {
      const real = await (await ask(new Request("https://personalfinanceprotocol.org/.well-known/personal-finance.json"))).json();
      let shown: unknown;
      try { shown = JSON.parse(b.text); } catch { issues.push(`${src}: the manifest's response isn't JSON`); continue; }
      if (!within(shown, real)) issues.push(`${src}: the manifest's response says something the project's manifest (workers/api) doesn't`);
    } else if (command.includes('"tools/list"')) {
      const res = await ask(new Request("https://api.personalfinanceprotocol.org/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }));
      const names = ((await res.json()) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
      if (b.text.trim() !== names.join("\n")) issues.push(`${src}: the connector's tools are ${names.join(", ")}, and the page lists ${b.text.trim().split("\n").join(", ")}`);
    } else if (command.trim() === "bun check.ts") {
      const file = all.find((x) => label(x) === "check.ts")?.text ?? "";
      const fixture = /Bun\.file\("([^"]+)"\)/.exec(file)?.[1], at = /fixture\.valid\[(\d+)\]\.record/.exec(file)?.[1], schema = /protocol\.(\w+)\.safeParse/.exec(file)?.[1];
      if (!fixture || !at || !schema) { issues.push(`${src}: check.ts no longer reads a fixture's record and checks it, as this expects`); continue; }
      const { protocol } = await import("../../src/index");
      const parsed = (protocol as unknown as Record<string, { safeParse: (x: unknown) => { success: boolean } }>)[schema]?.safeParse(JSON.parse(readFileSync(fixture, "utf8")).valid[Number(at)].record);
      if (b.text.trim() !== (parsed?.success ? "valid" : "invalid")) issues.push(`${src}: check.ts prints ${parsed?.success ? "valid" : "its issues"}, and the page shows ${b.text.trim()}`);
    } else issues.push(`${src}: a "Response" block after a command the content build can't check: ${command.split("\n")[0].slice(0, 60)}`);
  }
  return issues;
}
