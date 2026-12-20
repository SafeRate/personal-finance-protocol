import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { DocLayout } from "#/components/DocLayout";
import { Prose } from "#/components/Prose";
import { SiteLink } from "#/components/SiteLink";
import { pageHead } from "#/lib/head";
import { htmlOnce, loadChangelog } from "#/lib/once";
import type { Heading } from "#/model";

/** The fragment, decoded; a malformed one (%E0%A4%A) is no fragment rather than an error (0.90.2). */
const safeHash = () => {
  try {
    return decodeURIComponent(location.hash.slice(1));
  } catch {
    return "";
  }
};

type Kind = "minor" | "patch";
const KINDS: Record<string, string> = { minor: "Minor", patch: "Patch", major: "Major", unreleased: "Not released" };
/** The minor version a release belongs to: "0.67" for 0.67.1. */
const line = (version: string) => version.split(".").slice(0, 2).join(".");

// The changelog, release by release, newest first. Each is a line that opens, and the newest one that is out arrives
// open. ?show=minor or ?show=patch keeps one kind. A release can be linked by its number, as in /changelog/#v0.68.0,
// and by the id of its heading. The minor versions are the page's index, in "On this page".
export const Route = createFileRoute("/changelog")({
  validateSearch: (search: Record<string, unknown>): { show?: Kind } =>
    search.show === "minor" || search.show === "patch" ? { show: search.show } : {},
  loader: () => loadChangelog(),
  head: ({ loaderData }) => {
    const head = pageHead(loaderData);
    return {
      ...head,
      links: [
        ...(head.links ?? []),
        { rel: "alternate", type: "application/atom+xml", href: "/changelog.xml", title: "Changelog" },
      ],
    };
  },
  component: ChangelogPage,
});

function ChangelogPage() {
  const log = Route.useLoaderData(),
    { show } = Route.useSearch();
  const count = (kind: Kind) => log.releases.filter((r) => r.kind === kind).length;
  const releases = log.releases.filter((r) => !show || r.kind === show);
  // the newest release that is out is the one to read: it arrives open, and every other is a line
  const newest = releases.find((r) => r.version)?.id;

  // The index: each minor version among the releases shown, newest first. One with several releases lists them under
  // it, and its own address is a place in the list, on the first of them. One with a single release is that release.
  const lines = new Map<string, { id: string; version: string }[]>();
  for (const release of releases)
    if (release.version)
      lines.set(line(release.version), [
        ...(lines.get(line(release.version)) ?? []),
        { id: release.id, version: release.version },
      ]);
  const first = new Map<string, string>();
  const index: Heading[] = [...lines].map(([minor, of]) => {
    if (of.length === 1) return { id: `v${of[0].version}`, text: minor };
    first.set(of[0].id, `line-${minor}`);
    return { id: `line-${minor}`, text: minor, children: of.map((r) => ({ id: `v${r.version}`, text: r.version })) };
  });

  // A link to a folded release opens it. A minor version's address is a place in the list, and opens nothing.
  useEffect(() => {
    const reveal = () => {
      const target = document.getElementById(safeHash() || " ");
      if (target?.classList.contains("release-line")) return;
      const folded = target?.closest(".release")?.querySelector("details");
      if (!folded || folded.open) return;
      folded.open = true;
      target?.scrollIntoView();
    };
    reveal();
    addEventListener("hashchange", reveal);
    return () => removeEventListener("hashchange", reveal);
  }, []);

  return (
    <DocLayout path="/changelog/" headings={index} readUnder={12}>
      <header className="doc-head">
        <h1>Changelog</h1>
        <a href={log.twin}>View as Markdown</a>
      </header>
      <article className="changelog">
        <p className="lede">{log.description}</p>
        <p className="filters">
          {/* three views of this page: which one is on is in the address */}
          <SiteLink href="/changelog/" aria-current={show ? undefined : "true"}>
            All {log.releases.length}
          </SiteLink>
          <SiteLink href="/changelog/?show=minor" aria-current={show === "minor" ? "true" : undefined}>
            Minor {count("minor")}
          </SiteLink>
          <SiteLink href="/changelog/?show=patch" aria-current={show === "patch" ? "true" : undefined}>
            Patch {count("patch")}
          </SiteLink>
          <a href="/changelog.xml">Feed</a>
        </p>
        {/* a filter starts the list again, so the release that arrives open is the newest of those shown */}
        <ol className="releases" key={show ?? "all"}>
          {releases.map((release) => {
            const key = `release:${release.id}`;
            return (
              // a release is reachable by its number, whatever its title becomes
              <li key={release.id} id={release.version ? `v${release.version}` : undefined} className="release">
                {/* the first release of a minor version carries that version's address */}
                {first.has(release.id) ? <span id={first.get(release.id)} className="release-line" /> : null}
                <details open={release.id === newest || undefined}>
                  <summary>
                    <b>{release.version ?? "Next"}</b>
                    <h2 id={release.id}>{release.title}</h2>
                    <span className="release-when">
                      {release.date ? (
                        <time dateTime={release.date}>{release.date}</time>
                      ) : release.version ? (
                        <span>No date recorded</span>
                      ) : null}
                      <span>{KINDS[release.kind]}</span>
                    </span>
                  </summary>
                  <Prose
                    as="div"
                    className="release-what"
                    data-html={key}
                    html={release.html ?? htmlOnce(key)}
                    suppressHydrationWarning
                  />
                </details>
              </li>
            );
          })}
        </ol>
      </article>
    </DocLayout>
  );
}
