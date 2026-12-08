/**
 * What the site's search looks through: every page, by its title and description, and the sections of the pages that
 * have them, by their headings. Only titles: a word that appears only in a paragraph is left to the browser's find.
 * The content build writes it as /search.json, which the search field fetches the first time it is used, and as data
 * for the /search/ page, which answers without a script.
 */
import type { Field, Meta, Schema, SearchItem, Shape } from "./model";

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

/** A shape's label as the schema page makes it an address: its words, lower case, joined by hyphens. Must match apps/site's schema page. */
const slug = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** What a reader calls the things a household holds and a scenario finances, so a search for a house finds a property. */
const PLAIN: Record<string, string> = {
  'kind: "property"': "property: a house, home or other real estate",
  'kind: "vehicle"': "vehicle: a car, truck or motorcycle",
  'kind: "vessel"': "vessel: a boat",
};

/**
 * Every field of every record, at every depth, and each shape a field can take, as results that lead to the field on
 * its schema page (0.76.0). The address is the one the schema page gives the field, `#field-` and its path, and the
 * page opens whatever holds it. A field's description and path are what it says, so a search finds a field by its
 * meaning too.
 */
export function fieldItems(records: Schema[]): SearchItem[] {
  const items: SearchItem[] = [];
  for (const r of records) {
    const page = r.path, kind = `Field of ${r.title}`;
    const walkFields = (fields: Field[], path: string) => {
      for (const f of fields) {
        const at = path ? `${path}.${f.name}` : f.name;
        const said = f.description.length > 140 ? `${f.description.slice(0, 139).replace(/\s+\S*$/, "")}…` : f.description;
        items.push({ title: f.name, href: `${page}#field-${at}`, kind, about: `${said} (${at.replace(/\//g, " › ")})` });
        if (f.children) walkFields(f.children, at);
        if (f.shapes) walkShapes(f.shapes, at);
      }
    };
    const walkShapes = (shapes: Shape[], path: string) => {
      const seen = new Map<string, number>();
      for (const shape of shapes) {
        const base = slug(shape.label) || "shape", nth = (seen.get(base) ?? 0) + 1;
        seen.set(base, nth);
        const at = `${path ? `${path}/` : ""}${base}${nth > 1 ? `-${nth}` : ""}`;
        items.push({ title: PLAIN[shape.label] ?? shape.label, href: `${page}#field-${at}`, kind, about: `one of the shapes of ${path || r.name}` });
        walkFields(shape.fields, at);
      }
    };
    if (r.shapes) walkShapes(r.shapes, "");
    walkFields(r.fields, "");
  }
  return items;
}

/** The attribute registry's entries, each leading to its place on the registry page: the long tail of risk questions, such as a flood zone or a pool. */
export function attributeItems(attributes: { id: string; label: string; subject: string }[]): SearchItem[] {
  return attributes.map((a) => ({ title: a.label, href: `/registry/#${a.id}`, kind: "Attribute", about: `${a.id}, a question about a ${a.subject === "vessel" ? "boat (vessel)" : a.subject === "property" ? "home (property)" : a.subject}` }));
}

/** The /search/ page's markdown twin: every page, and under it its sections. Fields and attributes are on their own pages' twins. */
export function searchTwin(origin: string, items: SearchItem[]): string {
  items = items.filter((i) => !i.kind.startsWith("Field of ") && i.kind !== "Attribute");
  const lines = items.map((i) => (i.href.includes("#") ? `  - [${i.title}](${origin}${i.href})` : `- [${i.title}](${origin}${i.href}): ${i.about ?? i.kind}`));
  return `# Search\n\nEvery page of the site, and under each the sections it has.\n\n${lines.join("\n")}\n`;
}
