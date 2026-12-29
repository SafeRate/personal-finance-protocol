/**
 * Builds personal-finance-protocol/verify/edge (0.93.0): src/verify.ts, the same checks a registry runs, as one ES
 * module that imports nothing from node:, for a Cloudflare Worker without nodejs_compat or a browser. It's the
 * verifier's own code, not a second one: node:crypto is src/edge/node-crypto.ts and Buffer is bundled privately
 * (scripts/edge-build.ts). zod, @noble and tldts stay imports, resolved from the consumer's own install.
 *
 *   bun run scripts/build-verify-edge.ts [outfile]     default dist/verify-edge.mjs
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { edgePlugin } from "./edge-build";

const root = resolve(import.meta.dir, "..");
export const EDGE_EXTERNAL = ["zod", "@noble/hashes", "@noble/curves", "@noble/post-quantum", "tldts"];

/** Builds the entry (src/verify.ts, or from 0.118.0 src/verifyRequests.ts for /verify/edge/requests) and returns its text. */
export async function buildVerifyEdge(entry = "src/verify.ts"): Promise<string> {
  const out = await Bun.build({
    entrypoints: [join(root, entry)],
    target: "browser", format: "esm", minify: false,
    external: EDGE_EXTERNAL.flatMap((p) => [p, `${p}/*`]),
    plugins: [edgePlugin()],
  });
  if (!out.success) throw new Error(`personal-finance-protocol/verify/edge didn't build:\n${out.logs.map(String).join("\n")}`);
  const name = entry === "src/verify.ts" ? "verify/edge" : entry === "src/verifyWebCrypto.ts" ? "verify/webcrypto" : "verify/edge/requests";
  return `// personal-finance-protocol/${name}, built from ${entry} by scripts/build-verify-edge.ts. Apache-2.0.\n${await out.outputs[0].text()}`;
}

/**
 * The entry's types (0.102.0): dist/verify.d.ts and the declarations it reaches, copied to dist/verify-edge/ with
 * node:crypto's KeyObject swapped for an opaque class and Buffer for Uint8Array, so a project without @types/node (a Worker, a browser app) type-checks
 * against the edge entry. On the edge a key comes only from keyFromJwk, so nothing needs node's KeyObject. Run after tsc.
 */
export function writeVerifyEdgeTypes(dist = join(root, "dist")): number {
  const out = join(dist, "verify-edge"), seen = new Set<string>();
  const walk = (rel: string) => {
    const file = join(dist, rel);
    if (seen.has(rel) || !existsSync(file)) return;
    seen.add(rel);
    let text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/(?:from |import\()"(\.[^"]+)"/g)) walk(join(dirname(rel), `${m[1]}.d.ts`));
    text = text.replace(/^import \{ (?:type )?KeyObject \} from "node:crypto";$/m,
      "/** On the edge, a key made by keyFromJwk: opaque, made and read only by this package (verify/edge has no node:crypto). */\ndeclare class KeyObject { private readonly edgeKey; }");
    // the edge bundles Buffer privately, so what's a Buffer in Node is typed as the Uint8Array it extends
    text = text.split("\n").map((l) => /^\s*(\*|\/\/|\/\*)/.test(l) ? l : l.replace(/\bBuffer\b/g, "Uint8Array")).join("\n");
    if (/from "node:/.test(text)) throw new Error(`${rel} imports from node:, which verify/edge's types can't carry`);
    mkdirSync(dirname(join(out, rel)), { recursive: true });
    writeFileSync(join(out, rel), text);
  };
  walk("verify.d.ts");
  walk("verifyRequests.d.ts");   // 0.118.0: /verify/edge/requests
  walk("verifyWebCrypto.d.ts");   // 1.0.0: /verify/webcrypto
  return seen.size;
}

if (import.meta.main) {
  const file = process.argv[2] ?? join(root, "dist/verify-edge.mjs"), text = await buildVerifyEdge();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  if (!process.argv[2]) {
    const slim = await buildVerifyEdge("src/verifyRequests.ts"), slimFile = join(root, "dist/verify-edge-requests.mjs");
    if (/["']zod["']/.test(slim)) throw new Error("personal-finance-protocol/verify/edge/requests imports zod: something it reaches pulls in a schema");
    writeFileSync(slimFile, slim);
    console.log(`dist/verify-edge-requests.mjs: ${(Buffer.byteLength(slim) / 1024).toFixed(0)} KB, ${(Bun.gzipSync(slim).byteLength / 1024).toFixed(0)} KB gzipped`);
    const wc = await buildVerifyEdge("src/verifyWebCrypto.ts"), wcFile = join(root, "dist/verify-webcrypto.mjs");
    if (/["'](zod|@noble\/[^"']+|node:[^"']+)["']/.test(wc)) throw new Error("personal-finance-protocol/verify/webcrypto imports zod, @noble or node:: it must need Web Crypto alone");
    writeFileSync(wcFile, wc);
    console.log(`dist/verify-webcrypto.mjs: ${(Buffer.byteLength(wc) / 1024).toFixed(1)} KB, ${(Bun.gzipSync(wc).byteLength / 1024).toFixed(1)} KB gzipped`);
    console.log(`dist/verify-edge/: ${writeVerifyEdgeTypes()} declaration files`);
  }
  console.log(`${file.replace(root + "/", "")}: ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB, ${(Bun.gzipSync(text).byteLength / 1024).toFixed(0)} KB gzipped`);
}
