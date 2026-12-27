import { createRootRoute, HeadContent, Outlet, Scripts, useMatches, useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { Footer } from "#/components/Footer";
import { Header } from "#/components/Header";
import { SiteLink } from "#/components/SiteLink";
import { NAME } from "#/lib/site";
import type { Meta } from "#/model";
import { getShell } from "#/server/content.functions";
import styles from "#/styles.css?url";

export const Route = createRootRoute({
  loader: () => getShell(),
  // the name, the navigation and the schema version don't change while a page is open
  staleTime: Number.POSITIVE_INFINITY,
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: NAME },
      // the color of the browser's own bars: paper, and night in the dark theme (site/BRAND.md)
      { name: "theme-color", content: "#F6F3EA", media: "(prefers-color-scheme: light)", "data-for": "light" },
      { name: "theme-color", content: "#111A15", media: "(prefers-color-scheme: dark)", "data-for": "dark" },
    ],
    links: [
      { rel: "icon", href: "/favicon.ico", sizes: "32x32" },
      { rel: "icon", href: "/icon.svg", type: "image/svg+xml" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      { rel: "preload", href: "/fonts/inter-400.woff2", as: "font", type: "font/woff2", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: styles },
    ],
  }),
  shellComponent: Document,
  component: Layout,
  notFoundComponent: NotFound,
});

/**
 * Sets a chosen theme before the page paints, which the server can't foresee. It is written into the page, where a
 * file would be one more request for the page to wait on. The security policy lets it run by its nonce (src/start.ts).
 */
/**
 * What the site is, for search engines and AI assistants (schema.org JSON-LD): the website, the open-source package and
 * its repository, the public API, and the founding member (GOVERNANCE.md). A data block, not a script: browsers don't run
 * it, and it carries the nonce anyway so the security policy never has to make an exception.
 */
const JSON_LD = JSON.stringify({
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": "https://personalfinanceprotocol.org/#site",
      name: NAME,
      url: "https://personalfinanceprotocol.org/",
      license: "https://creativecommons.org/licenses/by/4.0/",
    },
    {
      "@type": "SoftwareSourceCode",
      "@id": "https://personalfinanceprotocol.org/#code",
      name: NAME,
      url: "https://personalfinanceprotocol.org/",
      codeRepository: "https://github.com/SafeRate/personal-finance-protocol",
      programmingLanguage: "TypeScript",
      license: "https://www.apache.org/licenses/LICENSE-2.0",
      sameAs: [
        "https://www.npmjs.com/package/personal-finance-protocol",
        "https://github.com/SafeRate/personal-finance-protocol",
      ],
      sponsor: { "@id": "https://saferate.com/#org" },
    },
    {
      "@type": "WebAPI",
      "@id": "https://personalfinanceprotocol.org/#api",
      name: `${NAME} public API and MCP connector`,
      url: "https://api.personalfinanceprotocol.org/mcp",
      documentation: "https://api.personalfinanceprotocol.org/openapi.json",
    },
    {
      "@type": "Organization",
      "@id": "https://saferate.com/#org",
      name: "Safe Rate Inc.",
      url: "https://saferate.com",
      description: "Founding member and reference implementer of the Personal Finance Protocol.",
    },
  ],
}).replace(/</g, "\\u003c");

const THEME = `(function(){try{var t=localStorage.getItem("pfp-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}})()`;

function Document({ children }: { children: ReactNode }) {
  const nonce = useRouter().options.ssr?.nonce;
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: THEME }} />
        <script
          type="application/ld+json"
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: JSON_LD }}
        />
        <HeadContent />
      </head>
      <body id="top">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function Layout() {
  const shell = Route.useLoaderData();
  // every page's data carries the address of its markdown twin
  const twin = useMatches({ select: (matches) => (matches.at(-1)?.loaderData as Partial<Meta> | undefined)?.twin });
  // The site's WebMCP tools (scripts/browser/webmcp-site.ts): on a browser that offers tools to an agent in the page,
  // the registry's read-only ones. Anywhere else the module does nothing, so it is fetched after the page is up.
  useEffect(() => {
    void import("../../../../scripts/browser/webmcp-site");
  }, []);
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Header shell={shell} />
      <Outlet />
      <Footer shell={shell} twin={twin} />
    </>
  );
}

/** The places a reader who followed a broken link most likely wanted, each with what it is. */
const PLACES: [href: string, name: string, what: string][] = [
  ["/", "Home", "What the protocol is and who it is for"],
  ["/spec/", "Specification", "How quotes, applications and consent work"],
  ["/schemas/", "Schemas", "Every record, and how settled each one is"],
  ["/fields/", "Field dictionary", "Every field a rule can test"],
  ["/demos/", "Demos", "Stories played against the reference code"],
  ["/changelog/", "Changelog", "Every release, newest first"],
];

/**
 * An address the site has no page for. It says why that may be, lists the places a reader most likely wanted, and
 * offers a way to report the link. The server answers it with 404.
 */
function NotFound() {
  const shell = Route.useLoaderData();
  return (
    <main id="main" className="wrap page">
      {/* React puts this in the page's head, so the tab says what happened */}
      <title>{`Not found · ${NAME}`}</title>
      <article className="lost">
        <h1>Not found</h1>
        <p className="lede">
          There is no page at this address. Schema and capability addresses carry a version, so a link from an earlier
          release can point at one this site no longer has: the <SiteLink href="/changelog/">changelog</SiteLink> says
          what changed.
        </p>
        <h2>You might be looking for</h2>
        <ul className="lost-places">
          {PLACES.map(([href, name, what]) => (
            <li key={href}>
              <SiteLink href={href}>{name}</SiteLink>
              <span>{what}</span>
            </li>
          ))}
        </ul>
        <p className="meta">
          Expected a page here?{" "}
          <a href={`${shell?.repo ?? ""}/issues`} rel="noopener">
            Report a broken link
          </a>{" "}
          on GitHub.
        </p>
      </article>
    </main>
  );
}
