import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { SiteLink } from "#/components/SiteLink";
import { pageHead } from "#/lib/head";
import { list } from "#/lib/words";
import { getDemos } from "#/server/content.functions";

export const Route = createFileRoute("/demos/")({
  loader: () => getDemos(),
  head: ({ loaderData }) => pageHead(loaderData),
  component: Demos,
});

/** One thing to open: what it is called and what it is on the left, and a few short facts about it on the right. */
const Row = ({
  href,
  title,
  about,
  more,
  tag,
  facts,
}: {
  href: string;
  title: string;
  about: string;
  more?: string;
  tag?: string;
  facts: string[];
}) => (
  <li>
    <SiteLink href={href}>
      {tag ? <span className="eyebrow">{tag}</span> : null}
      <b>{title}</b>
      <span>{about}</span>
      {more ? <span className="meta">{more}</span> : null}
    </SiteLink>
    <p className="meta demo-len">
      {facts.map((fact) => (
        <span key={fact}>{fact}</span>
      ))}
    </p>
  </li>
);

/**
 * The stories, in rows, under a heading for what each group teaches. The first row of the first group is the story
 * to start with: the others build on what it shows. Then what to watch, and what a reader can try for themselves.
 */
function Demos() {
  const demos = Route.useLoaderData();
  const shell = getRouteApi("__root__").useLoaderData();
  const stories = new Map(demos.stories.map((s) => [s.slug, s]));
  return (
    <main id="main" className="wrap demo">
      <header className="demo-head">
        <h1>Demos</h1>
        <p className="lede">{demos.description}</p>
        <p className="notice">{shell.notice}</p>
      </header>
      {demos.groups.map((group, g) => (
        <section key={group.title} aria-labelledby={`group-${g + 1}`}>
          <h2 className="demo-list-h" id={`group-${g + 1}`}>
            {group.title}
          </h2>
          <p className="meta">{group.about}</p>
          <ul className="demo-rows">
            {group.stories.map((slug, i) => {
              const story = stories.get(slug);
              return story ? (
                <Row
                  key={slug}
                  href={`/demos/${slug}/`}
                  title={story.title}
                  about={story.summary}
                  more={`Shows ${list(story.records)}.`}
                  tag={g === 0 && i === 0 ? "Start here" : undefined}
                  facts={[
                    `${story.steps} steps`,
                    `${story.parties} parties`,
                    ...(story.whatIfs ? [`${story.whatIfs} what-ifs`] : []),
                  ]}
                />
              ) : null;
            })}
          </ul>
        </section>
      ))}
      <section aria-labelledby="watch">
        <h2 className="demo-list-h" id="watch">
          Watch
        </h2>
        <ul className="demo-rows">
          <Row
            href="/videos/"
            title="Videos"
            about="Stories from this page, each set to a short narration."
            facts={[demos.voicedVideos ? "Captions and a synthetic voice" : "Captions"]}
          />
        </ul>
      </section>
      <section aria-labelledby="try">
        <h2 className="demo-list-h" id="try">
          Try it yourself
        </h2>
        <ul className="demo-rows">
          <Row
            href="/demos/explorer/"
            title="Eligibility explorer"
            about={demos.explorer}
            facts={["Runs in your browser"]}
          />
          <Row
            href="/demos/validator/"
            title="Record validator"
            about={demos.validator}
            facts={["Runs in your browser"]}
          />
        </ul>
      </section>
    </main>
  );
}
