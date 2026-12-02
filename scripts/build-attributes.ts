/**
 * Writes src/extensions/attributes.data.ts from registry/attributes.json, so the attribute registry is part of the
 * code: the package's main entry then reads nothing from disk when it's imported, and runs in a Worker or a browser.
 * Run by `bun run build`; test/conformance.test.ts checks the two match.
 */
import { readFileSync, writeFileSync } from "node:fs";

const data = JSON.parse(readFileSync("registry/attributes.json", "utf8"));
writeFileSync("src/extensions/attributes.data.ts",
  `// Generated from registry/attributes.json by scripts/build-attributes.ts. Don't edit: change the JSON and run bun run build.\n` +
  `export const ATTRIBUTES_DATA: unknown[] = ${JSON.stringify(data, null, 2)};\n`);
