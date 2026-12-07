import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Says } from "#/components/Says";
import { SiteLink } from "#/components/SiteLink";
import { pageHead } from "#/lib/head";
import { getVideos } from "#/server/content.functions";

// The videos: each a recorded story from the demos, set to a narration. What the page says of a built video, its
// length and whether it has a voice, is read from the video's own files by the content build (scripts/videos/files.ts).
export const Route = createFileRoute("/videos")({
  loader: () => getVideos(),
  head: ({ loaderData }) => pageHead(loaderData),
  component: Videos,
});

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

/**
 * A time in a video. Once the page runs in a browser it is a button that plays the video from there. Until then, and
 * where no script runs, it is the time as text, since a button would do nothing. Both look the same, so nothing moves.
 */
function Time({ slug, start, live }: { slug: string; start?: number; live: boolean }) {
  if (start === undefined) return null;
  if (!live) return <span className="vtime">{clock(start)}</span>;
  const play = () => {
    const player = document.getElementById(`player-${slug}`) as HTMLVideoElement | null;
    if (!player) return;
    player.currentTime = start;
    player.scrollIntoView({ block: "nearest" });
    void player.play().catch(() => {});
  };
  return (
    <button type="button" className="vtime" onClick={play} aria-label={`Play from ${clock(start)}`}>
      {clock(start)}
    </button>
  );
}

function Videos() {
  const page = Route.useLoaderData();
  // whether the page is running in a browser, where a time can play the video
  const [live, setLive] = useState(false);
  useEffect(() => setLive(true), []);
  return (
    <main id="main" className="wrap demo">
      <header className="demo-head">
        <p className="eyebrow">
          <SiteLink href="/demos/">Demos</SiteLink>
        </p>
        <h1>Videos</h1>
        <p className="lede">{page.description}</p>
        <p className="meta">
          Each video has captions{page.voiced ? ", and a synthetic voice reads the narration" : ""}. It is made from the
          same recordings as <SiteLink href="/demos/">the demos</SiteLink>, and its last frame names the schema it was
          made from.
        </p>
        {page.any ? null : (
          <p className="notice">
            The video files are not part of this build. Each narration below is complete, and every story can be stepped
            through in the demos.
          </p>
        )}
      </header>
      {/* the videos first, each with its length and what it shows, so a reader can choose before scrolling */}
      <nav className="vindex" aria-label="The videos">
        <ul>
          {page.videos.map((video) => (
            <li key={video.slug}>
              <a href={`#${video.slug}`}>{video.title}</a>
              <span className="vlen">{video.estimated ? `about ${video.length}` : video.length}</span>
              <span className="vwhat">{video.summary}</span>
            </li>
          ))}
        </ul>
      </nav>
      {page.videos.map((video) => (
        <section key={video.slug} className="vsection" aria-labelledby={video.slug}>
          <h2 id={video.slug}>{video.title}</h2>
          <p className="meta">
            {video.estimated ? `About ${video.length}, by the script` : video.length}
            {video.voice ? ", with a synthetic voice" : ""}. {video.lines} lines of narration over{" "}
            <SiteLink href={`/demos/${video.story.slug}/`}>{video.story.title}</SiteLink>.
          </p>
          <p>{video.summary}</p>
          {video.media ? (
            <video
              id={`player-${video.slug}`}
              controls
              preload="none"
              width={1920}
              height={1080}
              poster={video.media.poster}
            >
              <source src={video.media.webm} type="video/webm" />
              <source src={video.media.mp4} type="video/mp4" />
              <track kind="captions" src={video.media.vtt} srcLang="en" label="English" default />
            </video>
          ) : null}
          {/* The narration in the story's parts, each line at the time it is said. It is one press away where the
              video plays, and open where there is no video to play. */}
          <details className="vnarration" open={!video.built || undefined}>
            <summary>
              <Says
                shut={`Read the narration, in ${video.chapters.length} ${video.chapters.length === 1 ? "part" : "parts"}`}
                open="Hide the narration"
              />
            </summary>
            <div className="vchapters">
              {video.chapters.map((chapter) => (
                <div key={chapter.title} className="vchapter">
                  <h3>
                    <Time slug={video.slug} start={chapter.start} live={live} /> {chapter.title}
                  </h3>
                  <ul>
                    {chapter.lines.map((line) => (
                      <li key={line.text}>
                        <Time slug={video.slug} start={line.start} live={live} />
                        <span>{line.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </details>
          <p className="vlinks">
            The story: <SiteLink href={`/demos/${video.story.slug}/`}>{video.story.title}</SiteLink>. The records it
            shows:{" "}
            {video.records.map((r, i) => (
              <span key={r.name}>
                {i ? ", " : ""}
                <SiteLink href={`/schemas/${r.name}/`}>{r.title}</SiteLink>
              </span>
            ))}
            .
          </p>
        </section>
      ))}
    </main>
  );
}
