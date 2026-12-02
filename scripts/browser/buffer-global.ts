/**
 * The checker's code uses node's global Buffer (base64url, concatenation). A browser has none, so the bundle sets
 * bun's browser build of node:buffer as the global before any checker module runs (check-files.ts imports this
 * first). That build doesn't know the base64url encoding, which JWS and JWKs use throughout, so it's taught here:
 * decoding reads base64url as base64 already does (it takes - and _), and encoding writes base64 and converts it.
 */
import { Buffer } from "node:buffer";

type Enc = string | undefined;
const g = globalThis as { Buffer?: unknown };
if (!g.Buffer) {
  const B = Buffer as unknown as { from: (...a: unknown[]) => Uint8Array; prototype: { toString: (enc?: Enc, start?: number, end?: number) => string } };
  const from = B.from, toString = B.prototype.toString;
  B.from = function (this: unknown, v: unknown, enc?: unknown, len?: unknown) {
    return enc === "base64url" ? from.call(this, v, "base64") : from.call(this, v, enc, len);
  };
  B.prototype.toString = function (this: unknown, enc?: Enc, start?: number, end?: number) {
    return enc === "base64url" ? toString.call(this, "base64", start, end).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : toString.call(this, enc, start, end);
  };
  g.Buffer = Buffer;
}
