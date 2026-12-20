import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Json } from "#/components/Json";
import { Label } from "#/components/Label";
import { Says } from "#/components/Says";
import { SiteLink } from "#/components/SiteLink";
import { pageHead } from "#/lib/head";
import { STABILITY_MEANING } from "#/lib/words";
import type { Field, Shape } from "#/model";
import noscript from "#/noscript.css?url";
import { getSchema } from "#/server/content.functions";

/** The fragment, decoded; a malformed one (%E0%A4%A) is no fragment rather than an error (0.90.2). */
const safeHash = () => {
  try {
    return decodeURIComponent(location.hash.slice(1));
  } catch {
    return "";
  }
};

export const Route = createFileRoute("/schemas/$name")({
  loader: ({ params }) => getSchema({ data: params.name }),
  head: ({ loaderData }) => pageHead(loaderData),
  component: Schema,
});

/** How the fields are being looked at: what the reader is filtering for, in lowercase, and whether all are open. */
type View = { q: string; all: boolean };

const inside = (field: Field): Field[] => [...(field.children ?? []), ...(field.shapes ?? []).flatMap((s) => s.fields)];
/** Every field under these, however deep. */
const count = (fields: Field[]): number => fields.reduce((n, f) => n + 1 + count(inside(f)), 0);
/** Whether a field itself says what is being looked for: in its name, its type, its meaning or its values. */
const says = (f: Field, q: string) =>
  `${f.name} ${f.type} ${f.description} ${(f.values ?? []).join(" ")}`.toLowerCase().includes(q);
/** Whether something inside a field says it. */
const within = (f: Field, q: string): boolean => inside(f).some((c) => says(c, q) || within(c, q));
const matches = (fields: Field[], q: string): number =>
  fields.reduce((n, f) => n + (says(f, q) ? 1 : 0) + matches(inside(f), q), 0);
const slug = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** The values a field may take. A long set is folded away. */
function Values({ values }: { values: string[] }) {
  const chips = (
    <p className="f-values">
      {values.map((v) => (
        <code key={v}>{v}</code>
      ))}
    </p>
  );
  return values.length > 12 ? (
    <details>
      <summary>
        <Says shut={`Show ${values.length} values`} open="Hide values" />
      </summary>
      {chips}
    </details>
  ) : (
    chips
  );
}

/**
 * The fields of one object. A field that holds an object, or one of several, can be opened to see what is inside.
 * Each field has an address, `#field-` and its path, and its name is a link to it, so a link can point at it. With a filter on, only the fields
 * that say what is looked for are listed, and whatever holds one of them is opened to it.
 */
function Fields({ fields, path, view }: { fields: Field[]; path: string; view: View }) {
  const shown = view.q ? fields.filter((f) => says(f, view.q) || within(f, view.q)) : fields;
  return (
    <ul className="fieldlist">
      {shown.map((field) => {
        const at = path ? `${path}.${field.name}` : field.name,
          id = `field-${at}`;
        // what holds a match is opened and narrowed to it; what only matches by itself is left shut, and whole
        const deep = !!view.q && within(field, view.q),
          inner: View = deep ? view : { ...view, q: "" },
          open = view.all || deep || undefined;
        // the type carries its limits on the same line: "integer, 0 to 100", "a list (at least one), each one of"
        const type = field.values
          ? field.type.startsWith("array")
            ? `a list${field.limit ? ` (${field.limit})` : ""}, each one of`
            : "one of"
          : field.limit
            ? `${field.type}, ${field.limit}`
            : field.type;
        return (
          <li key={field.name} id={id}>
            <p className="f-head">
              {/* a field's name is the link to the field */}
              <a href={`#${id}`}>
                <code>{field.name}</code>
              </a>{" "}
              <span className="f-type">{type}</span>
              {field.required ? <span className="f-req">Required</span> : null}
            </p>
            {field.values ? <Values values={field.values} /> : null}
            {field.description || field.sensitivity ? (
              <p className="f-meaning">
                {field.description}
                {field.sensitivity ? (
                  <>
                    {" "}
                    <span className="meta">Sensitivity: {field.sensitivity}.</span>
                  </>
                ) : null}
              </p>
            ) : null}
            {field.eg ? (
              <p className="f-eg">
                In the example: <code>{field.eg}</code>
              </p>
            ) : null}
            {field.children ? (
              <details open={open}>
                <summary>
                  <Says
                    shut={`Show ${field.children.length} ${field.children.length === 1 ? "field" : "fields"}`}
                    open={field.children.length === 1 ? "Hide the field" : "Hide fields"}
                  />
                </summary>
                <Fields fields={field.children} path={at} view={inner} />
              </details>
            ) : null}
            {field.shapes ? (
              <details open={open}>
                <summary>
                  <Says shut={`Show ${field.shapes.length} shapes`} open="Hide shapes" />
                </summary>
                <Shapes shapes={field.shapes} path={at} view={inner} />
              </details>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** The objects something can be, each named by what tells it from the others. */
function Shapes({ shapes, path, view }: { shapes: Shape[]; path: string; view: View }) {
  // two shapes can be told apart by the same thing, so a shape is known by its place as well
  const seen = new Map<string, number>();
  return shapes.map((shape, i) => {
    const base = slug(shape.label) || "shape",
      nth = (seen.get(base) ?? 0) + 1;
    seen.set(base, nth);
    const at = `${path ? `${path}/` : ""}${base}${nth > 1 ? `-${nth}` : ""}`;
    const deep = !!view.q && shape.fields.some((f) => says(f, view.q) || within(f, view.q));
    if (view.q && !deep) return null;
    return (
      <details key={`${i} ${shape.label}`} className="shape" id={`field-${at}`} open={view.all || deep || undefined}>
        <summary>
          <code>{shape.label}</code>
        </summary>
        <Fields fields={shape.fields} path={at} view={view} />
      </details>
    );
  });
}

function Schema() {
  const schema = Route.useLoaderData();
  const shell = getRouteApi("__root__").useLoaderData();
  const [filter, setFilter] = useState(""),
    [all, setAll] = useState(false),
    [shown, setShown] = useState(false),
    [copied, setCopied] = useState(false);
  const q = filter.trim().toLowerCase(),
    view: View = { q, all };
  const every = [...schema.fields, ...(schema.shapes ?? []).flatMap((s) => s.fields)],
    total = count(every),
    found = q ? matches(every, q) : total,
    folds = every.some((f) => inside(f).length > 0) || !!schema.shapes;
  const lines = schema.example ? schema.example.split("\n").length : 0;

  // A link to a field may point inside something shut. It is opened, and the field brought into view.
  useEffect(() => {
    const reveal = () => {
      const target = document.getElementById(safeHash() || " ");
      if (!target?.id.startsWith("field-")) return;
      let shut = false;
      for (let box = target.parentElement?.closest("details"); box; box = box.parentElement?.closest("details"))
        if (!box.open) {
          box.open = true;
          shut = true;
        }
      if (shut) target.scrollIntoView();
    };
    reveal();
    addEventListener("hashchange", reveal);
    return () => removeEventListener("hashchange", reveal);
  }, []);

  const copy = () => {
    if (!schema.example) return;
    navigator.clipboard?.writeText(schema.example).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      },
      () => {},
    );
  };

  return (
    <main id="main" className={schema.example ? "wrap page schema with-example" : "wrap page schema"}>
      {/* without scripts the tools that need one are not shown, and the example is open: see noscript.css */}
      <noscript>
        <link rel="stylesheet" href={noscript} />
      </noscript>
      <article>
        <header className="schema-head">
          <p className="eyebrow">
            <SiteLink href="/schemas/">Schemas</SiteLink>
          </p>
          <h1>{schema.title}</h1>
          <p>
            {/* the label leads to what it promises */}
            <SiteLink className="label-link" href={`/schemas/#${schema.stability.replace("_", "-")}`}>
              <Label stability={schema.stability} />
            </SiteLink>
          </p>
          <p className="lede">{schema.description}</p>
          <p className="meta">
            {STABILITY_MEANING[schema.stability]} JSON Schema:{" "}
            <a href={schema.id}>
              <code>{schema.id}</code>
            </a>
          </p>
        </header>
        <section className="schema-fields" aria-labelledby="fields">
          <h2 id="fields">Fields</h2>
          {total > 12 || folds ? (
            <div className="f-tools script-only">
              {total > 12 ? (
                <input
                  type="search"
                  aria-label="Filter the fields"
                  placeholder={`Filter ${total} fields`}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
              ) : null}
              {folds ? (
                <button type="button" className="btn" onClick={() => setAll(!all)}>
                  {all ? "Close all" : "Open all"}
                </button>
              ) : null}
              <span className="f-count" aria-live="polite">
                {q ? `${found} of ${total} ${found === 1 ? "field matches" : "fields match"}` : ""}
              </span>
            </div>
          ) : null}
          {q && !found ? <p>No field says “{filter.trim()}”.</p> : null}
          {/* a new filter, or all opened or closed, starts the list again, so each part is open or shut as it should be */}
          {schema.shapes ? (
            <div key={`${q}|${all}`}>
              {q ? null : <p>This record is one of {schema.shapes.length} shapes. Open one to see its fields.</p>}
              <Shapes shapes={schema.shapes} path="" view={view} />
            </div>
          ) : (
            <div key={`${q}|${all}`}>
              <Fields fields={schema.fields} path="" view={view} />
            </div>
          )}
        </section>
      </article>
      {schema.example ? (
        <aside className={shown ? "schema-example open" : "schema-example"} aria-labelledby="example">
          <div className="ex-head">
            <h2 id="example">Example</h2>
            <button type="button" className="btn ex-copy script-only" onClick={copy}>
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="meta">
            From the conformance suite,{" "}
            <a href={`${shell.repo}/blob/main/conformance/${schema.name}.json`} rel="noopener">
              <code>{`conformance/${schema.name}.json`}</code>
            </a>
            .
          </p>
          {/* On a narrow screen the example is shut until asked for: a long one would put the fields screens away. */}
          <button
            type="button"
            className="btn ex-toggle script-only"
            aria-expanded={shown}
            aria-controls="example-json"
            onClick={() => setShown(!shown)}
          >
            {shown ? "Hide the example" : `Show the example, ${lines} ${lines === 1 ? "line" : "lines"}`}
          </button>
          <pre id="example-json" className="lines">
            <code>
              <Json text={schema.example} wrap />
            </code>
          </pre>
        </aside>
      ) : null}
    </main>
  );
}
