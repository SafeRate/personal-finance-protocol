/**
 * What every edge build of the protocol's code shares (0.93.0): personal-finance-protocol/verify/edge
 * (scripts/build-verify-edge.ts) and the website's file check (scripts/build-check-bundle.ts). The code imports
 * node:crypto and uses node's Buffer; a Worker without nodejs_compat, or a browser, has neither. So in these builds:
 *
 *   - node:crypto is src/edge/node-crypto.ts (digests, HMACs and ES256 verification on @noble, synchronously);
 *   - each module of the package's that names Buffer imports src/edge/buffer.ts, a Buffer bundled privately, so the
 *     build never sets a global Buffer in its host.
 */
import { readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { BunPlugin } from "bun";

const root = resolve(import.meta.dir, "..");
const SRC = join(root, "src") + sep, BUFFER = join(root, "src/edge/buffer.ts");

export function edgePlugin(): BunPlugin {
  return {
    name: "pfp-edge",
    setup(b) {
      b.onResolve({ filter: /^(node:)?crypto$/ }, () => ({ path: join(root, "src/edge/node-crypto.ts") }));
      b.onLoad({ filter: /\.ts$/ }, (a) => {
        const text = readFileSync(a.path, "utf8");
        if (!a.path.startsWith(SRC) || a.path === BUFFER || !/\bBuffer\b/.test(text)) return { contents: text, loader: "ts" };
        return { contents: `import { Buffer } from ${JSON.stringify(BUFFER)};\n${text}`, loader: "ts" };
      });
    },
  };
}
