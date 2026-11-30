/** Writes json-schema/{core,extensions}/<name>.schema.json with $id, title, descriptions, stability, sensitivity. */
import { z } from "zod";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { ROOTS } from "../src/roots";
import { annotate } from "../src/descriptions";

/** Every root's JSON Schema, generated in memory: its path under the output folder, the schema, and the file's text. */
export function jsonSchemas(): Record<string, { path: string; schema: Record<string, unknown>; text: string }> {
  const out: Record<string, { path: string; schema: Record<string, unknown>; text: string }> = {};
  for (const [name, { schema, stability }] of Object.entries(ROOTS)) {
    const js = annotate(name, stability, z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>);
    out[name] = { path: `${stability === "stable" ? "core" : "extensions"}/${name}.schema.json`, schema: js, text: JSON.stringify(js, null, 2) + "\n" };
  }
  return out;
}

/** Writes them. Everything is generated first, so a schema that fails to build leaves the existing folder as it was. */
export function buildJsonSchemas(outDir = "json-schema") {
  const all = jsonSchemas();
  rmSync(outDir, { recursive: true, force: true });
  for (const { path, text } of Object.values(all)) { mkdirSync(`${outDir}/${path.split("/")[0]}`, { recursive: true }); writeFileSync(`${outDir}/${path}`, text); }
  return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.schema]));
}
if (process.argv[1]?.endsWith("build-json-schema.ts")) {
  const w = buildJsonSchemas();
  console.log(`wrote ${Object.keys(w).length} JSON Schemas`);
}
