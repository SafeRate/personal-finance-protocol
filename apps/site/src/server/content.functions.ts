import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { search as findIn } from "#/lib/search";
import type { Changelog, Doc, Release } from "#/model";
import {
  capabilities,
  changelog,
  check,
  demos,
  docs,
  fields,
  home,
  index,
  registry,
  schemas,
  search,
  searchFields,
  videos,
} from "./content.server";

/** What a route asked for, or "not found" when the content build wrote no such page. */
const found = <T>(value: T | undefined): T => {
  if (value === undefined) throw notFound();
  return value;
};
/** A route's parameter, checked at run time: a server function can be called with anything, not just what its type says. */
const text = (value: unknown): string => {
  if (typeof value !== "string") throw notFound();
  return value;
};
/** A page by its key, from the content build's own keys only: never `constructor` or `__proto__` from Object.prototype. */
const own = <T>(table: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

/** The name, the navigation and the schema version: what the header and footer show. */
export const getShell = createServerFn({ method: "GET" }).handler(() => index().shell);

/** A page written in markdown, by its address, which always ends in a slash. */
export const getDoc = createServerFn({ method: "GET" })
  .validator(text)
  .handler(({ data }): DocData => found(own(docs(), data)));
/**
 * The same page without its text. The server renders a document's text straight into the page, so sending it a second
 * time among the data a browser starts from would double the size of the longest pages on the site.
 */
export const getDocOutline = createServerFn({ method: "GET" })
  .validator(text)
  .handler(({ data }): DocData => {
    const { html: _html, ...doc } = found(own(docs(), data));
    return doc;
  });
/** A markdown page as a route holds it. `html` is absent on the page a document was first loaded with. */
export type DocData = Omit<Doc, "html"> & { html?: string };

/** The changelog, every release with what it changed. */
export const getChangelog = createServerFn({ method: "GET" }).handler((): ChangelogData => changelog());
/** The changelog without what each release changed, which the server writes into the page as HTML (lib/once.ts). */
export const getChangelogOutline = createServerFn({ method: "GET" }).handler((): ChangelogData => {
  const { introHtml: _intro, releases, ...rest } = changelog();
  return { ...rest, releases: releases.map(({ html: _html, ...release }) => release) };
});
/** The changelog as a route holds it. A release's `html` is absent on the page a document was first loaded with. */
export type ChangelogData = Omit<Changelog, "releases" | "introHtml"> & {
  releases: (Omit<Release, "html"> & { html?: string })[];
};

export const getHome = createServerFn({ method: "GET" }).handler(() => home());
export const getCheck = createServerFn({ method: "GET" }).handler(() => check());
export const getFields = createServerFn({ method: "GET" }).handler(() => fields());
export const getRegistry = createServerFn({ method: "GET" }).handler(() => registry());
/**
 * Every page and section the search looks through, with the search page's own title and description, and for the words
 * asked, the best results among those and every field and attribute (0.76.0). The fields stay on the server: there are
 * thousands, and a page that listed them all would be a megabyte.
 */
export const getSearch = createServerFn({ method: "GET" })
  .validator((input: unknown) => {
    const q = (input as { q?: unknown } | undefined)?.q;
    return { q: typeof q === "string" ? q.slice(0, 200) : "" };
  })
  .handler(({ data }) => ({
    ...found(index().pages.find((p) => p.path === "/search/")),
    items: search(),
    fields: searchFields().length,
    ...(data.q.trim() ? { results: findIn([...search(), ...searchFields()], data.q).slice(0, 60) } : {}),
  }));
export const getSchemas = createServerFn({ method: "GET" }).handler(() => schemas().index);
export const getSchema = createServerFn({ method: "GET" })
  .validator(text)
  .handler(({ data }) => found(own(schemas().records, data)));
/** The capabilities as of one capability version. Only the current version is published. */
export const getCapabilities = createServerFn({ method: "GET" })
  .validator(text)
  .handler(({ data }) => found(capabilities().index.version === data ? capabilities().index : undefined));
export const getCapability = createServerFn({ method: "GET" })
  .validator((input: unknown) => {
    const { version, capability } = (input ?? {}) as Record<string, unknown>;
    return { version: text(version), capability: text(capability) };
  })
  .handler(({ data }) =>
    found(capabilities().index.version === data.version ? own(capabilities().items, data.capability) : undefined),
  );
export const getDemos = createServerFn({ method: "GET" }).handler(() => demos().index);
export const getStory = createServerFn({ method: "GET" })
  .validator(text)
  .handler(({ data }) => found(own(demos().stories, data)));
export const getExplorer = createServerFn({ method: "GET" }).handler(() => demos().explorer);
export const getValidator = createServerFn({ method: "GET" }).handler(() => demos().validator);
export const getVideos = createServerFn({ method: "GET" }).handler(() => videos());
