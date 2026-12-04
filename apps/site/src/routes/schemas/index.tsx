import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { Fragment, useState } from "react";
import { DocLayout } from "#/components/DocLayout";
import { Label } from "#/components/Label";
import { SiteLink } from "#/components/SiteLink";
import { pageHead } from "#/lib/head";
import { STABILITY, STABILITY_MEANING } from "#/lib/words";
import type { Stability } from "#/model";
import noscript from "#/noscript.css?url";
import { getSchemas } from "#/server/content.functions";

export const Route = createFileRoute("/schemas/")({
  loader: () => getSchemas(),
  head: ({ loaderData }) => pageHead(loaderData),
  component: Schemas,
});

const STABILITIES: Stability[] = ["stable", "experimental", "under_review"];

/**
 * Every record type, under the subjects a reader looks for, each with its stability as a label. A key over the lists
 * says what each label promises; each of its lines has the address a schema page's label links to. A filter narrows
 * the lists as the reader types, by a record's name, what it is or its stability. Every subject's heading stays, so the
 * list of sections beside the page still leads somewhere. Without scripts the filter is not shown and the lists are
 * whole.
 */
function Schemas() {
  const { subjects, bundle } = Route.useLoaderData();
  const shell = getRouteApi("__root__").useLoaderData();
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLowerCase(),
    total = subjects.reduce((n, g) => n + g.records.length, 0);
  const narrowed = subjects.map((g) => ({
    ...g,
    records: q
      ? g.records.filter((r) => `${r.title} ${r.name} ${r.first} ${STABILITY[r.stability]}`.toLowerCase().includes(q))
      : g.records,
  }));
  const found = narrowed.reduce((n, g) => n + g.records.length, 0);
  return (
    <DocLayout path="/schemas/" headings={subjects.map((g) => ({ id: g.id, text: g.title }))}>
      <noscript>
        <link rel="stylesheet" href={noscript} />
      </noscript>
      <article>
        <h1>Schemas</h1>
        <p className="lede">
          Every record the protocol defines, published as JSON Schema 2020-12, by subject. Each one says how stable it
          is.
        </p>
        <p className="meta">
          This is v{shell.schemaVersion}. Each schema's <code>$id</code> is its address on this site.
        </p>
        {/* every schema in one file, for a validator to load once */}
        <p className="meta bundle-line">
          Every schema in one file: <a href={bundle.href}>bundle.json</a>, {(bundle.bytes / 1e6).toFixed(1)} MB or{" "}
          {Math.round(bundle.compressed / 1000)} KB compressed. Each schema is in it whole, with its own{" "}
          <code>$id</code>, so a validator loads it once.
        </p>
        {/* what each label promises; a schema page's label links to its line here */}
        <dl className="stab-key">
          {STABILITIES.map((s) => (
            <div key={s} id={s.replace("_", "-")}>
              <dt>
                <Label stability={s} />
              </dt>
              <dd>{STABILITY_MEANING[s].replace(/^[^:]+:\s*/, "").replace(/^./, (c) => c.toUpperCase())}</dd>
            </div>
          ))}
        </dl>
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
          <Fragment key={group.id}>
            <h2 id={group.id}>{group.title}</h2>
            {group.records.length ? (
              // a row is a record's name and its label on one line, and what it is under them at the full width,
              // as reference docs write a parameter: a table squeezed the words into a third of the column
              <ul className="rec-rows">
                {group.records.map((record) => (
                  <li key={record.name}>
                    <p>
                      <SiteLink href={`/schemas/${record.name}/`}>{record.title}</SiteLink>{" "}
                      <Label stability={record.stability} />
                    </p>
                    <p>{record.first}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="meta">No record here says “{filter.trim()}”.</p>
            )}
          </Fragment>
        ))}
      </article>
    </DocLayout>
  );
}
