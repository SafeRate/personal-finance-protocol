/**
 * Builds the package's native ES modules (0.94.0) beside tsc's CommonJS: dist/esm, one module per source file, so a
 * bundler drops the modules an app doesn't import (importing only SCHEMA_VERSION bundles about a tenth of what the
 * CommonJS build does) and Node's `import` gets ESM. The package's exports name them under the `import` condition;
 * `require` still gets dist/*.js, and both share dist/*.d.ts.
 *
 * tsc (tsconfig.esm.json) writes the modules; the source's relative imports carry no extension, which Node's ESM
 * loader needs, so each is rewritten to the file it resolves to (./x.js or ./x/index.js), and the build fails on one
 * that resolves to nothing. dist/esm/package.json marks the folder as ES modules with no side effects.
 *
 * Not built as ESM: the CLI, and registry-data, which reads the registry's files beside it through __dirname, so it
 * keeps only its CommonJS build (Node's import loads it as it is). verify/edge is scripts/build-verify-edge.ts.
 *
 *   bun run scripts/build-esm.ts
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
/** Each ES module entry, as its export names it. */
export const ESM_ENTRIES = { ".": "dist/esm/index.js", "./reference": "dist/esm/reference.js", "./webmcp": "dist/esm/webmcp.js", "./signer": "dist/esm/signer/index.js", "./signer/records": "dist/esm/signer/records.js", "./verify": "dist/esm/verify.js", "./schemas": "dist/esm/schemas.js", "./manifest": "dist/esm/manifest.js", "./keygen": "dist/esm/keygen.js", "./keygen/setup": "dist/esm/keygenSetup.js", "./property-facts": "dist/esm/propertyFactsEntry.js" } as const;

/** Rewrites one module's relative imports to the files they resolve to; returns the specifiers that resolve to nothing. */
export function rewriteSpecifiers(file: string, text: string): { text: string; unresolved: string[] } {
  const unresolved: string[] = [];
  const out = text.replace(/((?:\bfrom|\bimport)\s*["'])(\.\.?\/[^"']*)(["'])/g, (m, a: string, spec: string, b: string) => {
    if (/\.(m?js|json)$/.test(spec)) return m;
    const abs = resolve(dirname(file), spec);
    if (existsSync(`${abs}.js`)) return `${a}${spec}.js${b}`;
    if (existsSync(join(abs, "index.js"))) return `${a}${spec}/index.js${b}`;
    unresolved.push(spec);
    return m;
  });
  return { text: out, unresolved };
}

export function buildEsm(): string[] {
  const out = join(root, "dist/esm");
  rmSync(out, { recursive: true, force: true });
  const tsc = Bun.spawnSync(["bunx", "tsc", "-p", join(root, "tsconfig.esm.json")], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (tsc.exitCode !== 0) throw new Error(`tsc -p tsconfig.esm.json failed:\n${tsc.stdout.toString()}${tsc.stderr.toString()}`);
  const files = (readdirSync(out, { recursive: true }) as string[]).filter((f) => f.endsWith(".js")).map((f) => join(out, f));
  const bad: string[] = [];
  for (const f of files) {
    const r = rewriteSpecifiers(f, readFileSync(f, "utf8"));
    bad.push(...r.unresolved.map((s) => `${f.replace(root + "/", "")}: ${s}`));
    writeFileSync(f, r.text);
  }
  if (bad.length) throw new Error(`relative imports that resolve to no module:\n${bad.join("\n")}`);
  rmSync(join(out, "registryData.js"), { force: true });   // CommonJS only (see above)
  writeFileSync(join(out, "package.json"), `${JSON.stringify({ type: "module", sideEffects: false }, null, 2)}\n`);
  return files;
}

if (import.meta.main) console.log(`dist/esm: ${buildEsm().length} modules`);
