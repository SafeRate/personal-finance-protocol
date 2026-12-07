/**
 * Publishes the videos: uploads this machine's renders (scripts/build-videos.ts writes them to out/videos) to R2, under
 * media/ in the data bucket, and records them in site/videos/published.json, which is committed. workers/api serves
 * them at personalfinanceprotocol.org/media/<name>, and the site shows a video once published.json names it.
 *
 *   doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/deploy-videos.ts staging                every render here
 *   doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/deploy-videos.ts staging three-quotes   only the ones named
 *
 * Production takes the files published.json names: scripts/deploy-data.ts production uploads any the production bucket
 * lacks, from this machine's renders, and stops when a file is in neither (ensureVideos, below). So publish to staging,
 * look at the videos there, commit published.json, and production follows with its next deploy.
 *
 * The videos are narrated (scripts/build-videos.ts with VOICE and PTTS), so a render with no sound track is refused:
 * it was most likely made without the voice by mistake. `--silent` publishes one on purpose.
 *
 * It needs R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY from Doppler, the S3 pair of the deploy token, whose R2 access is
 * limited to the two data buckets. A file already in the bucket is not uploaded again: its name is its content.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { headObject, putObject, type Credentials } from "./s3";
import { videoFacts } from "./videos/files";
import { KINDS, MEDIA, RENDERS, isPublished, mediaKey, readPublished, render, writePublished } from "./videos/published";

/** R2's S3 endpoint for the account in workers/api/wrangler.jsonc. Not secret. */
export const R2_ENDPOINT = "https://5056399ef6d173a029f7e355967e7b23.r2.cloudflarestorage.com";
export type DataTarget = "staging" | "production";
export const dataBucket = (target: DataTarget) => (target === "staging" ? "pfp-data-staging" : "pfp-data-prod");

function credentials(target: DataTarget): Credentials {
  for (const name of ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"]) if (!process.env[name]) {
    console.error(`${name} is not set. Run under: doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/deploy-videos.ts ${target}`);
    process.exit(1);
  }
  return { accessKeyId: process.env.R2_ACCESS_KEY_ID!, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY! };
}

/** Uploads one file unless the bucket has it. Returns whether it was uploaded. */
async function upload(target: DataTarget, creds: Credentials, name: string, path: string, type: string): Promise<boolean> {
  if (await headObject(R2_ENDPOINT, dataBucket(target), mediaKey(name), creds)) return false;
  await putObject(R2_ENDPOINT, dataBucket(target), mediaKey(name), readFileSync(path), { "content-type": type }, creds);
  return true;
}

/** Uploads the renders of `slugs` (every render on this machine when none are named) and records them in published.json. */
export async function publishVideos(target: DataTarget, slugs: string[] = [], silentOk = false) {
  const creds = credentials(target), published = readPublished();
  const here = (existsSync(RENDERS) ? readdirSync(RENDERS) : []).filter((f) => f.endsWith(".mp4")).map((f) => f.slice(0, -4));
  const chosen = slugs.length ? slugs : here;
  const missing = chosen.filter((s) => !render(s));
  if (!chosen.length || missing.length) {
    console.error(chosen.length ? `no complete render in ${RENDERS} for: ${missing.join(", ")} (run scripts/build-videos.ts first)` : `no renders in ${RENDERS}: run scripts/build-videos.ts first`);
    process.exit(1);
  }
  const mute = chosen.filter((s) => !videoFacts(s, RENDERS)!.voice);
  if (mute.length && !silentOk) {
    console.error(`no narration in: ${mute.join(", ")}. Render them with the voice (VOICE=Russell PTTS=<path to ptts> bun run scripts/build-videos.ts), or pass --silent to publish them without it.`);
    process.exit(1);
  }
  for (const slug of chosen) {
    const r = render(slug)!;
    let sent = 0;
    for (const kind of KINDS) if (await upload(target, creds, r.files[kind], r.paths[kind], MEDIA[kind])) sent++;
    published[slug] = { ...videoFacts(slug, RENDERS)!, files: r.files };
    console.log(`video: ${slug}, ${sent} of ${KINDS.length} files uploaded to ${dataBucket(target)} (the rest were there)`);
  }
  writePublished(published);
  console.log("site/videos/published.json updated: commit it, so every build of the site shows these videos");
}

/**
 * Makes sure the bucket has every file published.json names, before a site that links them is deployed. A missing file
 * is uploaded from this machine's render when that render is the one published; otherwise the deploy stops.
 */
export async function ensureVideos(target: DataTarget) {
  const published = readPublished(), slugs = Object.keys(published);
  if (!slugs.length) return;
  const creds = credentials(target), lacking: string[] = [];
  let sent = 0;
  for (const slug of slugs) {
    const here = isPublished(slug, published) ? render(slug) : undefined;
    for (const kind of KINDS) {
      const name = published[slug].files[kind];
      if (await headObject(R2_ENDPOINT, dataBucket(target), mediaKey(name), creds)) continue;
      if (!here) { lacking.push(name); continue; }
      await putObject(R2_ENDPOINT, dataBucket(target), mediaKey(name), readFileSync(here.paths[kind]), { "content-type": MEDIA[kind] }, creds);
      sent++;
    }
  }
  if (lacking.length) {
    console.error(`${dataBucket(target)} lacks ${lacking.length} video file(s) that site/videos/published.json names, and this machine doesn't have them: ${lacking.join(", ")}. Publish them from the machine that rendered them (scripts/deploy-videos.ts ${target}).`);
    process.exit(1);
  }
  console.log(`videos: ${slugs.length} published, ${sent ? `${sent} file(s) uploaded to ${dataBucket(target)}` : `all in ${dataBucket(target)}`}`);
}

if (import.meta.main) {
  const target = process.argv[2];
  if (target !== "staging" && target !== "production") { console.error("usage: bun run scripts/deploy-videos.ts staging|production [video ...] [--silent]"); process.exit(1); }
  const args = process.argv.slice(3);
  await publishVideos(target, args.filter((a) => !a.startsWith("--")), args.includes("--silent"));
}
