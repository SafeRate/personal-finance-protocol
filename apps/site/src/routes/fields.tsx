import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { DocLayout } from "#/components/DocLayout";
import { Html } from "#/components/Html";
import { Prose } from "#/components/Prose";
import { pageHead } from "#/lib/head";
import type { DictField } from "#/model";
import noscript from "#/noscript.css?url";
import { getFields } from "#/server/content.functions";

// The field dictionary. Its text is FIELDS.md, which is also the page's markdown twin. The page is drawn from the
// same definitions that file is generated from, so the fields can be grouped, filtered and given an address each.
export const Route = createFileRoute("/fields")({
  loader: () => getFields(),
  head: ({ loaderData }) => pageHead(loaderData),
  component: Fields,
});

/** Whether a field says what is being looked for: in its name, its meaning, its values, or where its value comes from. */
const says = (f: DictField, q: string) =>
  [
    f.name,
    f.type,
    f.meaningHtml,
    f.mismo,
    ...(f.values ?? []),
    ...(f.paths ?? []),
    ...(f.from ?? []).map((x) => x.name),
  ]
    .join(" ")
    .toLowerCase()
    .includes(q);

/** A type in words, for a field that takes one of a set, or several of one. */
const typed = (f: DictField) => (f.type === "enum" ? "one of" : f.type === "enum_set" ? "any of" : f.type);

/** Where a field's value comes from, as the dictionary says it: paths tried in order, or what it is worked out from, or who gives it. */
function Source({ field }: { field: DictField }) {
  if (field.paths)
    return (
      <p className="f-eg">
        From{" "}
        {field.paths.map((path, i) => (
          <span key={path}>
            {i ? ", then " : ""}
            <code>{path}</code>
          </span>
        ))}
        .
      </p>
    );
  if (field.from)
    return (
      <p className="f-eg">
        Derived from{" "}
        {field.from.map((part, i) => (
          <span key={part.name}>
            {i ? ", " : ""}
            {/* what it is worked out from is often another field, and then it leads there */}
            {part.field ? (
              <a href={`#${part.name}`}>
                <code>{part.name}</code>
              </a>
            ) : (
              <code>{part.name}</code>
            )}
          </span>
        ))}
        .
      </p>
    );
  return (
    <p className="f-eg">
      Provided by the caller{field.provided ? `, from the ${field.provided.replace(/_/g, " ")}` : ""}.
    </p>
  );
}

/** One field: its name, which is the link to it, and its type on a line, then its values, its meaning and its source. */
const Entry = ({ field }: { field: DictField }) => (
  <li id={field.name}>
    <p className="f-head">
      <a href={`#${field.name}`}>
        <code>{field.name}</code>
      </a>{" "}
      <span className="f-type">{typed(field)}</span>
      {field.mismo ? (
        <span className="f-type">
          MISMO <code>{field.mismo}</code>
        </span>
      ) : null}
    </p>
    {field.values ? (
      <p className="f-values">
        {field.values.map((v) => (
          <code key={v}>{v}</code>
        ))}
      </p>
    ) : null}
    <Html as="p" className="f-meaning" html={field.meaningHtml} />
    <Source field={field} />
  </li>
);

function Fields() {
  const page = Route.useLoaderData();
  const [filter, setFilter] = useState(""),
    [type, setType] = useState("");
  const q = filter.trim().toLowerCase();
  const every = page.groups.flatMap((g) => g.fields),
    keep = (f: DictField) => (!type || f.type === type) && (!q || says(f, q));
  const found = every.filter(keep).length,
    narrowed = !!q || !!type;
  // the types, most used first, each with how many fields are of it
  const types = [...new Set(every.map((f) => f.type))]
    .map((t) => [t, every.filter((f) => f.type === t).length] as const)
    .sort((a, b) => b[1] - a[1]);
  const codes = q ? page.codes.filter((c) => `${c.code} ${c.meaning}`.toLowerCase().includes(q)) : page.codes;
  return (
    <DocLayout
      path="/fields/"
      headings={[
        ...page.groups.map((g) => ({ id: g.id, text: g.title })),
        { id: "message-codes", text: "Message codes" },
      ]}
    >
      <noscript>
        <link rel="stylesheet" href={noscript} />
      </noscript>
      <header className="doc-head">
        <Html as="h1" html={page.headingHtml} />
        <a href={page.twin}>View as Markdown</a>
      </header>
      <article className="dict">
        <Prose as="div" className="tw:contents" html={page.introHtml} />
        {/* A filter over the fields and the codes, and the fields' types to narrow by. They need a script. */}
        <div className="f-tools script-only">
          <input
            type="search"
            aria-label="Filter the fields and the message codes"
            placeholder={`Filter ${every.length} fields`}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <span className="f-count" aria-live="polite">
            {narrowed ? `${found} of ${every.length} ${found === 1 ? "field matches" : "fields match"}` : ""}
          </span>
          {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would bring a border and a legend the design does not have */}
          <div className="chips" role="group" aria-label="Type">
            <button type="button" aria-pressed={!type} onClick={() => setType("")}>
              All types
            </button>
            {types.map(([t, n]) => (
              <button key={t} type="button" aria-pressed={type === t} onClick={() => setType(type === t ? "" : t)}>
                {t} <span>{n}</span>
              </button>
            ))}
          </div>
        </div>
        {page.groups.map((group) => {
          const shown = group.fields.filter(keep);
          return (
            <section key={group.id} aria-labelledby={group.id}>
              <h2 id={group.id}>
                {group.title}{" "}
                <span className="h-count">
                  {narrowed ? `${shown.length} of ${group.fields.length}` : group.fields.length}
                </span>
              </h2>
              {group.note ? <p className="meta">{group.note}</p> : null}
              {shown.length ? (
                <ul className="fieldlist">
                  {shown.map((field) => (
                    <Entry key={field.name} field={field} />
                  ))}
                </ul>
              ) : (
                <p className="meta">None of these match.</p>
              )}
            </section>
          );
        })}
        <section aria-labelledby="message-codes">
          <h2 id="message-codes">
            Message codes{" "}
            <span className="h-count">{q ? `${codes.length} of ${page.codes.length}` : page.codes.length}</span>
          </h2>
          {page.codesIntroHtml ? <Prose as="div" className="tw:contents" html={page.codesIntroHtml} /> : null}
          {codes.length ? (
            // a code and what it means: two short columns, and on a phone a block with no label before the second
            <div className="table-wrap stack no-labels codes">
              <table>
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Meaning</th>
                  </tr>
                </thead>
                <tbody>
                  {codes.map((c) => (
                    <tr key={c.code} id={c.code}>
                      <td>
                        <a href={`#${c.code}`}>
                          <code>{c.code}</code>
                        </a>
                      </td>
                      <td>{c.meaning}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="meta">None of these match.</p>
          )}
        </section>
      </article>
    </DocLayout>
  );
}
