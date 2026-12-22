/**
 * The Buffer the edge builds use (0.93.0). The verifier's code uses node's Buffer (base64url, concatenation). A Worker
 * without nodejs_compat, or a browser, has none, so the edge builds (scripts/edge-build.ts) import this module wherever
 * the code names Buffer, and never set a global: a library that adds globalThis.Buffer changes its host's code.
 *
 * In those builds node:buffer is bun's browser copy, bundled privately, which doesn't know base64url, the encoding JWS
 * and JWKs use throughout; it's taught here. Under Node or Bun, whose Buffer already knows it, nothing is changed.
 */
import { Buffer } from "node:buffer";

type Enc = string | undefined;
const knowsBase64url = (() => {
  try { return Buffer.from("_w", "base64url")[0] === 255 && Buffer.from([255]).toString("base64url") === "_w"; } catch { return false; }
})();
if (!knowsBase64url) {
  const B = Buffer as unknown as { from: (...a: unknown[]) => Uint8Array; prototype: { toString: (enc?: Enc, start?: number, end?: number) => string } };
  const from = B.from, toString = B.prototype.toString;
  B.from = function (this: unknown, v: unknown, enc?: unknown, len?: unknown) {
    return enc === "base64url" ? from.call(this, v, "base64") : from.call(this, v, enc, len);
  };
  B.prototype.toString = function (this: unknown, enc?: Enc, start?: number, end?: number) {
    return enc === "base64url" ? toString.call(this, "base64", start, end).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : toString.call(this, enc, start, end);
  };
}
export { Buffer };
