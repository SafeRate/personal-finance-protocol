/** The /videos/ page: each video with its length, its player when the file was built, and its narration. */
import { SCHEMA_VERSION } from "../../src/core/primitives";
import { videos, clock } from "./scripts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const LEDE = "Each video is a recorded story from the demos, captured from this site and set to a short narration.";

/** `built` says whether a video's files were made (scripts/build-videos.ts) and can be served from /media/. */
export function videosPage(origin: string, built: (slug: string) => boolean) {
  const all = videos(), any = all.some((v) => built(v.slug));
  const body = `<header class="demo-head">
<h1>Videos</h1>
<p class="lede">${LEDE}</p>
<p class="meta">The videos have captions and no sound yet. They are rendered from the same recordings as <a href="/demos/">the demos</a>, at schema ${SCHEMA_VERSION}, so a video is made again when the protocol changes.</p>
${any ? "" : `<p class="notice">The video files are not part of this build. Each narration below is complete, and every story can be stepped through in the demos.</p>`}
</header>
${all.map((v) => `<section class="vsection" aria-labelledby="${v.slug}">
<h2 id="${v.slug}">${esc(v.title)}</h2>
<p class="meta">${clock(v.seconds)}. ${v.beats.length} steps of <a href="/demos/${v.recording.slug}/">${esc(v.recording.title)}</a>.</p>
<p>${esc(v.summary)}</p>
${built(v.slug) ? `<video controls preload="none" width="1920" height="1080" poster="/media/${v.slug}.png">
<source src="/media/${v.slug}.webm" type="video/webm">
<source src="/media/${v.slug}.mp4" type="video/mp4">
<track kind="captions" src="/media/${v.slug}.vtt" srclang="en" label="English" default>
</video>` : ""}
<details${built(v.slug) ? "" : " open"}><summary>Read the narration</summary>
<ol>${v.beats.map((b) => `<li>${esc(b.text)}</li>`).join("")}</ol>
</details>
</section>`).join("\n")}`;
  const markdown = `# Videos\n\n${LEDE}\n\nThe videos have captions and no sound yet. They are rendered from the same recordings as the demos, at schema ${SCHEMA_VERSION}.\n\n${all.map((v) =>
    `## ${v.title}\n\n${clock(v.seconds)}. ${v.summary}\n\nThe story it narrates: ${origin}/demos/${v.recording.slug}.md\n\n${v.beats.map((b, i) => `${i + 1}. ${b.text}`).join("\n")}`).join("\n\n")}\n`;
  return { path: "/videos/", title: "Videos", description: LEDE, body, markdown, slugs: all.map((v) => v.slug) };
}
