import { createFileRoute } from "@tanstack/react-router";
import { DocLayout } from "#/components/DocLayout";
import { Html } from "#/components/Html";
import { Prose } from "#/components/Prose";
import { pageHead } from "#/lib/head";
import { htmlOnce, loadDoc } from "#/lib/once";
import noscript from "#/noscript.css?url";

// The pages written in markdown: the specification, the field dictionary and the rest. Each is looked up by its
// address in what the content build wrote. An address the build didn't write is not found.
export const Route = createFileRoute("/$")({
  loader: ({ params }) => loadDoc(`/${(params._splat ?? "").replace(/\/+$/, "")}/`),
  head: ({ loaderData }) => pageHead(loaderData),
  component: Doc,
});

function Doc() {
  const doc = Route.useLoaderData(),
    key = `doc:${doc.path}`;
  return (
    // the specification's 25 sections and their parts are the most of any document, so they can be filtered by title
    <DocLayout path={doc.path} headings={doc.toc ? doc.headings : []} filter={doc.path === "/spec/"}>
      {/* without scripts a block of code's Copy button is not shown: see noscript.css */}
      <noscript>
        <link rel="stylesheet" href={noscript} />
      </noscript>
      {/* The page sets a document's heading, so the link to the document as markdown can stand beside it. The
          specification's status and scope are one line under it. */}
      <header className="doc-head">
        <Html as="h1" html={doc.headingHtml} />
        <a href={doc.twin}>View as Markdown</a>
        {doc.statusHtml ? <Html as="p" className="status" html={doc.statusHtml} /> : null}
      </header>
      {/* the text may have come with the document and not with the data: see lib/once.ts */}
      <Prose data-html={key} html={doc.html ?? htmlOnce(key)} suppressHydrationWarning />
    </DocLayout>
  );
}
