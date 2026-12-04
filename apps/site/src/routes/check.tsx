import { createFileRoute } from "@tanstack/react-router";
import { DomainCheck, FileCheck } from "#/components/Checks";
import { DocLayout } from "#/components/DocLayout";
import { Html } from "#/components/Html";
import { Prose } from "#/components/Prose";
import { pageHead } from "#/lib/head";
import { getCheck } from "#/server/content.functions";

// The integration check: the page's text is site/pages/check.md, and its two forms are components.
export const Route = createFileRoute("/check")({
  loader: () => getCheck(),
  head: ({ loaderData }) => pageHead(loaderData),
  component: Check,
});

function Check() {
  const { parts, headingHtml, twin } = Route.useLoaderData();
  return (
    <DocLayout path="/check/">
      <header className="doc-head">
        <Html as="h1" html={headingHtml} />
        <a href={twin}>View as Markdown</a>
      </header>
      <article>
        {parts.map((part, i) =>
          // each stretch of text sits in the article as if nothing wrapped it, so its spacing is the article's own
          "html" in part ? (
            <Prose key={i} as="div" className="tw:contents" html={part.html} />
          ) : part.form === "domain" ? (
            <DomainCheck key={i} />
          ) : (
            <FileCheck key={i} />
          ),
        )}
      </article>
    </DocLayout>
  );
}
