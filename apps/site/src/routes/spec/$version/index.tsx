import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { DocLayout } from "#/components/DocLayout";
import { Label } from "#/components/Label";
import { Rest } from "#/components/Rest";
import { SiteLink } from "#/components/SiteLink";
import { pageHead } from "#/lib/head";
import noscript from "#/noscript.css?url";
import { getCapabilities } from "#/server/content.functions";

// The capabilities as of one capability version: the address a manifest names for each capability it declares. Then
// every operation, so one can be found by its name without knowing which capability it is in.
export const Route = createFileRoute("/spec/$version/")({
  loader: ({ params }) => getCapabilities({ data: params.version }),
  head: ({ loaderData }) => pageHead(loaderData),
  component: Capabilities,
});

function Capabilities() {
  const page = Route.useLoaderData(),
    { version, items, operations } = page;
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLowerCase();
  const shown = q
    ? operations.filter((o) => `${o.name} ${o.method} ${o.path} ${o.capability}`.toLowerCase().includes(q))
    : operations;
  return (
    <DocLayout
      path={page.path}
      headings={[
        { id: "capabilities", text: "Capabilities" },
        { id: "every-operation", text: "Every operation" },
      ]}
    >
      <noscript>
        <link rel="stylesheet" href={noscript} />
      </noscript>
      <header className="doc-head">
        <h1>Capabilities</h1>
        <a href={page.twin}>View as Markdown</a>
      </header>
      <article className="cap">
        <p className="meta">Capability version {version}. Capabilities are versioned by date, apart from the schema.</p>
        <h2 id="capabilities" className="tw:sr-only">
          Capabilities
        </h2>
        <div className="table-wrap stack no-labels caps">
          <table>
            <thead>
              <tr>
                <th>Capability</th>
                <th>What it does</th>
                <th>Operations</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.short}>
                  <td>
                    <SiteLink href={item.path}>{item.title}</SiteLink>
                  </td>
                  <td>
                    {item.review ? (
                      <>
                        <Label stability="under_review" />{" "}
                      </>
                    ) : null}
                    {item.what}
                  </td>
                  <td>
                    {item.operations}
                    <span>
                      {item.changes
                        ? item.changes === item.operations
                          ? item.operations === 1
                            ? ", changes state"
                            : ", all change state"
                          : `, ${item.changes} ${item.changes === 1 ? "changes" : "change"} state`
                        : item.operations === 1
                          ? ", reads only"
                          : ", all read only"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <section aria-labelledby="every-operation">
          <h2 id="every-operation">
            Every operation{" "}
            <span className="h-count">{q ? `${shown.length} of ${operations.length}` : operations.length}</span>
          </h2>
          <div className="f-tools script-only">
            <input
              type="search"
              aria-label="Filter the operations"
              placeholder={`Filter ${operations.length} operations by name, path or capability`}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <span className="f-count" aria-live="polite">
              {q ? `${shown.length} of ${operations.length} ${shown.length === 1 ? "matches" : "match"}` : ""}
            </span>
          </div>
          {shown.length ? (
            <ul className="op-index">
              {shown.map((o) => (
                <li key={o.name}>
                  <SiteLink href={o.href}>
                    <code>{o.name}</code>
                  </SiteLink>{" "}
                  <span className="f-type">
                    {o.capability}
                    {o.changes ? ", changes state" : ""}
                  </span>
                  <Rest method={o.method} path={o.path} />
                </li>
              ))}
            </ul>
          ) : (
            <p>No operation says “{filter.trim()}”.</p>
          )}
        </section>
      </article>
    </DocLayout>
  );
}
