/**
 * Writes registry/index.json: every record in registry/ with its kind, id, version or effective dates, file, and a
 * sha256 of its canonical JSON, so a mirror or a consumer can tell what changed and check what it copied.
 *
 *   bun run scripts/build-registry-index.ts
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { canonicalHash } from "../src/protocol/mandates";

const entries: Record<string, unknown>[] = [];
const add = (kind: string, file: string, record: Record<string, unknown>) => entries.push({
  kind, id: record.id ?? null, file,
  ...(record.version !== undefined ? { version: record.version } : {}),
  ...(record.effectiveFrom ? { effectiveFrom: record.effectiveFrom, ...(record.effectiveTo ? { effectiveTo: record.effectiveTo } : {}) } : {}),
  ...(record.checkedAt ? { checkedAt: record.checkedAt } : {}),
  hash: canonicalHash(record),
});
const json = (f: string) => JSON.parse(readFileSync(`registry/${f}`, "utf8"));
const attrs = json("attributes.json") as Record<string, unknown>[];
add("attributes", "attributes.json", { id: "pfp:attributes", count: attrs.length, attributes: attrs });
for (const f of readdirSync("registry/question-sets").filter((x) => x.endsWith(".json")).sort()) add("question-set", `question-sets/${f}`, json(`question-sets/${f}`));
for (const f of readdirSync("registry/institutions").filter((x) => x.endsWith(".json")).sort()) add("institution", `institutions/${f}`, json(`institutions/${f}`));
for (const f of readdirSync("registry/guidelines").filter((x) => x.endsWith(".json")).sort()) add("guideline", `guidelines/${f}`, json(`guidelines/${f}`));
writeFileSync("registry/index.json", JSON.stringify({ about: "The registry records kept in this repository, with a sha256 of each one's canonical JSON. Rebuilt by scripts/build-registry-index.ts. The limit tables are published, signed, at https://data.personalfinanceprotocol.org/index.json; scripts/fetch-registry.ts downloads them.", records: entries }, null, 2) + "\n");
console.log(`wrote registry/index.json (${entries.length} records)`);
