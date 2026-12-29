/**
 * Checks the website as it is served: every page the content build listed answers, every link on it leads somewhere,
 * every anchor it points at exists, and nothing is loaded from another origin. The app renders the pages, so this
 * reads them from a running copy of it: the dev server, or `bun run preview` in apps/site.
 *
 *   bun run scripts/site/check.ts [address]     default http://127.0.0.1:4323
 */
import { existsSync, readFileSync } from "node:fs";
import type { Index } from "./model";

const base = process.argv[2] ?? "http://127.0.0.1:4323";
const PUBLIC = process.env.SITE_PUBLIC ?? "apps/site/.generated/public";
const index = JSON.parse(readFileSync(`${process.env.SITE_DATA ?? "apps/site/src/generated"}/index.json`, "utf8")) as Index;
/** Served by workers/api on the live domain, not by the website. */
const ELSEWHERE = /^\/(\.well-known\/|ucp\/)/;

const problems: string[] = [], html = new Map<string, string>();
// It asks for HTML, as a browser does: through workers/api, / answers an agent's request with the project's JSON. With
// SITE_PASSWORD in its environment (doppler run -c stg, for staging) it gets past the gate; the password isn't printed.
const gate: Record<string, string> = process.env.SITE_PASSWORD ? { authorization: `Basic ${btoa(`check:${process.env.SITE_PASSWORD}`)}` } : {};
const get = async (path: string) => { const r = await fetch(base + path, { redirect: "manual", headers: { accept: "text/html", ...gate } }); return { status: r.status, text: await r.text() }; };
// a few at a time: the pages are rendered as they are asked for
const queue = [...index.pages.map((p) => p.path)];
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let path = queue.shift(); path; path = queue.shift()) {
    const r = await get(path);
    if (r.status !== 200) problems.push(`${path}: answered ${r.status}`);
    html.set(path, r.text);
  }
}));
const ids = new Map([...html].map(([path, text]) => [path, new Set([...text.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))]));

for (const page of index.pages) {
  const text = html.get(page.path)!, here = page.path;
  if (!text.includes(`<link rel="canonical" href="${index.shell.origin}${here}"`)) problems.push(`${here}: no canonical link`);
  if (!text.includes(`href="${page.twin}"`) || !existsSync(`${PUBLIC}${page.twin}`)) problems.push(`${here}: its markdown twin ${page.twin} is not linked or not written`);
  if (!/<h1[\s>]/.test(text)) problems.push(`${here}: no heading`);
  for (const m of text.matchAll(/<(?:script|link|img|iframe|source|video|track)\b[^>]*\b(?:src|href|poster)="([^"]+)"/g))
    if (/^(https?:)?\/\//.test(m[1]) && !m[0].includes('rel="canonical"')) problems.push(`${here}: loads ${m[1]} from another origin`);
  for (const m of text.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)) {
    const href = m[1].replace(/&amp;/g, "&");
    if (/^[a-z]+:/i.test(href)) continue;
    const [path, frag] = href.split("#"), target = path === "" ? here : path.split("?")[0];
    if (ELSEWHERE.test(target)) continue;
    if (!target.startsWith("/")) { problems.push(`${here}: relative link ${href}`); continue; }
    if (!ids.has(target)) { if (!existsSync(`${PUBLIC}${target}`) || target.endsWith("/")) problems.push(`${here}: broken link ${href}`); continue; }
    if (frag && !ids.get(target)!.has(decodeURIComponent(frag))) problems.push(`${here}: no #${frag} on ${target}`);
  }
}
// every result the site's search can give leads somewhere: each page, and each anchor on it, fields and attributes included (0.76.0)
for (const item of JSON.parse(readFileSync(`${PUBLIC}/search.json`, "utf8")) as { href: string }[]) {
  const [path, frag] = item.href.split("#");
  if (!ids.has(path)) { problems.push(`search: ${item.href} leads to a page that wasn't read`); continue; }
  if (frag && !ids.get(path)!.has(frag)) problems.push(`search: no #${frag} on ${path}`);
}
// an address the build never wrote is not found, and says so
const missing = await get("/no-such-page/");
if (missing.status !== 404 || !missing.text.includes("Not found")) problems.push(`/no-such-page/ answered ${missing.status}, and should be a 404 that says so`);
// a domain's own page answers for any host name, unindexed, since only the reader's browser asks the registry; nothing else does
const listing = await get("/directory/lender.example/");
if (listing.status !== 200 || !/<meta name="robots" content="noindex/.test(listing.text)) problems.push(`/directory/lender.example/ answered ${listing.status}, and should be a page that asks not to be indexed`);
const odd = await get("/directory/not_a_domain/");
if (odd.status !== 404) problems.push(`/directory/not_a_domain/ answered ${odd.status}, and should be a 404`);
const bare = await fetch(`${base}/spec`, { redirect: "manual", headers: gate });
if (bare.status < 300 || bare.status > 399 || !bare.headers.get("location")?.endsWith("/spec/")) problems.push(`/spec answered ${bare.status}, and should send the reader to /spec/`);

if (problems.length) { console.error(`${problems.length} problems:\n${[...new Set(problems)].join("\n")}`); process.exit(1); }
console.log(`site check: ${index.pages.length} pages at ${base}, links and anchors resolve, every search result leads somewhere, nothing is loaded from another origin`);
