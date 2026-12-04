/**
 * What the site's search looks through: every page, by its title and description, and the sections of the pages that
 * have them, by their headings. Only titles: a word that appears only in a paragraph is left to the browser's find.
 * The content build writes it as /search.json, which the search field fetches the first time it is used, and as data
 * for the /search/ page, which answers without a script.
 */
import type { Meta, SearchItem } from "./model";

/** What kind of page an address is, as a result says it. */
export function kindOf(path: string): string {
  if (/^\/schemas\/[^/]+\/$/.test(path)) return "Schema";
  if (/^\/spec\/[^/]+\/[^/]+\/$/.test(path)) return "Capability";
  if (/^\/demos\/(explorer|validator)\/$/.test(path)) return "Tool";
  if (/^\/demos\/[^/]+\/$/.test(path)) return "Story";
  return "Page";
}

/**
 * The index. `sections` gives, for a page, its headings as anchors and words; a section's result is named by the page
 * it is on. Every anchor must be on its page, which the site's tests and its link check both hold it to.
 */
export function searchIndex(pages: Meta[], sections: Map<string, { id: string; text: string }[]>): SearchItem[] {
  const items: SearchItem[] = [];
  for (const page of pages) {
    items.push({ title: page.title, href: page.path, kind: kindOf(page.path), about: page.description });
    for (const s of sections.get(page.path) ?? []) items.push({ title: s.text, href: `${page.path}#${s.id}`, kind: page.title });
  }
  return items;
}

/** The /search/ page's markdown twin: every page, and under it its sections. */
export function searchTwin(origin: string, items: SearchItem[]): string {
  const lines = items.map((i) => (i.href.includes("#") ? `  - [${i.title}](${origin}${i.href})` : `- [${i.title}](${origin}${i.href}): ${i.about ?? i.kind}`));
  return `# Search\n\nEvery page of the site, and under each the sections it has.\n\n${lines.join("\n")}\n`;
}
