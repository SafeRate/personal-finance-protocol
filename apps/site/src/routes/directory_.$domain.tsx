import { createFileRoute, notFound } from "@tanstack/react-router";
import { DocLayout } from "#/components/DocLayout";
import { Listing } from "#/components/Listing";
import { SiteLink } from "#/components/SiteLink";
import { pageHead } from "#/lib/head";
import { DOMAIN } from "#/lib/registry";

// One domain's listing, the permanent address a "Runs on PFP" badge links to. The registry is read in the reader's
// browser, so the server doesn't know whether the domain is listed: search engines are asked not to index the page,
// or anyone could have a page here for a domain that isn't.
export const Route = createFileRoute("/directory_/$domain")({
  loader: ({ params }) => {
    if (!DOMAIN.test(params.domain)) throw notFound();
    return { domain: params.domain };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return {};
    const { meta, links } = pageHead({
      path: `/directory/${loaderData.domain}/`,
      title: `${loaderData.domain} in the directory`,
      description: `What the registry has checked about ${loaderData.domain} on the Personal Finance Protocol.`,
    });
    return { meta: [...(meta ?? []), { name: "robots", content: "noindex, follow" }], links };
  },
  component: ListingPage,
});

function ListingPage() {
  const { domain } = Route.useLoaderData();
  return (
    <DocLayout path={`/directory/${domain}/`} headings={[]}>
      <header className="doc-head">
        <h1>{domain}</h1>
        <SiteLink href="/directory/">The whole directory</SiteLink>
      </header>
      <p>
        What the registry at <code>api.personalfinanceprotocol.org</code> has checked about this domain, read live. A
        listing says who a publisher is and that it speaks the protocol. It isn't a rating or a recommendation.
      </p>
      <noscript>
        <p>This page needs scripts to read the registry. The same data is at the API: GET /v1/registry/publishers.</p>
      </noscript>
      <Listing domain={domain} />
    </DocLayout>
  );
}
