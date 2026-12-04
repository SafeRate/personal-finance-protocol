import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Label } from "#/components/Label";
import { SiteLink } from "#/components/SiteLink";
import { Cast } from "#/components/story/Cast";
import { Ledger } from "#/components/story/Ledger";
import {
  type Around,
  ComparisonCard,
  DecisionsCard,
  GridCard,
  MessageCard,
  Turn,
  WirePanel,
} from "#/components/story/Steps";
import { pageHead } from "#/lib/head";
import type { StoryStep } from "#/model";
import noscript from "#/noscript.css?url";
import { getStory } from "#/server/content.functions";

type View = "shopper" | "lender" | "developer";
const VIEWS: [View, string, string][] = [
  ["shopper", "Shopper", "The conversation, and each message in words. The JSON is one click away."],
  ["lender", "Lender", "Only what reaches a company or comes from one."],
  ["developer", "Developer", "Every step, with each message open in full."],
];

// A recorded story. Whose view of it to take is in the address (?view=lender), and so is the step (#step-4), so a
// link lands where its sender was. ?video=1 makes the page a frame of a video: only the current step, and nothing to
// click (scripts/build-videos.ts). ?json=1 shows the message's JSON in that frame.
export const Route = createFileRoute("/demos/$story")({
  validateSearch: (search: Record<string, unknown>): { view?: "lender" | "developer"; video?: 1; json?: 1 } => ({
    ...(search.view === "lender" || search.view === "developer" ? { view: search.view } : {}),
    ...(search.video === 1 ? { video: 1 } : {}),
    ...(search.json === 1 ? { json: 1 } : {}),
  }),
  loader: ({ params }) => getStory({ data: params.story }),
  head: ({ loaderData }) => pageHead(loaderData),
  component: StoryPage,
});

function StoryPage() {
  const story = Route.useLoaderData(),
    search = Route.useSearch(),
    navigate = Route.useNavigate();
  const shell = getRouteApi("__root__").useLoaderData();
  const view: View = search.view ?? "shopper",
    video = search.video === 1;
  const total = story.steps.length;
  // The step the reader is at, and whether every step is shown. The server can't see the step, which is after the "#"
  // of the address, so the page starts at the first step and moves once it is in a browser.
  const [at, setAt] = useState(0),
    [all, setAll] = useState(false),
    [settled, setSettled] = useState(false),
    // on a phone, whether the lines about where the story comes from are open
    [about, setAbout] = useState(false);
  /** Set when the reader moved, so the step they moved to is brought into view. */
  const moved = useRef(false),
    stepper = useRef<HTMLDivElement>(null),
    list = useRef<HTMLOListElement>(null);

  /** Whether a step belongs in the current view. A lender's view keeps what involves a company, and the router's own steps. */
  const inView = (s: StoryStep) =>
    view !== "lender" || s.who.includes("provider") || (s.who.length === 1 && s.who[0] === "router");
  const shown = story.steps.flatMap((s, i) => (inView(s) ? [i] : []));
  // the current step, or the last one before it that this view keeps
  const pos = Math.max(
      0,
      shown.findLastIndex((i) => i <= at),
    ),
    current = shown[pos];

  useEffect(() => {
    const m = /^#step-(\d+)$/.exec(location.hash);
    if (m) setAt(Math.min(total, Math.max(1, Number(m[1]))) - 1);
    setSettled(true);
  }, [total]);

  // the address follows the reader, so it can be copied at any step
  useEffect(() => {
    if (!settled || video) return;
    void navigate({
      search: view === "shopper" ? {} : { view },
      hash: all ? undefined : `step-${current + 1}`,
      replace: true,
      resetScroll: false,
      hashScrollIntoView: false,
    });
  }, [settled, video, view, all, current, navigate]);

  useEffect(() => {
    if (!moved.current || video) return;
    moved.current = false;
    list.current?.children[current]?.scrollIntoView({
      block: "nearest",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  });

  useEffect(() => {
    if (!video) return;
    const classes = search.json === 1 ? ["video", "video-json"] : ["video"];
    document.documentElement.classList.add(...classes);
    return () => document.documentElement.classList.remove(...classes);
  }, [video, search.json]);

  const go = (by: number) => {
    const next = shown[pos + by];
    if (all || next === undefined) return;
    moved.current = true;
    setAt(next);
  };
  /** Go to a step by its number in the story: in this view, to the first step shown from there on. */
  const jump = (index: number) => {
    const next = shown.find((i) => i >= index) ?? shown[shown.length - 1];
    if (all)
      document.getElementById(`step-${next + 1}`)?.scrollIntoView({
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
    else {
      moved.current = true;
      setAt(next);
    }
  };
  // Arrow keys step only when the reader is on the page itself or on the controls, never inside a message they are scrolling.
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.target !== document.body && !(e.target instanceof Node && stepper.current?.contains(e.target))) return;
      if (e.key === "ArrowRight") goRef.current(1);
      if (e.key === "ArrowLeft") goRef.current(-1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const party = (id: string) => story.parties.find((p) => p.id === id) ?? story.parties[0];
  // the first party is the person, and the rest of the shopper's side speaks for them
  const agent = story.parties.find((p) => p.side === "shopper" && p.id !== story.parties[0].id);
  // the part of the story the reader is in, and what "Next" leads to, in words
  const part = story.phases.findLastIndex((p) => p.from - 1 <= current);
  const coming = all || shown[pos + 1] === undefined ? undefined : story.steps[shown[pos + 1]];
  const comingName = coming ? (coming.kind === "say" ? `${party(coming.from).name} speaks` : coming.title) : undefined;
  // the message of the step being read, or the latest one before it, for the wire beside the Developer view
  const wire = (() => {
    for (let p = pos; p >= 0; p--) {
      const step = story.steps[shown[p]];
      if (step?.kind === "message") return { step, place: p };
    }
    return undefined;
  })();
  const around: Around = {
    party,
    spec: story.spec,
    dated: story.days.length > 1,
    notice: shell.notice,
    developer: view === "developer",
  };

  return (
    // in the Developer view, while stepping, a wide screen shows the wire beside the conversation (demo.css)
    <main id="main" className="wrap demo" data-view={view} data-wire={view === "developer" && !all ? "" : undefined}>
      <noscript>
        <link rel="stylesheet" href={noscript} />
      </noscript>
      <p className="video-only video-title">Personal Finance Protocol: {story.title}</p>
      <header className="demo-head">
        <p className="eyebrow">
          <SiteLink href="/demos/">Demos</SiteLink>
        </p>
        <h1>{story.title}</h1>
        <p className="lede">{story.summary}</p>
        <p className="notice">{shell.notice}</p>
        {/* Where the story comes from and the records it shows. On a phone these are shut behind a button, so the
            story itself starts on the first screen. Without scripts they are open (noscript.css). */}
        <div className={about ? "about open" : "about"}>
          <button
            type="button"
            className="btn about-toggle script-only"
            aria-expanded={about}
            aria-controls="about-story"
            onClick={() => setAbout(!about)}
          >
            {about ? "Hide the details" : "About this story"}
          </button>
          <div id="about-story" className="about-body">
            <p className="meta">
              Every message below was produced by the reference code. Its clock{" "}
              {story.days.length > 1
                ? `runs from ${story.days[0]} to ${story.days.at(-1)}`
                : `is fixed at ${story.days[0]}`}
              . Schema {story.schemaVersion}.
            </p>
            <p className="meta records">
              Records shown:{" "}
              {story.records.map((record, i) => (
                <span key={record.name}>
                  {i ? ", " : ""}
                  <SiteLink href={`/schemas/${record.name}/`}>
                    {record.name[0].toUpperCase() + record.name.slice(1).replace(/-/g, " ")}
                  </SiteLink>{" "}
                  <Label stability={record.stability} />
                </span>
              ))}
            </p>
          </div>
        </div>
      </header>
      <div className="demo-body">
        <section className="dstory" aria-labelledby="story-h">
          <h2 id="story-h">The story</h2>
          {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would bring a border and a legend the design does not have */}
          <div className="viewas" role="group" aria-label="View as">
            <span>View as</span>
            {VIEWS.map(([name, label]) => (
              <button
                key={name}
                type="button"
                className="btn"
                aria-pressed={view === name}
                onClick={() =>
                  void navigate({
                    search: name === "shopper" ? {} : { view: name },
                    hash: true,
                    replace: true,
                    resetScroll: false,
                    hashScrollIntoView: false,
                  })
                }
              >
                {label}
              </button>
            ))}
            <span className="viewas-note meta" aria-live="polite">
              {VIEWS.find(([name]) => name === view)?.[2]}
            </span>
          </div>
          {/* The story's parts, each a link to its first step. The one the reader is in is marked. Without scripts
              every step is on the page, and a link goes straight to it. */}
          <nav className="phases" aria-label="Parts of the story">
            <ol>
              {story.phases.map((phase, i) => (
                <li key={phase.title}>
                  <a
                    href={`#step-${phase.from}`}
                    aria-current={!all && i === part ? "step" : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      jump(phase.from - 1);
                    }}
                  >
                    {phase.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <div className="stepper" ref={stepper}>
            <button type="button" className="btn" data-go="prev" disabled={all || pos === 0} onClick={() => go(-1)}>
              Previous
            </button>
            <span className="count" aria-live="polite">
              {all ? `All ${shown.length} steps` : `Step ${pos + 1} of ${shown.length}`}
            </span>
            <button
              type="button"
              className="btn primary"
              data-go="next"
              disabled={all || pos === shown.length - 1}
              onClick={() => go(1)}
            >
              Next
            </button>
            <button
              type="button"
              className="btn"
              data-go="all"
              onClick={() => {
                // coming back to stepping, the step the reader was at is brought into view
                moved.current = all;
                setAll(!all);
              }}
            >
              {all ? "Step through" : "All steps"}
            </button>
          </div>
          <ol className="dsteps" ref={list}>
            {story.steps.map((step, i) => {
              const place = shown.indexOf(i),
                now = !all && place === pos;
              const kind =
                step.kind === "say"
                  ? `turn ${party(step.from).side === "shopper" && step.from !== agent?.id ? "person" : "agent"}`
                  : step.kind;
              return (
                <li
                  key={i}
                  id={`step-${i + 1}`}
                  className={`dstep ${kind}${now ? " now" : ""}`}
                  hidden={place < 0 || (video ? place !== pos : !all && place > pos)}
                >
                  {step.kind === "say" ? (
                    <Turn step={step} party={party} />
                  ) : step.kind === "grid" ? (
                    <GridCard step={step} notice={shell.notice} />
                  ) : step.kind === "decisions" ? (
                    <DecisionsCard step={step} spec={story.spec} />
                  ) : step.kind === "comparison" ? (
                    <ComparisonCard step={step} around={around} />
                  ) : (
                    <MessageCard step={step} around={around} />
                  )}
                </li>
              );
            })}
          </ol>
          {/* under the step just read, the way on, named by where it leads */}
          {comingName ? (
            <p className="next-step script-only">
              <button type="button" className="btn primary" onClick={() => go(1)}>
                Next: {comingName}
              </button>
            </p>
          ) : null}
        </section>
        <Ledger
          story={story}
          at={all ? total - 1 : current}
          fresh={!all}
          when={all ? "After the last step" : `At step ${pos + 1} of ${shown.length}`}
          className="ledger stepped"
        />
        {view === "developer" && !all ? <WirePanel wire={wire} pos={pos} count={shown.length} party={party} /> : null}
        {/* without scripts nothing steps, so the ledger is the one after the last step */}
        <noscript>
          <Ledger story={story} at={total - 1} fresh={false} when="After the last step" id="ledger-last" />
        </noscript>
      </div>
      <Cast story={story} />
      <p className="video-only video-foot">
        {shell.notice} Schema {story.schemaVersion}.
      </p>
    </main>
  );
}
