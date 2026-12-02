/**
 * Spec examples that can't drift: every JSON code block in PROTOCOL.md, README.md, CONFORMANCE.md and site/pages/*.md
 * that is a complete PFP record or envelope is validated with the package's own schemas, which carry its rule checks.
 *
 * An author says what a block is with a marker comment on the line before it:
 *
 *   <!-- pfp: quote -->                 a record type, by its JSON Schema name (src/roots.ts)
 *   <!-- pfp: envelope -->              a response envelope
 *   <!-- pfp: envelope/request_lock --> an envelope from that operation: its capability, and its data when present
 *   <!-- pfp: fragment -->              part of a record, or an outline with placeholders: not validated
 *
 * Without a marker, a block whose JSON is an envelope is recognized as one, and JSON that isn't PFP is skipped. JSON
 * that looks like PFP (an `example:` id, a field ending in `Cents`) but isn't recognized fails, so a complete record
 * can't slip past unvalidated: mark it with its type, or as a fragment.
 */
import { readFileSync, readdirSync } from "node:fs";
import { z } from "zod";
import { ROOTS } from "../src/roots";
import { Envelope, OPERATIONS, CAPABILITIES, PROTOCOL_NAME } from "../src/protocol/protocol";
import { FinancingProduct } from "../src/core/financingProduct";
import { Scenario } from "../src/core/shopper";
import { screenFinancingProduct } from "../src/engine/evaluate";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

const FILES = ["PROTOCOL.md", "README.md", "CONFORMANCE.md", ...readdirSync("site/pages").filter((f) => f.endsWith(".md")).sort().map((f) => `site/pages/${f}`)];
const MARKER = /^\s*<!--\s*pfp:\s*([A-Za-z0-9_/-]+)\s*-->\s*$/;

type Block = { file: string; line: number; lang: string; text: string; marker?: string };
/** Fenced code blocks, with the marker on the nearest non-blank line before each, if any. */
function codeBlocks(file: string, md: string): Block[] {
  const lines = md.split("\n"), out: Block[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = lines[i].match(/^(\s*)(`{3,}|~{3,})\s*([\w-]*)/);
    if (!open) continue;
    const fence = open[2], body: string[] = [];
    let j = i + 1;
    for (; j < lines.length && !lines[j].trim().startsWith(fence); j++) body.push(lines[j]);
    let k = i - 1;
    while (k >= 0 && !lines[k].trim()) k--;
    const m = k >= 0 ? lines[k].match(MARKER) : null;
    out.push({ file, line: i + 1, lang: open[3].toLowerCase(), text: body.join("\n"), marker: m?.[1] });
    i = j;
  }
  return out;
}

/** Keys in the input that parsing dropped: unknown or misspelled fields, which a schema that strips them would hide. */
function droppedKeys(input: unknown, output: unknown, path = ""): string[] {
  if (Array.isArray(input) && Array.isArray(output)) return input.flatMap((x, i) => droppedKeys(x, output[i], `${path}[${i}]`));
  if (input && typeof input === "object" && output && typeof output === "object" && !Array.isArray(input))
    return Object.entries(input as Record<string, unknown>).flatMap(([k, v]) => (k in (output as object) ? droppedKeys(v, (output as Record<string, unknown>)[k], `${path}.${k}`) : v === undefined ? [] : [`${path}.${k}`]));
  return [];
}
const zodIssues = (e: z.ZodError) => e.issues.slice(0, 4).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");

/** Problems with a block as the type given; none means it's valid. */
function validate(type: string, value: unknown): string[] {
  if (type === "envelope" || type.startsWith("envelope/")) {
    const op = type.split("/")[1] as keyof typeof OPERATIONS | undefined;
    if (op && !OPERATIONS[op]) return [`${op} isn't an operation`];
    const schema = Envelope(op ? (OPERATIONS[op] as { response: z.ZodType }).response : z.unknown());
    const r = schema.safeParse(value);
    if (!r.success) return [zodIssues(r.error)];
    const cap = r.data.protocol.capability;
    return [
      ...(cap in CAPABILITIES ? [] : [`${cap} isn't a capability`]),
      ...(op && OPERATIONS[op].capability !== cap ? [`${op} belongs to ${OPERATIONS[op].capability}, not ${cap}`] : []),
      ...droppedKeys(value, r.data).map((k) => `unknown field ${k}`),
    ];
  }
  const root = (ROOTS as Record<string, { schema: z.ZodType }>)[type];
  if (!root) return [`${type} isn't a record type, an envelope, or fragment`];
  const r = root.schema.safeParse(value);
  return r.success ? droppedKeys(value, r.data).map((k) => `unknown field ${k}`) : [zodIssues(r.error)];
}

/** JSON that looks like it's meant to be PFP: an example: id, or a money field. */
const looksPfp = (text: string) => /"example:[^"]*"/.test(text) || /"[A-Za-z]+Cents"\s*:/.test(text);
const isEnvelope = (v: unknown) => !!v && typeof v === "object" && (v as { protocol?: { name?: unknown } }).protocol?.name === PROTOCOL_NAME;

const counts = { validated: 0, fragments: 0, skipped: 0 };
for (const file of FILES) {
  for (const b of codeBlocks(file, readFileSync(file, "utf8"))) {
    const where = `${b.file}:${b.line}`;
    if (b.marker === "fragment") { counts.fragments++; continue; }
    let value: unknown, parsed = false;
    try { value = JSON.parse(b.text); parsed = true; } catch { /* not JSON */ }
    if (b.marker) {
      if (!parsed) { report(false, `${where}: marked ${b.marker}, but isn't JSON`); continue; }
      const issues = validate(b.marker, value);
      counts.validated++;
      report(!issues.length, `${where}: a valid ${b.marker}`, issues.join("; "));
      continue;
    }
    if (!["json", "jsonc", ""].includes(b.lang) || !parsed) { counts.skipped++; continue; }
    if (isEnvelope(value)) {
      const issues = validate("envelope", value);
      counts.validated++;
      report(!issues.length, `${where}: a valid envelope`, issues.join("; "));
    } else if (looksPfp(b.text)) report(false, `${where}: JSON that looks like a PFP record: mark it <!-- pfp: <type> --> or <!-- pfp: fragment -->`);
    else counts.skipped++;
  }
}
console.log(`doc examples: ${counts.validated} validated, ${counts.fragments} marked as fragments, ${counts.skipped} skipped (not JSON, or not PFP)`);
report(counts.validated >= 2, "the spec's envelope examples are among those validated");

// the figures in PROTOCOL.md's refused estimate are the engine's: a one-unit purchase of $500,000 with a $486,000 loan,
// screened against the conforming fixture (maximum LTV and CLTV 97%)
{
  const block = codeBlocks("PROTOCOL.md", readFileSync("PROTOCOL.md", "utf8")).find((b) => b.marker === "envelope/estimate");
  const product = FinancingProduct.parse(JSON.parse(readFileSync("conformance/financing-product.json", "utf8")).valid.find((v: { name: string }) => v.name === "wholesaleConforming").record);
  const scenario = Scenario.parse({ id: "example:sc_ltv", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL", zip: "60614" },
    amountCents: 48_600_000, creditScore: { score: 742, pull: "self_reported" }, occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: 50_000_000 }] });
  const e = screenFinancingProduct(product, { scenario });
  const errors = e.messages.filter((m) => m.type === "error").map(({ type, code, severity, content, field, path }) => ({ type, code, severity, content, field, path }));
  const shown = block ? (JSON.parse(block.text).messages as Record<string, unknown>[]).map(({ type, code, severity, content, field, path }) => ({ type, code, severity, content, field, path })) : [];
  report(e.decision === "ineligible" && JSON.stringify(shown) === JSON.stringify(errors), "PROTOCOL.md: the refused estimate's messages are what the engine says for that scenario", JSON.stringify(errors));
}

// the checker itself: a marker is found, a broken record fails, an unmarked PFP-looking block is caught
{
  const md = "Intro.\n\n<!-- pfp: quote -->\n\n```json\n{ \"id\": \"example:q\" }\n```\n\n```json\n{ \"amountCents\": 1 }\n```\n";
  const [a, b] = codeBlocks("x.md", md);
  report(a.marker === "quote" && a.line === 5 && !b.marker && looksPfp(b.text), "checker: reads the marker before a block, and spots unmarked PFP-looking JSON");
  report(validate("quote", JSON.parse(a.text)).length > 0, "checker: an incomplete quote fails");
  report(validate("envelope/request_lock", { protocol: { name: PROTOCOL_NAME, capability: "org.personalfinanceprotocol.estimates", version: "2026-11-18" }, requestId: "r", status: "ok" })[0]?.includes("belongs to"),
    "checker: an envelope from the wrong capability for its operation fails");
  report(validate("envelope", { protocol: { name: PROTOCOL_NAME, capability: "org.personalfinanceprotocol.locks", version: "2026-11-18" }, requestId: "r", status: "ok", extra: 1 })[0]?.includes("unknown field"),
    "checker: an unknown field fails, even where the schema would strip it");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
