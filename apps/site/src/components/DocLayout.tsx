import { getRouteApi } from "@tanstack/react-router";
import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { Heading, Shell } from "#/model";
import { SiteLink } from "./SiteLink";

/** Every document, in its groups. The one being read is marked. */
function DocList({ docs, path }: { docs: Shell["docs"]; path: string }) {
  return docs.map((group) => (
    <div key={group.group}>
      <p className="toc-title">{group.group}</p>
      <ol>
        {group.pages.map((page) => (
          <li key={page.path}>
            <SiteLink
              href={page.path}
              aria-current={
                path === page.path || (page.path !== "/spec/" && path.startsWith(page.path)) ? "page" : undefined
              }
            >
              {page.title}
            </SiteLink>
          </li>
        ))}
      </ol>
    </div>
  ));
}

/** Where the reader is: the section being read, and the part of it, when it has parts. */
type Reading = { section?: string; part?: string };

/**
 * The section being read: the last heading to have passed a line a little under the top of the screen. At the foot of
 * the page it is the last one, which may be too short ever to reach that line. Nothing is marked until a browser runs
 * this, so the page the server sends has the plain list.
 */
function useReading(headings: Heading[], under?: number): Reading {
  const [at, setAt] = useState<Reading>({});
  useEffect(() => {
    const marks = headings
      .flatMap((h) => [{ id: h.id, section: h.id }, ...(h.children ?? []).map((c) => ({ id: c.id, section: h.id }))])
      .flatMap((m) => {
        const el = document.getElementById(m.id);
        return el ? [{ ...m, el }] : [];
      });
    if (!marks.length) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      // Under the header, the bar that stays below it on a narrow screen, and a heading's own margin. A page of short
      // rows gives its own distance, measured from under the bar when the bar is there.
      const header = document.querySelector("header.top")?.getBoundingClientRect().bottom ?? 0,
        bar = document.querySelector(".sections .toc-narrow"),
        pinned = bar?.checkVisibility() ? (bar.closest(".sections")?.getBoundingClientRect().height ?? 0) : 0;
      const line = under === undefined ? header + 80 : header + pinned + under,
        foot = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
      let found = foot ? marks[marks.length - 1] : undefined;
      if (!foot)
        for (const mark of marks) {
          if (mark.el.getBoundingClientRect().top > line) break;
          found = mark;
        }
      const next: Reading = found
        ? { section: found.section, part: found.id === found.section ? undefined : found.id }
        : {};
      setAt((was) => (was.section === next.section && was.part === next.part ? was : next));
    };
    const later = () => {
      frame ||= requestAnimationFrame(read);
    };
    read();
    addEventListener("scroll", later, { passive: true });
    addEventListener("resize", later);
    return () => {
      removeEventListener("scroll", later);
      removeEventListener("resize", later);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [headings, under]);
  return at;
}

/**
 * A page's sections, as "On this page". The one being read is marked, and its parts are listed under it. The parts of
 * every other section are in the page too, hidden, so with scripts off the list is the sections alone.
 *
 * With `filter`, a field over the list narrows it to the sections and parts whose titles say what is typed; a part
 * that does is shown under its section, wherever the reader is. It needs a script, so without one it is not shown.
 */
function Sections({ headings, at, filter }: { headings: Heading[]; at: Reading; filter?: boolean }) {
  const list = useRef<HTMLOListElement>(null);
  const [typed, setTyped] = useState("");
  const q = typed.trim().toLowerCase(),
    says = (text: string) => text.toLowerCase().includes(q);
  const shown = q
    ? headings
        .map((h) => ({ ...h, children: h.children?.filter((c) => says(c.text)) }))
        .filter((h) => says(h.text) || h.children?.length)
    : headings;
  // the list may be longer than the screen: what is being read is kept in sight inside it
  useEffect(() => {
    const box = list.current,
      now = box?.querySelector('[aria-current="location"]');
    if (!box || !now || box.scrollHeight <= box.clientHeight) return;
    const b = box.getBoundingClientRect(),
      n = now.getBoundingClientRect();
    if (n.top < b.top + 8) box.scrollTop -= b.top + 8 - n.top;
    else if (n.bottom > b.bottom - 8) box.scrollTop += n.bottom - (b.bottom - 8);
  });
  return (
    <>
      {filter ? (
        <p className="sections-filter script-only">
          <input
            type="search"
            aria-label="Filter the sections"
            placeholder="Filter the sections"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        </p>
      ) : null}
      {q && !shown.length ? <p className="sections-none">No section is called “{typed.trim()}”.</p> : null}
      <ol ref={list} className="sections-list">
        {shown.map((h) => (
          <li
            key={h.id}
            className={
              [at.section === h.id ? "reading" : "", q && h.children?.length ? "found" : ""]
                .filter(Boolean)
                .join(" ") || undefined
            }
          >
            <a href={`#${h.id}`} aria-current={at.section === h.id && !at.part ? "location" : undefined}>
              {h.text}
            </a>
            {h.children?.length ? (
              <ol>
                {h.children.map((part) => (
                  <li key={part.id}>
                    <a href={`#${part.id}`} aria-current={at.part === part.id ? "location" : undefined}>
                      {part.text}
                    </a>
                  </li>
                ))}
              </ol>
            ) : null}
          </li>
        ))}
      </ol>
    </>
  );
}

/**
 * A page that reads as a document. On a wide screen every document is listed on the left, the page is in the middle
 * and its sections are on the right, where the one being read is marked. Below that width each list is a closed
 * disclosure above the page, so the page starts with its heading, and the sections' disclosure stays at the top of the
 * screen as the page is read, naming the section the reader is in. Under the page are the documents before and after.
 */
export function DocLayout({
  path,
  headings = [],
  readUnder,
  filter,
  children,
}: {
  path: string;
  headings?: Heading[];
  /** A field over "On this page" that narrows it by title, for a page with many sections, such as the specification. */
  filter?: boolean;
  /** For a page whose sections are short rows: how far under the top of the reading area a row counts as being read. */
  readUnder?: number;
  children: ReactNode;
}) {
  const { docs } = getRouteApi("__root__").useLoaderData();
  const sections = headings.length > 2;
  const at = useReading(headings, readUnder);
  const order = docs.flatMap((g) => g.pages),
    here = order.findIndex((p) => p.path === path);
  const before = here > 0 ? order[here - 1] : undefined,
    after = here >= 0 ? order[here + 1] : undefined;
  const section = headings.find((h) => h.id === at.section);
  // a link in the open list takes the reader to its section, so the list is shut behind them
  const shut = (e: MouseEvent<HTMLDetailsElement>) => {
    if (e.target instanceof Element && e.target.closest("a")) e.currentTarget.open = false;
  };
  return (
    <main id="main" className={sections ? "wrap page docs with-sections" : "wrap page docs"}>
      <aside className="toc docnav">
        <nav className="toc-wide" aria-label="Documents">
          <DocList docs={docs} path={path} />
        </nav>
        <details className="toc-narrow">
          <summary>Documents</summary>
          <DocList docs={docs} path={path} />
        </details>
      </aside>
      {sections ? (
        <aside className="toc sections">
          <nav className="toc-wide" aria-label="On this page">
            <p className="toc-title">On this page</p>
            <Sections headings={headings} at={at} filter={filter} />
            <p className="to-top">
              <a href="#top">Back to top</a>
            </p>
          </nav>
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: the click heard here is a link's, to shut the list behind it, and a link followed from the keyboard sends one too */}
          <details className="toc-narrow" onClick={shut}>
            <summary>On this page{section ? <span className="now">: {section.text}</span> : null}</summary>
            <div className="sheet">
              <Sections headings={headings} at={at} filter={filter} />
              <p className="to-top">
                <a href="#top">Back to top</a>
              </p>
            </div>
          </details>
        </aside>
      ) : null}
      <div className="doc">
        {children}
        {before || after ? (
          <nav className="pager" aria-label="Documents before and after this one">
            {before ? (
              <SiteLink href={before.path} rel="prev">
                <span>Before</span>
                {before.title}
              </SiteLink>
            ) : (
              <span />
            )}
            {after ? (
              <SiteLink href={after.path} rel="next">
                <span>Next</span>
                {after.title}
              </SiteLink>
            ) : null}
          </nav>
        ) : null}
      </div>
    </main>
  );
}
