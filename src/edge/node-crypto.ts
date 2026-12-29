/**
 * What the edge builds use in place of node:crypto (0.93.0; before, the browser file check's alone). Three
 * builds map the import here: personal-finance-protocol/verify/edge, for a Worker without nodejs_compat
 * (scripts/build-verify-edge.ts), the website's file check (scripts/build-check-bundle.ts), and the website's own
 * pages (apps/site/vite.config.ts). It covers only what verifying needs, synchronously as node:crypto does: digests and
 * HMACs (@noble/hashes, MIT), and reading an EC P-256 public key from a JWK and verifying an ES256 signature with it
 * (@noble/curves, MIT), and from 0.117.0 reading an Ed25519 public key and verifying with it (RFC 9421 requests, Web Bot
 * Auth). ML-DSA already goes through @noble/post-quantum. Anything that signs throws: these builds never
 * sign. (A Worker signs with personal-finance-protocol/signer, on Web Crypto.)
 *
 * Signatures are verified exactly as node does: DER in, the message hashed with SHA-256, high-S signatures accepted
 * (OpenSSL doesn't normalize S, so neither may the verifier).
 */
import { sha256, sha384, sha512 } from "@noble/hashes/sha2.js";
import { sha3_256, sha3_512 } from "@noble/hashes/sha3.js";
import { p256 } from "@noble/curves/nist.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { hmac } from "@noble/hashes/hmac.js";

const HASHES: Record<string, (m: Uint8Array) => Uint8Array> = { sha256, sha384, sha512, "sha3-256": sha3_256, "sha3-512": sha3_512, SHA256: sha256 };
const bytes = (d: string | Uint8Array) => (typeof d === "string" ? new TextEncoder().encode(d) : d);
const concat = (parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function base64(b: Uint8Array, url: boolean): string {
  let s = "";
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < b.length ? B64[n & 63] : "=");
  }
  return url ? s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : s;
}
function fromBase64url(s: string): Uint8Array {
  const t = s.replace(/-/g, "+").replace(/_/g, "/"), out: number[] = [];
  let buf = 0, n = 0;
  for (const c of t) { const v = B64.indexOf(c); if (v < 0) continue; buf = (buf << 6) | v; n += 6; if (n >= 8) { n -= 8; out.push((buf >> n) & 255); } }
  return new Uint8Array(out);
}
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const unavailable = (what: string) => () => { throw new Error(`${what} isn't available in an edge build of the verifier: sign with personal-finance-protocol/signer, or use the package under Node or Bun`); };

/** A digest, as createHash(alg).update(...).digest(encoding) gives it. */
export function createHash(alg: string) {
  const h = Object.hasOwn(HASHES, alg) ? HASHES[alg] : undefined;   // 0.93.1: own names only, never "constructor" or "toString"
  if (!h) throw new Error(`${alg} isn't a digest an edge build knows`);
  const parts: Uint8Array[] = [];
  const self = {
    update(d: string | Uint8Array) { parts.push(bytes(d)); return self; },
    digest(encoding?: string): any {
      const out = h(concat(parts));
      if (encoding === "hex") return hex(out);
      if (encoding === "base64") return base64(out, false);
      if (encoding === "base64url") return base64(out, true);
      // the edge builds give this module their own Buffer (scripts/edge-build.ts); the site's pages have none
      return typeof Buffer !== "undefined" ? Buffer.from(out) : out;
    },
  };
  return self;
}

/** A public key read from a JWK: EC P-256, or (0.117.0) Ed25519 for request signatures. */
export class KeyObject {
  readonly type = "public";
  readonly asymmetricKeyType: "ec" | "ed25519";
  readonly asymmetricKeyDetails: { namedCurve?: string };
  constructor(readonly jwk: { kty: "EC"; crv: "P-256"; x: string; y: string } | { kty: "OKP"; crv: "Ed25519"; x: string }) {
    this.asymmetricKeyType = jwk.kty === "OKP" ? "ed25519" : "ec";
    this.asymmetricKeyDetails = jwk.kty === "OKP" ? {} : { namedCurve: "prime256v1" };
  }
  /** An EC key's point, uncompressed (0x04, x, y); an Ed25519 key's 32 bytes. */
  get point() { return this.jwk.kty === "OKP" ? fromBase64url(this.jwk.x) : concat([new Uint8Array([4]), fromBase64url(this.jwk.x), fromBase64url(this.jwk.y)]); }
  export(o?: { format?: string }) { if (o?.format === "jwk") return { ...this.jwk }; throw new Error("an edge build exports keys only as JWKs"); }
}

/** Reads a P-256 or Ed25519 public key from a JWK, as createPublicKey({ key: jwk, format: "jwk" }) does. */
export function createPublicKey(o: { key: { kty?: string; crv?: string; x?: string; y?: string }; format?: string } | KeyObject): KeyObject {
  if (o instanceof KeyObject) return o;
  const k = o.key;
  if (o.format === "jwk" && k?.kty === "OKP" && k.crv === "Ed25519" && typeof k.x === "string") {
    const key = new KeyObject({ kty: "OKP", crv: "Ed25519", x: k.x });
    if (key.point.length !== 32) throw new Error("an Ed25519 public key is 32 bytes");
    ed25519.Point.fromBytes(key.point);   // throws when it isn't a point on the curve, as node does
    return key;
  }
  if (o.format !== "jwk" || k?.kty !== "EC" || k.crv !== "P-256" || typeof k.x !== "string" || typeof k.y !== "string") throw new Error("an edge build reads only EC P-256 and Ed25519 public keys from JWKs");
  const key = new KeyObject({ kty: "EC", crv: "P-256", x: k.x, y: k.y });
  p256.Point.fromBytes(key.point);   // throws when it isn't a point on the curve, as node does
  return key;
}

/** Verifies an ECDSA P-256 signature over SHA-256, as createVerify("SHA256").update(data).verify(key, der) does. */
export function createVerify(alg: string) {
  if (alg !== "SHA256") throw new Error(`an edge build verifies only SHA256 signatures, not ${alg}`);
  const parts: Uint8Array[] = [];
  const self = {
    update(d: string | Uint8Array) { parts.push(bytes(d)); return self; },
    verify(key: KeyObject, der: Uint8Array): boolean {
      if (!(key instanceof KeyObject) || key.asymmetricKeyType !== "ec") return false;
      try { return p256.verify(der, concat(parts), key.point, { prehash: true, lowS: false, format: "der" }); } catch { return false; }
    },
  };
  return self;
}

export const createSign = unavailable("signing");
/** An HMAC, as createHmac(alg, key).update(...).digest(encoding) gives it (webhook signatures). */
export function createHmac(alg: string, key: string | Uint8Array) {
  const h = Object.hasOwn(HASHES, alg) ? HASHES[alg] : undefined;   // 0.93.1: own names only, never "constructor" or "toString"
  if (!h) throw new Error(`${alg} isn't a digest an edge build knows`);
  const parts: Uint8Array[] = [];
  const self = {
    update(d: string | Uint8Array) { parts.push(bytes(d)); return self; },
    digest(encoding?: string): any {
      const out = hmac(h as Parameters<typeof hmac>[0], bytes(key), concat(parts));
      if (encoding === "hex") return hex(out);
      if (encoding === "base64") return base64(out, false);
      if (encoding === "base64url") return base64(out, true);
      return typeof Buffer !== "undefined" ? Buffer.from(out) : out;
    },
  };
  return self;
}

/** Whether two byte strings are equal, in time that doesn't depend on where they differ; throws on unequal lengths, as node does. */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) throw new RangeError("Input buffers must have the same byte length");
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
export const sign = unavailable("signing");
/** Verifies an Ed25519 signature, as verify(null, data, key, sig) does (RFC 8032, no prehash; 0.117.0). */
export function verify(alg: null | undefined, data: Uint8Array | string, key: KeyObject, sig: Uint8Array): boolean {
  if (alg != null || !(key instanceof KeyObject) || key.asymmetricKeyType !== "ed25519") throw new Error("an edge build verifies only Ed25519 with verify(null, ...)");
  try { return sig.length === 64 && ed25519.verify(sig, bytes(data), key.point, { zip215: false }); } catch { return false; }
}
export const generateKeyPairSync = unavailable("key generation");
export const randomBytes = unavailable("randomBytes");
export default { createHash, createPublicKey, createVerify, KeyObject, createSign, createHmac, timingSafeEqual, sign, verify, generateKeyPairSync, randomBytes };
