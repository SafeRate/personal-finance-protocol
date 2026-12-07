/**
 * Publishes the registry and deploys the data and lookup API, to staging or production.
 *
 *   doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/deploy-data.ts staging
 *   doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/deploy-data.ts production
 *
 * A record that's live but missing from this build (its source files aren't on this machine) stops the deploy;
 * `--allow-drop` removes such records on purpose.
 *
 * The buckets (pfp-data-staging, pfp-data-prod) are created once, by a person, not by this script: the deploy token's
 * R2 access is limited to those two buckets, and only reaches them through R2's S3 API, so uploads go that way.
 * Steps: build the distribution and sign its index; check the signature locally; upload every file not already
 * published (a file's path carries its content hash, so the same path is the same file, and nothing reads a new one
 * until the index names it); upload any published video file the bucket lacks (scripts/deploy-videos.ts); deploy the
 * website app (scripts/deploy-site.ts), then build the old website and deploy the
 * Worker, retrying while Cloudflare's API answers 5xx;
 * only then keys.json and index.json, so readers never see an index pointing at files that aren't there yet, and a
 * failed Worker deploy leaves the old Worker reading the old index rather than new records it may not parse; fetch
 * the live index and check it's the one just signed.
 *
 * It needs from Doppler: CLOUDFLARE_API_TOKEN (Wrangler's Worker deploy), R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY
 * (the S3 pair derived from that token: its id, and the SHA-256 of its value), and PFP_INDEX_SIGNING_KEY. It stops
 * without any of them, and never falls back to a personal wrangler or cf login.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { buildDistribution, indexSigners } from "./build-distribution";
import { verifyRegistryIndex } from "../src/protocol/registryIndex";
import { putObject } from "./s3";
import { deploySite, type SiteTarget } from "./deploy-site";
import { ensureVideos, R2_ENDPOINT } from "./deploy-videos";

const env = process.argv[2];
const TARGET = ({ staging: { bucket: "pfp-data-staging", data: "data-staging", api: "api-staging", envFlag: "--env=staging" },
  production: { bucket: "pfp-data-prod", data: "data", api: "api", envFlag: "--env=" } } as const)[env as "staging"];
if (!TARGET) { console.error("usage: bun run scripts/deploy-data.ts staging|production"); process.exit(1); }
for (const name of ["CLOUDFLARE_API_TOKEN", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "PFP_INDEX_SIGNING_KEY"]) if (!process.env[name]) {
  console.error(`${name} is not set. Run under: doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/deploy-data.ts ${env}`);
  process.exit(1);
}
const keys = JSON.parse(readFileSync("registry/keys.json", "utf8")) as { keys: { kid: string; jwk: { kty: string }; required?: boolean }[] };
if (!keys.keys.length) { console.error("registry/keys.json has no keys: make one with scripts/make-index-key.ts first."); process.exit(1); }

/** Runs wrangler; when Cloudflare's API answers 5xx (an outage, not a mistake), tries again, up to `tries` times a minute apart. */
const run = (args: string[], tries = 4) => {
  for (let attempt = 1; ; attempt++) {
    const r = Bun.spawnSync(["bunx", "wrangler", ...args], { stdout: "pipe", stderr: "pipe", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
    if (r.exitCode === 0) return r.stdout.toString();
    const said = `${r.stderr.toString()}${r.stdout.toString()}`;
    if (attempt < tries && /-> 5\d\d /.test(said)) { console.log(`wrangler ${args[0]}: Cloudflare's API answered 5xx; trying again in a minute (${attempt}/${tries})`); Bun.sleepSync(60_000); continue; }
    console.error(`wrangler ${args.slice(0, 4).join(" ")} failed:\n${said}`); process.exit(1);
  }
};

// 1. Build and sign; check locally before anything is uploaded.
const out = "out/data";
const index = buildDistribution(out, { ...indexSigners(process.env.PFP_INDEX_SIGNING_KEY!, process.env.PFP_INDEX_PQ_SIGNING_KEY),
  publishedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z") });
const bad = verifyRegistryIndex(index as never, keys);
if (bad.length) { console.error(`the new index doesn't verify against registry/keys.json: ${bad.join("; ")}`); process.exit(1); }
console.log(`built and signed ${index.entries.length} records with ${[index.signature!.kid, ...(index.cosignatures ?? []).map((c) => c.kid)].join(" + ")}`);

// 2. Upload the record files that aren't published yet. Nothing reads them until the index names them.
const live = await fetch(`https://${TARGET.data}.personalfinanceprotocol.org/index.json`).then((r) => (r.ok ? r.json() : undefined)).catch(() => undefined) as
  { entries: { id: string; files: { full: { path: string }; csv?: { path: string }; shards?: Record<string, { path: string }> } }[] } | undefined;
// A table built from files downloaded by hand (research/raw/, gitignored) is missing on a machine without them. The
// new index would silently drop it, so a record that's live and not in this build stops the deploy unless asked.
const built = new Set(index.entries.map((e: { id: string }) => e.id));
const dropped = (live?.entries ?? []).map((e) => e.id).filter((id) => !built.has(id));
if (dropped.length && !process.argv.includes("--allow-drop")) {
  console.error(`this build would drop ${dropped.length} live record(s): ${dropped.join(", ")}. Fetch them (bun run scripts/fetch-registry.ts) or rebuild their sources; pass --allow-drop only to remove them on purpose.`);
  process.exit(1);
}
const published = new Set(live?.entries.flatMap((e) => [e.files.full.path, e.files.csv?.path, ...Object.values(e.files.shards ?? {}).map((s) => s.path)]).filter(Boolean) as string[]);
const all: string[] = [];
const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : all.push(relative(out, p)); } };
walk(out);
const creds = { accessKeyId: process.env.R2_ACCESS_KEY_ID!, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY! };
const put = (key: string) => putObject(R2_ENDPOINT, TARGET.bucket, key, readFileSync(join(out, key)),
  { "content-type": key.endsWith(".gz") ? "application/gzip" : "application/json" }, creds);
const fresh = all.filter((k) => k.startsWith("registry/") && !published.has(k));
for (const [i, k] of fresh.entries()) { await put(k); if ((i + 1) % 25 === 0) console.log(`  uploaded ${i + 1}/${fresh.length}`); }
console.log(`uploaded ${fresh.length} new files (${all.length - 2 - fresh.length} already published) to ${TARGET.bucket}`);

// 3. Build the website and deploy the Worker, before the index that needs it. The app (apps/site, scripts/deploy-site.ts)
// goes first: the Worker reaches it over a service binding, which Cloudflare won't deploy to a Worker that doesn't
// exist. The old build (scripts/build-site.ts) is still built as the Worker's static files, the fallback
// SITE_SOURCE "files" serves, until the app has served production for a while.
// The videos the site links (site/videos/published.json) go into the bucket first, so no page links a file that isn't there.
await ensureVideos(env as SiteTarget);
deploySite(env as SiteTarget);
const site = Bun.spawnSync(["bun", "run", "scripts/build-site.ts"], { stdout: "inherit", stderr: "inherit" });
if (site.exitCode !== 0) { console.error("the website build failed"); process.exit(1); }
run(["deploy", "--config", "workers/api/wrangler.jsonc", TARGET.envFlag]);
console.log(`deployed the Worker (${env})`);
// The Workers' own secrets (publisher approvals' REGISTRY_ADMIN_TOKEN and REGISTRY_APPROVERS, each environment its
// own) are set from that environment's configuration by the operator's secrets tooling, not by this deploy.
// 4. Publish the keys and the index, last.
await put("keys.json");
await put("index.json");
console.log(`published keys.json and index.json to ${TARGET.bucket}`);

// 5. Check what's live.
const got = await fetch(`https://${TARGET.data}.personalfinanceprotocol.org/index.json`, { headers: { "cache-control": "no-cache" } }).then((r) => r.json()).catch((e) => ({ error: String(e) }));
const ok = verifyRegistryIndex(got as never, keys).length === 0 && (got as { publishedAt?: string }).publishedAt === index.publishedAt;
const health = await fetch(`https://${TARGET.api}.personalfinanceprotocol.org/health`).then((r) => r.status).catch(() => 0);
console.log(ok ? `live: https://${TARGET.data}.personalfinanceprotocol.org/index.json verifies (${index.publishedAt})` : "the live index isn't the one just signed yet (it may take a minute to propagate)");
console.log(`api health: HTTP ${health}`);
if (!ok || health !== 200) process.exit(2);
