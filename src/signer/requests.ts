/**
 * Signing requests and webhooks in a Worker (0.117.0): RFC 9421 request signatures (P-256 or Ed25519, Web Bot Auth
 * included) and Standard Webhooks, on Web Crypto, without nodejs_compat. The signature base comes from the same builder
 * Node's signRequest uses (protocol/httpSigBase), so what a Worker signs verifies with verifyRequest, webBotAuthIssues
 * and verifyWebhook in Node or verify/edge, and the reverse. Imports nothing from node:, no Buffer and no zod.
 */
import { prepareRequestSignature, finishRequestSignature, authorityOf, type Req, type SignOptions } from "../protocol/httpSigBase";
import { SignerError } from "./core";

const enc = new TextEncoder();
const b64 = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const b64u = (b: Uint8Array) => b64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sha256 = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));

/** A delivery key's private JWK: EC P-256 or Ed25519 (OKP), with `d`. `kid` is the keyid it signs as: its manifest kid. */
export type RequestSigningKey = { kid?: string; jwk: { kty: "EC"; crv: "P-256"; x: string; y: string; d: string } | { kty: "OKP"; crv: "Ed25519"; x: string; d: string } };

export interface RequestSigner {
  /** The keyid signatures name: the kid given, or else the key's JWK thumbprint. */
  readonly kid: string;
  readonly alg: "ecdsa-p256-sha256" | "ed25519";
  /** The public JWK, to list in a manifest's deliveryKeys or a Web Bot Auth directory. */
  readonly publicJwk: { kty: "EC"; crv: "P-256"; x: string; y: string } | { kty: "OKP"; crv: "Ed25519"; x: string };
  /** The public key's RFC 7638 thumbprint, as a Web Bot Auth keyid and a directory kid. */
  readonly thumbprint: string;
  /** The headers to send, as signRequest gives them in Node: content-digest, signature-input and signature added. */
  signRequest(r: Req, createdSeconds: number, opts?: SignOptions): Promise<Record<string, string>>;
  /** A Web Bot Auth signature, as signWebBotAuth gives it: tagged, with Signature-Agent, an expiry (five minutes by default) and the thumbprint as keyid. */
  signWebBotAuth(r: Req, o: { signatureAgent: string; createdSeconds: number; expiresSeconds?: number }): Promise<Record<string, string>>;
}

/**
 * A request signer for one delivery key. The key must be P-256 or Ed25519, with its private part; anything else is a
 * SignerError `bad-key`.
 */
export async function createRequestSigner(key: RequestSigningKey): Promise<RequestSigner> {
  const j = key?.jwk as Record<string, unknown> | undefined;
  const ec = j?.kty === "EC" && j.crv === "P-256" && typeof j.x === "string" && typeof j.y === "string" && typeof j.d === "string";
  const ed = j?.kty === "OKP" && j.crv === "Ed25519" && typeof j.x === "string" && typeof j.d === "string";
  if (!ec && !ed) throw new SignerError("bad-key", "a request-signing key is a P-256 or Ed25519 private JWK (with d)");
  const publicJwk = ec ? { kty: "EC" as const, crv: "P-256" as const, x: j!.x as string, y: j!.y as string } : { kty: "OKP" as const, crv: "Ed25519" as const, x: j!.x as string };
  let priv: CryptoKey;
  try {
    priv = await crypto.subtle.importKey("jwk", { ...publicJwk, d: j!.d as string, ext: false } as JsonWebKey, ec ? { name: "ECDSA", namedCurve: "P-256" } : { name: "Ed25519" }, false, ["sign"]);
  } catch { throw new SignerError("bad-key", "the request-signing key doesn't load: its d isn't the private half of x and y, or this runtime has no Ed25519 in Web Crypto"); }
  // RFC 7638, with RFC 8037 appendix A.3 for OKP: the required members, sorted, without whitespace
  const thumbprint = b64u(await sha256(JSON.stringify(ec ? { crv: "P-256", kty: "EC", x: publicJwk.x, y: (publicJwk as { y: string }).y } : { crv: "Ed25519", kty: "OKP", x: publicJwk.x })));
  const alg = ec ? "ecdsa-p256-sha256" as const : "ed25519" as const;
  const sign = async (r: Req, keyid: string, created: number, opts: SignOptions = {}) => {
    const digest = `sha-256=:${b64(await sha256(r.body))}:`;
    let prep;
    try { prep = prepareRequestSignature(r, digest, alg, keyid, created, opts); } catch (e) { throw new SignerError("bad-request", (e as Error).message); }
    const sig = new Uint8Array(await crypto.subtle.sign(ec ? { name: "ECDSA", hash: "SHA-256" } : { name: "Ed25519" }, priv, enc.encode(prep.base)));   // ECDSA: raw r||s, as RFC 9421 wants
    return finishRequestSignature(prep, sig);
  };
  const kid = key.kid ?? thumbprint;
  return {
    kid, alg, publicJwk, thumbprint,
    signRequest: (r, createdSeconds, opts) => sign(r, kid, createdSeconds, opts),
    signWebBotAuth(r, o) {
      if (!authorityOf(r)) throw new SignerError("bad-request", "a Web Bot Auth signature covers @authority: give the request's authority");
      return sign(r, thumbprint, o.createdSeconds, { signatureAgent: o.signatureAgent, tag: "web-bot-auth", expiresSeconds: o.expiresSeconds ?? o.createdSeconds + 300 });
    },
  };
}

/**
 * Signs a webhook (Standard Webhooks), as signWebhook does in Node: HMAC-SHA256 over `id.timestamp.body` with the
 * secret (a whsec_ secret is base64 after the prefix), giving webhook-id, webhook-timestamp and webhook-signature.
 */
export async function signWebhook(secret: string, id: string, timestampSeconds: number, body: string): Promise<Record<string, string>> {
  let raw: Uint8Array<ArrayBuffer>;
  if (secret.startsWith("whsec_")) { const bin = atob(secret.slice(6)); raw = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i); }
  else raw = enc.encode(secret);
  const k = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(`${id}.${timestampSeconds}.${body}`)));
  return { "webhook-id": id, "webhook-timestamp": String(timestampSeconds), "webhook-signature": `v1,${b64(sig)}` };
}
