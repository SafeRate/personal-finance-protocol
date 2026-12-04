/**
 * What a built video's files say about it, read from the files themselves, so the videos page states what a viewer
 * gets: how long the video runs and whether it has sound, from its MP4, and when each caption starts, from its captions.
 * The script's own timings are an estimate. With a voice, each line is held for as long as its clip runs, so the built
 * video is longer than the script expects.
 */
import { existsSync, readFileSync } from "node:fs";

export type VideoFacts = {
  /** How long the MP4 runs, in seconds. */
  seconds: number;
  /** Whether it has a sound track: the spoken narration, which scripts/build-videos.ts adds when asked for a voice. */
  voice: boolean;
  /** Each caption: when it starts, in seconds, and its words. */
  cues: { start: number; text: string }[];
};

/** The boxes of an MP4 inside `from` to `to`, each with its type and where its contents are. */
function boxes(buf: Buffer, from: number, to: number): { type: string; start: number; end: number }[] {
  const out: { type: string; start: number; end: number }[] = [];
  for (let at = from; at + 8 <= to; ) {
    let size = buf.readUInt32BE(at), head = 8;
    const type = buf.toString("latin1", at + 4, at + 8);
    if (size === 1) { size = Number(buf.readBigUInt64BE(at + 8)); head = 16; }
    else if (size === 0) size = to - at;
    if (size < head || at + size > to) break;
    out.push({ type, start: at + head, end: at + size });
    at += size;
  }
  return out;
}
const child = (buf: Buffer, parent: { start: number; end: number }, type: string) => boxes(buf, parent.start, parent.end).find((b) => b.type === type);

/** An MP4's length in seconds, from its movie header, and whether any of its tracks is sound. */
export function mp4Facts(file: string): { seconds: number; voice: boolean } {
  const buf = readFileSync(file), moov = boxes(buf, 0, buf.length).find((b) => b.type === "moov");
  const mvhd = moov && child(buf, moov, "mvhd");
  if (!moov || !mvhd) throw new Error(`${file}: no movie header, so the videos page can't say how long it runs`);
  const v1 = buf[mvhd.start] === 1;
  const timescale = buf.readUInt32BE(mvhd.start + (v1 ? 20 : 12)),
    duration = v1 ? Number(buf.readBigUInt64BE(mvhd.start + 24)) : buf.readUInt32BE(mvhd.start + 16);
  // a track's kind is the handler of its media: "soun" for sound
  const voice = boxes(buf, moov.start, moov.end).filter((b) => b.type === "trak").some((trak) => {
    const mdia = child(buf, trak, "mdia"), hdlr = mdia && child(buf, mdia, "hdlr");
    return !!hdlr && buf.toString("latin1", hdlr.start + 8, hdlr.start + 12) === "soun";
  });
  return { seconds: duration / timescale, voice };
}

/** A WebVTT file's cues: when each starts, in seconds, and its words on one line. */
export function vttCues(file: string): VideoFacts["cues"] {
  const seconds = (t: string) => t.split(":").reduce((n, part) => n * 60 + Number(part), 0);
  return readFileSync(file, "utf8").split(/\r?\n\r?\n+/).slice(1).flatMap((cue) => {
    const [time, ...words] = cue.trim().split(/\r?\n/), m = /^([\d:.]+)\s+-->/.exec(time ?? "");
    return m ? [{ start: seconds(m[1]), text: words.join(" ").replace(/\s+/g, " ").trim() }] : [];
  });
}

/** What a built video's files say, or nothing when it wasn't built. */
export function videoFacts(slug: string, dir = "out/videos"): VideoFacts | undefined {
  const mp4 = `${dir}/${slug}.mp4`, vtt = `${dir}/${slug}.vtt`;
  if (!existsSync(mp4)) return undefined;
  return { ...mp4Facts(mp4), cues: existsSync(vtt) ? vttCues(vtt) : [] };
}

/**
 * When each line of a narration starts in the built video: the start of the caption with the same words. Undefined
 * when a line has no caption of its own, so a time is never guessed.
 */
export function lineStarts(lines: string[], cues: VideoFacts["cues"]): number[] | undefined {
  const flat = (s: string) => s.replace(/\s+/g, " ").trim(), starts: number[] = [];
  for (const line of lines) {
    const cue = cues.find((c) => c.text === flat(line));
    if (!cue) return undefined;
    starts.push(cue.start);
  }
  return starts;
}
