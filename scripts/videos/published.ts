/**
 * The videos as published: their files are in R2, under media/ in the data buckets (pfp-data-staging, pfp-data-prod),
 * and workers/api serves them at personalfinanceprotocol.org/media/<name>. site/videos/published.json, committed,
 * names each video's files and says what they hold, so a site built on any machine shows the published videos without
 * having their files.
 *
 * A file's name carries the start of its content's SHA-256, three-quotes.0123456789ab.webm, so a name is always the same
 * bytes: a browser and Cloudflare may keep it for a year, and a video made again gets new names.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { VideoFacts } from "./files";
import { KINDS, type MediaKind } from "../../workers/api/src/media";

export { KINDS, MEDIA, MEDIA_NAME, mediaKey, type MediaKind } from "../../workers/api/src/media";
export const PUBLISHED = "site/videos/published.json";
/** Where scripts/build-videos.ts writes a video's files. */
export const RENDERS = "out/videos";

export type PublishedVideo = VideoFacts & { files: Record<MediaKind, string> };
export type Published = Record<string, PublishedVideo>;

export const readPublished = (): Published => (existsSync(PUBLISHED) ? JSON.parse(readFileSync(PUBLISHED, "utf8")) : {});
export const writePublished = (p: Published) =>
  writeFileSync(PUBLISHED, `${JSON.stringify(Object.fromEntries(Object.entries(p).sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`);

/** The name a file is published under. */
export const publishedName = (slug: string, kind: MediaKind, bytes: Uint8Array) =>
  `${slug}.${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}.${kind}`;

/** A render on this machine, with the names its files would be published under; undefined when any file is missing. */
export function render(slug: string): { files: Record<MediaKind, string>; paths: Record<MediaKind, string> } | undefined {
  const paths = Object.fromEntries(KINDS.map((k) => [k, `${RENDERS}/${slug}.${k}`])) as Record<MediaKind, string>;
  if (!KINDS.every((k) => existsSync(paths[k]))) return undefined;
  return { paths, files: Object.fromEntries(KINDS.map((k) => [k, publishedName(slug, k, readFileSync(paths[k]))])) as Record<MediaKind, string> };
}

/** Whether this machine's render of a video is the one published. */
export const isPublished = (slug: string, p: Published) => {
  const r = p[slug] && render(slug);
  return !!r && KINDS.every((k) => r.files[k] === p[slug].files[k]);
};
