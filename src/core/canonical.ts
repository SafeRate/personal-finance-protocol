/**
 * Canonical JSON and the hashes taken over it: what every signature in the protocol covers. No node: imports, so a
 * signer in a Cloudflare Worker hashes with the same code a verifier does (0.80.1).
 */
import { digestOf, digestMatches, type DigestAlg } from "./digestCore";

/**
 * A digest over canonical JSON (sorted keys, no whitespace), "<alg>:<hex>", sha256 unless asked otherwise. Binds a
 * mandate to exactly what the person saw.
 */
export function canonicalHash(value: unknown, alg: DigestAlg = "sha256"): string {
  return digestOf(canonicalJson(value), alg);
}
/**
 * Whether a value's canonical JSON hashes to a digest, by the algorithm the digest names (bare hex is sha256). A
 * verifier uses this, never canonicalHash(value) === digest, so a signer may have used any registered algorithm.
 */
export function canonicalHashMatches(digest: unknown, value: unknown): boolean {
  return digestMatches(digest, canonicalJson(value));
}

/**
 * Canonical JSON: keys sorted by UTF-16 code units, as RFC 8785 (JCS) sorts them, no whitespace, undefined dropped, numbers
 * as ECMAScript prints them. It's what hashes and challenges are taken over. The string is built here rather than by
 * JSON.stringify of a rebuilt object, because a JavaScript object puts integer-like keys ("2", "17031") first in numeric
 * order whatever order they were added in, so its output wouldn't be sorted the way another language sorts it.
 */
export function canonicalJson(value: unknown): string {
  // only what JSON holds: a Date or Map would hash as {}, and NaN, Infinity and null alike, so two different values could share a hash
  const ser = (v: unknown, at: string): string => {
    if (v === null || typeof v === "string" || typeof v === "boolean") return JSON.stringify(v);
    if (typeof v === "number") { if (!Number.isFinite(v)) throw new TypeError(`${at || "the value"} is ${v}, which JSON can't hold`); return JSON.stringify(v); }
    if (Array.isArray(v)) return `[${v.map((x, i) => ser(x === undefined ? null : x, `${at}[${i}]`)).join(",")}]`;
    if (typeof v === "object") {
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) throw new TypeError(`${at || "the value"} is a ${(v as object).constructor?.name ?? "non-plain object"}, not plain JSON`);
      const o = v as Record<string, unknown>;
      const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();   // the default sort compares UTF-16 code units
      return `{${keys.map((k) => `${JSON.stringify(k)}:${ser(o[k], at ? `${at}.${k}` : k)}`).join(",")}}`;
    }
    throw new TypeError(`${at || "the value"} is a ${typeof v}, which JSON can't hold`);
  };
  return ser(value, "");
}

