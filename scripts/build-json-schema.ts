/** Writes json-schema/{core,extensions}/<name>.schema.json with $id, title, descriptions, stability, sensitivity. */
import { z } from "zod";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { ROOTS } from "../src/roots";
import { annotate } from "../src/descriptions";

/**
 * Zod drops a default from any schema that contains a transform (defaults belong to a pipe's output). The only
 * transform in these schemas is the condition-depth guard, which looks at the raw value and changes nothing, so the
 * defaults it would hide are put back.
 */
const keepDefaults = (ctx: { zodSchema: unknown; jsonSchema: Record<string, unknown> }) => {
  const def = (ctx.zodSchema as { _zod: { def: { type: string; defaultValue?: unknown } } })._zod.def;
  if (def.type === "default" && ctx.jsonSchema.default === undefined) {
    const v = typeof def.defaultValue === "function" ? (def.defaultValue as () => unknown)() : def.defaultValue;
    ctx.jsonSchema.default = JSON.parse(JSON.stringify(v));
  }
};

/**
 * Cross-field rules JSON Schema can express, added to the published schemas as `allOf` clauses (the Zod schemas check
 * these and more; README "What the JSON Schemas check" lists the rest, which only a validator running the code checks).
 */
const PAST_DELIVERY = ["delivered", "acknowledged", "in_review", "processing", "submitted_to_underwriting", "suspended", "resubmitted", "quoted", "approved",
  "conditionally_approved", "counteroffered", "denied", "clear_to_close", "closing_scheduled", "closed", "funded"];
const CROSS_FIELD: Record<string, Record<string, unknown>[]> = {
  "deposit-product": [
    { if: { properties: { accountType: { const: "cd" } }, required: ["accountType"] }, then: { required: ["cd"] }, else: { not: { required: ["cd"] } } },
  ],
  quote: [
    { if: { properties: { detail: { properties: { family: { const: "financing" } }, required: ["family"] } } }, then: { properties: { headline: { properties: { basis: { enum: ["apr", "note_rate"] } } } } } },
    { if: { properties: { detail: { properties: { family: { const: "deposit" } }, required: ["family"] } } }, then: { properties: { headline: { properties: { basis: { const: "apy" } } } } } },
    { if: { properties: { detail: { properties: { family: { const: "insurance" } }, required: ["family"] } } }, then: { properties: { headline: { properties: { basis: { const: "annual_premium" }, unit: { const: "cents" } } } } } },
  ],
  application: [
    { if: { properties: { status: { enum: PAST_DELIVERY } }, required: ["status"] }, then: { required: ["deliveredAt"] } },
    { if: { properties: { outcome: { properties: { decision: { const: "denied" } }, required: ["decision"] } }, required: ["outcome"] }, then: { properties: { outcome: { properties: { reasons: { minItems: 1 } } } } } },
  ],
  "info-request": [
    { if: { properties: { kind: { const: "verification" } }, required: ["kind"] }, then: { properties: { requestedOf: { const: "third_party" } } } },
    ...["field", "document", "explanation", "verification", "signature"].map((k) => ({ if: { properties: { kind: { const: k } }, required: ["kind"] }, then: { required: [k] } })),
  ],
};

/** Every root's JSON Schema, generated in memory: its path under the output folder, the schema, and the file's text. */
export function jsonSchemas(): Record<string, { path: string; schema: Record<string, unknown>; text: string }> {
  const out: Record<string, { path: string; schema: Record<string, unknown>; text: string }> = {};
  for (const [name, { schema, stability }] of Object.entries(ROOTS)) {
    // a type JSON Schema can't express fails the build, rather than being published as {} (which accepts anything)
    const generated = z.toJSONSchema(schema, { io: "input", unrepresentable: "throw", override: keepDefaults }) as Record<string, unknown>;
    if (CROSS_FIELD[name]) generated.allOf = [...((generated.allOf as unknown[]) ?? []), ...CROSS_FIELD[name]];
    const js = annotate(name, stability, generated);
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
