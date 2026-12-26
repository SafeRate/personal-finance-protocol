/**
 * A key id from the key itself (0.104.0): the RFC 7638 JWK thumbprint, SHA-256 over the required public members in
 * lexicographic order and base64url. For an EC key they are `crv`, `kty`, `x` and `y` (RFC 7638 section 3.2); for an
 * ML-DSA key ("AKP") `alg`, `kty` and `pub`, as the IETF draft for ML-DSA in JOSE defines its thumbprint. Web Crypto
 * only, no zod and no node:, so /keygen and /manifest both carry it.
 *
 *   await kidForPublicKey({ kty: "EC", crv: "P-256", x, y }, "acme")   // "acme-" + 43 base64url characters
 *
 * A key carrying a private member (EC `d`, ML-DSA `priv` or `seed`) is refused, as is a malformed one, so a leaked
 * secret is never hashed into an id that gets published. The same public key always gives the same id, whatever other
 * members (kid, use, key_ops) it carries.
 */
import { onP256, akpPubOk, ML_DSA, type MlDsaAlg } from "./jwkCheck";

const PREFIX = /^[A-Za-z0-9._-]{1,60}$/;
const b64u = (b: Uint8Array) => { let s = ""; for (const c of b) s += String.fromCharCode(c); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };

/** The members RFC 7638 hashes, as canonical JSON (no whitespace, members in lexicographic order), or why the key isn't one. */
export function thumbprintInput(jwk: unknown): string {
  if (!jwk || typeof jwk !== "object" || Array.isArray(jwk)) throw new Error("the key is a JWK object");
  const k = jwk as Record<string, unknown>;
  for (const m of ["d", "priv", "seed"]) if (Object.hasOwn(k, m)) throw new Error(`the key carries the private member ${m}: give the public key only`);
  if (k.kty === "EC") {
    if (k.crv !== "P-256" || typeof k.x !== "string" || typeof k.y !== "string" || !onP256(k.x, k.y)) throw new Error("an EC key here is a point on P-256, with x and y");
    return JSON.stringify({ crv: k.crv, kty: k.kty, x: k.x, y: k.y });
  }
  if (k.kty === "AKP") {
    if (typeof k.alg !== "string" || !(ML_DSA as readonly string[]).includes(k.alg) || typeof k.pub !== "string" || !akpPubOk(k.alg as MlDsaAlg, k.pub)) throw new Error("an AKP key here is ML-DSA-44, -65 or -87, with a pub of its length");
    return JSON.stringify({ alg: k.alg, kty: k.kty, pub: k.pub });
  }
  throw new Error("the key is EC (P-256) or AKP (ML-DSA)");
}

/** The key's RFC 7638 thumbprint (SHA-256, base64url), after `<prefix>-` when a prefix is given. */
export async function kidForPublicKey(jwk: unknown, prefix?: string): Promise<string> {
  if (prefix !== undefined && (typeof prefix !== "string" || !PREFIX.test(prefix))) throw new Error("a kid prefix is 1 to 60 letters, digits, dots, dashes or underscores");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(thumbprintInput(jwk))));
  return prefix ? `${prefix}-${b64u(digest)}` : b64u(digest);
}
