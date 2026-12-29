/**
 * The content build for the website in apps/site. It turns the repository's own documents, schemas and reference code
 * into data the app's components render, so the site can't drift from the spec:
 *
 *   documents        PROTOCOL.md, FIELDS.md and the rest, and the pages in site/pages, as HTML
 *   the home page    site/pages/home.md, in its parts
 *   schemas          one entry per record type, from json-schema/ and its conformance fixture
 *   capabilities     from the protocol's own list of capabilities and operations
 *   demos            every story, played against the reference code here, so a story that no longer plays stops the build
 *   videos           each narration script, checked against the story it narrates
 *
 * It also writes the files the site serves as they are: every page's markdown twin, llms.txt, the sitemap, the JSON
 * Schemas at their addresses, the fonts, the kit and the record validator's checks.
 *
 *   bun run scripts/site/build.ts          everything
 *   bun run scripts/site/build.ts data     every page's data and twin, and none of the larger files
 *   bun run scripts/site/build.ts docs     the pages written in markdown, which takes a fraction of a second
 *
 * SITE_DATA names the folder for the data (apps/site/src/generated) and SITE_PUBLIC the folder for the files
 * (apps/site/.generated/public).
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, posix } from "node:path";
import { execFileSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import { SCHEMA_VERSION, SCHEMA_MINOR } from "../../src/core/primitives";
import { FIELDS, type FieldDef } from "../../src/core/fields";
import { MESSAGE_CODES } from "../../src/core/messages";
import { copyIssues, styleIssues } from "../design-checks";
import { ORIGIN, REPO, esc, inline, markdown, pretty, slugger, unesc } from "./markdown";
import { BUNDLE_FROM, bundle, bundlePath } from "./bundle";
import { attributeItems, fieldItems, searchIndex, searchTwin } from "./search";
import { registryPage } from "./registry";
import { STORY_GROUPS, STORY_PARTS } from "./stories";
import { KINDS, MEDIA_NAME, PUBLISHED, readPublished, render as renderHere, type MediaKind } from "../videos/published";
import { videoFacts, type VideoFacts } from "../videos/files";
import type { Capabilities, Capability, Changelog, Check, Demos, Doc, Explorer, Field, Fields, Heading, Home, HomeSection, Index, Meta, Release, Schema, Schemas, Shape, Shell, Stability, Story, StoryStep, Validator, Videos } from "./model";

const NAME = "Personal Finance Protocol";
const DATA = process.env.SITE_DATA ?? "apps/site/src/generated", PUBLIC = process.env.SITE_PUBLIC ?? "apps/site/.generated/public";
const mode = process.argv[2] ?? "all";
if (!["all", "data", "docs"].includes(mode)) throw new Error(`"${mode}" is not all, data or docs`);

const read = (p: string) => readFileSync(p, "utf8");
/** Writes a file beside its place and moves it in, so a reader never sees half of one. */
function put(file: string, content: string | Uint8Array) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, content);
  renameSync(`${file}.tmp`, file);
}
const data = (name: string, value: unknown) => put(`${DATA}/${name}.json`, JSON.stringify(value));
const twinPath = (p: string) => (p === "/" ? "/index.md" : p.replace(/\/$/, "") + ".md");
const meta = (path: string, title: string, description: string): Meta => ({ path, title, description, twin: twinPath(path) });
/** A page's markdown twin, kept until it is written. */
const twins = new Map<string, string>();

// ---------------------------------------------------------------- the pages written in markdown
type Source = { src: string; path: string; title: string; description: string; toc?: boolean };
const DOCS: Source[] = [
  { src: "PROTOCOL.md", path: "/spec/", title: "Specification", toc: true,
    description: "The Personal Finance Protocol: discovery, operations, mandates, quote requests, applications, routing, registries and security." },
  { src: "FIELDS.md", path: "/fields/", title: "Field dictionary",
    description: "Every field a product rule, screener, watch or mandate can test, with its type, source and meaning." },
  { src: "registry/README.md", path: "/registry/", title: "Registry", toc: true,
    description: "Reference data the protocol publishes, such as county loan limits, each with its source and check date." },
  { src: "CHANGELOG.md", path: "/changelog/", title: "Changelog", toc: true,
    description: "Every release of the Personal Finance Protocol, newest first." },
  { src: "README.md", path: "/overview/", title: "Overview", toc: true,
    description: "What the Personal Finance Protocol covers: the schema, field dictionary, evaluator, registry and protocol." },
  { src: "VERSIONING.md", path: "/versioning/", title: "Versioning",
    description: "How versions work, what stable means, and what may change." },
  { src: "CONFORMANCE.md", path: "/conformance/", title: "Conformance",
    description: "The language-neutral conformance suite and how to run it." },
  { src: "CONTRIBUTING.md", path: "/contributing/", title: "Contributing",
    description: "How to propose a change to the Personal Finance Protocol." },
  { src: "GOVERNANCE.md", path: "/governance/", title: "Governance",
    description: "Who steers the Personal Finance Protocol, and what needs no permission." },
  { src: "SECURITY.md", path: "/security/", title: "Security",
    description: "How to report a vulnerability in the Personal Finance Protocol." },
  { src: "examples/slack-relay/README.md", path: "/examples/slack-relay/", title: "Slack relay example",
    description: "An example for lenders: protocol events posted to a Slack channel." },
];
/** Pages written for the site. Their title and description are in their own front matter. */
const HAND: { src: string; path: string; toc?: boolean }[] = [{ src: "site/pages/license.md", path: "/license/" }, { src: "site/pages/quickstart.md", path: "/quickstart/", toc: true }, { src: "site/pages/kit.md", path: "/kit/" },
  { src: "site/pages/join.md", path: "/join/" }, { src: "site/pages/lenders.md", path: "/lenders/" }, { src: "site/pages/banks.md", path: "/banks-and-credit-unions/" }, { src: "site/pages/insurers.md", path: "/insurers/" }, { src: "site/pages/small-business.md", path: "/small-business/" }, { src: "site/pages/ecosystem.md", path: "/ecosystem/" }, { src: "site/pages/directory.md", path: "/directory/" }];
// [label, address, shown at phone width]
// The header's links: five, as docs sites keep it short. The field dictionary, the changelog and the integration check are in
// the footer and the menu, and the schema version beside the name links to the changelog.
const NAV: Shell["nav"] = [["Spec", "/spec/", true], ["Schemas", "/schemas/", true], ["Directory", "/directory/", false], ["Demos", "/demos/", false], ["Registry", "/registry/", false]];
const { render, twin } = markdown(new Map(DOCS.map((d) => [d.src, d.path])));

// The home page's example loan: the amount and state of the conformance suite's first quote request, so it can't drift from the spec.
const qr = JSON.parse(read("conformance/quote-request.json")).valid[0].record;
const dollars = (c: number) => `$${(c / 100).toLocaleString("en-US")}`;
const STATES: Record<string, string> = { IL: "Illinois" };
const status = /\*\*Status: (\w+)/.exec(read("PROTOCOL.md"))?.[1];
if (!status) throw new Error("PROTOCOL.md has no **Status: line");
const Status = status[0].toUpperCase() + status.slice(1);

/** A page of site/pages: its front matter, and its text with the values it names filled in. */
function hand(src: string, capabilityVersion: string, page = true): { title: string; description: string; md: string } {
  const raw = read(src), fm = /^---\n([\s\S]*?)\n---\n/.exec(raw);
  const front = Object.fromEntries((fm?.[1] ?? "").split("\n").map((l) => [l.slice(0, l.indexOf(":")).trim(), l.slice(l.indexOf(":") + 1).trim()]));
  const text = raw.slice(fm?.[0].length ?? 0), copy = copyIssues(src, text);
  if (copy.length) throw new Error(copy.join("\n"));
  if (page && (!front.title || !front.description)) throw new Error(`${src}: needs a title and a description in its front matter`);
  return { title: front.title, description: front.description, md: text.replaceAll("{{version}}", SCHEMA_VERSION).replaceAll("{{capability-version}}", capabilityVersion).replaceAll("{{repo}}", `${REPO}.git`)
    .replaceAll("{{example-amount}}", dollars(qr.scenario.amountCents)).replaceAll("{{example-cents}}", String(qr.scenario.amountCents))
    .replaceAll("{{example-state}}", STATES[qr.scenario.geo.state] ?? qr.scenario.geo.state) };
}

/** The home page: a heading and its actions, then sections, each told from the shape of its markdown. */
function home(capabilityVersion: string): Home {
  const src = "site/pages/home.md", { title, description, md } = hand(src, capabilityVersion);
  twins.set("/", twin(md.replace("{{status}}", `${Status} · schema ${SCHEMA_VERSION}`), src));
  const [intro, ...parts] = md.split(/^## /m);
  const lines = intro.split("\n").map((l) => l.trim()).filter(Boolean);
  const after = lines.slice(lines.findIndex((l) => l.startsWith("# ")) + 1);
  const slug = slugger();
  const sections = parts.map((part): HomeSection => {
    const [heading, ...rest] = part.split("\n"), body = rest.join("\n").trim(), head = { id: slug(heading), titleHtml: inline(heading.trim()) };
    const items = body.split("\n").filter((l) => l.startsWith("- "));
    if (/^1\. /m.test(body)) {
      const stepsHtml = body.split("\n").filter((l) => /^\d+\. /.test(l)).map((l) => inline(l.replace(/^\d+\. /, "")));
      // the home page is words and links: the one line after the steps is a link to a story that shows them happen
      const tail = body.split("\n").map((l) => l.trim()).filter((l) => l && !/^\d+\. /.test(l)), link = /^\[(.+?)\]\((.+?)\)$/.exec(tail[0] ?? "");
      if (tail.length > 1 || (tail.length && !link)) throw new Error(`${src}: after the steps of "${heading.trim()}" the home page takes one link and nothing else`);
      return { ...head, kind: "story", stepsHtml, ...(link ? { more: { label: link[1], href: link[2] } } : {}) };
    }
    if (/^### /m.test(body)) return { ...head, kind: "who", groups: body.split(/^### /m).filter((b) => b.trim()).map((b) => { const [t, ...its] = b.trim().split("\n"), link = /^\[(.+?)\]\((.+?)\)$/.exec(its.find((l) => l.startsWith("[")) ?? "");
      return { titleHtml: inline(t), itemsHtml: its.filter((l) => l.startsWith("- ")).map((l) => inline(l.slice(2))), ...(link ? { link: { label: link[1], href: link[2] } } : {}) }; }) };
    if (/^- \*\*/m.test(body)) return { ...head, kind: "built", items: items.map((l) => { const m = /^- \*\*(.+?):\*\* (.+)$/.exec(l)!;
      return { termHtml: inline(m[1]), textHtml: inline(m[2][0].toUpperCase() + m[2].slice(1)) }; }) };
    return { ...head, kind: "start", items: items.map((l) => { const m = /^- \[(.+?)\]\((.+?)\): (.+)$/.exec(l)!;
      return { label: m[1], href: m[2], textHtml: inline(m[3][0].toUpperCase() + m[3].slice(1)) }; }) };
  });
  return { ...meta("/", title, description), h1Html: inline(lines.find((l) => l.startsWith("# "))!.slice(2)), ledeHtml: inline(after[0]),
    actions: [...after[1].matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].map((m) => ({ label: m[1], href: m[2] })), sections };
}

/**
 * The integration check. In site/pages/check.md each form is written out in HTML, for the site build that has no
 * components. Here a form is a component, so its HTML is taken out and its place marked.
 */
function check(capabilityVersion: string): Check {
  const src = "site/pages/check.md", { title, description, md } = hand(src, capabilityVersion);
  twins.set("/check/", twin(md, src));
  const FORMS = [["domain", /<form id="check" [\s\S]*?<script src="\/check\.js" defer><\/script>/], ["files", /<form id="check-files" [\s\S]*?<div id="check-files-result"[^>]*><\/div>/]] as const;
  let marked = md;
  for (const [name, form] of FORMS) {
    if (!form.test(marked)) throw new Error(`${src}: the ${name} form is not where the content build looks for it`);
    marked = marked.replace(form, `<!--form:${name}-->`);
  }
  if (/<form|<script/.test(marked)) throw new Error(`${src}: a form or a script the content build does not know`);
  const parts: Check["parts"] = render(marked, src).html.split(/<!--form:(domain|files)-->/).map((piece, i) => i % 2 ? { form: piece as "domain" | "files" } : { html: piece });
  // the page sets the heading, so the link to its markdown can stand beside it
  const head = lift((parts[0] as { html: string }).html, title);
  return { ...meta("/check/", title, description), headingHtml: head.headingHtml, parts: [{ html: head.html }, ...parts.slice(1)] };
}

/**
 * The changelog as releases. It is rendered whole, so every heading keeps the id it has always had, and then cut at
 * each release's heading. A heading that isn't a version number, such as "Unreleased", is a release like any other.
 */
function releases(html: string): { introHtml: string; releases: Release[] } {
  // cut before a release's heading, or before the version anchor that sits right in front of it
  const [introHtml, ...chunks] = html.split(/(?=<a id="v\d+\.\d+\.\d+"><\/a><h2 id=")|(?<!<\/a>)(?=<h2 id=")/);
  return { introHtml, releases: chunks.map((chunk): Release => {
    const m = /^(?:<a id="v(\d+\.\d+\.\d+)"><\/a>)?<h2 id="([^"]+)">([\s\S]*?)<a class="anchor"[^>]*>#<\/a><\/h2>\n?/.exec(chunk);
    if (!m) throw new Error(`CHANGELOG.md: a release heading the content build can't read: ${chunk.slice(0, 80)}`);
    const [whole, version, id, heading] = m, body = chunk.slice(whole.length), text = unesc(heading.replace(/<[^>]+>/g, ""));
    const said = /Published (\d{4}-\d{2}-\d{2})\.(?:\s+(Minor|Patch|Major)\b)?/.exec(body.replace(/<[^>]+>/g, " ").slice(0, 400));
    const kind = !version ? "unreleased" : said?.[2] ? said[2].toLowerCase() as Release["kind"] : version.endsWith(".0") ? "minor" : "patch";
    // The page sets a release's date and kind beside it, so its text does not open by saying them again: "Published
    // 2026-12-02." goes, and a bare "Minor." after it. The markdown twin keeps the document's own words.
    const repeated = said ? new RegExp(`^(\\s*<p>)Published ${said[1]}\\.\\s*(?:${kind[0].toUpperCase()}${kind.slice(1)}\\.\\s*)?`) : undefined;
    const html = (repeated ? body.replace(repeated, "$1") : body).replace(/^\s*<p>\s*<\/p>\n?/, "");
    return { id, ...(version ? { version } : {}), title: text.replace(/^(\d+\.\d+\.\d+|Unreleased)\s+—\s+/, ""), ...(said ? { date: said[1] } : {}), kind, html };
  }) };
}
/** The changelog as an Atom feed: the dated releases, newest first. */
function feed(log: Changelog): string {
  const dated = log.releases.filter((r) => r.date && r.version).slice(0, 40), x = (t: string) => esc(t).replace(/'/g, "&apos;");
  const first = (html: string) => unesc((/<p>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<title>${NAME}: changelog</title>
<id>${ORIGIN}/changelog/</id>
<link href="${ORIGIN}/changelog/"/>
<link rel="self" href="${ORIGIN}/changelog.xml"/>
<updated>${dated[0]?.date ?? "1970-01-01"}T00:00:00Z</updated>
<author><name>${NAME}</name></author>
${dated.map((r) => `<entry><id>${ORIGIN}/changelog/#v${r.version}</id><title>${x(`${r.version}: ${r.title}`)}</title><link href="${ORIGIN}/changelog/#v${r.version}"/><updated>${r.date}T00:00:00Z</updated><summary>${x(first(r.html))}</summary></entry>`).join("\n")}
</feed>
`;
}

/** A document's first heading, taken out of its text: the page sets it, beside the link to the markdown twin. */
function lift(html: string, title: string): { headingHtml: string; html: string } {
  const h1 = /^<h1 id="[^"]*">([\s\S]*?)<\/h1>\n?/.exec(html);
  return h1 ? { headingHtml: h1[1], html: html.slice(h1[0].length) } : { headingHtml: esc(title), html };
}
/**
 * The specification opens with a paragraph for its status and one for its scope. The site sets what they declare as
 * one line under the heading, and what they go on to say as the first paragraph. Every word is kept. If the opening
 * changes shape, the build stops, so the site can't drop a sentence of the specification without anyone seeing.
 */
function opening(html: string): { statusHtml: string; html: string } {
  const m = /^<p><strong>Status: ([\s\S]*?)\.<\/strong> ([\s\S]*?)<\/p>\n<p><strong>Scope: ([\s\S]*?)\.<\/strong> ([\s\S]*?)<\/p>\n/.exec(html);
  if (!m) throw new Error("PROTOCOL.md: it no longer opens with a Status paragraph and a Scope paragraph, which the site sets as one line");
  const [whole, status, statusMore, scope, scopeMore] = m, parts = status.replace(/<\/?code>/g, "").split(", ");
  return { statusHtml: `<b>${parts[0][0].toUpperCase()}${parts[0].slice(1)}</b> · ${[...parts.slice(1), `scope: ${scope}`].join(" · ")}`, html: `<p>${statusMore} ${scopeMore}</p>\n${html.slice(whole.length)}` };
}
/** A page's sections, each with the headings one level down inside it. */
const nest = (headings: { depth: number; id: string; text: string }[]): Heading[] => headings.reduce<Heading[]>((out, h) => {
  if (h.depth === 2) out.push({ id: h.id, text: h.text });
  else if (h.depth === 3 && out.length) (out[out.length - 1].children ??= []).push({ id: h.id, text: h.text });
  return out;
}, []);

/**
 * The field dictionary as data, for a page that groups it, filters it and gives each field an address. FIELDS.md
 * stays the document and the page's markdown twin. The fields are grouped as their source file sorts them: under its
 * own headings, the comments that begin "// ----" in src/core/fields.ts. Nothing here decides which field goes where.
 */
function dictionary(doc: Doc): Fields {
  const SRC = "src/core/fields.ts", source = read(SRC), body = source.slice(source.indexOf("export const FIELDS = {"));
  const defs = FIELDS as Record<string, FieldDef>, groups: Fields["groups"] = [], seen = new Set<string>(), slug = slugger();
  for (const line of body.slice(0, body.indexOf("\n};")).split("\n")) {
    const heading = /^  \/\/ ---- (.+)$/.exec(line), key = /^  ([A-Za-z0-9_]+): \{/.exec(line)?.[1];
    if (heading) {
      // "quote terms (for intent mandates: ...)" is a title and a note
      const [, name, note] = /^([^(]+?)(?: \((.+)\))?$/.exec(heading[1])!, title = name[0].toUpperCase() + name.slice(1);
      groups.push({ id: slug(title), title, ...(note ? { note: `${note[0].toUpperCase()}${note.slice(1)}.` } : {}), fields: [] });
    } else if (key && defs[key]) {
      const d = defs[key], group = groups.at(-1);
      if (!group) throw new Error(`${SRC}: ${key} comes before the first "// ----" heading, so the website can't say which group it is in`);
      seen.add(key);
      group.fields.push({ name: key, type: d.type, ...(d.values ? { values: [...d.values] } : {}), meaningHtml: inline(d.description),
        ...(d.resolve ? { paths: d.resolve } : d.derive ? { from: (d.inputs ?? []).map((name) => ({ name, field: name in defs })) } : { provided: d.provided ?? "" }) });
    }
  }
  const missed = Object.keys(defs).filter((k) => !seen.has(k));
  if (missed.length || !groups.length) throw new Error(`${SRC}: the website could not place ${missed.join(", ") || "any field"} under a "// ----" heading`);
  // every address on the page is its own: a field's name, a code, or a heading's id
  const codes = Object.entries(MESSAGE_CODES).map(([code, meaning]) => ({ code, meaning })), ids = [...groups.map((g) => g.id), "message-codes", "main", "top", ...seen, ...codes.map((c) => c.code)];
  const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (twice.length) throw new Error(`the field dictionary's page would have two things at #${twice[0]}`);
  // the document's own words before its table, and before the table of codes
  const table = '<div class="table-wrap', codesAt = doc.html.indexOf('<h2 id="message-codes"'), first = doc.html.indexOf(table);
  if (first < 0 || codesAt < first) throw new Error("FIELDS.md: no longer a table of fields followed by \"Message codes\"");
  const afterHeading = doc.html.indexOf("</h2>", codesAt) + 5;
  return { path: doc.path, title: doc.title, description: doc.description, twin: doc.twin, headingHtml: doc.headingHtml, introHtml: doc.html.slice(0, first), groups,
    codesIntroHtml: doc.html.slice(afterHeading, doc.html.indexOf(table, afterHeading)).trim(), codes };
}

/** The specification's headings by id, kept when it is rendered. */
let specAll = new Map<string, string>();

/** Every page written in markdown. Returns the specification's headings by id, which other pages link to. */
function documents(capabilityVersion: string): { pages: Meta[]; spec: Map<string, string>; sections: Map<string, { id: string; text: string }[]> } {
  const docs: Record<string, Doc> = {};
  let changelog: Changelog | undefined;
  for (const d of DOCS) {
    const md = read(d.src);
    // The spec's status line names its home; on the home itself that's noise.
    const r = render(d.src === "PROTOCOL.md" ? md.replace(/ Home: \[personalfinanceprotocol\.org\]\([^)]*\)\./, "") : md, d.src, { changelog: d.src === "CHANGELOG.md" });
    twins.set(d.path, twin(md, d.src));
    if (d.src === "CHANGELOG.md") {
      // its page lists releases, so it is kept as releases and not as one document
      changelog = { ...meta(d.path, d.title, d.description), ...releases(r.html) };
      continue;
    }
    const head = lift(r.html, d.title), spec = d.src === "PROTOCOL.md" ? opening(head.html) : undefined;
    docs[d.path] = { ...meta(d.path, d.title, d.description), headingHtml: spec ? esc(d.title) : head.headingHtml, ...(spec ? { statusHtml: spec.statusHtml } : {}), html: spec?.html ?? head.html, headings: nest(r.headings), toc: !!d.toc };
    if (d.src === "PROTOCOL.md") specAll = new Map(r.headings.map((h) => [h.id, h.text]));
  }
  for (const h of HAND) {
    const { title, description, md } = hand(h.src, capabilityVersion), r = render(md, h.src);
    docs[h.path] = { ...meta(h.path, title, description), ...lift(r.html, title), headings: h.toc ? nest(r.headings) : [], toc: !!h.toc };
    twins.set(h.path, twin(md, h.src));
  }
  const homePage = home(capabilityVersion), checkPage = check(capabilityVersion);
  if (!changelog) throw new Error("CHANGELOG.md is not among the documents");
  data("docs", docs);
  const dict = dictionary(docs["/fields/"]);
  data("fields", dict);
  // the registry's page lists its records, so its twin does too: the document, then the records
  const registry = registryPage(docs["/registry/"]);
  data("registry", registry.page);
  twins.set("/registry/", `${twins.get("/registry/")!.trimEnd()}\n\n${registry.markdown}`);
  data("home", homePage);
  data("check", checkPage);
  data("changelog", changelog);
  put(`${PUBLIC}/changelog.xml`, feed(changelog));
  // the sections the search looks through: a document's headings, the dictionary's groups, the registry's kinds
  const flat = (hs: Heading[]): { id: string; text: string }[] => hs.flatMap((h) => [{ id: h.id, text: h.text }, ...flat(h.children ?? [])]);
  const sections = new Map<string, { id: string; text: string }[]>(Object.values(docs).filter((d) => d.toc).map((d) => [d.path, flat(d.headings)]));
  sections.set("/fields/", dict.groups.map((g) => ({ id: g.id, text: g.title })));
  const reg = registry.page;
  sections.set("/registry/", [reg.get, reg.limits, reg.guidelines, reg.sets, reg.attributes, ...(reg.rules ? [reg.rules] : [])].map((k) => ({ id: k.id, text: k.title })));
  return { pages: [...Object.values(docs), homePage, checkPage, changelog].map(({ path, title, description, twin: t }) => ({ path, title, description, twin: t })), spec: specAll, sections };
}

// ---------------------------------------------------------------- everything else
const LABEL: Record<Stability, string> = { stable: "Stable", experimental: "Experimental", under_review: "Under review" };
const ORDER: Stability[] = ["stable", "experimental", "under_review"];

async function everything() {
  const { ROOTS } = await import("../../src/roots");
  const { CAPABILITY_VERSION } = await import("../../src/protocol/protocol");
  const { demoPages, explorerData, recordings, NOTICE, LOAN_FIELDS } = await import("../demos/pages");
  const { videos, clock } = await import("../videos/scripts");
  const { videosPage } = await import("../videos/pages");
  const { protocolRequirements } = await import("../requirements");

  const problems = styleIssues();   // site/DESIGN.md: every color a token, and text that can be read on its surface
  const { pages, spec, sections } = documents(CAPABILITY_VERSION);
  // the requirements checklist links each entry to its section of the spec: each anchor must be a heading there
  for (const a of new Set(protocolRequirements().map((r) => r.anchor))) if (!spec.has(a)) problems.push(`kit checklist: no #${a} on /spec/`);
  if (problems.length) throw new Error(`${problems.length} problems:\n${[...new Set(problems)].join("\n")}`);

  // ---- schemas
  type JS = { title?: string; description?: string; type?: string | string[]; enum?: unknown[]; const?: unknown; format?: string; $ref?: string; $id?: string;
    anyOf?: JS[]; oneOf?: JS[]; items?: JS; properties?: Record<string, JS>; required?: string[]; "x-sensitivity"?: Record<string, string>; $defs?: Record<string, JS>;
    minimum?: number; maximum?: number; exclusiveMinimum?: number; exclusiveMaximum?: number; minLength?: number; maxLength?: number; minItems?: number; maxItems?: number };
  /**
   * The limits a value has, in words: a number's range, a string's length, a list's length, and for a list, each item's
   * own limits. A whole number's widest range, which only says it fits in a JavaScript number, is not a limit a reader
   * needs, so it is left out. Patterns are left out too: a regular expression is not words.
   */
  const limitOf = (s: JS | undefined, list = false): string | undefined => {
    if (!s) return undefined;
    const n = (x: number) => (Math.abs(x) >= 10000 ? x.toLocaleString("en-US") : String(x)), wide = (x?: number) => x === undefined || Math.abs(x) >= Number.MAX_SAFE_INTEGER;
    const lo = wide(s.minimum) ? undefined : s.minimum, hi = wide(s.maximum) ? undefined : s.maximum, gt = s.exclusiveMinimum, lt = s.exclusiveMaximum;
    const range = lo !== undefined && hi !== undefined ? `${n(lo)} to ${n(hi)}`
      : [gt !== undefined ? `more than ${n(gt)}` : lo !== undefined ? `at least ${n(lo)}` : "", lt !== undefined ? `less than ${n(lt)}` : hi !== undefined ? `at most ${n(hi)}` : ""].filter(Boolean).join(", ");
    /** A length, of a string in characters or of a list in items. */
    const length = (min: number | undefined, max: number | undefined, unit: string, one: string) => min !== undefined && min === max ? `exactly ${n(min)} ${min === 1 ? unit.slice(0, -1) : unit}`
      : min !== undefined && max !== undefined ? `${n(min)} to ${n(max)} ${unit}` : max !== undefined ? `at most ${n(max)} ${unit}` : min === 1 ? one : min ? `at least ${n(min)} ${unit}` : "";
    const own = s.type === "array" ? length(s.minItems, s.maxItems, "items", "at least one") : s.type === "string" ? length(s.minLength, s.maxLength, "characters", "not empty") : range;
    const each = s.type === "array" && !list ? limitOf(s.items, true) : undefined;
    return [own, each ? `each ${each}` : ""].filter(Boolean).join(", ") || undefined;
  };
  const typeOf = (s: JS | undefined): string => !s ? "any" : s.enum ? (s.enum.length <= 6 ? `enum: ${s.enum.join(", ")}` : `enum, ${s.enum.length} values`) : s.const !== undefined ? `"${s.const}"`
    : s.anyOf || s.oneOf ? [...new Set((s.anyOf ?? s.oneOf)!.map(typeOf))].join(" or ") : s.type === "array" ? `array of ${typeOf(s.items)}` : s.format ? `${s.type} (${s.format})`
    : Array.isArray(s.type) ? s.type.join(" or ") : (s.type ?? (s.$ref ? "object" : "any"));
  const schemaOf = (name: string) => JSON.parse(read(`json-schema/${ROOTS[name].stability === "stable" ? "core" : "extensions"}/${name}.schema.json`)) as JS;
  const fixture = (name: string): unknown => { if (!existsSync(`conformance/${name}.json`)) return undefined; const f = JSON.parse(read(`conformance/${name}.json`)); return Array.isArray(f?.valid) ? f.valid[0]?.record : undefined; };
  const names = (stab: Stability) => Object.keys(ROOTS).filter((n) => ROOTS[n].stability === stab).sort();
  const records: Record<string, Schema> = {}, schemaList: string[] = [];
  const inList: Record<string, { name: string; title: string; first: string; stability: Stability }> = {};
  for (const stability of ORDER) for (const name of names(stability)) {
    // A description that opens with the record's stability, "Experimental." or "Under review: ...", says what the
    // record is after that. The list shows the stability by its label, so what it says starts there.
    const js = schemaOf(name), title = js.title ?? name, about = (js.description ?? "").replace(/^(?:Experimental\.|Under review:[^.]*\.)\s*/, "");
    const first = about.split(/(?<=\.)\s/)[0], ex = fixture(name), req = new Set(js.required ?? []), sens = js["x-sensitivity"] ?? {};
    // The record's page shows its stability as a label, with a line saying what that promises, so its description does
    // not open by stating it again. What an opening "Under review: ..." adds besides, such as where its facts come from,
    // is kept, after what the record is; "not a compliance determination" is in the label's line already.
    const opening = /^Under review:\s*([^.]*)\./.exec(js.description ?? "")?.[1]?.replace(/,?\s*not a compliance determination$/i, "").trim();
    const pageAbout = opening ? `${about} ${opening[0].toUpperCase()}${opening.slice(1)}.` : about;
    const id = new URL(js.$id!).pathname;   // /schema/v<major>.<minor>/<name>.schema.json
    /** A schema that only points at a definition in the same file, followed to it. */
    const at = (x: JS | undefined): JS | undefined => { const def = /^#\/\$defs\/(.+)$/.exec(x?.$ref ?? "")?.[1]; return def ? js.$defs?.[def] : x; };
    /** What tells one shape from the others: the property each fixes to a value, such as kind: "property". */
    const told = (x: JS, i: number) => { const fixed = Object.entries(x.properties ?? {}).find(([, v]) => v.const !== undefined); return x.title ?? (fixed ? `${fixed[0]}: ${JSON.stringify(fixed[1].const)}` : `Shape ${i + 1}`); };
    const shapesOf = (x: JS | undefined, depth: number): Shape[] => ((x?.oneOf ?? x?.anyOf) ?? []).map(at).filter((v): v is JS => !!v?.properties).map((v, i) => ({ label: told(v, i), fields: fieldsOf(v, depth) }));
    // Fields are followed two levels down: the record, what its fields hold, and what those hold. Deeper than that, the
    // JSON Schema itself is the place to read.
    // `sample` is the part of the record's example that `x` describes, when the example has that part. A field's own
    // value there is shown beside its meaning, so a reader need not find it in the example by eye.
    const short = (val: unknown): string | undefined => { const scalar = (u: unknown) => ["string", "number", "boolean"].includes(typeof u);
      const text = scalar(val) || (Array.isArray(val) && val.length > 0 && val.every(scalar)) ? JSON.stringify(val).replace(/","/g, '", "') : undefined; return text && text.length <= 48 ? text : undefined; };
    const fieldsOf = (x: JS, depth: number, sample?: unknown): Field[] => { const need = new Set(x.required ?? []), sensitive = x["x-sensitivity"] ?? {};
      const part = sample && typeof sample === "object" && !Array.isArray(sample) ? sample as Record<string, unknown> : undefined;
      return Object.entries(x.properties ?? {}).map(([k, raw]): Field => {
        const v = at(raw) ?? raw, item = v.type === "array" ? at(v.items) : undefined, held = depth < 2 ? at(v.type === "array" ? v.items : v) : undefined, val = part?.[k];
        const children = held?.properties ? fieldsOf(held, depth + 1, Array.isArray(val) ? val[0] : val) : [], shapes = held && !held.properties ? shapesOf(held, depth + 1) : [];
        const values = v.enum ?? item?.enum, eg = v.const === undefined ? short(val) : undefined;
        const limit = limitOf(v.type === "array" ? { ...v, items: item ?? v.items } : v);
        return { name: k, type: typeOf(v), ...(limit ? { limit } : {}), required: need.has(k), description: v.description ?? raw.description ?? "", ...(sensitive[k] ? { sensitivity: sensitive[k] } : {}),
          ...(values ? { values: values.map(String) } : {}), ...(eg ? { eg } : {}), ...(children.length ? { children } : {}), ...(shapes.length ? { shapes } : {}) };
      }); };
    const fields = fieldsOf(js, 0, ex), shapes = js.properties ? [] : shapesOf(js, 0);
    records[name] = { ...meta(`/schemas/${name}/`, title, first || `${title} record`), name, stability, description: pageAbout, id, ...(ex ? { example: JSON.stringify(ex, null, 2) } : {}), fields, ...(shapes.length ? { shapes } : {}) };
    schemaList.push(`- [${title}](${ORIGIN}/schemas/${name}.md): ${first}`);
    inList[name] = { name, title, first, stability };
    twins.set(`/schemas/${name}/`, `# ${title}\n\n${LABEL[stability]}. ${pageAbout}\n\nJSON Schema: ${ORIGIN}${id}\n\n${ex ? "## Example\n\n```json\n" + JSON.stringify(ex, null, 2) + "\n```\n\n" : ""}## Fields\n\n| Field | Type | Meaning |\n| --- | --- | --- |\n${
      fields.map((f) => `| \`${f.name}\`${f.required ? " (required)" : ""} | ${(f.limit ? `${f.type}, ${f.limit}` : f.type).replace(/\|/g, "\\|")} | ${f.description.replace(/\|/g, "\\|")} |`).join("\n")}\n`);
  }
  // the list, under the subjects a reader looks for (scripts/site/subjects.ts), each record with its stability
  const { SUBJECTS, subjectIssues } = await import("./subjects");
  const misplaced = subjectIssues(Object.keys(ROOTS));
  if (misplaced.length) throw new Error(misplaced.join("\n"));
  // every schema in one file (scripts/site/bundle.ts): the list says where it is and how big
  const bundled = bundle(Object.fromEntries(["core", "extensions"].flatMap((sub) => readdirSync(`json-schema/${sub}`).map((f) => [f, read(`json-schema/${sub}/${f}`)]))), SCHEMA_MINOR);
  const schemas: Schemas = { ...meta("/schemas/", "Schemas", "Every record type in the Personal Finance Protocol, as JSON Schema, by subject, with its stability."),
    subjects: SUBJECTS.map((s) => ({ id: s.id, title: s.title, records: s.records.map((n) => inList[n]) })),
    bundle: { href: bundlePath(SCHEMA_MINOR), bytes: Buffer.byteLength(bundled), compressed: gzipSync(bundled).length } };
  twins.set("/schemas/", `# Schemas\n\nEvery record the protocol defines, as JSON Schema 2020-12, v${SCHEMA_VERSION}, by subject. Every schema in one file: ${ORIGIN}${schemas.bundle.href}. ${LABEL.stable}: within a minor version a record only gains fields. ${LABEL.experimental} and ${LABEL.under_review.toLowerCase()}: it may change in any version.\n\n${
    schemas.subjects.map((s) => `## ${s.title}\n\n${s.records.map((r) => `- [${r.title}](${ORIGIN}/schemas/${r.name}.md) (${LABEL[r.stability].toLowerCase()}): ${r.first}`).join("\n")}`).join("\n\n")}\n`);
  data("schemas", { index: schemas, records });

  // ---- the quickstart's responses, checked against the code that gives them (scripts/site/quickstart.ts)
  const { responseIssues } = await import("./quickstart");
  const answers = await responseIssues(hand("site/pages/quickstart.md", CAPABILITY_VERSION).md, "site/pages/quickstart.md");
  if (answers.length) throw new Error(answers.join("\n"));

  // ---- capabilities: the spec URL each one names in a manifest (scripts/site/capabilities.ts)
  const { capabilityPages } = await import("./capabilities");
  const capPages = capabilityPages(read("PROTOCOL.md"), spec, meta, twinPath, (name) => records[name]?.title ?? name);
  const capIndex = capPages.index, caps = capPages.items;
  for (const [path, md] of capPages.twins) twins.set(path, md);
  data("capabilities", { index: capIndex, items: caps });

  // ---- demos: each story is played against the reference code here
  const played = recordings();
  // the demos' own generator checks the stories' copy and writes their twins, from the same playing
  const demoTwins = demoPages(spec, ORIGIN, played);
  for (const p of demoTwins) twins.set(p.path, p.markdown);
  const describe = (path: string) => demoTwins.find((p) => p.path === path)!.description;
  const heading = (id: string) => { if (!spec.has(id)) throw new Error(`the specification has no #${id}`); return spec.get(id)!.replace(/^\d+[a-z]?\.\s*/, ""); };
  /** A long value such as a signature is cut, and the cut says how much is hidden. */
  const cut = (v: unknown) => JSON.stringify(v ?? null, (k, x) => typeof x === "string" && x.length > 120 && k !== "text" ? `${x.slice(0, 48)}… (${x.length - 48} more characters)` : x, 2);
  const words = (items: string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
  const inSentence = (fact: string) => /^Social Security/.test(fact) ? fact : fact[0].toLowerCase() + fact.slice(1);
  const stories: Record<string, Story> = {};
  for (const rec of played) {
    const party = (id: string) => rec.parties.find((p) => p.id === id)!, person = rec.parties[0], agent = rec.parties.find((p) => p.side === "shopper" && p.id !== person.id);
    const used: Record<string, string> = {}, link = (id: string) => { used[id] = heading(id); return id; };
    const met = new Set<string>();
    const steps = rec.steps.map((s, i): StoryStep => {
      const who = [...new Set(s.kind === "say" ? [party(s.from).side] : s.kind === "message" ? [party(s.from).side, party(s.to).side] : s.kind === "decisions" || s.kind === "comparison" ? ["shopper", "provider"] : ["shopper"])];
      if (s.kind === "decisions") link("5-screening-and-explanations");
      if (s.kind === "comparison") link("offers-to-beat");
      // a recording holds only what JSON can carry, which its own types leave unsaid
      if (s.kind !== "message") return { ...s, who } as StoryStep;
      const before = i ? rec.steps[i - 1].knows : {};
      // a party that sends a fact had it already: the step is where the story first shows that
      const learned = Object.entries(s.knows).map(([id, facts]) => [id, facts.filter((f) => !(before[id] ?? []).includes(f))] as const).filter(([, f]) => f.length)
        .map(([id, f]) => `${party(id).name} ${s.from === id ? "has" : "now knows"}: ${words(f.map(inSentence))}.`);
      // the section of the specification that defines a mark: what is signed depends on how the message traveled
      const markSections = s.marks.map((m) => link(m === "anonymous" ? "9-quote-requests-and-responses" : m === "draft" ? "13-email-responses" : m === "refused" ? "4-responses"
        : m === "signed" && s.spec === "prequalification-and-preapproval" ? s.spec
        : m === "signed" && s.channel === "webhook" ? "12-events-and-webhooks" : m === "signed" && (s.channel === "email" || s.channel === "portal" || s.channel === "sms") ? "13-email-responses" : "6-mandates"));
      link(s.spec);
      // each company is introduced with its role the first time it appears in a message
      const intro = (s.from === s.to ? [s.from] : [s.from, s.to]).filter((id) => party(id).side !== "shopper" && !met.has(id) && met.add(id));
      const { body, result, whatIfs, ...rest } = s;
      return { ...rest, who, body: cut(body), ...(result !== undefined ? { result: cut(result) } : {}), learned, markSections, intro,
        whatIfs: (whatIfs ?? []).map(({ body: b, result: r, ...w }) => ({ ...w, body: cut(b), ...(r !== undefined ? { result: cut(r) } : {}) })) };
    });
    const days = [...new Set(rec.steps.flatMap((s) => s.kind === "message" ? [s.at.slice(0, 10)] : []))];
    const inLedger = rec.parties.some((p) => p.id in rec.steps[0].knows);
    // a story in which nothing is sent to anyone new has no table: its own notes say why
    const ledgerNotes = (inLedger ? [rec.facts.includes("Loan details") && rec.loanFields.length ? `Loan details are ${words(rec.loanFields.map((f) => LOAN_FIELDS[f] ?? f))}.` : "", agent ? `${agent.name} holds all of these from the start.` : "",
      ...(rec.ledgerNotes ?? []), "This table counts only what the messages in this story carry."] : rec.ledgerNotes ?? []).filter(Boolean);
    // the story's parts: each is found by how its first step begins, and they must come in the story's own order
    const starts = (s: StoryStep) => s.kind === "say" ? s.text : s.title;
    let after = -1;
    const phases = (STORY_PARTS[rec.slug] ?? []).map(([title, begins]) => {
      const found = steps.map((s, i) => starts(s).startsWith(begins) ? i : -1).filter((i) => i >= 0);
      if (found.length !== 1 || found[0] <= after) throw new Error(`scripts/site/stories.ts: the part "${title}" of ${rec.slug} starts at "${begins}", which ${found.length === 1 ? "comes before the part ahead of it" : `${found.length} steps begin with`}`);
      after = found[0];
      return { title, from: found[0] + 1 };
    });
    if (phases[0]?.from !== 1) throw new Error(`scripts/site/stories.ts: ${rec.slug} needs parts, and its first must start at its first step`);
    stories[rec.slug] = { ...meta(`/demos/${rec.slug}/`, rec.title, rec.summary), slug: rec.slug, summary: rec.summary, schemaVersion: rec.schemaVersion, parties: rec.parties, facts: rec.facts, days,
      records: rec.records.filter((r) => ROOTS[r]).map((name) => ({ name, stability: ROOTS[name].stability })), ledgerNotes, ...(rec.castNote ? { castNote: rec.castNote } : {}), steps, phases, spec: used };
  }
  // every story is listed under one heading of the demos page, and the first heading opens with the story to start with
  const grouped = STORY_GROUPS.flatMap((g) => g.stories), slugs = played.map((rec) => rec.slug);
  if (grouped.length !== new Set(grouped).size || slugs.some((s) => !grouped.includes(s)) || grouped.some((s) => !slugs.includes(s)) || grouped[0] !== slugs[0])
    throw new Error(`scripts/site/stories.ts: its headings must hold each story once, starting with ${slugs[0]}. Stories: ${slugs.join(", ")}`);

  // ---- the videos. A published one (site/videos/published.json) has its files in R2, which workers/api serves at
  // /media/<name>, and published.json says what they hold. A build for this machine alone also shows a render here
  // (out/videos, scripts/build-videos.ts) that isn't published yet, and copies the files it shows into /media/, so they
  // play without the network. A build to deploy (PFP_SITE_DEPLOY, set by scripts/deploy-site.ts) shows only what's published.
  const all = videos(played), published = readPublished(), forDeploy = process.env.PFP_SITE_DEPLOY === "1";
  type VideoSource = { facts: VideoFacts; names: Record<MediaKind, string>; copies: [from: string, to: string][] };
  const videoSources = new Map<string, VideoSource>();
  for (const { slug } of all) {
    const pub = published[slug], here = forDeploy ? undefined : renderHere(slug);
    const facts = pub && { seconds: pub.seconds, voice: pub.voice, cues: pub.cues };
    if (pub && here && KINDS.every((k) => here.files[k] === pub.files[k]))
      videoSources.set(slug, { facts: facts!, names: pub.files, copies: KINDS.map((k) => [here.paths[k], pub.files[k]]) });
    else if (here) {
      const names = Object.fromEntries(KINDS.map((k) => [k, `${slug}.${k}`])) as Record<MediaKind, string>;
      videoSources.set(slug, { facts: videoFacts(slug)!, names, copies: KINDS.map((k) => [here.paths[k], names[k]]) });
    } else if (pub) videoSources.set(slug, { facts: facts!, names: pub.files, copies: [] });
  }
  for (const [slug, pub] of Object.entries(published))
    if (!all.some((v) => v.slug === slug) || !KINDS.every((k) => MEDIA_NAME.test(pub.files?.[k] ?? "") && pub.files[k].startsWith(`${slug}.`) && pub.files[k].endsWith(`.${k}`)))
      throw new Error(`${PUBLISHED}: "${slug}" is not one of the videos (site/videos/), or its files aren't named as scripts/deploy-videos.ts names them`);
  const built = (slug: string) => videoSources.has(slug);
  const videoTwin = videosPage(ORIGIN, built, all, (story) => stories[story]?.phases ?? [], (slug) => videoSources.get(slug)?.facts);
  const demos: Demos = { ...meta("/demos/", "Demos", describe("/demos/")), explorer: describe("/demos/explorer/"), validator: describe("/demos/validator/"),
    voicedVideos: videoTwin.entries.some((e) => e.voice),
    groups: STORY_GROUPS,
    stories: played.map((rec) => ({ slug: rec.slug, title: rec.title, summary: rec.summary, steps: rec.steps.length, messages: rec.steps.filter((s) => s.kind === "message").length,
      whatIfs: rec.steps.reduce((n, s) => n + (s.kind === "message" ? s.whatIfs?.length ?? 0 : 0), 0), parties: rec.parties.length,
      records: rec.records.filter((r) => ROOTS[r]).map((name) => schemaOf(name).title ?? name) })) };
  const explorer = { ...meta("/demos/explorer/", "Eligibility explorer", describe("/demos/explorer/")), ...explorerData(), specText: heading("5-screening-and-explanations") } as unknown as Explorer;
  const validator: Validator = { ...meta("/demos/validator/", "Record validator", describe("/demos/validator/")),
    groups: ORDER.map((stability) => ({ stability, records: names(stability).map((name) => ({ name, title: schemaOf(name).title ?? name, example: fixture(name) !== undefined })) })).filter((g) => g.records.length) };
  data("demos", { index: demos, stories, explorer, validator });

  // ---- the videos page: every video, and the ones that were made, with what their files say
  const videosData: Videos = { ...meta("/videos/", videoTwin.title, videoTwin.description), any: videoTwin.entries.some((e) => e.built), voiced: videoTwin.entries.some((e) => e.voice),
    videos: videoTwin.entries.map((e) => ({ slug: e.video.slug, title: e.video.title, summary: e.video.summary, length: clock(e.seconds), estimated: e.estimated, voice: e.voice,
      lines: e.video.beats.length, chapters: e.chapters, story: { slug: e.video.recording.slug, title: e.video.recording.title },
      records: (stories[e.video.recording.slug]?.records ?? []).map((r) => ({ name: r.name, title: schemaOf(r.name).title ?? r.name })), built: e.built,
      // the page shows the small poster, the WebP
      ...(videoSources.has(e.video.slug) ? { media: (({ webm, mp4, vtt, webp }) => ({ webm: `/media/${webm}`, mp4: `/media/${mp4}`, vtt: `/media/${vtt}`, poster: `/media/${webp}` }))(videoSources.get(e.video.slug)!.names) } : {}) })) };
  twins.set("/videos/", videoTwin.markdown);
  data("videos", videosData);

  // ---- the index, and the files made from every page: twins, llms.txt and the sitemap
  const strip = ({ path, title, description, twin: t }: Meta): Meta => ({ path, title, description, twin: t });
  const searchPage = meta("/search/", "Search", "Every page of the site and its sections, and a search through their titles.");
  const every = [...pages, schemas, ...Object.values(records), capIndex, ...Object.values(caps), demos, ...Object.values(stories), explorer, validator, videosData, searchPage].map(strip);
  // what the site's search looks through (scripts/site/search.ts): every page but the search page itself
  const found = searchIndex(every.filter((p) => p.path !== searchPage.path), sections);
  // and every field of every schema, at every depth, with the attribute registry (0.76.0): the header's search reads
  // them all from /search.json; the search page lists pages and sections, and the server finds fields for what's asked
  const deeper = [...attributeItems(JSON.parse(read("registry/attributes.json"))), ...fieldItems(Object.values(records))];
  data("search", found);
  data("search-fields", deeper);
  put(`${PUBLIC}/search.json`, JSON.stringify([...found, ...deeper]));
  twins.set(searchPage.path, searchTwin(ORIGIN, found));
  // The pages that read as documents, in the order a reader would take them. A document left out of every group
  // would be a page nothing leads to, so that stops the build.
  const GROUPS: [string, [string, string?][]][] = [
    ["Start", [["/overview/"], ["/quickstart/"], ["/kit/"], ["/check/"]]],
    ["For providers", [["/join/"], ["/lenders/"], ["/banks-and-credit-unions/"], ["/insurers/"], ["/small-business/"], ["/ecosystem/"], ["/directory/"]]],
    ["The protocol", [["/spec/"], ["/fields/"], ["/schemas/"], [capIndex.path, "Capabilities"], ["/registry/"], ["/conformance/"]]],
    ["The project", [["/changelog/"], ["/versioning/"], ["/contributing/"], ["/governance/"], ["/security/"], ["/license/"]]],
    ["Examples", [["/examples/slack-relay/"]]],
  ];
  const docs = GROUPS.map(([group, list]) => ({ group, pages: list.map(([path, title]) => { const page = every.find((p) => p.path === path);
    if (!page) throw new Error(`the documents list names ${path}, which is not a page`);
    return { title: title ?? page.title, path }; }) }));
  const listed = new Set(docs.flatMap((g) => g.pages.map((p) => p.path))), unlisted = pages.filter((p) => p.path !== "/" && !listed.has(p.path));
  if (unlisted.length) throw new Error(`not in the documents list in scripts/site/build.ts: ${unlisted.map((p) => p.path).join(", ")}`);
  const about = /^.+?\.(?=\s|$)/.exec(every.find((p) => p.path === "/")?.description ?? "")?.[0];
  if (!about) throw new Error("site/pages/home.md: its description has no first sentence for the footer to say");
  const shell: Shell = { name: NAME, origin: ORIGIN, repo: REPO, schemaVersion: SCHEMA_VERSION, capabilityVersion: CAPABILITY_VERSION, about, status: Status, notice: NOTICE, nav: NAV, docs };
  const index: Index = { shell, pages: every };
  for (const p of index.pages) if (!twins.has(p.path)) throw new Error(`${p.path} has no markdown twin`);
  data("index", index);
  for (const [path, md] of twins) put(`${PUBLIC}${twinPath(path)}`, md);
  const page = (path: string) => index.pages.find((p) => p.path === path)!;
  put(`${PUBLIC}/llms.txt`, `# ${NAME}

> An open, signed standard for the handoff between people, their AI agents and financial institutions: loans, savings, insurance and investments in the US. Version ${SCHEMA_VERSION}. Every page here has a markdown twin.

## When to call PFP instead of reading web pages

Call the public MCP connector (https://api.personalfinanceprotocol.org/mcp) or the REST API it mirrors (https://api.personalfinanceprotocol.org/openapi.json) when a person asks about these. The answers come from signed records and cited sources, not from pages you would have to scrape:

- **Which loans, deposit accounts or policies fit a scenario:** \`discover_products\` screens an anonymous scenario against every published product and returns \`eligible\`, \`ineligible\` or \`needs_info\`, with the reasons or the missing fields. County loan limits come from FHFA and HUD, cited with the date checked.
- **Treasury bills, notes, bonds, TIPS and FRNs, or investment accounts:** \`search_instruments\` finds instruments by kind, maturity or CUSIP with their latest signed price and yield; \`search_investment_products\` finds accounts by type (taxable, IRA, Roth, HSA, 529), opening amount and fees. Reference data, not advice.
- **Who to ask:** \`find_lenders\` lists providers that accept a kind of request in a state. \`lookup_lender\` says whether a bank, credit union, lender or broker is on PFP and how to reach it, by name, NMLS id, FDIC certificate, NCUA charter, RSSD id, LEI, SBA lender id or domain, narrowed by kind or category. \`GET /v1/registry/directory/stats\` says how many institutions are on PFP, reachable through a service or only listed. \`find_person\` finds a loan officer's or agent's signed profiles by NMLS id or NPN.
- **Whether a document is real:** \`verify_letter\` checks a prequalification or preapproval letter against the lender's registered keys. \`get_record\` returns a published record with its signature. Signed quotes and property facts are checked with the npm package (\`personal-finance-protocol\`, \`/verify\`).

Nothing the connector returns is a quote or a lending decision unless a provider signed it as one.

## Docs

${["/", "/quickstart/", "/kit/", "/join/", "/lenders/", "/banks-and-credit-unions/", "/insurers/", "/small-business/", "/ecosystem/", "/directory/", "/overview/", "/spec/", "/schemas/", "/fields/", "/registry/", "/versioning/", "/conformance/", "/changelog/", "/contributing/", "/license/"].map((p) => `- [${page(p).title}](${ORIGIN}${twinPath(p)}): ${page(p).description}`).join("\n")}

## Demos

${demoTwins.map((d) => `- [${d.title}](${ORIGIN}${twinPath(d.path)}): ${d.description}`).join("\n")}

## Videos

- [Videos](${ORIGIN}/videos.md): ${videosData.description}

## Capabilities

- [All capabilities](${ORIGIN}${twinPath(capIndex.path)})
${Object.values(caps).map((c) => `- [${c.id}](${ORIGIN}${twinPath(c.path)}): ${c.description}`).join("\n")}

## Schemas

- [Every schema in one file](${ORIGIN}${schemas.bundle.href}): a JSON Schema bundle, each schema under $defs with its own $id.
${schemaList.join("\n")}

## Machine-readable

- [Manifest](${ORIGIN}/.well-known/personal-finance.json): the project's own PFP manifest
- [UCP profile](${ORIGIN}/.well-known/ucp)
- [A2A agent card](${ORIGIN}/.well-known/agent-card.json)
- [MCP connector](https://api.personalfinanceprotocol.org/mcp): the public connector over the registry
- [OpenAPI](https://api.personalfinanceprotocol.org/openapi.json): the registry's public operations, OpenAPI 3.1
- [Registry API](https://api.personalfinanceprotocol.org/v1/registry)
`);
  put(`${PUBLIC}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${index.pages.map((p) => `<url><loc>${ORIGIN}${p.path}</loc></url>`).join("\n")}\n</urlset>\n`);
  put(`${PUBLIC}/robots.txt`, `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n`);
  return { pages: index.pages.length, videoCopies: [...videoSources.values()].flatMap((v) => v.copies) };
}

// ---------------------------------------------------------------- the files served as they are
/** Whatever the last build left is cleared first, so a file that is no longer made is no longer served. */
function clear() {
  rmSync(PUBLIC, { recursive: true, force: true });
  mkdirSync(PUBLIC, { recursive: true });
}

async function files(videoCopies: [from: string, name: string][]) {
  const { schemaPlan, semverAtLeast } = await import("../schema-paths");
  const { SKILL_NAME, skillFiles, zipEntries } = await import("../build-kit");
  const { zip } = await import("../zip");
  const { buildValidators } = await import("../demos/validators");
  const { buildCheckBundle } = await import("../build-check-bundle");

  // The JSON Schemas, at every full version from 0.49.0 (this one from the working tree, the rest from their tags), and
  // at whatever their $ids name: the full version up to 0.61.1, the minor (/schema/v0.61/) after it, served from that
  // minor's latest release and, for this minor, from the working tree (scripts/schema-paths.ts).
  const current: Record<string, string> = {};
  for (const sub of ["core", "extensions"]) for (const f of readdirSync(`json-schema/${sub}`)) current[f] = read(`json-schema/${sub}/${f}`);
  // Each tag is asked once for the names of its schema files and the ids of their contents. One git process then
  // reads every content there is: most files are the same from one release to the next.
  const listed = execFileSync("git", ["tag", "--list", "v*"], { encoding: "utf8" }).split("\n").filter((t) => /^v\d+\.\d+\.\d+$/.test(t))
    .map((t) => t.slice(1)).filter((v) => semverAtLeast(v, "0.49.0") && v !== SCHEMA_VERSION).map((version) => ({ version,
      files: execFileSync("git", ["ls-tree", "-r", `v${version}`, "json-schema"], { encoding: "utf8" }).split("\n").map((l) => /^\d+ blob ([0-9a-f]+)\t(.+\.schema\.json)$/.exec(l))
        .filter((m) => m !== null).map((m) => ({ name: posix.basename(m[2]), blob: m[1] })) }));
  const blobs = new Map<string, string>(), ids = [...new Set(listed.flatMap((r) => r.files.map((f) => f.blob)))];
  // git answers each id with a line giving its size in bytes, then that many bytes, then a newline
  const out = ids.length ? execFileSync("git", ["cat-file", "--batch"], { input: ids.join("\n") + "\n", maxBuffer: 1 << 30 }) : Buffer.alloc(0);
  let at = 0;
  for (const id of ids) {
    const eol = out.indexOf(10, at), [got, kind, size] = out.toString("utf8", at, eol).split(" ");
    if (got !== id || kind !== "blob") throw new Error(`git did not return the schema file ${id}: ${out.toString("utf8", at, eol)}`);
    blobs.set(id, out.toString("utf8", eol + 1, eol + 1 + Number(size)));
    at = eol + 1 + Number(size) + 1;
  }
  const tagged = listed.map((r) => ({ version: r.version, files: Object.fromEntries(r.files.map((f) => [f.name, blobs.get(f.blob)!])) as Record<string, string> }));
  const releases = new Map([...tagged, { version: SCHEMA_VERSION, files: current }].map((r) => [r.version, r.files]));
  for (const [dir, version] of schemaPlan(tagged, { version: SCHEMA_VERSION, files: current })) {
    mkdirSync(`${PUBLIC}${dir}`, { recursive: true });
    for (const [name, text] of Object.entries(releases.get(version)!)) writeFileSync(`${PUBLIC}${dir}/${name}`, text);
    // a minor's folder from 0.71 on also holds every schema in one file (scripts/site/bundle.ts)
    const minor = /^\/schema\/v(\d+\.\d+)$/.exec(dir)?.[1];
    if (minor && semverAtLeast(`${minor}.0`, BUNDLE_FROM)) writeFileSync(`${PUBLIC}${bundlePath(minor)}`, bundle(releases.get(version)!, minor));
  }
  if (!existsSync(`${PUBLIC}${bundlePath(SCHEMA_MINOR)}`)) throw new Error(`every schema in one file is not served at ${bundlePath(SCHEMA_MINOR)}`);
  const unserved = Object.keys(current).filter((f) => !existsSync(`${PUBLIC}/schema/v${SCHEMA_MINOR}/${f}`) || !existsSync(`${PUBLIC}/schema/v${SCHEMA_VERSION}/${f}`));
  if (unserved.length) throw new Error(`schemas not served at /schema/v${SCHEMA_MINOR}/ and /schema/v${SCHEMA_VERSION}/: ${unserved.join(", ")}`);

  const inter = "node_modules/@fontsource/inter/files", tight = "node_modules/@fontsource/inter-tight/files", mono = "node_modules/@fontsource/ibm-plex-mono/files";
  mkdirSync(`${PUBLIC}/fonts`, { recursive: true });
  for (const [from, to] of [[`${inter}/inter-latin-400-normal.woff2`, "inter-400.woff2"], [`${inter}/inter-latin-400-italic.woff2`, "inter-400-italic.woff2"],
    [`${inter}/inter-latin-500-normal.woff2`, "inter-500.woff2"], [`${inter}/inter-latin-600-normal.woff2`, "inter-600.woff2"],
    [`${tight}/inter-tight-latin-500-normal.woff2`, "inter-tight-500.woff2"], [`${tight}/inter-tight-latin-600-normal.woff2`, "inter-tight-600.woff2"],
    [`${mono}/ibm-plex-mono-latin-400-normal.woff2`, "plex-mono-400.woff2"], [`${mono}/ibm-plex-mono-latin-500-normal.woff2`, "plex-mono-500.woff2"], [`${mono}/ibm-plex-mono-latin-600-normal.woff2`, "plex-mono-600.woff2"]]) cpSync(from, `${PUBLIC}/fonts/${to}`);
  // Each family's license travels with its files: Inter and Inter Tight, and IBM Plex Mono. All are SIL OFL-1.1.
  cpSync("node_modules/@fontsource/inter/LICENSE", `${PUBLIC}/fonts/LICENSE-inter.txt`);
  cpSync("node_modules/@fontsource/inter-tight/LICENSE", `${PUBLIC}/fonts/LICENSE-inter-tight.txt`);
  cpSync("node_modules/@fontsource/ibm-plex-mono/LICENSE", `${PUBLIC}/fonts/LICENSE-ibm-plex-mono.txt`);
  // The logo set (site/BRAND.md). The icon and favicons also sit at the root, where browsers look for them.
  cpSync("site/brand", `${PUBLIC}/brand`, { recursive: true });
  // what a listed provider puts on its own site (site/pages/join.md); the address is permanent
  cpSync("site/badges", `${PUBLIC}/badges`, { recursive: true });
  cpSync("site/brand/pfp-icon.svg", `${PUBLIC}/icon.svg`);
  cpSync("site/brand/favicon.ico", `${PUBLIC}/favicon.ico`);
  cpSync("site/brand/apple-touch-icon.png", `${PUBLIC}/apple-touch-icon.png`);
  // the video files a build for this machine shows; a build to deploy copies none, since workers/api serves them from R2
  for (const [from, name] of videoCopies) { mkdirSync(`${PUBLIC}/media`, { recursive: true }); cpSync(from, `${PUBLIC}/media/${name}`); }
  // The record validator: each published schema's check, compiled ahead of time and loaded when it is chosen.
  await buildValidators(`${PUBLIC}/validators`);
  // the file check for the browser, which the check page loads only when someone checks files: it runs on the page
  put(`${PUBLIC}/check-files.js`, await buildCheckBundle());
  // the provider kit: the zip, with a fixed date so the same kit gives the same bytes, and the skill's files one by one
  put(`${PUBLIC}/kit/provider.zip`, zip(zipEntries(), new Date(Date.UTC(2026, 0, 1))));
  for (const f of skillFiles()) put(`${PUBLIC}/kit/provider/${SKILL_NAME}/${f.path}`, f.content);
}

const started = performance.now();
if (mode === "docs") {
  // The pages written in markdown, and nothing that needs the reference code. The index is left as it is: a page whose
  // title or description changed is brought up to date by the next full build.
  const index = JSON.parse(read(`${DATA}/index.json`)) as Index;
  documents(index.shell.capabilityVersion);
  for (const [path, md] of twins) put(`${PUBLIC}${twinPath(path)}`, md);
  console.log(`site content: the markdown pages, in ${Math.round(performance.now() - started)} ms`);
} else {
  if (mode === "all") clear();
  const { pages, videoCopies } = await everything();
  if (mode === "all") await files(videoCopies);
  console.log(`site content: ${pages} pages${mode === "all" ? " and the files served as they are" : ""}, in ${((performance.now() - started) / 1000).toFixed(1)} s`);
}
