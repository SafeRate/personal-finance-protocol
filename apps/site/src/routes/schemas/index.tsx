import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { Fragment, useState } from "react";
import { DocLayout } from "#/components/DocLayout";
import { SiteLink } from "#/components/SiteLink";
import { pageHead } from "#/lib/head";
import { STABILITY, STABILITY_MEANING } from "#/lib/words";
import noscript from "#/noscript.css?url";
import { getSchemas } from "#/server/content.functions";

export const Route = createFileRoute("/schemas/")({
  loader: () => getSchemas(),
  head: ({ loaderData }) => pageHead(loaderData),
  component: Schemas,
});

/**
 * Every record type, in a table for each stability. A filter over them narrows the tables as the reader types, by a
 * record's name and by what it is. The three headings stay, so the list of sections beside the page still leads
 * somewhere. Without scripts the filter is not shown and the tables are whole.
 */
function Schemas() {
  const { groups } = Route.useLoaderData();
  const shell = getRouteApi("__root__").useLoaderData();
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLowerCase(),
    total = groups.reduce((n, g) => n + g.records.length, 0);
  const narrowed = groups.map((g) => ({
    ...g,
    records: q ? g.records.filter((r) => `${r.title} ${r.name} ${r.first}`.toLowerCase().includes(q)) : g.records,
  }));
  const found = narrowed.reduce((n, g) => n + g.records.length, 0);
  return (
    <DocLayout
      path="/schemas/"
      headings={groups.map((g) => ({ id: g.stability.replace("_", "-"), text: STABILITY[g.stability] }))}
    >
      <noscript>
        <link rel="stylesheet" href={noscript} />
      </noscript>
      <article>
        <h1>Schemas</h1>
        <p className="lede">
          Every record the protocol defines, published as JSON Schema 2020-12. Each one says how stable it is.
        </p>
        <p className="meta">
          This is v{shell.schemaVersion}. Each schema's <code>$id</code> is its address on this site.
        </p>
        <div className="rec-filter script-only">
          <input
            type="search"
            aria-label="Filter the records"
            placeholder={`Filter ${total} records`}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <span className="f-count" aria-live="polite">
            {q ? `${found} of ${total} ${found === 1 ? "record matches" : "records match"}` : ""}
          </span>
        </div>
        {narrowed.map((group) => (
          <Fragment key={group.stability}>
            <h2 id={group.stability.replace("_", "-")}>{STABILITY[group.stability]}</h2>
            <p>{STABILITY_MEANING[group.stability]}</p>
            {group.records.length ? (
              // a row is a record and what it is: on a phone the second needs no label to say so
              <div className="table-wrap stack no-labels">
                <table>
                  <thead>
                    <tr>
                      <th>Record</th>
                      <th>What it is</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.records.map((record) => (
                      <tr key={record.name}>
                        <td>
                          <SiteLink href={`/schemas/${record.name}/`}>{record.title}</SiteLink>
                        </td>
                        <td>{record.first}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="meta">
                No {STABILITY[group.stability].toLowerCase()} record says “{filter.trim()}”.
              </p>
            )}
          </Fragment>
        ))}
      </article>
    </DocLayout>
  );
}
