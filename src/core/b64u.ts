/**
 * Canonical base64url without Buffer (0.95.0), for the schemas a Worker without nodejs_compat loads (the manifest's
 * keys): the bytes a string decodes to only if it's the one spelling of them, as Buffer's round trip
 * (Buffer.from(s, "base64url").toString("base64url") === s) accepts: base64url characters only, no padding, no
 * impossible length, and no set bits after the last byte.
 */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function fromCanonicalB64u(s: string): Uint8Array | undefined {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return undefined;
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let buf = 0, bits = 0, j = 0;
  for (let i = 0; i < s.length; i++) {
    buf = (buf << 6) | ALPHABET.indexOf(s[i]); bits += 6;
    if (bits >= 8) { bits -= 8; out[j++] = (buf >> bits) & 255; buf &= (1 << bits) - 1; }
  }
  return buf === 0 ? out : undefined;   // leftover bits set: a second spelling of the same bytes
}
