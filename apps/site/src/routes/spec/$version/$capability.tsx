import { createFileRoute } from "@tanstack/react-router";
import { DocLayout } from "#/components/DocLayout";
import { Html } from "#/components/Html";
import { Label } from "#/components/Label";
import { Rest } from "#/components/Rest";
import { Says } from "#/components/Says";
import { SiteLink } from "#/components/SiteLink";
import { pageHead } from "#/lib/head";
import type { Operation, OpField } from "#/model";
import { getCapability } from "#/server/content.functions";

// One capability: the address a manifest names for it. Its operations, each with what it requires and what goes in
// and comes back, and the specification's sections on it.
export const Route = createFileRoute("/spec/$version/$capability")({
  loader: ({ params }) => getCapability({ data: params }),
  head: ({ loaderData }) => pageHead(loaderData),
  component: CapabilityPage,
});

/** A list of a plain type, in words. */
const PLURAL: Record<string, string> = {
  "date and time": "dates and times",
  "any JSON": "any JSON values",
  "one of": "each one of",
};
const many = (type: string) => PLURAL[type] ?? `${type}s`;

/** A field's type in words: a record links to its schema page, and a field that takes one of a set lists the set. */
function Type({ field }: { field: OpField }) {
  const what = field.record ? (
    <SiteLink href={`/schemas/${field.record}/`}>
      <code>{field.record}</code>
    </SiteLink>
  ) : field.list ? (
    many(field.type)
  ) : (
    field.type
  );
  return (
    <>
      {field.list ? (field.record ? "a list of " : field.type === "one of" ? "a list, " : "a list of ") : ""}
      {what}
      {field.values ? (
        <>
          {" "}
          {field.values.map((v, i) => (
            <span key={v}>
              {i ? ", " : ""}
              <code>{v}</code>
            </span>
          ))}
        </>
      ) : null}
    </>
  );
}

/** The fields of a request or a response, each on a line: name, type, and "optional" where it may be left out. */
function Fields({ fields }: { fields: OpField[] }) {
  if (!fields.length) return <p className="f-eg">Nothing.</p>;
  return (
    <ul className="op-fields">
      {fields.map((f) => (
        <li key={f.name}>
          <code>{f.name}</code> <span className="f-type">{f.required ? null : "optional, "}</span>
          <span className="f-type">
            <Type field={f} />
          </span>
          {f.children ? <Fields fields={f.children} /> : null}
        </li>
      ))}
    </ul>
  );
}

/** One operation: its name, which is the link to it, whether it changes state, its REST binding, what it requires, and what goes in and comes back. */
const Op = ({ op }: { op: Operation }) => (
  <li id={op.name}>
    <p className="f-head">
      <a href={`#${op.name}`}>
        <code>{op.name}</code>
      </a>{" "}
      <span className={op.changes ? "f-req" : "f-type"}>{op.changes ? "Changes state" : "Reads only"}</span>
    </p>
    <p className="f-meaning">
      <Rest method={op.method} path={op.path} />
    </p>
    <p className="f-eg">
      Requires: <Html as="span" html={op.requiresHtml} />
    </p>
    <details>
      <summary>
        <Says shut="Show the request and response" open="Hide the request and response" />
      </summary>
      <div className="op-io">
        <div>
          <p className="reg-part">Request</p>
          <Fields fields={op.request} />
        </div>
        <div>
          <p className="reg-part">Response</p>
          <Fields fields={op.response} />
        </div>
      </div>
    </details>
  </li>
);

function CapabilityPage() {
  const c = Route.useLoaderData();
  const changes = c.operations.filter((o) => o.changes).length;
  return (
    <DocLayout path={c.path}>
      <p className="eyebrow">
        <SiteLink href={c.index}>Capabilities</SiteLink>
      </p>
      <header className="doc-head">
        <h1>{c.title}</h1>
        <a href={c.twin}>View as Markdown</a>
        <p className="meta cap-id">
          <code>{c.id}</code> · capability version {c.version}
          {c.review ? (
            <>
              {" "}
              <Label stability="under_review" />
            </>
          ) : null}
        </p>
      </header>
      <article className="cap">
        <p className="lede">{c.what}</p>
        <h2 id="read">In the spec</h2>
        <ul>
          {c.sections.map((section) => (
            <li key={section.id}>
              <SiteLink href={`/spec/#${section.id}`}>{section.text}</SiteLink>
            </li>
          ))}
        </ul>
        {c.operations.length ? (
          <section aria-labelledby="operations">
            <h2 id="operations">
              Operations{" "}
              <span className="h-count">
                {c.operations.length}
                {changes ? `, ${changes} ${changes === 1 ? "changes" : "change"} state` : ""}
              </span>
            </h2>
            <p className="meta">Every operation is also an MCP tool of the same name.</p>
            <ul className="fieldlist">
              {c.operations.map((op) => (
                <Op key={op.name} op={op} />
              ))}
            </ul>
          </section>
        ) : null}
        <nav className="pager" aria-label="Capabilities before and after this one">
          {c.before ? (
            <SiteLink href={c.before.path} rel="prev">
              <span>Before</span>
              {c.before.title}
            </SiteLink>
          ) : (
            <span />
          )}
          {c.after ? (
            <SiteLink href={c.after.path} rel="next">
              <span>Next</span>
              {c.after.title}
            </SiteLink>
          ) : null}
        </nav>
      </article>
    </DocLayout>
  );
}
