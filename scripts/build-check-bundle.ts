/**
 * Builds the file checker for the browser (scripts/browser/check-files.ts) into one script, for the website's check
 * page: bun build --target=browser, minified, as an IIFE that sets globalThis.pfpVerifyFiles.
 *
 * The checker's code imports node:crypto for digests and signatures, and uses node's Buffer. The bundle is built with
 * scripts/edge-build.ts, as personal-finance-protocol/verify/edge is: node:crypto is src/edge/node-crypto.ts, on
 * @noble/hashes and @noble/curves (MIT), so signatures are verified on the page too, and Buffer is bundled privately.
 * Nothing else from node is used; the bundle is checked for that (test/file-check.test.ts).
 *
 *   bun run scripts/build-check-bundle.ts [outfile]     default out/check-files.js
 */
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { QuestionSet } from "../src/extensions/questionSets";
import { Guideline } from "../src/core/guideline";
import { edgePlugin } from "./edge-build";

const root = resolve(import.meta.dir, "..");
const jsonIn = (dir: string) => readdirSync(join(root, dir)).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(join(root, dir, f), "utf8")));

/** Builds the bundle and returns its text. */
export async function buildCheckBundle(): Promise<string> {
  const sets = jsonIn("registry/question-sets").map((s) => QuestionSet.parse(s));
  // a product's guideline claim is checked on id, version and vertical alone (guidelineIssues), so only those go in
  const guidelines = jsonIn("registry/guidelines").map((g) => Guideline.parse(g)).map((g) => ({ id: g.id, version: g.version, vertical: g.vertical }));
  const out = await Bun.build({
    entrypoints: [join(root, "scripts/browser/check-files.ts")],
    target: "browser", format: "iife", minify: true,
    define: { __PFP_QUESTION_SETS__: JSON.stringify(sets), __PFP_GUIDELINES__: JSON.stringify(guidelines) },
    plugins: [edgePlugin()],
  });
  if (!out.success) throw new Error(`the browser file check didn't build:\n${out.logs.map(String).join("\n")}`);
  return `// The Personal Finance Protocol file check, built from src/check/files.ts by scripts/build-check-bundle.ts. Apache-2.0.\n${await out.outputs[0].text()}`;
}

if (import.meta.main) {
  const file = process.argv[2] ?? "out/check-files.js", text = await buildCheckBundle();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  console.log(`${file}: ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB, ${(Bun.gzipSync(text).byteLength / 1024).toFixed(0)} KB gzipped`);
}
