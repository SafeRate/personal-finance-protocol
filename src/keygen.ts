/**
 * Record signing keys (0.95.0): personal-finance-protocol/keygen makes a publisher's keys with Web Crypto and
 * @noble/post-quantum alone, no zod and no node:, so a partner can make them in its own setup (its own secret store,
 * each half stored where it likes) and write throwaway keys in tests, without the main entry or a second pin of
 * @noble/post-quantum. `pfp keygen` makes its keys with it.
 *
 *   const { secrets, recordKeys } = await generateRecordKeys({ kidPrefix: "acme-2026-12" });
 *   // secrets.es256 and secrets.mlDsa: the private halves, in the shape createEdgeSigner takes; store them
 *   // recordKeys: the public halves, for the manifest's recordKeys; the ML-DSA key is required
 *
 * The ML-DSA key is FIPS 204 key generation from a 32-byte seed (mlDsaFromSeed), so storing the seed is enough.
 */
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";

export type MlDsaAlg = "ML-DSA-44" | "ML-DSA-65" | "ML-DSA-87";
const ML = { "ML-DSA-44": ml_dsa44, "ML-DSA-65": ml_dsa65, "ML-DSA-87": ml_dsa87 } as const;

/** The private ES256 key as a JWK, and the public halves as a manifest lists them. */
export type Es256PrivateJwk = { kty: "EC"; crv: "P-256"; x: string; y: string; d: string };
export type PublicRecordKey =
  | { kid: string; jwk: { kty: "EC"; crv: "P-256"; x: string; y: string }; validFrom?: string; required?: boolean }
  | { kid: string; jwk: { kty: "AKP"; alg: MlDsaAlg; pub: string }; validFrom?: string; required?: boolean };
/** What generateRecordKeys returns: the private halves, each its own object so each can be stored on its own, and the public halves. */
export type RecordKeySet = {
  secrets: { es256: { kid: string; jwk: Es256PrivateJwk }; mlDsa: { kid: string; alg: "ML-DSA-65" | "ML-DSA-87"; seed: string } };
  recordKeys: [PublicRecordKey, PublicRecordKey];
};

const b64u = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));

/** The ML-DSA key pair a 32-byte seed determines (FIPS 204), in the shapes the package's signers and verifiers take. */
export function mlDsaFromSeed(alg: MlDsaAlg, seed: Uint8Array | string) {
  const s = typeof seed === "string" ? fromB64u(seed) : seed;
  if (typeof alg !== "string" || !Object.hasOwn(ML, alg)) throw new Error(`${String(alg).slice(0, 20)} isn't ML-DSA-44, -65 or -87`);   // 0.96.1: own names only
  if (s.length !== 32) throw new Error("an ML-DSA seed is 32 bytes");
  const k = ML[alg].keygen(s);
  return { publicKey: { alg, pub: k.publicKey }, secretKey: { alg, secretKey: k.secretKey }, jwk: { kty: "AKP" as const, alg, pub: b64u(k.publicKey) } };
}
/** A fresh ML-DSA key pair, and its seed (ML-DSA-65 unless said). */
export function generateMlDsa(alg: MlDsaAlg = "ML-DSA-65") {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  return { ...mlDsaFromSeed(alg, seed), seed };
}

/**
 * A first set of record signing keys: an ES256 key and an ML-DSA key (65 by default, or 87), with kids
 * `<prefix>-es256` and `<prefix>-mldsa65`. The ML-DSA key is listed `required`, so once the manifest lists it, a record
 * signed with ES256 alone fails. `validFrom` goes on both public keys when given.
 */
export async function generateRecordKeys(opts: { kidPrefix: string; mlDsa?: "ML-DSA-65" | "ML-DSA-87"; validFrom?: string }): Promise<RecordKeySet> {
  const { kidPrefix, validFrom } = opts ?? ({} as { kidPrefix: string });
  const alg = opts?.mlDsa ?? "ML-DSA-65";
  if (typeof kidPrefix !== "string" || !/^[A-Za-z0-9._-]{1,60}$/.test(kidPrefix)) throw new Error("kidPrefix is 1 to 60 letters, digits, dots, dashes or underscores (for example acme-2026-12)");
  if (alg !== "ML-DSA-65" && alg !== "ML-DSA-87") throw new Error("mlDsa is ML-DSA-65 or ML-DSA-87: ML-DSA-44 is below the accepted category");
  if (validFrom !== undefined && Number.isNaN(Date.parse(validFrom))) throw new Error("validFrom is an ISO date-time");
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const j = await crypto.subtle.exportKey("jwk", pair.privateKey) as { x: string; y: string; d: string };
  const pq = generateMlDsa(alg);
  const kids = { es256: `${kidPrefix}-es256`, mlDsa: `${kidPrefix}-${alg.toLowerCase().replace("ml-dsa-", "mldsa")}` };
  const when = validFrom ? { validFrom } : {};
  return {
    secrets: { es256: { kid: kids.es256, jwk: { kty: "EC", crv: "P-256", x: j.x, y: j.y, d: j.d } }, mlDsa: { kid: kids.mlDsa, alg, seed: b64u(pq.seed) } },
    recordKeys: [{ kid: kids.es256, jwk: { kty: "EC", crv: "P-256", x: j.x, y: j.y }, ...when }, { kid: kids.mlDsa, jwk: pq.jwk, ...when, required: true }],
  };
}

// 0.104.0: a key id from the key (RFC 7638 thumbprint). The public halves of keys already held are on
// personal-finance-protocol/keygen/setup, for setup scripts and tests only: never derive a manifest's recordKeys at run time.
export { kidForPublicKey } from "./protocol/thumbprint";
