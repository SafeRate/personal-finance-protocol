/**
 * Markdown for the website: a repository document rendered to HTML, with its links pointed at the site, its headings
 * given GitHub's ids, its tables made to fit a phone and its JSON colored.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { Marked, type Tokens } from "marked";

export const ORIGIN = "https://personalfinanceprotocol.org";
export const REPO = "https://github.com/SafeRate/personal-finance-protocol";

/** GitHub's heading ids, so links written for the repository work here too. */
export function slugger() {
  const seen = new Map<string, number>();
  return (text: string) => {
    const base = text.toLowerCase().trim().replace(/<[^>]+>/g, "").replace(/&[a-z]+;|&#\d+;/g, "").replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
    const n = seen.get(base);
    seen.set(base, (n ?? -1) + 1);
    return n === undefined ? base : `${base}-${n + 1}`;
  };
}
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** A line of markdown, such as a heading or a list item, as HTML. */
export const inline = (s: string) => new Marked().parseInline(s) as string;

/**
 * An image in a page. The only ones are the badges in site/badges, at the size each file states, so the page never
 * moves as one loads.
 */
export function badge(t: Tokens.Image, from: string): string {
  const file = /^\/badges\/([a-z0-9-]+\.svg)$/.exec(t.href)?.[1];
  if (!file || !t.text) throw new Error(`${from}: image ${t.href}; the site serves only the badges in site/badges, each with words for its alt text`);
  const [, width, height] = /<svg[^>]* width="(\d+)" height="(\d+)"/.exec(readFileSync(`site/badges/${file}`, "utf8")) ?? [];
  if (!width) throw new Error(`site/badges/${file} states no width and height`);
  return `<img src="${esc(t.href)}" width="${width}" height="${height}" alt="${esc(t.text)}">`;
}

export type Rendered = { html: string; headings: { depth: number; id: string; text: string }[] };

/** `pages` is where each repository document lives on the site, by its path in the repository. */
export function markdown(pages: Map<string, string>) {
  /** Rewrites a link written in a repository file (relative to `from`) to where it lives on the site. */
  function rewrite(href: string, from: string): string {
    if (href.startsWith(ORIGIN + "/")) return href.slice(ORIGIN.length);
    if (/^[a-z]+:/i.test(href) && !href.startsWith("repo:")) return href;
    if (href.startsWith("#") || (href.startsWith("/") && !href.startsWith("//"))) return href;
    const [p, frag] = href.replace(/^repo:/, "").split("#");
    const repoPath = href.startsWith("repo:") ? p : normalize(join(dirname(from), p)).replace(/\\/g, "/");
    const site = pages.get(repoPath);
    if (site) return site + (frag ? `#${frag}` : "");
    if (existsSync(repoPath)) return `${REPO}/${statSync(repoPath).isDirectory() ? "tree" : "blob"}/main/${repoPath}${frag ? `#${frag}` : ""}`;
    throw new Error(`${from}: link to ${href}, which isn't in the repository`);
  }

  function render(md: string, from: string, opts: { changelog?: boolean } = {}): Rendered {
    const slug = slugger(), headings: Rendered["headings"] = [];
    const m = new Marked({ gfm: true });
    m.use({ renderer: {
      heading(this: { parser: { parseInline: (t: Tokens.Generic[]) => string } }, t: Tokens.Heading) {
        const inner = this.parser.parseInline(t.tokens), id = slug(inner);
        const text = unesc(inner.replace(/<[^>]+>/g, ""));
        headings.push({ depth: t.depth, id, text });
        // a release is also reachable by its number, whatever its title becomes
        const version = opts.changelog && t.depth === 2 ? /^(\d+\.\d+\.\d+)/.exec(text)?.[1] : undefined;
        const extra = version ? `<a id="v${version}"></a>` : "";
        return `${extra}<h${t.depth} id="${id}">${inner}${t.depth > 1 ? `<a class="anchor" href="#${id}" aria-label="Link to this section">#</a>` : ""}</h${t.depth}>\n`;
      },
      link(this: { parser: { parseInline: (t: Tokens.Generic[]) => string } }, t: Tokens.Link) {
        const href = rewrite(t.href, from), ext = /^https?:/.test(href);
        return `<a href="${esc(href)}"${t.title ? ` title="${esc(t.title)}"` : ""}${ext ? ' rel="noopener"' : ""}>${this.parser.parseInline(t.tokens)}</a>`;
      },
      image(t: Tokens.Image) { return badge(t, from); },
      code(t: Tokens.Code) { return snippet(t.lang ?? "", t.text, !!t.escaped); },
    } });
    return { html: wrapLines(colorJsonBlocks(stackTables(m.parse(md) as string))), headings };
  }

  /** The markdown twin: the same source, with its links made absolute so it reads anywhere. */
  function twin(md: string, from: string): string {
    return md.replace(/\]\(([^)\s]+)\)/g, (_, href: string) => {
      let h: string;
      try { h = rewrite(href, from); } catch { h = href; }
      return `](${h.startsWith("/") ? ORIGIN + h : h})`;
    });
  }
  return { render, twin };
}

/**
 * Where a name in code may break when its cell is narrow: after an underscore, a dot, a slash, a colon or an opening
 * bracket, and before a capital inside a camel-case word. Nothing is added to the text: a copy of it is the name whole.
 */
const breakable = (code: string) => code.replace(/([_./:(])(?=[^\s<])/g, "$1<wbr>").replace(/([a-z0-9])(?=[A-Z])/g, "$1<wbr>");

/** Wraps tables so they scroll in their own frame. A table of two or more columns also gets `stack`: on phones each
 *  row becomes a block, its first cell the label and every other cell a line prefixed by its column's heading. A
 *  two-column table needs this as much as a wide one: its second column is often a path or a rule too long to fit.
 *  Every table gets `wb`: the names in its cells break at the places `breakable` marks, never in the middle of a word.
 *  A table of four columns gets `tight`: in a column of text it has no room to keep its first column on one line. */
function stackTables(html: string): string {
  return html.replace(/<table>([\s\S]*?)<\/table>/g, (_m, table: string) => {
    const inner = table.replace(/<code>([^<]*)<\/code>/g, (_c, code: string) => `<code>${breakable(code)}</code>`);
    const heads = [...(/<thead>([\s\S]*?)<\/thead>/.exec(inner)?.[1] ?? "").matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());
    if (heads.length < 2) return `<div class="table-wrap wb"><table>${inner}</table></div>`;
    const body = inner.replace(/<tr>([\s\S]*?)<\/tr>/g, (_r, row: string) => {
      let i = 0;
      return `<tr>${row.replace(/<td([^>]*)>/g, (_t, attrs: string) => `<td${attrs} data-label="${esc(heads[i++] ?? "")}">`)}</tr>`;
    });
    // five columns or more never fit a column of text, so such a table is blocks at every width
    return `<div class="table-wrap wb stack${heads.length >= 5 ? " stack-all" : heads.length === 4 ? " tight" : ""}"><table>${body}</table></div>`;
  });
}

const SHELLS = new Set(["sh", "bash", "shell", "console"]);
/** What a block in a language is called when its fence doesn't name it. */
const LANGUAGES: Record<string, string> = { ts: "TypeScript", typescript: "TypeScript", js: "JavaScript", javascript: "JavaScript", json: "JSON",
  yaml: "YAML", yml: "YAML", html: "HTML", css: "CSS", py: "Python", python: "Python", text: "Text" };
/**
 * A fenced block of code. The fence's info line is its language, then, after a space, what to call it: ```ts check.ts
 * names a file, ```json Response names what a command answers. A block the fence doesn't name is called by its
 * language: a shell block "Terminal", ```json "JSON". A block that is one address and no language is called "URL", and
 * any other block with no language "Code". Every block has a strip over it that says what it is, and a Copy button,
 * which shows only where a script runs (the app's noscript.css hides it otherwise). A block named as a response has no
 * Copy button.
 */
export function snippet(info: string, text: string, escaped = false): string {
  const lang = /^\S*/.exec(info.trim())![0], named = info.trim().slice(lang.length).trim();
  const body = `<pre><code${lang ? ` class="language-${esc(lang)}"` : ""}>${escaped ? text : esc(text)}\n</code></pre>\n`;
  const label = named || (SHELLS.has(lang) ? "Terminal" : lang ? (LANGUAGES[lang.toLowerCase()] ?? lang) : /^https?:\/\/\S+$/.test(text.trim()) ? "URL" : "Code");
  // what a command answers is read, not run, so it has no Copy button
  const copy = /^Response\b/.test(label) ? "" : '<button type="button" class="snippet-copy script-only">Copy</button>';
  return `<figure class="snippet"><figcaption><span>${esc(label)}</span>${copy}</figcaption>${body}</figure>\n`;
}

/** JSON printed the way the home page shows it: small objects on one line. */
export function pretty(v: unknown, ind = "", depth = 0): string {
  const one = (x: unknown): string => x && typeof x === "object"
    ? Array.isArray(x) ? `[${x.map(one).join(", ")}]` : `{ ${Object.entries(x).map(([k, y]) => `${JSON.stringify(k)}: ${one(y)}`).join(", ")} }`
    : JSON.stringify(x);
  if (!v || typeof v !== "object") return JSON.stringify(v);
  const flat = one(v);
  if (depth >= 1 && flat.length <= 60) return flat;
  const next = ind + "  ";
  return Array.isArray(v) ? `[\n${v.map((x) => next + pretty(x, next, depth + 1)).join(",\n")}\n${ind}]`
    : `{\n${Object.entries(v).map(([k, x]) => `${next}${JSON.stringify(k)}: ${pretty(x, next, depth + 1)}`).join(",\n")}\n${ind}}`;
}

/** Colors JSON: keys, strings and numbers. Takes raw JSON, returns HTML. The app's Json component does the same for the pages that are components. */
function highlightJson(json: string): string {
  return json.split("\n").map((line) => esc(line).replace(/(&quot;(?:(?!&quot;).)*&quot;)(\s*:)?|(-?\b\d+(?:\.\d+)?\b)|\b(true|false|null)\b/g, (_m, str, colon, num, lit) =>
    str ? (colon ? `<span class="k">${str}</span>${colon}` : `<span class="s">${str}</span>`) : `<span class="n">${num ?? lit}</span>`)).join("\n");
}
/**
 * A block of code whose long lines wrap. Each line is an element of its own that knows how far it is indented, so
 * what wraps hangs under the line it belongs to, two characters in. A line may break after a slash, so a long address
 * wraps there and not mid-word. The text is unchanged: a copy of it has the lines as they were written.
 */
/** A line of code that may break after a slash: a long address wraps there, not in the middle of a word. Tags are left alone. */
const slashes = (line: string) => line.replace(/(<[^>]*>)|\/(?=[^\s/<])/g, (m, tag: string | undefined) => tag ?? "/<wbr>");
const wrapLines = (html: string) => html.replace(/<pre><code([^>]*)>([\s\S]*?)<\/code><\/pre>/g, (_m, attrs: string, body: string) =>
  `<pre class="lines"><code${attrs}>${body.replace(/\n$/, "").split("\n").map((line) => { const indent = Math.min(/^ */.exec(line)![0].length, 12);
    return `<span class="l${indent ? ` i${indent}` : ""}">${slashes(line)}\n</span>`; }).join("")}</code></pre>`);
const colorJsonBlocks = (html: string) => html.replace(/<pre><code class="language-json">([\s\S]*?)<\/code><\/pre>/g, (_m, body: string) => `<pre><code class="language-json">${highlightJson(unesc(body).replace(/\n$/, ""))}</code></pre>`);
