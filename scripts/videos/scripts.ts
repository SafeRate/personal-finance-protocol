/**
 * The videos' narration scripts (site/videos/<slug>.md), read and checked against the recorded stories they narrate.
 * A script names a story and, for each beat, a step of it and what is said over that step. The script is the video's
 * captions and its transcript. A beat whose step is no longer what its heading says, or whose figures are no longer in
 * the recording, stops the build.
 */
import { readFileSync, readdirSync } from "node:fs";
import type { Recording } from "../demos/recorder";
import { recordings } from "../demos/pages";
import { copyIssues } from "../design-checks";

export type Beat = { step: number; json: boolean; text: string; seconds: number; start: number };
export type Video = { slug: string; title: string; summary: string; recording: Recording; beats: Beat[]; seconds: number };
/** The title card before the first beat and the end card after the last, in seconds. */
export const TITLE_SECONDS = 3, END_SECONDS = 4;
/** How long a beat is held: the time to say it at an unhurried pace, and a pause. There is no recorded voice yet. */
const hold = (text: string) => Math.max(3.5, Math.round((text.split(/\s+/).length / 2.6 + 1.2) * 10) / 10);
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

export function videos(played: Recording[] = recordings()): Video[] {
  const stories = new Map(played.map((r) => [r.slug, r]));
  // in the order the demos list their stories
  const order = (v: Video) => played.indexOf(v.recording);
  return readdirSync("site/videos").filter((f) => f.endsWith(".md")).sort().map((f): Video => {
    const slug = f.replace(/\.md$/, ""), raw = readFileSync(`site/videos/${f}`, "utf8"), front = /^---\n([\s\S]*?)\n---\n/.exec(raw);
    if (!front) throw new Error(`site/videos/${f}: no front matter`);
    const meta = Object.fromEntries(front[1].split("\n").map((l) => [l.slice(0, l.indexOf(":")).trim(), l.slice(l.indexOf(":") + 1).trim()]));
    const recording = stories.get(meta.story);
    if (!meta.title || !meta.summary || !recording) throw new Error(`site/videos/${f}: needs a title, a summary and the slug of a recorded story`);
    const whole = JSON.stringify(recording);
    let start = TITLE_SECONDS;
    const beats = raw.slice(front[0].length).split(/^## /m).filter((b) => b.trim()).map((b): Beat => {
      const [heading, ...rest] = b.split("\n"), m = /^(\d+) (.+?)( \[json\])?$/.exec(heading.trim()), text = rest.join(" ").replace(/\s+/g, " ").trim();
      if (!m || !text) throw new Error(`site/videos/${f}: "## ${heading}" should be a step number, the start of that step's title, and narration under it`);
      const step = recording.steps[Number(m[1]) - 1], said = step?.kind === "say" ? step.text : step?.title;
      if (!said?.startsWith(m[2])) throw new Error(`site/videos/${f}: step ${m[1]} of ${recording.slug} is "${said ?? "missing"}", and the script expects it to start "${m[2]}"`);
      // a figure in the narration has to be one the recording holds: a dollar amount as its cents or as written, a percentage as its number
      for (const [, dollars] of text.matchAll(/\$([\d,]+)/g)) if (!whole.includes(`${dollars.replace(/,/g, "")}00`) && !whole.includes(`$${dollars}`)) throw new Error(`site/videos/${f}: $${dollars} is not in the recording of ${recording.slug}`);
      for (const [, pct] of text.matchAll(/([\d.]+)%/g)) if (!whole.includes(pct)) throw new Error(`site/videos/${f}: ${pct}% is not in the recording of ${recording.slug}`);
      const beat = { step: Number(m[1]), json: !!m[3], text, seconds: hold(text), start };
      start += beat.seconds;
      return beat;
    });
    const issues = copyIssues(`site/videos/${f}`, [meta.title, meta.summary, ...beats.map((b) => b.text)].join("\n"));
    if (issues.length) throw new Error(issues.join("\n"));
    return { slug, title: meta.title, summary: meta.summary, recording, beats, seconds: start + END_SECONDS };
  }).sort((a, b) => order(a) - order(b));
}
