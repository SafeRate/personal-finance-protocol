import { createFileRoute } from "@tanstack/react-router";
import { Fragment, useEffect, useState } from "react";
import { DocLayout } from "#/components/DocLayout";
import { SiteLink } from "#/components/SiteLink";
import { pageHead } from "#/lib/head";
import { search } from "#/lib/search";
import type { SearchItem } from "#/model";
import { getSearch } from "#/server/content.functions";

/**
 * The search page. The search field's form loads it, so it answers without a script: the server writes the results
 * for the words in the address. With nothing asked it lists every page of the site, and under each the sections it
 * has, so a reader can find anything from here with the browser's own find.
 */
export const Route = createFileRoute("/search")({
  validateSearch: (s: Record<string, unknown>): { q?: string } =>
    typeof s.q === "string" && s.q.trim() ? { q: s.q } : {},
  loaderDeps: ({ search: s }) => ({ q: s.q ?? "" }),
  loader: ({ deps }) => getSearch({ data: { q: deps.q } }),
  head: ({ loaderData }) => pageHead(loaderData),
  component: SearchPage,
});

/** Every page, by kind of page, each with its sections under it. */
function Everything({ items }: { items: SearchItem[] }) {
  const pages = items.filter((i) => !i.href.includes("#"));
  const under = (page: SearchItem) => items.filter((i) => i.href.startsWith(`${page.href}#`));
  const kinds = [...new Set(pages.map((p) => p.kind))];
  const name: Record<string, string> = {
    Page: "Pages",
    Schema: "Schemas",
    Capability: "Capabilities",
    Story: "Stories",
    Tool: "Tools",
  };
  return (
    <>
      {kinds.map((kind) => (
        <Fragment key={kind}>
          <h2 id={`all-${kind.toLowerCase()}`}>{name[kind] ?? kind}</h2>
          <ul className="search-every">
            {pages
              .filter((p) => p.kind === kind)
              .map((page) => (
                <li key={page.href}>
                  <SiteLink href={page.href}>{page.title}</SiteLink>
                  {under(page).length ? (
                    <ul>
                      {under(page).map((s) => (
                        <li key={s.href}>
                          <SiteLink href={s.href}>{s.title}</SiteLink>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
          </ul>
        </Fragment>
      ))}
    </>
  );
}

function SearchPage() {
  const { items, title, fields, results } = Route.useLoaderData();
  const { q = "" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [typed, setTyped] = useState(q);
  // the words in the address are the words asked, when the reader comes back or follows a link here
  useEffect(() => setTyped(q), [q]);
  // the server's results, over every field too, for the words in the address; while typing, the pages and sections here
  const asked = typed.trim(),
    found = results && asked === q.trim() ? results : search(items, asked);
  return (
    <DocLayout path="/search/">
      <header className="doc-head">
        <h1>{title}</h1>
      </header>
      <article>
        <p className="lede">
          The titles of every page and of their sections, and every field of every schema, at every depth, with the
          attribute registry: search for a house, a boat or a flood zone. A word that is only in a page’s text is for
          the browser’s own find, on that page.
        </p>
        <search>
          <form
            className="rec-filter search-page-form"
            action="/search/"
            method="get"
            onSubmit={(e) => {
              e.preventDefault();
              void navigate({ search: asked ? { q: asked } : {}, replace: true });
            }}
          >
            <input
              type="search"
              name="q"
              aria-label="Search the site"
              placeholder={`Search ${items.length + fields} titles and fields`}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
            <button type="submit" className="btn">
              Search
            </button>
            <span className="f-count" aria-live="polite">
              {asked ? `${found.length} ${found.length === 1 ? "title says" : "titles say"} “${asked}”` : ""}
            </span>
          </form>
        </search>
        {asked ? (
          found.length ? (
            <ul className="search-found">
              {found.map((item) => (
                <li key={item.href}>
                  <SiteLink href={item.href}>{item.title}</SiteLink>
                  <span className="search-kind">{item.kind}</span>
                  {item.about ? <p>{item.about}</p> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p>No page, section or field is called “{asked}”. Every page and section is listed below.</p>
          )
        ) : null}
        {!asked || !found.length ? <Everything items={items} /> : null}
      </article>
    </DocLayout>
  );
}
