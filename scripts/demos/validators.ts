/**
 * The record validator's checks: one script for each published JSON Schema, compiled ahead of time so that the page
 * needs no code generation in the browser, which the site's content security policy would refuse. Each is the schema
 * as an independent validator reads it (Ajv, JSON Schema 2020-12), the same way test/json-schema.test.ts checks them.
 */
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import standaloneCode from "ajv/dist/standalone";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";

/** Writes <out>/<name>.js for every schema, and <out>/<name>.example.json where the conformance suite has a valid record. Returns the names. */
export async function buildValidators(out: string): Promise<string[]> {
  const work = "out/validators-src";   // inside the repository, so the generated code's imports resolve
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  mkdirSync(out, { recursive: true });
  const names: string[] = [];
  for (const dir of ["core", "extensions"]) for (const f of readdirSync(`json-schema/${dir}`).sort()) {
    const name = f.replace(".schema.json", "");
    const ajv = new Ajv2020({ strict: false, allErrors: true, code: { source: true, esm: true } });
    addFormats(ajv);
    writeFileSync(`${work}/${name}.mjs`, standaloneCode(ajv, ajv.compile(JSON.parse(readFileSync(`json-schema/${dir}/${f}`, "utf8")))));
    const built = await Bun.build({ entrypoints: [`${work}/${name}.mjs`], target: "browser", minify: true, format: "esm" });
    if (!built.success) throw new Error(`validator for ${name}: ${built.logs.join("\n")}`);
    const code = await built.outputs[0].text();
    if (/new Function|\beval\(/.test(code)) throw new Error(`validator for ${name} would generate code in the browser`);
    writeFileSync(`${out}/${name}.js`, code);
    const fixture = existsSync(`conformance/${name}.json`) ? JSON.parse(readFileSync(`conformance/${name}.json`, "utf8")) : undefined;
    if (Array.isArray(fixture?.valid) && fixture.valid[0]?.record) writeFileSync(`${out}/${name}.example.json`, JSON.stringify(fixture.valid[0].record, null, 2) + "\n");
    names.push(name);
  }
  rmSync(work, { recursive: true, force: true });
  return names;
}
