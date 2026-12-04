import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { Html } from "#/components/Html";
import { SiteLink } from "#/components/SiteLink";
import { MARK } from "#/lib/brand";
import { pageHead } from "#/lib/head";
import type { HomeSection } from "#/model";
import { getHome } from "#/server/content.functions";

export const Route = createFileRoute("/")({
  loader: () => getHome(),
  head: ({ loaderData }) => pageHead(loaderData),
  component: Home,
});

/**
 * How it works: the steps in plain words, and a link to a story that shows them happen. The home page is for a reader
 * who is only curious, so there is nothing to press here and no JSON (site/DESIGN.md, section 8).
 */
function Steps({ section }: { section: Extract<HomeSection, { kind: "story" }> }) {
  return (
    <>
      <ol className="steps">
        {section.stepsHtml.map((step) => (
          <li key={step}>
            <Html as="span" html={step} />
          </li>
        ))}
      </ol>
      {section.more ? (
        <p className="more">
          <SiteLink href={section.more.href}>{section.more.label}</SiteLink>
        </p>
      ) : null}
    </>
  );
}

/** A section of the home page. Its text is site/pages/home.md, which the content build split by the shape of each part. */
function Section({ section }: { section: HomeSection }) {
  switch (section.kind) {
    case "story":
      return <Steps section={section} />;
    case "who":
      return (
        <div className="who">
          {section.groups.map((group) => (
            <div key={group.titleHtml}>
              <Html as="h3" html={group.titleHtml} />
              <ul>
                {group.itemsHtml.map((item) => (
                  <Html key={item} as="li" html={item} />
                ))}
              </ul>
              {group.link ? (
                <p className="more">
                  <SiteLink href={group.link.href}>{group.link.label}</SiteLink>
                </p>
              ) : null}
            </div>
          ))}
        </div>
      );
    case "built":
      return (
        <dl className="built">
          {section.items.map((item) => (
            <div key={item.termHtml}>
              <Html as="dt" html={item.termHtml} />
              <Html as="dd" html={item.textHtml} />
            </div>
          ))}
        </dl>
      );
    case "start":
      return (
        <ul className="start">
          {section.items.map((item) => (
            <li key={item.href}>
              <SiteLink href={item.href}>
                <b>{item.label}</b>
                <Html as="span" html={item.textHtml} />
              </SiteLink>
            </li>
          ))}
        </ul>
      );
  }
}

function Home() {
  const home = Route.useLoaderData();
  const shell = getRouteApi("__root__").useLoaderData();
  return (
    <main id="main" className="home">
      <div className="wrap hero">
        <div>
          {/* how settled the protocol is; its version is beside the name in the header */}
          <p className="status">
            <b>{shell.status}</b>
          </p>
          <Html as="h1" html={home.h1Html} />
          <Html as="p" className="lede" html={home.ledeHtml} />
          <div className="acts">
            {home.actions.map((action, i) => (
              <SiteLink key={action.href} className={i === 0 ? "btn primary" : "btn"} href={action.href}>
                {action.label}
              </SiteLink>
            ))}
          </div>
        </div>
        {/* The mark on its own ground, as the app icon has it (site/BRAND.md): on a wide screen it stands in the room
            beside the heading. It says nothing the header doesn't, so a screen reader passes it by. The drawing's box
            is the mark and its clear space, 16 units on every side. */}
        <div className="hero-card">
          <svg viewBox="-6 -2 76 72" aria-hidden="true" focusable="false">
            <path fillRule="evenodd" d={MARK} />
          </svg>
        </div>
      </div>
      {home.sections.map((section) => (
        <section key={section.id} id={section.id}>
          <div className="wrap">
            <Html as="h2" html={section.titleHtml} />
            <Section section={section} />
          </div>
        </section>
      ))}
    </main>
  );
}
