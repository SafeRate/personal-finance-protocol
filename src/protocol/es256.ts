/**
 * ES256 (ECDSA P-256 with SHA-256) in the raw r||s form JWS and RFC 9421 use, built only on the node:crypto calls
 * every runtime supports: Node, Bun, and Cloudflare Workers (whose node:crypto rejects a key object alongside
 * dsaEncoding: "ieee-p1363"). Signatures are made and checked in DER and converted.
 */
import { createSign, createVerify, type KeyObject } from "node:crypto";

/** A DER-encoded ECDSA signature as the 64-byte r||s JWS uses. */
/** Base64url without padding, as JWS segments are written (RFC 7515). */
export const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export function derToRaw(der: Uint8Array): Buffer {
  let i = 2;                                   // SEQUENCE, length (short form for P-256)
  if (der[1] & 0x80) i += der[1] & 0x7f;
  const int = () => { i++; const len = der[i++]; const v = der.subarray(i, i + len); i += len; return v; };
  const part = (v: Uint8Array) => { const s = v[0] === 0 ? v.subarray(1) : v; const out = Buffer.alloc(32); out.set(s, 32 - s.length); return out; };
  const r = int(), s = int();
  return Buffer.concat([part(r), part(s)]);
}

/** A 64-byte r||s signature as DER. */
export function rawToDer(raw: Uint8Array): Buffer {
  if (raw.length !== 64) throw new Error("an ES256 signature is 64 bytes");
  const int = (v: Uint8Array) => { let j = 0; while (j < v.length - 1 && v[j] === 0) j++; let b = v.subarray(j); if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]); return Buffer.concat([Buffer.from([0x02, b.length]), b]); };
  const body = Buffer.concat([int(raw.subarray(0, 32)), int(raw.subarray(32))]);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}

/** Signs data with a P-256 private key; returns the raw 64-byte signature. */
export function signEs256(data: string | Uint8Array, key: KeyObject): Buffer {
  return derToRaw(createSign("SHA256").update(data).sign(key));
}

/** Whether a raw 64-byte signature over data verifies with a P-256 public key. A malformed signature is false. */
export function verifyEs256(data: string | Uint8Array, raw: Uint8Array, key: KeyObject): boolean {
  let der: Buffer;
  try { der = rawToDer(raw); } catch { return false; }
  return createVerify("SHA256").update(data).verify(key, der);
}

/** (0.118.0: moved from signatures.ts.) The names runtimes give P-256 (asymmetricKeyDetails.namedCurve is OpenSSL's: prime256v1). */
const P256_NAMES = new Set(["prime256v1", "P-256", "secp256r1"]);
/**
 * The algorithm a node KeyObject signs with, read from the key itself. Only ES256 (an EC key on P-256) is supported
 * as a KeyObject; any other (Ed25519, P-384, RSA, an ML-DSA KeyObject, a secret key) is undefined, so it's never
 * signed or verified as if it were ES256. ML-DSA keys are passed as their bytes (MlDsaPublicKey, MlDsaSecretKey).
 */
export function keyObjectAlg(key: KeyObject): "ES256" | undefined {
  if (key.type === "secret" || key.asymmetricKeyType !== "ec") return undefined;
  let curve = key.asymmetricKeyDetails?.namedCurve;
  if (curve === undefined) { try { curve = (key.export({ format: "jwk" }) as { crv?: string }).crv; } catch { return undefined; } }   // a runtime without asymmetricKeyDetails
  return curve !== undefined && P256_NAMES.has(curve) ? "ES256" : undefined;
}
