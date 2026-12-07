/**
 * The /videos/ page: each video with its length, its player when the file was built, and its narration. What it says
 * of a built video comes from the video's own files (files.ts): how long it runs, whether it has a voice, and when each
 * line starts. A video that wasn't built has the script's estimate of its length, and says so.
 */
import { videos, clock, type Video } from "./scripts";
import { lineStarts, videoFacts, type VideoFacts } from "./files";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const LEDE = "Each video is a recorded story from the demos, captured from this site and set to a short narration.";
/** What the page says of the videos as a set. Which schema a video was made from is on its last frame. */
const ABOUT = (voiced: boolean) => `Each video has captions${voiced ? ", and a synthetic voice reads the narration" : ""}. It is made from the same recordings as the demos, and its last frame names the schema it was made from.`;

/** A part of a story, and where the narration's lines fall in it. */
export type Chapter = { title: string; start?: number; lines: { text: string; start?: number }[] };
/** One video as the page shows it. `estimated` means the video wasn't built, so its length is the script's estimate. */
export type VideoEntry = { video: Video; built: boolean; seconds: number; estimated: boolean; voice: boolean; chapters: Chapter[] };

/**
 * Every video as the page shows it. `phases` gives a story's named parts, each with the step it starts at; without
 * them a narration is one chapter. A line's time is its caption's in the built video, and is left out where there is
 * no built video, or no caption with the same words.
 */
export function videoEntries(built: (slug: string) => boolean, all = videos(), phases: (story: string) => { title: string; from: number }[] = () => [],
  facts: (slug: string) => VideoFacts | undefined = (slug) => videoFacts(slug)): VideoEntry[] {
  return all.map((video) => {
    const f = built(video.slug) ? facts(video.slug) : undefined;
    const starts = f ? lineStarts(video.beats.map((b) => b.text), f.cues) : undefined;
    const parts = phases(video.recording.slug), chapters: Chapter[] = [];
    video.beats.forEach((beat, i) => {
      const title = [...parts].reverse().find((p) => p.from <= beat.step)?.title ?? video.title;
      const line = { text: beat.text, ...(starts ? { start: starts[i] } : {}) };
      const last = chapters[chapters.length - 1];
      if (last?.title === title) last.lines.push(line);
      else chapters.push({ title, ...(starts ? { start: starts[i] } : {}), lines: [line] });
    });
    return { video, built: !!f, seconds: f?.seconds ?? video.seconds, estimated: !f, voice: !!f?.voice, chapters };
  });
}

/** `built` says whether a video's files were made (scripts/build-videos.ts) and can be served from /media/. */
export function videosPage(origin: string, built: (slug: string) => boolean, all = videos(), phases?: (story: string) => { title: string; from: number }[],
  facts?: (slug: string) => VideoFacts | undefined) {
  const entries = videoEntries(built, all, phases, facts), any = entries.some((e) => e.built), voiced = entries.some((e) => e.voice);
  const length = (e: VideoEntry) => `${e.estimated ? "About " : ""}${clock(e.seconds)}${e.estimated ? ", by the script" : ""}`;
  const at = (s?: number) => (s === undefined ? "" : `${clock(s)} `);
  const body = `<header class="demo-head">
<h1>Videos</h1>
<p class="lede">${LEDE}</p>
<p class="meta">${esc(ABOUT(voiced))}</p>
${any ? "" : `<p class="notice">The video files are not part of this build. Each narration below is complete, and every story can be stepped through in the demos.</p>`}
</header>
${entries.map((e) => `<section class="vsection" aria-labelledby="${e.video.slug}">
<h2 id="${e.video.slug}">${esc(e.video.title)}</h2>
<p class="meta">${length(e)}. ${e.video.beats.length} lines of narration over <a href="/demos/${e.video.recording.slug}/">${esc(e.video.recording.title)}</a>.</p>
<p>${esc(e.video.summary)}</p>
${e.built ? `<video controls preload="none" width="1920" height="1080" poster="/media/${e.video.slug}.png">
<source src="/media/${e.video.slug}.webm" type="video/webm">
<source src="/media/${e.video.slug}.mp4" type="video/mp4">
<track kind="captions" src="/media/${e.video.slug}.vtt" srclang="en" label="English" default>
</video>` : ""}
<details${e.built ? "" : " open"}><summary>Read the narration</summary>
<ol>${e.video.beats.map((b) => `<li>${esc(b.text)}</li>`).join("")}</ol>
</details>
</section>`).join("\n")}`;
  const markdown = `# Videos\n\n${LEDE}\n\n${ABOUT(voiced)}\n\n${entries.map((e) =>
    `## ${e.video.title}\n\n${length(e)}. ${e.video.summary}\n\nThe story it narrates: ${origin}/demos/${e.video.recording.slug}.md\n\n${e.chapters.map((c) =>
      `### ${at(c.start)}${c.title}\n\n${c.lines.map((l) => `- ${at(l.start)}${l.text}`).join("\n")}`).join("\n\n")}`).join("\n\n")}\n`;
  return { path: "/videos/", title: "Videos", description: LEDE, body, markdown, slugs: all.map((v) => v.slug), entries };
}
