/**
 * The registry page as data: what the registry holds, read from its own files, with what its README says of each kind
 * of record set beside the records. Nothing here is typed in. The records come from registry/ through the code that
 * checks them (src/registryData.ts), the words from registry/README.md, and the lookup API's requests from
 * workers/api/README.md. The page is checked against all three, and the build stops when one of them changes shape.
 *
 * registry/README.md stays the document. The page's markdown twin is that file with the records listed after it, so a
 * reader of the twin has the same facts as a reader of the page.
 */
import { readFileSync } from "node:fs";
import { GUIDELINES, QUESTION_SETS, REGISTRY_LIMITS } from "../../src/registryData";
import { mayRepublish } from "../build-distribution";
import { REPO, inline } from "./markdown";
import type { Cite, Doc, Lookup, RegAbout, RegAttribute, RegChange, RegGuideline, RegLimit, RegQuestion, RegRule, RegSet, RegTerm, Registry, TermValue } from "./model";

const README = "registry/README.md", API_README = "workers/api/README.md";
const read = (p: string) => readFileSync(p, "utf8");

/** The cells of one row of a markdown table. */
const cells = (line: string) => line.replace(/^\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim());
/** A markdown table's rows, each as its cells, and the line after the table. The table is the one headed with these names. */
function table(md: string, heads: string[], src: string): { rows: string[][]; after: string } {
  const lines = md.split("\n"), at = lines.findIndex((l) => l.startsWith("|") && cells(l).join("|") === heads.join("|"));
  if (at < 0) throw new Error(`${src}: no longer has a table headed ${heads.join(", ")}, which the registry page is drawn from`);
  const rows: string[][] = [];
  let i = at + 2;
  for (; lines[i]?.startsWith("|"); i++) {
    const row = cells(lines[i]);
    if (row.length !== heads.length) throw new Error(`${src}, line ${i + 1}: a row of ${row.length} cells in a table of ${heads.length} columns. The registry page can't read a cell that holds a "|".`);
    rows.push(row);
  }
  while (lines[i] === "") i++;
  return { rows, after: lines[i] ?? "" };
}

type Kind = "attribute" | "limit-table" | "guideline" | "question-set" | "index";
/**
 * The README's table, as what it says of each kind of record. A row with no schema carries on from the row above it. A
 * row is filed by its schema, not its path: one row about limit tables sits under the path of the guidelines.
 */
function readme(): Record<Kind, string[]> {
  const out: Record<Kind, string[]> = { attribute: [], "limit-table": [], guideline: [], "question-set": [], index: [] };
  let kind: Kind | undefined;
  for (const [path, what, schema] of table(read(README), ["Path", "What", "Schema"], README).rows) {
    const named = path === "`index.json`" ? "index" : schema.replace(/`/g, "").toLowerCase();
    if (named) {
      if (!(named in out)) throw new Error(`${README}: a row names the schema ${schema}, which the registry page has no section for (scripts/site/registry.ts)`);
      kind = named as Kind;
    }
    if (!kind) throw new Error(`${README}: the table's first row names no schema, so the registry page can't say what it is about`);
    out[kind].push(what);
  }
  return out;
}

/**
 * What the README says of one kind, set beside that kind's records. A sentence that opens with a record's id and a
 * colon, "`pfp:va`: ...", is about that record, up to the next such opening. Two ids joined by "and" share what follows:
 * it is given to the first, and the second points to the first. Everything else is about the kind.
 */
function beside(paragraphs: string[], ids: Set<string>) {
  const general: string[] = [], of = new Map<string, { md?: string; with?: string }>();
  for (const p of paragraphs) {
    const openings = [...p.matchAll(/(?:^|(?<=\. ))((?:`[^`]+`(?: and )?)+): /g)]
      .map((m) => ({ at: m.index, end: m.index + m[0].length, ids: [...m[1].matchAll(/`([^`]+)`/g)].map((x) => x[1]) }))
      .filter((m) => m.ids.every((id) => ids.has(id)));
    const lead = p.slice(0, openings[0]?.at ?? p.length).trim();
    if (lead) general.push(lead);
    openings.forEach((m, i) => {
      const md = p.slice(m.end, openings[i + 1]?.at ?? p.length).trim();
      m.ids.forEach((id, n) => { if (!of.has(id)) of.set(id, n ? { with: m.ids[0] } : { md }); });
    });
  }
  return { general, of };
}

type Check = { op: string; value: unknown };
type Condition = { field: string; checks: Check[] } | { join: "and" | "or"; conditions: Condition[] };
const SIGN: Record<string, string> = { eq: "=", ne: "≠", lt: "<", lte: "≤", gt: ">", gte: "≥", in: "in", not_in: "not in", between: "between" };
/** A rule's condition on one line: "occupancy = primary and units ≥ 2". A group inside a group is in brackets. */
function condition(c: Condition, inner = false): string {
  if ("conditions" in c) {
    const line = c.conditions.map((x) => condition(x, true)).join(` ${c.join} `);
    return inner && c.conditions.length > 1 ? `(${line})` : line;
  }
  return c.checks.map((k) => {
    if (!SIGN[k.op]) throw new Error(`the registry page can't write the comparison "${k.op}" (scripts/site/registry.ts)`);
    return `${c.field} ${SIGN[k.op]} ${Array.isArray(k.value) ? (k.op === "between" ? k.value.join(" and ") : `[${k.value.join(", ")}]`) : String(k.value)}`;
  }).join(" and ");
}

const dollars = (c: number) => `$${(c / 100).toLocaleString("en-US", c % 100 ? { minimumFractionDigits: 2 } : {})}`;
const cite = (s: { document: string; section?: string; url?: string }): Cite => ({ document: s.document, ...(s.section ? { section: s.section } : {}), ...(s.url ? { url: s.url } : {}) });
/** A term's value as the page shows it. A number at a path that names cents is also given in dollars. */
function termValue(path: string, v: unknown): TermValue {
  if (v === null) return { kind: "none" };
  if (Array.isArray(v)) return { kind: "list", items: v.map(String) };
  if (typeof v === "object") { const r = v as { ref: string; exclusive?: boolean }; return { kind: "limit", ref: r.ref, ...(r.exclusive ? { exclusive: true } : {}) }; }
  // "terms.amountCents.max" is in cents, and "guarantyTiers[maxAmountCents=15000000].pct" is not: what is in brackets picks a tier
  const named = path.replace(/\[[^\]]*\]/g, "").split(".").slice(-2).join(".");
  return { kind: "one", text: String(v), ...(typeof v === "number" && /cents/i.test(named) ? { dollars: dollars(v) } : {}) };
}
/** What a rule caps, on one line. A cap is the most allowed; one that must not be reached is written with "<". */
const caps = (c: Record<string, number | { value: number; exclusive?: boolean }>) =>
  Object.entries(c).map(([k, v]) => (typeof v === "object" ? `${k} ${v.exclusive ? "<" : "≤"} ${v.value}` : `${k} ≤ ${v}`)).join(", ");

type Item = { attributeId: string; required?: boolean; shopperMustAttest?: boolean; when?: Condition; subjectRoles?: string[] };
const question = (i: Item): RegQuestion => ({ attribute: i.attributeId, required: !!i.required, attest: !!i.shopperMustAttest,
  ...(i.when ? { when: condition(i.when) } : {}), ...(i.subjectRoles?.length ? { roles: i.subjectRoles } : {}) });

/** A cell of a markdown table: no line breaks, and no "|" that would end it. */
const cell = (s: string) => s.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|");
const linked = (c: Cite) => `${c.url ? `[${cell(c.document)}](${c.url})` : cell(c.document)}${c.section ? `, ${cell(c.section)}` : ""}`;
const span = (from: string, to?: string) => (to ? `${from} to ${to}` : `From ${from}, with no end date`);
const valueWords = (t: RegTerm) => {
  const v = t.value;
  if (v.kind === "none") return t.direction === "min" ? "No minimum" : t.direction === "max" ? "No maximum" : "None";
  const what = v.kind === "list" ? v.items.join(", ") : v.kind === "limit" ? `the published limit \`${v.ref}\`` : `${v.text}${v.dollars ? `, which is ${v.dollars}` : ""}`;
  return `${{ min: "At least", max: v.kind === "limit" && v.exclusive ? "Below" : "At most", subset: "Any of", exact: "Exactly" }[t.direction]} ${what}`;
};

/** The registry page, and the markdown that lists its records for the page's twin. */
export function registryPage(doc: Doc): { page: Registry; markdown: string } {
  const says = readme(), apiReadme = read(API_README);

  // ---- the limit tables: the ones the public distribution carries, from the files scripts/fetch-registry.ts downloads
  const published = REGISTRY_LIMITS.filter(mayRepublish);
  if (!published.length) throw new Error("registry/limits/ holds no published limit table, and the registry page lists them. Run `bun run scripts/fetch-registry.ts`, which downloads them, then build again.");
  const tables: RegLimit[] = published.map((t) => ({ id: t.id, limit: t.limit, keyedBy: t.keyedBy, publisher: t.publisher, from: t.effectiveFrom, ...(t.effectiveTo ? { to: t.effectiveTo } : {}),
    checked: t.checkedAt, ...(t.note ? { note: t.note } : {}), amounts: Object.keys(t.amountsCents ?? {}).length, ...(t.nationalCents != null ? { national: dollars(t.nationalCents) } : {}), source: cite(t.source) }));

  // ---- the lookup API's requests, each filed under the kind of record it reads
  const publishers = new Set(tables.map((t) => t.publisher)), lookupTable = table(apiReadme, ["Request", "Answer"], API_README);
  const KIND: [RegExp, Kind][] = [[/^\/v1\/(limits|loan-limit-class|ami|income-limit)\b/, "limit-table"], [/^\/v1\/question-sets\b/, "question-set"], [/^\/v1\/guidelines\b/, "guideline"]];
  const lookups = lookupTable.rows.map(([request, answer]) => {
    const m = /^`(GET|POST) (\/[^`\s]+)`$/.exec(request);
    if (!m) throw new Error(`${API_README}: the registry page can't read the request ${request}`);
    // a table that isn't in the public distribution is one the public API has no answer from
    const publisher = new URLSearchParams(m[2].split("?")[1] ?? "").get("publisher");
    const lookup: Lookup = { method: m[1] as Lookup["method"], path: m[2], answerHtml: inline(answer), ...(publisher && !publishers.has(publisher) ? { unpublished: publisher } : {}) };
    return { lookup, answer, kind: KIND.find(([route]) => route.test(m[2]))?.[1] };
  });
  const forKind = (kind?: Kind) => lookups.filter((l) => l.kind === kind).map((l) => l.lookup);

  // ---- the two addresses the data is served from
  const hosts = table(apiReadme, ["Hostname", "Serves"], API_README).rows.map(([host, serves]) => ({ host: host.replace(/`/g, ""), serves }));
  const host = (start: string) => {
    const found = hosts.find((h) => h.host.startsWith(start));
    if (!found) throw new Error(`${API_README}: its table of hostnames no longer has one that starts "${start}"`);
    return { origin: `https://${found.host}`, html: inline(found.serves), md: found.serves };
  };
  const api = host("api."), served = host("data.");
  // the page links to the two files the README names there
  for (const file of ["index.json", "keys.json"]) if (!served.md.includes(`\`${file}\``)) throw new Error(`${API_README}: what ${served.origin} serves no longer names ${file}, which the registry page links to`);

  // ---- where each record's file is, from the registry's own index
  const files = new Map<string, string>((JSON.parse(read("registry/index.json")) as { records: { id: string; file: string }[] }).records.map((r) => [r.id, `registry/${r.file}`]));

  // ---- the guidelines, in the order the README comes to them, then any it leaves out
  // The API's README gives the request for one guideline whole. Every guideline is asked for the same way.
  const one = GUIDELINES.map((g) => g.id).find((id) => lookups.some((l) => l.lookup.method === "GET" && l.lookup.path === `/v1/guidelines/${id}`));
  const whole = one ? (id: string) => `${api.origin}/v1/guidelines/${id}` : undefined;
  const told = beside(says.guideline, new Set(GUIDELINES.map((g) => g.id)));
  const order = [...told.of.keys()], place = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  const guidelines: RegGuideline[] = [...GUIDELINES].sort((a, b) => place(a.id) - place(b.id)).map((g) => {
    const terms: RegTerm[] = g.terms.map((t) => ({ key: t.key, path: t.path, direction: t.direction, value: termValue(t.path, t.value), ...(t.note ? { note: t.note } : {}), source: cite(t.source), checked: t.checkedAt }));
    const rules: RegRule[] = (g.rules ?? []).map((r) => ({ key: r.key, when: condition(r.when as Condition), effect: r.effect, ...(r.caps ? { caps: caps(r.caps as Parameters<typeof caps>[0]) } : {}),
      ...(r.note ? { note: r.note } : {}), source: cite(r.source), checked: r.checkedAt }));
    const cited = [...terms, ...rules], days = cited.map((c) => c.checked).sort();
    // a document's address is given beside its name only when every citation of it gives the same one
    const sources = [...new Set(cited.map((c) => c.source.document))].map((document) => {
      const urls = new Set(cited.filter((c) => c.source.document === document).map((c) => c.source.url));
      return { document, ...(urls.size === 1 && [...urls][0] ? { url: [...urls][0] } : {}) };
    });
    const about = told.of.get(g.id);
    return { id: g.id, title: g.title, version: g.version, vertical: g.vertical, from: g.effectiveDate, ...(files.has(g.id) ? { file: files.get(g.id) } : {}), ...(whole ? { json: whole(g.id) } : {}),
      ...(about?.md ? { aboutHtml: inline(about.md) } : {}), ...(about?.with ? { aboutWith: about.with } : {}), checked: [days[0], days[days.length - 1]], sources, terms, rules };
  });

  // ---- the question sets: each national set, then the state sets that follow it
  const national = QUESTION_SETS.filter((s) => s.scope === "national");
  const setOrder = [...national.flatMap((n) => [n, ...QUESTION_SETS.filter((s) => s.basedOn?.setId === n.id)]), ...QUESTION_SETS.filter((s) => s.scope !== "national" && !national.some((n) => n.id === s.basedOn?.setId))];
  const sets: RegSet[] = setOrder.map((s) => ({ id: s.id, title: s.title, line: s.line, version: s.version, scope: s.scope, ...(s.state ? { state: s.state } : {}),
    ...(s.basedOn ? { basedOn: { id: s.basedOn.setId, version: s.basedOn.version } } : {}), ...(files.has(s.id) ? { file: files.get(s.id) } : {}), questions: s.items.map((i) => question(i as Item)),
    changes: [...s.removes.map((r): RegChange => ({ what: "removes", question: { attribute: r.attributeId, required: false, attest: false }, reason: r.reason, source: cite(r.source), checked: r.checkedAt, review: r.reviewStatus })),
      ...s.adds.map((a): RegChange => ({ what: "adds", question: question(a.item as Item), ...(a.reason ? { reason: a.reason } : {}), source: cite(a.source), checked: a.checkedAt, review: a.reviewStatus }))] }));

  // ---- the attributes
  type Attr = { id: string; label: string; subject: string; type: string; unit?: string; values?: string[]; range?: { min?: number; max?: number }; sensitivity: string; usableIn: string[]; status: string; preferredSources: string[] };
  const attributes: RegAttribute[] = (JSON.parse(read("registry/attributes.json")) as Attr[]).map((a) => ({ id: a.id, label: a.label, subject: a.subject, type: a.type, ...(a.unit ? { unit: a.unit } : {}),
    ...(a.values ? { values: a.values.map(String) } : {}), ...(a.range ? { range: a.range } : {}), sensitivity: a.sensitivity, usableIn: a.usableIn, status: a.status, sources: a.preferredSources }));
  const asked = [...sets.flatMap((s) => [...s.questions, ...s.changes.map((c) => c.question)])].find((q) => !attributes.some((a) => a.id === q.attribute));
  if (asked) throw new Error(`a question set asks for ${asked.attribute}, which registry/attributes.json doesn't list, so the registry page can't link to it`);

  // ---- the document's own words: what comes before its table, and the rules after it
  const frame = '<div class="table-wrap', at = doc.html.indexOf(frame), end = doc.html.indexOf("</table></div>", at);
  if (at < 0 || end < 0) throw new Error(`${README}: the registry page expects one table, with the document's opening words before it`);
  const tail = doc.html.slice(end + "</table></div>".length).trim(), head = /^<p>([^<]+):<\/p>\s*/.exec(tail);

  const section = (kind: Kind, title: string, general: string[]): RegAbout => ({ id: title.toLowerCase().replace(/ /g, "-"), title, schema: kind,
    ...(general[0] ? { introHtml: inline(general[0]) } : {}), moreHtml: general.slice(1).map((p) => inline(p)), lookups: forKind(kind) });
  const page: Registry = { path: doc.path, title: doc.title, description: doc.description, twin: doc.twin, headingHtml: doc.headingHtml, introHtml: doc.html.slice(0, at),
    get: { id: "get-the-data", title: "Get the data", api: { origin: api.origin, html: api.html }, files: { origin: served.origin, index: `${served.origin}/index.json`, keys: `${served.origin}/keys.json`, html: served.html },
      repo: { href: `${REPO}/tree/main/registry`, html: inline(says.index.join(" ")) },
      lookups: forKind(undefined), ...(lookupTable.after && !/^[|#]/.test(lookupTable.after) ? { lookupsNoteHtml: inline(lookupTable.after) } : {}) },
    limits: { ...section("limit-table", "Limit tables", beside(says["limit-table"], new Set(tables.map((t) => t.id))).general), tables },
    guidelines: { ...section("guideline", "Guidelines", told.general), records: guidelines },
    sets: { ...section("question-set", "Question sets", beside(says["question-set"], new Set(sets.map((s) => s.id))).general), records: sets },
    attributes: { ...section("attribute", "Attributes", says.attribute), file: "registry/attributes.json", records: attributes },
    ...(tail ? { rules: { id: "rules", title: head ? head[1] : "Rules", html: head ? tail.slice(head[0].length) : tail } } : {}) };

  // every address on the page is its own: a heading's, a record's id, or an attribute's
  const kinds = [page.limits, page.guidelines, page.sets, page.attributes];
  const ids = ["main", "top", page.get.id, ...kinds.flatMap((k) => [k.id, `${k.id}-api`, `${k.id}-more`]), "rules", ...tables.map((t) => t.id), ...guidelines.map((g) => g.id), ...sets.map((s) => s.id), ...attributes.map((a) => a.id)];
  const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (twice.length) throw new Error(`the registry page would have two things at #${twice[0]}`);

  // ---- the same records as markdown, for the page's twin
  const requests = (list: { lookup: Lookup; answer: string }[]) => list.map(({ lookup: l, answer }) =>
    `- \`${l.method} ${api.origin}${l.path}\`: ${answer}${l.unpublished ? ` No table from ${l.unpublished} is in the public distribution, so the public API answers this with 404.` : ""}`).join("\n");
  const of = (kind?: Kind) => lookups.filter((l) => l.kind === kind);
  const question1 = (q: RegQuestion) => `\`${q.attribute}\`${q.required ? ", required" : ", optional"}${q.attest ? ", the shopper attests" : ""}${q.when ? `, when ${q.when}` : ""}${q.roles ? `, of each ${q.roles.join(" and ")}` : ""}`;
  const markdown = [
    "## Records", "Listed from the registry's files when this page was built.",
    "### Get the data",
    [`- Lookup API, ${api.origin}: ${api.md}`, `- Published files, ${served.origin}/index.json: ${served.md}`, `- Repository, ${page.get.repo.href}: ${says.index.join(" ")}`].join("\n"),
    of(undefined).length ? requests(of(undefined)) : "",
    `### Limit tables (${tables.length})`,
    ["| Table | Limit | Keyed by | Publisher | In effect | Checked | Holds | Source | Note |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      ...tables.map((t) => `| \`${t.id}\` | \`${t.limit}\` | \`${t.keyedBy}\` | ${cell(t.publisher)} | ${span(t.from, t.to)} | ${t.checked} | ${t.national ? `One amount for the whole country, ${t.national}` : `${t.amounts.toLocaleString("en-US")} amounts`} | ${linked(t.source)} | ${cell(t.note ?? "None")} |`)].join("\n"),
    requests(of("limit-table")),
    `### Guidelines (${guidelines.length})`,
    ...guidelines.flatMap((g) => [
      `#### \`${g.id}\`: ${g.title}`,
      `Version ${g.version}, in effect from ${g.from}. Checked ${g.checked[0] === g.checked[1] ? g.checked[0] : `from ${g.checked[0]} to ${g.checked[1]}`}.${g.file ? ` File: ${REPO}/blob/main/${g.file}` : ""}`,
      ["| Term | Is | Source | Checked | Note |", "| --- | --- | --- | --- | --- |", ...g.terms.map((t) => `| \`${cell(t.path)}\` | ${cell(valueWords(t))} | ${linked(t.source)} | ${t.checked} | ${cell(t.note ?? "None")} |`)].join("\n"),
      g.rules.length ? ["| Rule | When | Then | Source | Checked | Note |", "| --- | --- | --- | --- | --- | --- |",
        ...g.rules.map((r) => `| \`${r.key}\` | \`${cell(r.when)}\` | ${r.effect === "ineligible" ? "Not eligible" : r.caps ? `\`${cell(r.caps)}\`` : cell(r.effect)} | ${linked(r.source)} | ${r.checked} | ${cell(r.note ?? "None")} |`)].join("\n") : "",
    ]),
    requests(of("guideline")),
    `### Question sets (${sets.length})`,
    ...sets.flatMap((s) => [
      `#### \`${s.id}\`: ${s.title}`,
      `Version ${s.version}, ${s.scope === "state" ? `for ${s.state}` : "national"}, line ${s.line}.${s.basedOn ? ` Based on \`${s.basedOn.id}\`, version ${s.basedOn.version}.` : ""}${s.file ? ` File: ${REPO}/blob/main/${s.file}` : ""}`,
      s.questions.map((q) => `- ${question1(q)}`).join("\n"),
      s.changes.map((c) => `- ${c.what === "adds" ? "Adds" : "Removes"} ${question1(c.question)}${c.reason ? `. Reason: ${c.reason}` : ""}. Source: ${linked(c.source)}. Checked ${c.checked}. Review: ${c.review}.`).join("\n"),
    ]),
    requests(of("question-set")),
    `### Attributes (${attributes.length})`,
    ["| Attribute | Label | Of | Type | Sensitivity | Preferred sources | Used in | Status |", "| --- | --- | --- | --- | --- | --- | --- | --- |",
      ...attributes.map((a) => `| \`${a.id}\` | ${cell(a.label)} | ${a.subject} | ${a.type}${a.unit ? `, ${a.unit}` : ""}${a.values ? `: ${a.values.join(", ")}` : ""}${a.range ? `, ${[a.range.min != null ? `from ${a.range.min}` : "", a.range.max != null ? `to ${a.range.max}` : ""].filter(Boolean).join(" ")}` : ""} | ${a.sensitivity} | ${a.sources.join(", ")} | ${a.usableIn.join(", ")} | ${a.status} |`)].join("\n"),
  ].filter(Boolean).join("\n\n");
  return { page, markdown: `${markdown}\n` };
}
