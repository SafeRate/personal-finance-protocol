/** Writes json-schema/{core,extensions}/<name>.schema.json with $id, title, descriptions, stability, sensitivity. */
import { z } from "zod";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { ROOTS } from "../src/roots";
import { annotate } from "../src/descriptions";

export function buildJsonSchemas(outDir = "json-schema") {
  rmSync(outDir, { recursive: true, force: true });
  const written: Record<string, Record<string, unknown>> = {};
  for (const [name, { schema, stability }] of Object.entries(ROOTS)) {
    const dir = `${outDir}/${stability === "stable" ? "core" : "extensions"}`;
    mkdirSync(dir, { recursive: true });
    const js = annotate(name, stability, z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>);
    writeFileSync(`${dir}/${name}.schema.json`, JSON.stringify(js, null, 2) + "\n");
    written[name] = js;
  }
  return written;
}
if (process.argv[1]?.endsWith("build-json-schema.ts")) {
  const w = buildJsonSchemas();
  console.log(`wrote ${Object.keys(w).length} JSON Schemas`);
}
