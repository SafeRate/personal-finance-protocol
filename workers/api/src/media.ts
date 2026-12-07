/**
 * The website's media: the video files, which scripts/deploy-videos.ts publishes to the data bucket under media/ and this
 * Worker serves at personalfinanceprotocol.org/media/<name>. A name carries the start of its content's SHA-256
 * (three-quotes.0123456789ab.webm), so the same name is always the same bytes.
 */
export const MEDIA = { webm: "video/webm", mp4: "video/mp4", vtt: "text/vtt; charset=utf-8", png: "image/png", webp: "image/webp" } as const;
export type MediaKind = keyof typeof MEDIA;
export const KINDS = Object.keys(MEDIA) as MediaKind[];
/** A published file's name: the video, 12 hex digits of its content's SHA-256, its kind. */
export const MEDIA_NAME = /^[a-z0-9-]+\.[0-9a-f]{12}\.(webm|mp4|vtt|png|webp)$/;
/** Where a published file is kept in the bucket. */
export const mediaKey = (name: string) => `media/${name}`;
/** The kind of a published file, from its name. */
export const kindOf = (name: string) => name.slice(name.lastIndexOf(".") + 1) as MediaKind;
