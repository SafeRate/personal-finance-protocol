/**
 * The capabilities pages as data: each capability with the specification's sections on it and its operations, and the
 * index of every capability and every operation. An operation's REST binding, whether it changes state and its request
 * and response come from the protocol's own code (src/protocol/protocol.ts). What it requires is the specification's
 * word for it, from the table of operations in PROTOCOL.md section 2, which the build checks against the code: the
 * two must name the same operations, with the same REST binding and the same answer to whether each changes state.
 */
import type { z } from "zod";
import { CAPABILITIES, CAPABILITY_VERSION, OPERATIONS } from "../../src/protocol/protocol";
import { ROOTS } from "../../src/roots";
import { ORIGIN, inline } from "./markdown";
import type { Capabilities, Capability, Heading, Meta, OpField, Operation } from "./model";

const SRC = "PROTOCOL.md";

/** The specification's sections on each capability, by the id of their heading. Chosen by hand; the build checks each id exists. */
const SECTIONS: Record<string, string[]> = {
  products: ["5-screening-and-explanations", "finding-providers-and-products"],
  estimates: ["5-screening-and-explanations", "8-finance-specific-rules"],
  applications: ["choosing-a-provider", "account-openings", "17-withdrawing-consent-and-deletion"],
  quotes: ["9-quote-requests-and-responses", "loan-estimates", "offers-to-beat"],
  locks: ["6-mandates", "underwriting"],
  watches: ["watches"],
  requests: ["9-quote-requests-and-responses", "14-routing"],
  responses: ["9-quote-requests-and-responses", "honoring-a-response", "13-email-responses"],
  providers: ["11-provider-profiles", "12-events-and-webhooks"],
  registry: ["11a-registries", "11b-managed-hosting"],
  discovery: ["1-discovery", "finding-providers-and-products"],
  notifications: ["13a-the-shoppers-side"],
  prequalification: ["prequalification-and-preapproval"],
  signatures: ["13b-signatures"],
  documents: ["what-a-shopper-can-share-and-how-exactly", "custody"],
  transactions: ["11c-transactions-and-participants"],
  closing: ["closing-under-review"],
  audit: ["audit-and-examination-under-review"],
  underwriting: ["underwriting", "requests-and-conditions"],
};

/** The specification's table of operations: for each, its REST binding, whether it changes state, and what it requires, as markdown. */
function specTable(md: string): Map<string, { rest: string; changes: boolean; requires: string }> {
  const lines = md.split("\n"), at = lines.findIndex((l) => l.replace(/\s/g, "") === "|Operation|REST|Changesstate|Requires|");
  if (at < 0) throw new Error(`${SRC}: no longer has a table headed Operation, REST, Changes state, Requires, which the capabilities pages read`);
  const out = new Map<string, { rest: string; changes: boolean; requires: string }>();
  for (let i = at + 2; lines[i]?.startsWith("|"); i++) {
    const cells = lines[i].replace(/^\|/, "").replace(/\|\s*$/, "").split(/(?<!\\)\|/).map((c) => c.trim());
    const name = /^`([a-z_]+)`$/.exec(cells[0])?.[1], rest = /^`([^`]+)`$/.exec(cells[1])?.[1];
    if (cells.length !== 4 || !name || !rest || !["yes", "no"].includes(cells[2])) throw new Error(`${SRC}, line ${i + 1}: a row of the operations table the capabilities pages can't read`);
    out.set(name, { rest, changes: cells[2] === "yes", requires: cells[3] });
  }
  return out;
}

type Zod = z.ZodType & { _zod: { def: Record<string, unknown> & { type: string } } };
const def = (s: unknown) => (s as Zod)._zod.def;
const FORMATS: Record<string, string> = { datetime: "date and time", date: "date", email: "email address", url: "URL", uuid: "UUID" };

/** The fields of an operation's request or response. A whole record links to its schema page; an unnamed object lists its own fields, one level down. */
function fields(schema: unknown, roots: Map<unknown, string>, depth = 0): OpField[] {
  let s = schema;
  while (def(s).type === "pipe") s = def(s).in;
  if (def(s).type !== "object") throw new Error(`an operation's request or response is a ${def(s).type}, where the capabilities pages expect an object`);
  return Object.entries(def(s).shape as Record<string, unknown>).map(([name, field]) => {
    let x = field, required = true, list = false;
    for (let i = 0; i < 8; i++) {
      const t = def(x).type;
      if (t === "optional" || t === "default") { required = false; x = def(x).innerType; }
      else if (t === "nullable") x = def(x).innerType;
      else if (t === "array") { list = true; x = def(x).element; }
      else if (t === "pipe") x = def(x).in;
      else break;
    }
    const t = def(x).type, record = roots.get(x);
    const base: OpField = { name, type: t, required, list };
    if (record) return { ...base, type: "record", record };
    if (t === "enum") return { ...base, type: "one of", values: Object.values(def(x).entries as Record<string, string>).map(String) };
    if (t === "literal") return { ...base, type: "exactly", values: (def(x).values as unknown[]).map((v) => JSON.stringify(v)) };
    if (t === "string") { const format = def(x).format as string | undefined; return { ...base, type: (format && FORMATS[format]) ?? "string" }; }
    if (t === "number") return { ...base, type: def(x).format === "safeint" ? "integer" : "number" };
    if (t === "record") return { ...base, type: "map" };
    if (t === "unknown" || t === "any") return { ...base, type: "any JSON" };
    if (t === "union") return { ...base, type: "one of several shapes" };
    if (t === "object") return { ...base, type: "object", ...(depth === 0 ? { children: fields(x, roots, 1) } : {}) };
    return base;
  });
}

const title = (short: string) => `${short[0].toUpperCase()}${short.slice(1)}`;
const sentence = (html: string) => html.replace(/^([a-z])/, (c) => c.toUpperCase());
/** A list of a plain type, in words; the page says the same (apps/site/src/routes/spec/$version/$capability.tsx). */
const PLURAL: Record<string, string> = { "date and time": "dates and times", "any JSON": "any JSON values", "one of": "each one of" };
const typeWords = (f: OpField, recordTitle: (name: string) => string) => f.record ? `${f.list ? "a list of " : ""}[${recordTitle(f.record)}](${ORIGIN}/schemas/${f.record}/)`
  : f.list ? `a list${f.type === "one of" ? ", " : " of "}${PLURAL[f.type] ?? `${f.type}s`}` : f.type;
/** A field in the markdown twin, on one line. */
const fieldLine = (f: OpField, recordTitle: (name: string) => string): string =>
  `\`${f.name}\`${f.required ? "" : " (optional)"}: ${typeWords(f, recordTitle)}${f.values ? ` ${f.values.join(", ")}` : ""}${f.children ? `, with ${f.children.map((c) => `\`${c.name}\``).join(", ")}` : ""}`;

/**
 * Every capability's page, the index, and their markdown twins. `spec` is the specification's headings by id, and
 * `recordTitle` a record type's title by its schema name.
 */
export function capabilityPages(protocolMd: string, spec: Map<string, string>, meta: (path: string, title: string, description: string) => Meta, twinPath: (p: string) => string,
  recordTitle: (name: string) => string): { index: Capabilities; items: Record<string, Capability>; twins: [string, string][] } {
  const table = specTable(protocolMd), roots = new Map(Object.entries(ROOTS).map(([name, r]) => [r.schema as unknown, name]));
  // the specification's table and the code name the same operations, bound the same way
  const ops = Object.entries(OPERATIONS) as [string, (typeof OPERATIONS)[keyof typeof OPERATIONS]][];
  const missing = [...ops.filter(([n]) => !table.has(n)).map(([n]) => `${n} is not in the table`), ...[...table.keys()].filter((n) => !(n in OPERATIONS)).map((n) => `${n} is not an operation`)];
  const differ = ops.flatMap(([n, o]) => { const row = table.get(n); return row && (row.rest !== o.rest || row.changes !== o.mutating) ? [`${n}: the table says ${row.rest}, changes state ${row.changes ? "yes" : "no"}; the code says ${o.rest}, ${o.mutating ? "yes" : "no"}`] : []; });
  if (missing.length || differ.length) throw new Error(`${SRC} section 2 and src/protocol/protocol.ts disagree about the operations:\n  ${[...missing, ...differ].join("\n  ")}`);

  const caps = Object.entries(CAPABILITIES) as [string, string][], items: Record<string, Capability> = {}, twins: [string, string][] = [];
  const shortOf = (cap: string) => cap.split(".").at(-1)!, pathOf = (cap: string) => `/spec/${CAPABILITY_VERSION}/${shortOf(cap)}/`;
  const indexPath = `/spec/${CAPABILITY_VERSION}/`;
  for (const [i, [cap, said]] of caps.entries()) {
    const short = shortOf(cap), path = pathOf(cap), secs = SECTIONS[short];
    if (!secs) throw new Error(`capability ${cap} has no specification sections in scripts/site/capabilities.ts`);
    const sections: Heading[] = secs.map((id) => { if (!spec.has(id)) throw new Error(`capability ${cap}: the specification has no #${id}`); return { id, text: spec.get(id)! }; });
    // "Under review: ..." is said by a label, so the sentence starts after it
    const review = /^Under review[.:]\s*/.exec(said), what = review ? sentence(said.slice(review[0].length)) : said;
    const operations: Operation[] = ops.filter(([, o]) => o.capability === cap).map(([name, o]) => {
      const [method, ...rest] = o.rest.split(" ");
      return { name, method, path: rest.join(" "), changes: o.mutating, requiresHtml: sentence(inline(table.get(name)!.requires)), request: fields(o.request, roots), response: fields(o.response, roots) };
    });
    const near = (j: number) => (caps[j] ? { title: title(shortOf(caps[j][0])), path: pathOf(caps[j][0]) } : undefined);
    const before = near(i - 1), after = near(i + 1);
    items[short] = { ...meta(path, cap, said), id: cap, short, title: title(short), index: indexPath, version: CAPABILITY_VERSION, what, review: !!review, sections, operations,
      ...(before ? { before } : {}), ...(after ? { after } : {}) };
    twins.push([path, `# ${title(short)}\n\nThe capability \`${cap}\`, version ${CAPABILITY_VERSION}.${review ? " Under review." : ""} ${what}\n\n## In the spec\n\n${sections.map((s) => `- [${s.text}](${ORIGIN}/spec/#${s.id})`).join("\n")}\n\n${operations.length ? `## Operations\n\nEvery operation is also an MCP tool of the same name.\n\n${operations.map((o) =>
      `### \`${o.name}\`\n\n\`${o.method} ${o.path}\`. ${o.changes ? "Changes state" : "Reads only"}. Requires: ${table.get(o.name)!.requires}.\n\nRequest:\n\n${o.request.length ? o.request.map((f) => `- ${fieldLine(f, recordTitle)}`).join("\n") : "- Nothing"}\n\nResponse:\n\n${o.response.length ? o.response.map((f) => `- ${fieldLine(f, recordTitle)}`).join("\n") : "- Nothing"}`).join("\n\n")}\n` : ""}`]);
  }
  const all = Object.values(items);
  const index: Capabilities = { ...meta(indexPath, `Capabilities, ${CAPABILITY_VERSION}`, `The protocol's capabilities as of capability version ${CAPABILITY_VERSION}.`), version: CAPABILITY_VERSION,
    items: all.map((c) => ({ short: c.short, title: c.title, path: c.path, what: c.what, review: c.review, operations: c.operations.length, changes: c.operations.filter((o) => o.changes).length })),
    operations: all.flatMap((c) => c.operations.map((o) => ({ name: o.name, method: o.method, path: o.path, changes: o.changes, capability: c.title, href: `${c.path}#${o.name}` }))) };
  twins.push([indexPath, `# Capabilities, ${CAPABILITY_VERSION}\n\nCapabilities are versioned by date, apart from the schema.\n\n| Capability | What it does | Operations |\n| --- | --- | --- |\n${all.map((c) =>
    `| [${c.title}](${ORIGIN}${twinPath(c.path)}) | ${c.review ? "Under review. " : ""}${c.what} | ${c.operations.length}, ${c.operations.filter((o) => o.changes).length} of them change state |`).join("\n")}\n\n## Every operation\n\n${index.operations.map((o) =>
    `- [\`${o.name}\`](${ORIGIN}${o.href}): \`${o.method} ${o.path}\`, ${o.capability}${o.changes ? ", changes state" : ""}`).join("\n")}\n`]);
  return { index, items, twins };
}
