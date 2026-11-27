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
for (const dir of ["question-sets", "limits"]) for (const f of readdirSync(`registry/${dir}`).filter((x) => x.endsWith(".json")).sort())
  add(dir === "limits" ? "limit-table" : "question-set", `${dir}/${f}`, json(`${dir}/${f}`));
writeFileSync("registry/index.json", JSON.stringify({ about: "Every record in this registry, with a sha256 of its canonical JSON. Rebuilt by scripts/build-registry-index.ts.", records: entries }, null, 2) + "\n");
console.log(`wrote registry/index.json (${entries.length} records)`);
