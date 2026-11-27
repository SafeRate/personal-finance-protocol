/**
 * Publishes the registry and deploys the data and lookup API, to staging or production.
 *
 *   doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/deploy-data.ts staging
 *   doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/deploy-data.ts production
 *   ... --create-bucket       (once per environment: creates the private R2 bucket first)
 *
 * Steps: build the distribution and sign its index; check the signature locally; upload every file not already
 * published (a file's path carries its content hash, so the same path is the same file), then keys.json, then
 * index.json last, so readers never see an index pointing at files that aren't there yet; deploy the Worker; fetch the
 * live index and check it's the one just signed.
 *
 * It needs CLOUDFLARE_API_TOKEN and PFP_INDEX_SIGNING_KEY from Doppler and stops without them. It never falls back to a
 * personal wrangler or cf login.
 */
import { createPrivateKey } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { buildDistribution } from "./build-distribution";
import { verifyRegistryIndex } from "../src/protocol/registryIndex";

const env = process.argv[2];
const TARGET = ({ staging: { bucket: "pfp-data-staging", data: "data-staging", api: "api-staging", envFlag: "--env=staging" },
  production: { bucket: "pfp-data-prod", data: "data", api: "api", envFlag: "--env=" } } as const)[env as "staging"];
if (!TARGET) { console.error("usage: bun run scripts/deploy-data.ts staging|production [--create-bucket]"); process.exit(1); }
for (const name of ["CLOUDFLARE_API_TOKEN", "PFP_INDEX_SIGNING_KEY"]) if (!process.env[name]) {
  console.error(`${name} is not set. Run under: doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/deploy-data.ts ${env}`);
  process.exit(1);
}
const keys = JSON.parse(readFileSync("registry/keys.json", "utf8")) as { keys: { kid: string; jwk: { kty: string; crv: string; x: string; y: string } }[] };
if (!keys.keys.length) { console.error("registry/keys.json has no keys: make one with scripts/make-index-key.ts first."); process.exit(1); }

const run = (args: string[]) => {
  const r = Bun.spawnSync(["bunx", "wrangler", ...args], { stdout: "pipe", stderr: "pipe", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  if (r.exitCode !== 0) { console.error(`wrangler ${args.slice(0, 4).join(" ")} failed:\n${r.stderr.toString()}${r.stdout.toString()}`); process.exit(1); }
  return r.stdout.toString();
};

// 1. Build and sign; check locally before anything is uploaded.
const out = "out/data";
const index = buildDistribution(out, { key: createPrivateKey(process.env.PFP_INDEX_SIGNING_KEY!.replace(/\\n/g, "\n")), kid: keys.keys.at(-1)!.kid,
  publishedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z") });
const bad = verifyRegistryIndex(index as never, keys);
if (bad.length) { console.error(`the new index doesn't verify against registry/keys.json: ${bad.join("; ")}`); process.exit(1); }
console.log(`built and signed ${index.entries.length} records with ${index.signature!.kid}`);

if (process.argv.includes("--create-bucket")) { run(["r2", "bucket", "create", TARGET.bucket]); console.log(`created ${TARGET.bucket}`); }

// 2. Upload what isn't published yet; the index last.
const live = await fetch(`https://${TARGET.data}.personalfinanceprotocol.org/index.json`).then((r) => (r.ok ? r.json() : undefined)).catch(() => undefined) as
  { entries: { files: { full: { path: string }; csv?: { path: string }; shards?: Record<string, { path: string }> } }[] } | undefined;
const published = new Set(live?.entries.flatMap((e) => [e.files.full.path, e.files.csv?.path, ...Object.values(e.files.shards ?? {}).map((s) => s.path)]).filter(Boolean) as string[]);
const all: string[] = [];
const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : all.push(relative(out, p)); } };
walk(out);
const put = (key: string) => run(["r2", "object", "put", `${TARGET.bucket}/${key}`, "--file", join(out, key), "--remote",
  "--content-type", key.includes(".csv") ? "text/csv" : "application/json", ...(key.endsWith(".gz") ? ["--content-encoding", "gzip"] : [])]);
const fresh = all.filter((k) => k.startsWith("registry/") && !published.has(k));
fresh.forEach((k, i) => { put(k); if ((i + 1) % 25 === 0) console.log(`  uploaded ${i + 1}/${fresh.length}`); });
put("keys.json");
put("index.json");
console.log(`uploaded ${fresh.length} new files (${all.length - 2 - fresh.length} already published), keys.json, and index.json to ${TARGET.bucket}`);

// 3. Deploy the Worker.
run(["deploy", "--config", "workers/api/wrangler.jsonc", TARGET.envFlag]);
console.log(`deployed the Worker (${env})`);

// 4. Check what's live.
const got = await fetch(`https://${TARGET.data}.personalfinanceprotocol.org/index.json`, { headers: { "cache-control": "no-cache" } }).then((r) => r.json()).catch((e) => ({ error: String(e) }));
const ok = verifyRegistryIndex(got as never, keys).length === 0 && (got as { publishedAt?: string }).publishedAt === index.publishedAt;
const health = await fetch(`https://${TARGET.api}.personalfinanceprotocol.org/health`).then((r) => r.status).catch(() => 0);
console.log(ok ? `live: https://${TARGET.data}.personalfinanceprotocol.org/index.json verifies (${index.publishedAt})` : "the live index isn't the one just signed yet (it may take a minute to propagate)");
console.log(`api health: HTTP ${health}`);
if (!ok || health !== 200) process.exit(2);
