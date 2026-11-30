/**
 * Downloads the published limit tables into registry/limits/ (gitignored): fetches index.json from the distribution,
 * checks its signature against registry/keys.json, downloads each table, checks its sha256, and writes it.
 * Tables that aren't published (restricted AMI) are built locally instead, by scripts/build-limit-tables.ts.
 *
 *   bun run scripts/fetch-registry.ts               (always)
 *   bun run scripts/fetch-registry.ts --if-missing  (only when registry/limits/ has no tables; used by `bun run test`)
 *   PFP_DATA_URL=https://data-staging.personalfinanceprotocol.org bun run scripts/fetch-registry.ts
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { verifyRegistryIndex, fileMatches } from "../src/protocol/registryIndex";

const BASE = process.env.PFP_DATA_URL ?? "https://data.personalfinanceprotocol.org", OUT = "registry/limits";
if (process.argv.includes("--if-missing") && existsSync(OUT) && readdirSync(OUT).some((f) => f.endsWith(".json"))) process.exit(0);

const index = await fetch(`${BASE}/index.json`).then((r) => { if (!r.ok) throw new Error(`${BASE}/index.json: HTTP ${r.status}`); return r.json(); }) as Parameters<typeof verifyRegistryIndex>[0]
  & { entries: unknown[]; publishedAt: string; signature: { kid: string } };
const bad = verifyRegistryIndex(index, JSON.parse(readFileSync("registry/keys.json", "utf8")));
if (bad.length) { console.error(`the published index doesn't verify: ${bad.join("; ")}`); process.exit(1); }
mkdirSync(OUT, { recursive: true });
let n = 0;
for (const e of index.entries as { kind: string; id: string; files: { full: { path: string; sha256: string } } }[]) {
  if (e.kind !== "limit-table") continue;
  const bytes = new Uint8Array(await fetch(`${BASE}/${e.files.full.path}`).then((r) => { if (!r.ok) throw new Error(`${e.files.full.path}: HTTP ${r.status}`); return r.arrayBuffer(); }) as ArrayBuffer);
  if (!fileMatches(bytes, e.files.full)) { console.error(`${e.files.full.path} doesn't match the sha256 the index lists`); process.exit(1); }
  writeFileSync(`${OUT}/${e.id.split(":")[1]}.json`, JSON.stringify(JSON.parse(gunzipSync(bytes).toString()), null, 2) + "\n");
  n++;
}
console.log(`fetched ${n} limit tables from ${BASE} (index ${index.publishedAt}, signed with ${index.signature.kid})`);
