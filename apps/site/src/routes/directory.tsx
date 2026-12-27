import { createFileRoute } from "@tanstack/react-router";
import { DirectoryLive } from "#/components/Directory";
import { DocLayout } from "#/components/DocLayout";
import { Html } from "#/components/Html";
import { Prose } from "#/components/Prose";
import { pageHead } from "#/lib/head";
import { htmlOnce, loadDoc } from "#/lib/once";

// The directory: its text is site/pages/directory.md, and its live parts read the registry in the reader's browser.
export const Route = createFileRoute("/directory")({
  loader: () => loadDoc("/directory/"),
  head: ({ loaderData }) => pageHead(loaderData),
  component: Directory,
});

function Directory() {
  const doc = Route.useLoaderData(),
    key = `doc:${doc.path}`;
  return (
    <DocLayout path={doc.path} headings={[]}>
      <header className="doc-head">
        <Html as="h1" html={doc.headingHtml} />
        <a href={doc.twin}>View as Markdown</a>
      </header>
      <Prose data-html={key} html={doc.html ?? htmlOnce(key)} suppressHydrationWarning />
      <noscript>
        <p>
          The live directory needs scripts. The same data is at the API: GET /v1/registry/lenders and
          /v1/registry/directory/stats.
        </p>
      </noscript>
      <DirectoryLive />
    </DocLayout>
  );
}
