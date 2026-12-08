/**
 * The website's content build (scripts/site/build.ts): it turns the repository's documents, schemas and reference code
 * into the data the app in apps/site renders. This runs it into a scratch folder and checks what it wrote: every page
 * has its data and its markdown twin, each kind of page holds what its component reads, and nothing is left for a
 * browser to work out that the build could have settled.
 */
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOTS } from "../src/roots";
import { FIELDS } from "../src/core/fields";
import { CAPABILITIES, OPERATIONS } from "../src/protocol/protocol";
import { GUIDELINES, QUESTION_SETS, REGISTRY_LIMITS } from "../src/registryData";
import { mayRepublish } from "../scripts/build-distribution";
import { responseIssues } from "../scripts/site/quickstart";
import { bundle, bundlePath } from "../scripts/site/bundle";
import { SCHEMA_MINOR } from "../src/core/primitives";
import type { Capabilities, Capability, Changelog, Check, Demos, Doc, Explorer, Fields, Home, Index, Registry, Schema, Schemas, Story, Validator, Videos } from "../scripts/site/model";
import { search as searchSite } from "../apps/site/src/lib/search";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

const dir = mkdtempSync(join(tmpdir(), "pfp-site-")), SITE_DATA = join(dir, "data"), SITE_PUBLIC = join(dir, "public");
const build = (mode: string) => Bun.spawnSync(["bun", "run", "scripts/site/build.ts", mode], { env: { ...process.env, SITE_DATA, SITE_PUBLIC }, stdout: "pipe", stderr: "pipe" });
const made = build("data");
report(made.exitCode === 0, "site content: the build runs", made.stderr.toString().slice(0, 600));
const data = <T>(name: string) => JSON.parse(readFileSync(join(SITE_DATA, `${name}.json`), "utf8")) as T;
const served = (path: string) => existsSync(join(SITE_PUBLIC, path));

const index = data<Index>("index"), paths = new Set(index.pages.map((p) => p.path));
report(index.pages.length > 100 && paths.size === index.pages.length, "site content: the index lists every page once", `${index.pages.length} pages`);
report(index.pages.every((p) => p.path.startsWith("/") && p.path.endsWith("/") && p.title && p.description), "site content: every page has an address ending in a slash, a title and a description");
const untwinned = index.pages.filter((p) => !served(p.twin));
report(untwinned.length === 0, "site content: every page has its markdown twin", untwinned.map((p) => p.path).join(", "));
report(/^\d+\.\d+\.\d+$/.test(index.shell.schemaVersion) && index.shell.nav.every(([, href]) => paths.has(href)), "site content: the navigation leads to pages that exist");
report(index.shell.about.endsWith(".") && index.shell.about.length < 120 && (index.pages.find((p) => p.path === "/")?.description ?? "").startsWith(index.shell.about), "site content: the footer says what the project is, in the first sentence of the home page's description");

const docs = data<Record<string, Doc>>("docs");
report(docs["/spec/"]?.toc && docs["/spec/"].headings.some((h) => h.id === "6-mandates") && docs["/spec/"].html.includes('id="6-mandates"'), "site content: the specification has its sections, by GitHub's ids");
report(Object.values(docs).every((d) => !/href="(?!\/|#|https?:|mailto:)/.test(d.html)), "site content: no document links to a place only the repository has");
// a document's heading is set by the page, beside the link to its markdown twin, so it is not in its text
const spec = docs["/spec/"], minor = index.shell.schemaVersion.split(".").slice(0, 2).join(".");
report(Object.values(docs).every((d) => d.headingHtml && !/<h1/.test(d.html)), "site content: every document has its heading, and its text does not repeat it");
report(spec.headingHtml === "Specification" && !!spec.statusHtml?.startsWith(`<b>${index.shell.status}</b>`) && spec.statusHtml.includes(`schema ${minor}`) && spec.statusHtml.includes("scope: United States")
  && spec.html.startsWith("<p>A patch release") && /never changes a schema\. Version 1\.0 covers/.test(spec.html.slice(0, 300)),
  "site content: the specification is headed by its name, its status and scope are one line, and the sentences that followed them are kept");
const parts = spec.headings.flatMap((h) => h.children ?? []);
report(parts.length > 10 && parts.every((c) => spec.html.includes(`<h3 id="${c.id}"`)) && spec.headings.every((h) => spec.html.includes(`<h2 id="${h.id}"`)), "site content: each section of the specification lists the parts inside it", `${parts.length} parts`);
// names in a table break where they should, and code wraps line by line; neither changes a character of the text
const every = Object.values(docs).map((d) => d.html).join("\n"), outsideTables = every.replace(/<table>[\s\S]*?<\/table>/g, "").replace(/<pre[\s\S]*?<\/pre>/g, "");
report(every.includes("<wbr>") && !outsideTables.includes("<wbr>") && !/&[a-z#0-9]*<wbr>/.test(every) && !/<table>(?:(?!<\/table>)[\s\S])*<code>[^<]*[a-z]_[a-z][^<]*<\/code>/.test(every),
  "site content: a name in a table may break after an underscore, never inside an entity, and only in tables and code");
const blocks = [...every.matchAll(/<pre class="lines"><code[^>]*>([\s\S]*?)<\/code><\/pre>/g)].map((m) => m[1]);
// a line of code may break after a slash, and only there: the break points are the only thing added
const codeLines = [...every.matchAll(/<pre class="lines">([\s\S]*?)<\/pre>/g)].map((m) => m[1]).join("");
report(/\/<wbr>/.test(codeLines) && !/[^/]<wbr>/.test(codeLines), "site content: a line of code may break after a slash, and nowhere else is a break point added");
report(blocks.length > 10 && !/<pre>/.test(every) && blocks.every((b) => b.replace(/<span class="l[^"]*">((?:(?!<span class="l)[\s\S])*?)\n<\/span>/g, "") === ""), "site content: every block of code is its lines, each ending where it did", `${blocks.length} blocks`);
// the documents, in the groups a reader finds them by
const listed = index.shell.docs.flatMap((g) => g.pages.map((p) => p.path));
report(listed.every((p) => paths.has(p)) && Object.keys(docs).every((p) => listed.includes(p)) && new Set(listed).size === listed.length, "site content: every document is in the documents list once, and the list names only pages that exist");

// the changelog, release by release
const log = data<Changelog>("changelog"), versions = log.releases.flatMap((r) => r.version ? [r.version] : []);
report(log.releases.length > 100 && log.releases.every((r) => r.id && r.title && r.html) && new Set(log.releases.map((r) => r.id)).size === log.releases.length, "site content: the changelog is cut into releases, each with a heading of its own", `${log.releases.length} releases`);
report(new Set(versions).size === versions.length && versions.every((v, i) => i === 0 || v !== versions[i - 1]) && log.releases.filter((r) => r.date).length > log.releases.length * 0.8, "site content: a release has its version once, and most say when they were published");
report(log.releases.every((r) => r.version ? r.kind === "minor" || r.kind === "patch" || r.kind === "major" : r.kind === "unreleased"), "site content: every release is minor, patch or major, or not released yet");
report(log.releases.every((r) => !/^<a id="v|^<h2/.test(r.html)) && !docs["/changelog/"], "site content: a release's text does not repeat its heading, and the changelog is not also kept as one document");
// the page sets a release's date and kind beside it, so its text does not open by saying them again; the twin keeps the document's words
const logTwin = readFileSync(join(SITE_PUBLIC, "changelog.md"), "utf8"), dated = log.releases.filter((r) => r.date);
report(dated.length > 100 && dated.every((r) => !/^\s*<p>\s*Published \d{4}-\d{2}-\d{2}\./.test(r.html) && r.html.trim().length > 0) && dated.every((r) => logTwin.includes(`Published ${r.date}.`)),
  "site content: no release's text opens by repeating the date it was published, which the page shows beside it, and the markdown twin keeps the words", `${dated.length} dated releases`);
const feed = readFileSync(join(SITE_PUBLIC, "changelog.xml"), "utf8"), newest = log.releases.find((r) => r.version && r.date);
report(feed.startsWith("<?xml") && !!newest && feed.includes(`/changelog/#v${newest.version}</id>`) && (feed.match(/<entry>/g) ?? []).length > 10, "site content: the changelog's feed lists the dated releases, newest first");

const home = data<Home>("home"), kinds = home.sections.map((s) => s.kind);
report(["story", "who", "start"].every((k) => kinds.includes(k as never)) && home.actions.every((a) => paths.has(a.href)), "site content: the home page has its steps, its audiences and its places to start, and its actions lead somewhere");
// the demos page's headings and each story's parts are written by hand: they must fit the stories that exist
const demoData = data<{ index: Demos; stories: Record<string, Story> }>("demos"), underHeadings = demoData.index.groups.flatMap((g) => g.stories);
report(demoData.index.groups.length >= 2 && underHeadings.length === new Set(underHeadings).size && underHeadings.length === demoData.index.stories.length && underHeadings.every((s) => demoData.stories[s]) && underHeadings[0] === demoData.index.stories[0].slug,
  "site content: every story is under one heading of the demos page, and the first is the one to start with", `${underHeadings.length} stories under ${demoData.index.groups.length} headings`);
report(Object.values(demoData.stories).every((s) => s.phases.length >= 2 && s.phases[0].from === 1 && s.phases.every((p, i, all) => p.title && p.from <= s.steps.length && (i === 0 || p.from > all[i - 1].from))),
  "site content: each story's parts start at its first step and come in order");
report(demoData.index.stories.every((s) => s.records.length > 0 && s.parties > 1), "site content: each story on the demos page says the records it shows");
// the field dictionary as data: every field once, under a heading of its source file, and every code
const dict = data<Fields>("fields"), dictFields = dict.groups.flatMap((g) => g.fields), fieldsMd = readFileSync("FIELDS.md", "utf8");
report(dict.groups.length >= 5 && dictFields.length === Object.keys(FIELDS).length && new Set(dictFields.map((f) => f.name)).size === dictFields.length && dictFields.every((f) => fieldsMd.includes(`| \`${f.name}\` |`)) && dict.codes.every((c) => fieldsMd.includes(`| \`${c.code}\` |`)) && dict.codes.length > 40,
  "site content: the field dictionary's page holds every field of FIELDS.md once, under a group, and every message code", `${dictFields.length} fields in ${dict.groups.length} groups, ${dict.codes.length} codes`);
report(dictFields.every((f) => f.meaningHtml && (f.paths?.length || f.from || f.provided !== undefined)) && dictFields.flatMap((f) => f.from ?? []).filter((x) => x.field).every((x) => dictFields.some((f) => f.name === x.name)) && dict.introHtml.includes("<li>") && !dict.introHtml.includes("<table"),
  "site content: each field says what it means and where its value comes from, and a source marked as a field is one");
const named = Object.values(demoData.stories).flatMap((s) => s.steps.flatMap((st) => st.kind === "decisions" ? st.items.flatMap((it) => it.used.map((u) => u.field)) : []));
report(named.length > 10 && named.every((n) => dictFields.some((f) => f.name === n)), "site content: every field a story's decision names has an entry in the dictionary to link to", `${new Set(named).size} fields`);
// the registry as data: every record it holds once, each fact with its source and the day it was checked
const reg = data<Registry>("registry"), same = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const attributeIds = (JSON.parse(readFileSync("registry/attributes.json", "utf8")) as { id: string }[]).map((a) => a.id);
report(same(reg.limits.tables.map((t) => t.id), REGISTRY_LIMITS.filter(mayRepublish).map((t) => t.id)) && same(reg.guidelines.records.map((g) => g.id), GUIDELINES.map((g) => g.id))
  && same(reg.sets.records.map((r) => r.id), QUESTION_SETS.map((q) => q.id)) && same(reg.attributes.records.map((a) => a.id), attributeIds) && reg.limits.tables.length > 0,
  "site content: the registry's page lists every published limit table, guideline, question set and attribute once", `${reg.limits.tables.length} tables, ${reg.guidelines.records.length} guidelines, ${reg.sets.records.length} sets, ${reg.attributes.records.length} attributes`);
const day = /^\d{4}-\d{2}-\d{2}$/, cited = [...reg.limits.tables.map((t) => ({ source: t.source, checked: t.checked })), ...reg.guidelines.records.flatMap((g) => [...g.terms, ...g.rules]), ...reg.sets.records.flatMap((r) => r.changes)];
report(cited.length === reg.limits.tables.length + GUIDELINES.reduce((n, g) => n + g.terms.length + (g.rules?.length ?? 0), 0) + QUESTION_SETS.reduce((n, q) => n + q.adds.length + q.removes.length, 0)
  && cited.every((c) => c.source.document && c.source.section && day.test(c.checked)) && reg.guidelines.records.every((g) => g.sources.length > 0 && day.test(g.checked[0]) && g.checked[0] <= g.checked[1]),
  "site content: every limit table, guideline term and rule, and state difference on the registry's page has its document, its section and the day it was checked", `${cited.length} citations`);
// what the README says is all on the page: under its kind, or beside the record it is about
const bare = (t: string) => t.replace(/<[^>]+>/g, "").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const regWords = bare([reg.get.repo.html, ...[reg.limits, reg.guidelines, reg.sets, reg.attributes].flatMap((k) => [k.introHtml ?? "", ...k.moreHtml]), ...reg.guidelines.records.map((g) => g.aboutHtml ?? "")].join(" "));
const readmeCells = readFileSync("registry/README.md", "utf8").split("\n").filter((l) => l.startsWith("| ") && !/^\| (Path|---) /.test(l)).map((l) => l.split("|")[2].trim().replace(/[`*]/g, ""));
report(readmeCells.length > 5 && readmeCells.every((c) => regWords.includes(c.slice(-30))) && reg.guidelines.records.every((g) => g.aboutHtml || g.aboutWith) && !!reg.rules?.html.includes("<li>"),
  "site content: everything the registry's README says of a kind or a record is on the page, and so are its rules for what goes in", readmeCells.filter((c) => !regWords.includes(c.slice(-30))).map((c) => c.slice(-30)).join(" | "));
const asked = [...reg.get.lookups, ...[reg.limits, reg.guidelines, reg.sets, reg.attributes].flatMap((k) => k.lookups)], apiRows = readFileSync("workers/api/README.md", "utf8").split("\n").filter((l) => /^\| `(GET|POST) \//.test(l));
report(asked.length === apiRows.length && asked.length > 5 && asked.every((l) => l.answerHtml && apiRows.some((r) => r.startsWith(`| \`${l.method} ${l.path}\` |`)))
  && asked.filter((l) => l.unpublished).every((l) => !reg.limits.tables.some((t) => t.publisher === l.unpublished)) && reg.get.files.index.endsWith("/index.json"),
  "site content: the registry's page gives every request the lookup API's README does, and marks one that asks for a table that is not published", `${asked.length} requests`);
const regTwin = readFileSync(join(SITE_PUBLIC, "registry.md"), "utf8");
report(regTwin.startsWith("# Registry") && regTwin.includes("\n## Records\n") && [...reg.limits.tables, ...reg.guidelines.records, ...reg.sets.records, ...reg.attributes.records].every((r) => regTwin.includes(`\`${r.id}\``)),
  "site content: the registry's markdown twin is its README, then every record the page lists");
// the quickstart: its sections listed, every block named, and each response it shows checked against the code
const qsDoc = docs["/quickstart/"], qsBlocks = [...qsDoc.html.matchAll(/<figcaption><span>([^<]*)<\/span>/g)].map((m) => m[1]);
report(qsDoc.toc && qsDoc.headings.length >= 5 && qsBlocks.length === (qsDoc.html.match(/<pre/g) ?? []).length && qsBlocks.filter((l) => l.startsWith("Response")).length === 3
  && (qsDoc.html.match(/class="snippet-copy/g) ?? []).length === qsBlocks.filter((l) => !l.startsWith("Response")).length,
  "site content: the quickstart lists its sections, names every block of code, shows three responses, and has Copy on each block but a response", qsBlocks.join(", "));
// every document's blocks of code: each has a strip that names it, by its fence or its language, and a Copy button but a response
const strips = [...every.matchAll(/<figure class="snippet"><figcaption><span>([^<]*)<\/span>/g)].map((m) => m[1]);
report(strips.length === (every.match(/<pre/g) ?? []).length && !strips.includes("Code") && (every.match(/class="snippet-copy/g) ?? []).length === strips.filter((l) => !l.startsWith("Response")).length,
  "site content: every block of code in the documents says what it is, and has Copy unless it shows a response", [...new Set(strips)].join(", "));
const qsMd = readFileSync("site/pages/quickstart.md", "utf8").replaceAll("{{version}}", index.shell.schemaVersion).replaceAll("{{capability-version}}", index.shell.capabilityVersion);
const drift = await Promise.all([qsMd, qsMd.replace("get_record\n```", "get_records\n```"), qsMd.replace('"protocol": "personal-finance"', '"protocol": "personal-banking"'), qsMd.replace("```text Response\nvalid", "```text Response\ninvalid"),
  qsMd.replace("```sh\nbun check.ts\n```", "```sh\nbun check.ts --quiet\n```")].map((md) => responseIssues(md, "quickstart")));
report(drift.map((d) => d.length).join() === "0,1,1,1,1", "site content: the quickstart's responses match the code, and a changed tool, manifest field or check result, or an unknown command, is caught", drift.map((d) => d.length).join());
const audiences = home.sections.flatMap((s) => s.kind === "who" ? s.groups : []);
report(audiences.length > 0 && audiences.every((g) => g.link && paths.has(g.link.href.split("#")[0])), "site content: each audience on the home page has a link to a page that exists");
const story = home.sections.find((s) => s.kind === "story");
report(story?.kind === "story" && story.stepsHtml.length === 5 && !!story.more && paths.has(story.more.href), "site content: the home page's steps end in a link to a story that exists");
// the home page is for a reader who is only curious: words and links, with nothing to press and no JSON
report(!/<pre|<button|\{\{/.test(JSON.stringify(home)) && !existsSync(join(SITE_DATA, "preview.json")), "site content: the home page holds no block of code and nothing to press, and no story preview is built for it");

const check = data<Check>("check");
report(JSON.stringify(check.parts.flatMap((p) => "form" in p ? [p.form] : [])) === '["domain","files"]' && check.parts.every((p) => "form" in p || !/<form|<script/.test(p.html)), "site content: the integration check has its two forms as places, not as HTML");
report(check.headingHtml === "Integration check" && !check.parts.some((p) => "html" in p && /<h1/.test(p.html)), "site content: the integration check's heading is set by the page, beside its markdown link, and not repeated in its text");

const schemas = data<{ index: Schemas; records: Record<string, Schema> }>("schemas");
// a schema page's fields: the values one may take, and its value in the record's example
const everyField = (fs: Schema["fields"]): Schema["fields"] => fs.flatMap((f) => [f, ...everyField([...(f.children ?? []), ...(f.shapes ?? []).flatMap((s) => s.fields)])]);
const recordFields = Object.values(schemas.records).map((r) => ({ r, fs: everyField([...r.fields, ...(r.shapes ?? []).flatMap((s) => s.fields)]) }));
const withValues = recordFields.flatMap(({ fs }) => fs.filter((f) => f.values)), withEg = recordFields.flatMap(({ r, fs }) => fs.filter((f) => f.eg).map((f) => ({ r, f })));
report(withValues.length > 300 && withValues.every((f) => f.values!.length > 0 && /^(array of )?enum/.test(f.type)), "site content: a field that takes one of a set lists the set", `${withValues.length} fields`);
report(withEg.length > 500 && withEg.every(({ r, f }) => f.eg!.length <= 48 && (f.eg!.startsWith("[") || r.example!.includes(`"${f.name}": ${f.eg}`))), "site content: a field's example value is the value it has in the record's example", `${withEg.length} fields`);
const unlisted = Object.keys(ROOTS).filter((n) => !schemas.records[n] || !paths.has(`/schemas/${n}/`));
report(unlisted.length === 0, "site content: every record type has a page", unlisted.join(", "));
report(Object.values(schemas.records).every((r) => /^\/schema\/v\d+\.\d+\/[a-z-]+\.schema\.json$/.test(r.id)), "site content: every record type names where its JSON Schema is served");
// a record that is one of several shapes, such as a mandate, has no fields of its own to list
report(schemas.records["quote-request"].fields.some((f) => f.name === "scenario" && f.required) && Object.values(schemas.records).filter((r) => r.fields.length).length > 50, "site content: a record type lists its fields, and says which are required");
const listedRecords = schemas.index.subjects.flatMap((g) => g.records);
report(listedRecords.length === Object.keys(ROOTS).length && new Set(listedRecords.map((r) => r.name)).size === listedRecords.length && schemas.index.subjects.every((g) => g.records.length),
  "site content: the schema list has them all, each under one subject", `${schemas.index.subjects.length} subjects`);
// the site's search: every page but the search page itself, and sections whose anchors are on their pages
{
  const found = data<{ title: string; href: string; kind: string }[]>("search"), hrefs = new Set(found.map((i) => i.href));
  const pagesIn = index.pages.filter((p) => p.path !== "/search/").every((p) => hrefs.has(p.path)) && !hrefs.has("/search/");
  const anchorsOf = (path: string): Set<string> => {
    const d = docs[path];
    if (d) { const flat = (hs: { id: string; children?: { id: string }[] }[]): string[] => hs.flatMap((h) => [h.id, ...flat(h.children ?? [])]); return new Set(flat(d.headings)); }
    return new Set();
  };
  const fieldIds = new Set(data<{ groups: { id: string }[] }>("fields").groups.map((g) => g.id));
  const reg = data<Registry>("registry"), regIds = new Set([reg.get, reg.limits, reg.guidelines, reg.sets, reg.attributes, reg.rules].filter(Boolean).map((k) => k!.id));
  const lost = found.filter((i) => i.href.includes("#")).filter((i) => { const [path, id] = i.href.split("#");
    return !(path === "/fields/" ? fieldIds : path === "/registry/" ? regIds : anchorsOf(path)).has(id); });
  report(pagesIn && lost.length === 0 && found.some((i) => i.href === "/spec/#6-mandates") && served("search.json") && served("search.md"),
    "site content: the search looks through every page and the sections of those that have them, each section at an anchor on its page", lost.map((i) => i.href).join(", ") || `${found.length} pages and sections`);
}
// 0.76.0: the search finds every field of every schema and every attribute, in a reader's words too
{
  const deeper = data<{ title: string; href: string; kind: string; about?: string }[]>("search-fields");
  const reg = data<Registry>("registry"), attrIds = new Set(reg.attributes.records.map((a) => a.id));
  const find = (w: string) => deeper.filter((i) => `${i.title} ${i.about ?? ""}`.toLowerCase().includes(w));
  report(deeper.filter((i) => i.kind === "Attribute").every((i) => attrIds.has(i.href.split("#")[1])) && deeper.filter((i) => i.kind === "Attribute").length === attrIds.size,
    "site content: every attribute is searchable, each at its place on the registry page");
  report(find("flood").some((i) => i.href === "/registry/#flood_zone") && find("pool").some((i) => i.href === "/registry/#has_pool"),
    "site content: a search for a flood zone or a pool finds the attribute");
  report(find("house").some((i) => i.href === "/schemas/household/#field-assets/kind-property") && find("boat").some((i) => i.href.endsWith("#field-assets/kind-vessel"))
    && find("car").some((i) => i.href.endsWith("#field-assets/kind-vehicle")), "site content: a search for a house, a boat or a car finds what a household holds");
  report(deeper.some((i) => i.href === "/schemas/household/#field-assets/kind-property.purchasePriceCents"), "site content: a field deep inside a record is searchable at its own address");
  // 0.76.1: a long query costs the server little, since words are deduplicated, capped and compiled once
  const all = [...data<{ title: string; href: string; kind: string; about?: string }[]>("search"), ...deeper];
  const t0 = performance.now(); searchSite(all, "a ".repeat(100)); searchSite(all, Array.from({ length: 60 }, (_, i) => `w${i}`).join(" ")); const ms = performance.now() - t0;
  report(ms < 60 && searchSite(all, "boat boat boat").length === searchSite(all, "boat").length, "site search: a 200-character query takes milliseconds, not a regex per item and word", `${ms.toFixed(1)} ms`);
}
// the search field is a form for the search page: the app's security policy must let a form go to the site itself
report(/form-action 'self'/.test(readFileSync("apps/site/src/start.ts", "utf8")), "site content: the app's security policy lets the search form load the search page");
// every schema in one file: a JSON Schema bundle that an independent validator loads once, then checks each record type's
// valid example by the $id of its schema, and refuses an invalid one
{
  // the content build writes it with the full build, and stops if it isn't served; here it is made the same way
  const files = Object.fromEntries(["core", "extensions"].flatMap((sub) => readdirSync(`json-schema/${sub}`).map((f) => [f, readFileSync(`json-schema/${sub}/${f}`, "utf8")])));
  const text = bundle(files, SCHEMA_MINOR), b = JSON.parse(text);
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  ajv.addSchema(b);
  // every type's valid examples pass; most types also refuse one of their invalid examples by the schema alone (the rest
  // are refused by rules only the reference code checks, as test/json-schema.test.ts says)
  const names = Object.keys(b.$defs), passed: string[] = [], refused: string[] = [];
  for (const name of names) {
    const fx = existsSync(`conformance/${name}.json`) ? JSON.parse(readFileSync(`conformance/${name}.json`, "utf8")) : undefined, v = ajv.getSchema(b.$defs[name].$id);
    if (!v || !Array.isArray(fx?.valid) || !fx.valid.length) continue;
    if (fx.valid.every((c: { record: unknown }) => v(c.record) === true)) passed.push(name);
    if (fx.invalid?.some((c: { record: unknown }) => v(c.record) === false)) refused.push(name);
  }
  report(b.$schema === "https://json-schema.org/draft/2020-12/schema" && b.$id.endsWith(schemas.index.bundle.href) && names.length === Object.keys(ROOTS).length
    && names.every((n) => b.$defs[n].$id === JSON.parse(readFileSync(`json-schema/${ROOTS[n].stability === "stable" ? "core" : "extensions"}/${n}.schema.json`, "utf8")).$id)
    && passed.length === names.length && refused.length >= 54 && Buffer.byteLength(text) === schemas.index.bundle.bytes && schemas.index.bundle.href === bundlePath(SCHEMA_MINOR),
    "site content: every schema is in one file, a bundle a validator loads once and checks records with by each schema's $id", `${names.length} schemas; valid examples pass for ${passed.length}, an invalid one is refused for ${refused.length}`);
}
report(Object.values(schemas.records).every((r) => r.description && !/^(Experimental|Under review)\b/.test(r.description)) && /Regulation Z/.test(schemas.records.closing.description),
  "site content: a record's page doesn't open by stating its stability beside the label, and keeps what an opening said besides");
report(listedRecords.every((r) => r.first && !/^(Experimental|Under review)\b/.test(r.first)),
  "site content: what the list says of each record is what it is, not only its stability");
const scenario = schemas.records["quote-request"].fields.find((f) => f.name === "scenario");
report(!!scenario?.children?.length && scenario.children.some((f) => f.name === "collateral" && (f.shapes?.length ?? 0) > 1), "site content: a field that holds an object lists that object's fields, and one that can be several shapes lists each");
report((schemas.records.mandate.shapes?.length ?? 0) > 5 && schemas.records.mandate.shapes!.every((sh) => sh.label && sh.fields.length), "site content: a record that is one of several shapes, such as a mandate, lists every shape");

const caps = data<{ index: Capabilities; items: Record<string, Capability> }>("capabilities");
report(caps.index.items.length === Object.keys(CAPABILITIES).length && Object.values(caps.items).every((c) => c.sections.length > 0 && c.sections.every((s) => docs["/spec/"].html.includes(`id="${s.id}"`))),
  "site content: every capability names sections the specification has");

// each capability's operations: every operation once, with what it requires, and a whole record linking to a schema page that exists
const capOps = Object.values(caps.items).flatMap((c) => c.operations.map((o) => ({ c, o })));
const opFields = (fs: Capability["operations"][number]["request"]): typeof fs => fs.flatMap((f) => [f, ...opFields(f.children ?? [])]);
report(capOps.length === Object.keys(OPERATIONS).length && new Set(capOps.map((x) => x.o.name)).size === capOps.length && capOps.every(({ o }) => o.requiresHtml && o.method && o.path.startsWith("/"))
  && caps.index.operations.length === capOps.length && caps.index.operations.every((o) => caps.items[o.href.split("/")[3]]?.operations.some((x) => `${caps.items[o.href.split("/")[3]].path}#${x.name}` === o.href)),
  "site content: every operation is on its capability's page once, with its REST binding and what it requires, and the list of every operation leads to each", `${capOps.length} operations`);
const linkedRecords = capOps.flatMap(({ o }) => opFields([...o.request, ...o.response])).flatMap((f) => (f.record ? [f.record] : []));
report(linkedRecords.length > 50 && linkedRecords.every((r) => schemas.records[r]) && caps.index.items.filter((i) => i.review).length >= 2,
  "site content: an operation's fields that are whole records link to schema pages that exist, and the capabilities under review say so", `${linkedRecords.length} links`);
const capTwin = readFileSync(join(SITE_PUBLIC, `spec/${caps.index.version}/applications.md`), "utf8");
report(capTwin.startsWith("# Applications") && caps.items.applications.operations.every((o) => capTwin.includes(`### \`${o.name}\``)) && /Requires: /.test(capTwin),
  "site content: a capability's markdown twin has each operation with what it requires, its request and its response");

const demos = data<{ index: Demos; stories: Record<string, Story>; explorer: Explorer; validator: Validator }>("demos"), stories = Object.values(demos.stories);
report(stories.length === demos.index.stories.length && stories.length >= 11, "site content: every story the index lists is there", `${stories.length} stories`);
const messages = stories.flatMap((s) => s.steps.flatMap((step) => step.kind === "message" ? [{ story: s, step }] : []));
report(messages.every(({ step }) => typeof step.body === "string" && step.body.startsWith("{") && step.markSections.length === step.marks.length), "site content: each message's body is indented JSON, and each of its marks has a section");
report(messages.every(({ story: s, step }) => [step.spec, ...step.markSections].every((id) => s.spec[id])), "site content: a story holds the heading of every section it links to");
report(messages.every(({ step }) => !/"[^"\n]{400,}"/.test(step.body)), "site content: no message carries a value too long to read, such as a whole signature");
report(messages.reduce((n, { step }) => n + step.whatIfs.length, 0) >= 31, "site content: the what-ifs are all there");
report(stories.every((s) => s.steps.every((step) => step.who.length > 0 && typeof step.knows === "object")), "site content: every step says whose business it is and what each party then knows");
report(demos.explorer.products.length === 4 && demos.validator.groups.flatMap((g) => g.records).length === Object.keys(ROOTS).length, "site content: the explorer has its four products and the validator every record type");

const videos = data<Videos>("videos");
report(videos.videos.length >= 4 && videos.videos.every((v) => demos.stories[v.story.slug] && v.lines > 0), "site content: each video narrates a story that exists");
// a video's narration is in the story's parts, every line once; a built video's times are its captions', in order
report(videos.videos.every((v) => v.chapters.reduce((n, c) => n + c.lines.length, 0) === v.lines && v.chapters.every((c) => demos.stories[v.story.slug].phases.some((p) => p.title === c.title)))
  && videos.videos.filter((v) => v.built).every((v) => { const t = v.chapters.flatMap((c) => c.lines.map((l) => l.start ?? -1)); return t.every((s, i) => s >= 0 && (i === 0 || s > t[i - 1])); }),
  "site content: each video's narration is in its story's parts, and a built video gives every line its time, in order");
report(videos.videos.every((v) => v.built ? !v.estimated : v.estimated) && !/no sound/.test(JSON.stringify(videos)) && videos.videos.every((v) => v.records.every((r) => schemas.records[r.name])),
  "site content: a built video's length is its file's, one not built says it is the script's estimate, and every record a video shows has its page");

const llms = readFileSync(join(SITE_PUBLIC, "llms.txt"), "utf8"), sitemap = readFileSync(join(SITE_PUBLIC, "sitemap.xml"), "utf8");
report(stories.every((s) => llms.includes(`/demos/${s.slug}.md`)) && index.pages.every((p) => sitemap.includes(`<loc>${index.shell.origin}${p.path}</loc>`)), "site content: llms.txt lists every story and the sitemap every page");

// the quick mode, for an edit to a page's text: only the markdown pages are written again
const before = readFileSync(join(SITE_DATA, "demos.json"), "utf8"), quick = build("docs");
report(quick.exitCode === 0 && readFileSync(join(SITE_DATA, "demos.json"), "utf8") === before && existsSync(join(SITE_DATA, "docs.json")), "site content: the docs mode rewrites the markdown pages and leaves the rest", quick.stderr.toString().slice(0, 300));

rmSync(dir, { recursive: true, force: true });
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
