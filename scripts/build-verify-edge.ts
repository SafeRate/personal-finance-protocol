/**
 * Builds personal-finance-protocol/verify/edge (0.93.0): src/verify.ts, the same checks a registry runs, as one ES
 * module that imports nothing from node:, for a Cloudflare Worker without nodejs_compat or a browser. It's the
 * verifier's own code, not a second one: node:crypto is src/edge/node-crypto.ts and Buffer is bundled privately
 * (scripts/edge-build.ts). zod, @noble and tldts stay imports, resolved from the consumer's own install.
 *
 *   bun run scripts/build-verify-edge.ts [outfile]     default dist/verify-edge.mjs
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { edgePlugin } from "./edge-build";

const root = resolve(import.meta.dir, "..");
export const EDGE_EXTERNAL = ["zod", "@noble/hashes", "@noble/curves", "@noble/post-quantum", "tldts"];

/** Builds the entry and returns its text. */
export async function buildVerifyEdge(): Promise<string> {
  const out = await Bun.build({
    entrypoints: [join(root, "src/verify.ts")],
    target: "browser", format: "esm", minify: false,
    external: EDGE_EXTERNAL.flatMap((p) => [p, `${p}/*`]),
    plugins: [edgePlugin()],
  });
  if (!out.success) throw new Error(`personal-finance-protocol/verify/edge didn't build:\n${out.logs.map(String).join("\n")}`);
  return `// personal-finance-protocol/verify/edge, built from src/verify.ts by scripts/build-verify-edge.ts. Apache-2.0.\n${await out.outputs[0].text()}`;
}

if (import.meta.main) {
  const file = process.argv[2] ?? join(root, "dist/verify-edge.mjs"), text = await buildVerifyEdge();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  console.log(`${file.replace(root + "/", "")}: ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB, ${(Bun.gzipSync(text).byteLength / 1024).toFixed(0)} KB gzipped`);
}
