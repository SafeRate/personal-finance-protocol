/**
 * Builds the videos. Each one is a recorded story, captured step by step from the site's app (apps/site), built and
 * served on this machine, and held for as long as its narration takes to say (site/videos/<slug>.md). The narration is written out as captions, and spoken only when a
 * voice is asked for (below).
 * Because a video is rendered from the same recording the demo page shows, it is made again when the protocol changes,
 * not filmed again.
 *
 *   bun run scripts/build-videos.ts                 every video
 *   bun run scripts/build-videos.ts three-quotes    only the ones named
 *
 * Writes out/videos/<slug>.webm (VP9), .mp4 (H.264), .vtt (captions), .png and .webp (posters). out/ is not in the
 * repository. scripts/deploy-videos.ts publishes them to R2, which workers/api serves at /media/, and records them in
 * site/videos/published.json; until then a build of the site on this machine shows them, and a deployed one doesn't.
 *
 * Needs a Chromium and ffmpeg on this machine; neither is a dependency of the package. CHROME names the browser to use;
 * without it, a headless shell that Playwright has downloaded, or google-chrome or chromium on the path, is used.
 *
 * The published videos are narrated, by the voice Russell (chosen 2026-12-02). Without VOICE the video is silent, and
 * scripts/deploy-videos.ts refuses to publish it unless told --silent:
 *
 *   VOICE=Russell PTTS=/path/to/ptts bun run scripts/build-videos.ts three-quotes
 *
 * VOICE names a voice of Phonon 31M, an open text-to-speech model (weights Apache-2.0), and PTTS is its command-line
 * runtime (the `ptts` package, MIT or Apache-2.0), which is not a dependency of the package either. Each beat is spoken
 * as its own clip and its frame is held for as long as the clip runs. The end card then says the voice is synthetic.
 *
 * The clips are spoken on one thread with a fixed seed. That makes a build's audio the same again most of the time and
 * not every time: the same short line, run eight times, came out as two different files. So a take someone has
 * approved by ear should be kept as a file, not spoken again.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { SCHEMA_VERSION } from "../src/core/primitives";
import { videos, TITLE_SECONDS, END_SECONDS, clock } from "./videos/scripts";
import { markOf } from "./demos/cast";

const APP = "apps/site", OUT = "out/videos", NOTICE = "Simulation. The companies are fictional. Rates are examples, not offers.";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const run = (cmd: string[], what: string) => {
  const r = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`${what} failed (${cmd[0]} exited ${r.exitCode}):\n${r.stderr.toString().split("\n").slice(-8).join("\n")}`);
  return r.stdout.toString();
};

// ---- the brand on the title card and the end card: the stacked lockup, whose letters are outlines, so it needs no font
const LOCKUP = "site/brand/pfp-lockup-stacked.svg";
const BRAND_LINE = existsSync(LOCKUP) ? `<div class="video-lockup">${readFileSync(LOCKUP, "utf8").trim()}</div>` : `<p class="eyebrow">Personal Finance Protocol</p>`;

// ---- the spoken narration, when asked for
const VOICE = process.env.VOICE, PTTS = process.env.PTTS;
if (VOICE && !PTTS) throw new Error("VOICE is set, so PTTS must name the ptts command that speaks it");
/** The same seed for every clip. It narrows what a build can produce; it does not make two builds identical. */
const VOICE_SEED = "20261202";
/** Silence before a clip and after it, in seconds: a beat's frame settles, is spoken over, and rests. */
const LEAD = 0.4, TAIL = 0.7, FPS = 30;
/** One beat, spoken to `file`. Returns how long the clip runs. */
const speak = (text: string, file: string): number => {
  run([PTTS!, "-o", file, "-v", VOICE!, "-l", "en", "-s", VOICE_SEED, "--threads", "1", text], `speaking "${text.slice(0, 40)}"`);
  return Number(run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], "measuring a clip"));
};
/** A length in seconds, rounded up to a whole number of frames so that picture and sound stay in step. */
const wholeFrames = (seconds: number) => Math.ceil(seconds * FPS) / FPS;
/** How long an introduction is held when nothing is spoken: the time to read it. */
const unspoken = (text: string) => Math.max(2, Math.round((text.split(/\s+/).length / 2.6 + 0.6) * 10) / 10);

function chromium(): string {
  if (process.env.CHROME) return process.env.CHROME;
  const cache = `${homedir()}/.cache/ms-playwright`;
  const shell = existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort().map((d) => `${cache}/${d}/chrome-headless-shell-linux64/chrome-headless-shell`).filter(existsSync).at(-1) : undefined;
  const found = shell ?? ["google-chrome", "chromium", "chromium-browser"].map((n) => Bun.which(n)).find(Boolean);
  if (!found) throw new Error("no Chromium found: set CHROME to a Chromium or Chrome that can run headless");
  return found;
}
if (!Bun.which("ffmpeg")) throw new Error("ffmpeg is not on the path");
const chrome = chromium();

// ---- the app, built now and served by `vite preview` on this machine only. The browser reaches it through a server of
// this process's own, which answers the title and end cards itself and passes every other request to the app: the
// cards share the app's address, so they take its stylesheet and fonts as its pages do, and the app gains no route.
const quiet = { ...process.env, WRANGLER_SEND_METRICS: "false" };
const built = Bun.spawnSync(["bun", "run", "build"], { cwd: APP, env: quiet, stdout: "pipe", stderr: "inherit" });
if (built.exitCode !== 0) process.exit(built.exitCode ?? 1);
const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
const appPort = probe.port;
probe.stop(true);
const preview = Bun.spawn(["node_modules/.bin/vite", "preview", "--port", String(appPort), "--strictPort"], { cwd: APP, env: quiet, stdout: "ignore", stderr: "inherit" });
const app = `http://127.0.0.1:${appPort}`;
/** The cards, by address, written as each video needs them. */
const cards = new Map<string, string>();
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
  const url = new URL(req.url), cardPage = cards.get(url.pathname);
  if (cardPage) return new Response(cardPage, { headers: { "content-type": "text/html; charset=utf-8" } });
  const res = await fetch(`${app}${url.pathname}${url.search}`, { headers: req.headers, redirect: "manual" });
  // fetch has already undone any compression, so the length and encoding the app sent no longer describe the body
  const headers = new Headers(res.headers);
  headers.delete("content-encoding");
  headers.delete("content-length");
  return new Response(res.body, { status: res.status, headers });
} });
const base = `http://127.0.0.1:${server.port}`;
/** The app's stylesheets, as its pages link them: the cards link the same ones. */
let styles: string[] = [];
for (let tries = 0; !styles.length; tries++) {
  if (tries === 60 || preview.exitCode !== null) {
    server.stop(true);
    preview.kill();
    throw new Error(`the app's preview server didn't start on ${app}, or its pages link no stylesheet`);
  }
  const page = await fetch(`${app}/demos/`).then((r) => (r.ok ? r.text() : ""), () => "");
  styles = [...page.matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map((m) => /href="([^"]+)"/.exec(m[0])?.[1]).filter((h): h is string => !!h);
  if (!styles.length) await Bun.sleep(500);
}
mkdirSync(OUT, { recursive: true });
const profile = `${OUT}/.browser`;
/** One page as a 1920 by 1080 picture. The browser is awaited, not run in step, because this process is also the server it loads the page from. */
const shoot = async (url: string, file: string) => {
  const p = Bun.spawn([chrome, "--no-sandbox", "--disable-gpu", "--disable-background-networking", "--no-first-run", "--hide-scrollbars", `--user-data-dir=${profile}`,
    "--window-size=1920,1080", "--virtual-time-budget=2500", `--screenshot=${file}`, url], { stdout: "ignore", stderr: "ignore" });
  const timer = setTimeout(() => p.kill(), 60_000);
  const code = await p.exited;
  clearTimeout(timer);
  if (code !== 0 || !existsSync(file)) throw new Error(`capturing ${url} failed (the browser exited ${code})`);
};
/** A title or end card: a page of its own in the site's type and colors. */
const card = (slug: string, name: string, lines: string[]) => {
  const path = `/_video/${slug}-${name}.html`;
  cards.set(path, `<!doctype html>\n<html lang="en" class="video">\n<head><meta charset="utf-8"><title>${name}</title>${styles.map((h) => `<link rel="stylesheet" href="${esc(h)}">`).join("")}</head>\n<body><main class="video-card">\n${lines.join("\n")}\n</main></body>\n</html>\n`);
  return `${base}${path}`;
};
const stamp = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${(s % 60).toFixed(3).padStart(6, "0")}`;

const only = process.argv.slice(2).filter((a) => !a.startsWith("-"));
try {
  for (const v of videos().filter((x) => !only.length || only.includes(x.slug))) {
    const frames = `${OUT}/.frames-${v.slug}`;
    rmSync(frames, { recursive: true, force: true });
    mkdirSync(frames, { recursive: true });

    // ---- the timeline: a title card, the cast one party at a time, the story's beats, an end card
    /** One stretch of the video: a page held for `seconds`, with words said and captioned over it when it has any. */
    type Part = { url: string; seconds: number; text?: string; lead: number; tail: number; clip?: string; beat?: boolean };
    const cast = v.recording.parties, agent = cast.find((p, i) => i > 0 && p.side === "shopper" && /agent/i.test(p.name));
    const role = (i: number) => cast[i].role.replace(/\.?$/, ".");
    /** What is said to introduce a party: its name, then what it is. */
    const introduce = (i: number) => `${i === 0 ? "In this story. " : ""}${cast[i].name}. ${role(i)}`;
    /** A party's picture: a company's mark or a person's portrait when it has one, or else a letter. */
    const mark = (i: number) => markOf(cast[i].id) ?? esc(cast[i] === agent ? "A" : cast[i].name.replace(/^(The|A) /, "")[0].toUpperCase());
    /** The cast, with the party being introduced lit, the ones before it settled and the ones to come held back. */
    const castCard = (on: number, note?: string) => card(v.slug, `cast-${on}`, [`<p class="eyebrow">Who is in this story</p>`, `<div class="video-cast">`,
      ...cast.map((p, i) => `<div class="vparty${i === on ? " on" : i > on ? " later" : ""}"><span class="vmark">${mark(i)}</span><div><b>${esc(p.name)}</b><span>${esc(role(i))}</span></div></div>`), `</div>`, ...(note ? [`<p class="video-cast-note">${esc(note)}</p>`] : [])]);
    const parts: Part[] = [
      { url: card(v.slug, "title", [BRAND_LINE, `<h1>${esc(v.title)}</h1>`, `<p class="lede">${esc(v.summary)}</p>`, `<p class="meta">${NOTICE}</p>`]), seconds: TITLE_SECONDS, lead: 0, tail: 0 },
      ...cast.map((_, i): Part => ({ url: castCard(i), text: introduce(i), seconds: unspoken(introduce(i)), lead: 0.25, tail: 0.35 })),
      // who talks to whom, over the whole cast, when the story says
      ...(v.recording.castNote ? [{ url: castCard(cast.length, v.recording.castNote), text: v.recording.castNote, seconds: unspoken(v.recording.castNote), lead: 0.25, tail: 0.6 } satisfies Part] : []),
      ...v.beats.map((b): Part => ({ url: `${base}/demos/${v.recording.slug}/?video=1${b.json ? "&json=1" : ""}#step-${b.step}`, text: b.text, seconds: b.seconds, lead: LEAD, tail: TAIL, beat: true })),
      { url: card(v.slug, "end", [BRAND_LINE, `<h1>Step through it yourself</h1>`, `<p class="lede">personalfinanceprotocol.org/demos/${v.recording.slug}/</p>`,
        `<p class="meta">Rendered from schema ${SCHEMA_VERSION}. ${NOTICE}${VOICE ? " The voice is synthetic." : ""}</p>`]), seconds: END_SECONDS, lead: 0, tail: 0 },
    ];
    // With a voice, each part that has words is spoken first and held for its clip, with a pause before and after.
    // Without one, it is held for the time its words would take to say.
    if (VOICE) for (const [i, p] of parts.entries()) if (p.text) { p.clip = `${frames}/voice-${String(i).padStart(3, "0")}.wav`; p.seconds = wholeFrames(p.lead + speak(p.text, p.clip) + p.tail); }
    const starts = parts.map((_, i) => parts.slice(0, i).reduce((a, p) => a + p.seconds, 0));
    const total = parts.reduce((a, p) => a + p.seconds, 0);

    const shots: string[] = [];
    for (const [i, p] of parts.entries()) { const file = `${frames}/${String(i).padStart(3, "0")}.png`; await shoot(p.url, file); shots.push(file); }

    // The sound: each clip set into its part, and silence wherever nothing is said. The whole track is then brought
    // to one loudness.
    let sound: string | undefined;
    if (VOICE) {
      const names = parts.map((p, i) => { const name = `part-${String(i).padStart(3, "0")}.wav`;
        run(p.clip ? ["ffmpeg", "-y", "-loglevel", "error", "-i", p.clip, "-af", `adelay=${Math.round(p.lead * 1000)}:all=1,apad`, "-t", String(p.seconds), "-ar", "48000", "-ac", "1", `${frames}/${name}`]
          : ["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", String(p.seconds), `${frames}/${name}`], "laying out the sound");
        return name; });
      writeFileSync(`${frames}/sound.txt`, names.map((n) => `file '${n}'`).join("\n") + "\n");
      sound = `${frames}/sound.wav`;
      run(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", `${frames}/sound.txt`, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "48000", sound], "joining the narration");
    }

    // every frame is a still, held for its time: a settled picture, then a cut
    const list = `${frames}/list.txt`;
    writeFileSync(list, parts.map((p, i) => `file '${shots[i].slice(frames.length + 1)}'\nduration ${p.seconds}`).join("\n") + `\nfile '${shots.at(-1)!.slice(frames.length + 1)}'\n`);
    // -t ends the video where it is meant to end: the list's closing line would otherwise hold the end card twice as long
    const input = ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, ...(sound ? ["-i", sound] : []), "-vf", `fps=${FPS},format=yuv420p`, "-t", total.toFixed(3)];
    run(["ffmpeg", ...input, "-c:v", "libvpx-vp9", "-crf", "34", "-b:v", "0", "-row-mt", "1", ...(sound ? ["-c:a", "libopus", "-b:a", "64k"] : []), `${OUT}/${v.slug}.webm`], `encoding ${v.slug}.webm`);
    run(["ffmpeg", ...input, "-c:v", "libopenh264", "-b:v", "1500k", ...(sound ? ["-c:a", "aac", "-b:a", "96k"] : []), "-movflags", "+faststart", `${OUT}/${v.slug}.mp4`], `encoding ${v.slug}.mp4`);
    // the poster is the story's first step
    run(["ffmpeg", "-y", "-loglevel", "error", "-i", shots[parts.findIndex((p) => p.beat)], "-vf", "scale=1280:-1", `${OUT}/${v.slug}.png`], `making the poster for ${v.slug}`);
    // the same frame as WebP at the width a page shows it, for the videos page: the PNG is several times the weight
    run(["ffmpeg", "-y", "-loglevel", "error", "-i", shots[parts.findIndex((p) => p.beat)], "-vf", "scale=960:-1", "-c:v", "libwebp", "-quality", "82", `${OUT}/${v.slug}.webp`], `making the small poster for ${v.slug}`);
    // a caption is on screen while its words are spoken, or for the whole part when nothing is spoken
    writeFileSync(`${OUT}/${v.slug}.vtt`, `WEBVTT\n\n${parts.flatMap((p, i) => p.text ? [`${stamp(starts[i] + (p.clip ? p.lead : 0))} --> ${stamp(starts[i] + p.seconds - 0.2)}\n${p.text}`] : []).join("\n\n")}\n`);
    rmSync(frames, { recursive: true, force: true });
    console.log(`video: ${v.slug}, ${clock(total)}${VOICE ? `, spoken by ${VOICE}` : ""}, ${shots.length} frames, ${Math.round(Bun.file(`${OUT}/${v.slug}.webm`).size / 1024)} KB webm, ${Math.round(Bun.file(`${OUT}/${v.slug}.mp4`).size / 1024)} KB mp4`);
  }
} finally {
  server.stop(true);
  preview.kill();
  await preview.exited;
  rmSync(profile, { recursive: true, force: true });
}
console.log(`videos in ${OUT}. A build of the site here shows them on /videos/; scripts/deploy-videos.ts publishes them.`);
