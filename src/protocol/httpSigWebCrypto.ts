/**
 * Checking signed requests and webhooks on Web Crypto (1.0.0): verifyRequestAsync, webBotAuthIssuesAsync,
 * verifyHttpSignatureAsync and verifyWebhookAsync. They make exactly the decisions verifyRequest, webBotAuthIssues,
 * verifyHttpSignature and verifyWebhook make, through the same checks (protocol/httpSigBase: parsing, components,
 * dates, keys, agent, digest), and verify the bytes with crypto.subtle, ECDSA P-256 or Ed25519, instead of node:crypto
 * or @noble. So a Worker that imports them bundles no curve code. Imports nothing from node:, no @noble and no zod.
 *
 * Keys are JWKs, not KeyObjects: `{ jwk, agentId, validFrom?, validUntil? }`. A key that isn't P-256 or Ed25519, or
 * doesn't import, never verifies. Web Crypto's ECDSA takes raw r||s, which is what RFC 9421 ecdsa-p256-sha256 carries.
 */
import {
  parseSignature, preVerifyIssue, httpSignaturePrecheck, requestPrecheck, webBotAuthPrecheck, signatureBase, isRequestJwk, jwkRequestAlg, thumbprintInput,
  type Req, type Parsed, type RequestJwk,
} from "./httpSigBase";

const enc = new TextEncoder();
const b64 = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const b64u = (b: Uint8Array) => b64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sha256 = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));

/** RFC 9530 Content-Digest for a body, on Web Crypto. */
export const contentDigestAsync = async (body: string) => `sha-256=:${b64(await sha256(body))}:`;
/** A JWK's RFC 7638 thumbprint, on Web Crypto. */
export const jwkThumbprintAsync = async (jwk: { kty: string; crv: string; x: string; y?: string }) => b64u(await sha256(thumbprintInput(jwk)));

/** A request-signing key for the async checks: its public JWK, the agent it belongs to, and its window. */
export type WebCryptoRequestKey = { jwk: RequestJwk; agentId: string; validFrom?: string; validUntil?: string };

async function verifyBytes(r: Req, p: Parsed, jwk: unknown): Promise<string[]> {
  if (!isRequestJwk(jwk)) return ["signature doesn't verify"];
  const alg = jwkRequestAlg(jwk);
  const pre = preVerifyIssue(r, p, alg);
  if (pre) return [pre];
  try {
    const pub = jwk.kty === "OKP" ? { kty: "OKP", crv: "Ed25519", x: jwk.x } : { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y };
    const algo = alg === "ed25519" ? { name: "Ed25519" } : { name: "ECDSA", namedCurve: "P-256" };
    const key = await crypto.subtle.importKey("jwk", pub as JsonWebKey, algo, false, ["verify"]);
    if (alg === "ed25519" && p.sig.length !== 64) return ["signature doesn't verify"];
    if (alg === "ecdsa-p256-sha256" && p.sig.length !== 64) return ["signature doesn't verify"];   // raw r||s
    const ok = await crypto.subtle.verify(alg === "ed25519" ? { name: "Ed25519" } : { name: "ECDSA", hash: "SHA-256" }, key, p.sig as Uint8Array<ArrayBuffer>, enc.encode(signatureBase(r, p.components, p.params)));
    return ok ? [] : ["signature doesn't verify"];
  } catch { return ["signature doesn't verify"]; }   // a key that doesn't import, or a runtime without Ed25519, never verifies
}

/** verifyHttpSignature on Web Crypto: whether the signature verifies with this JWK, and nothing else. */
export async function verifyHttpSignatureAsync(r: Req, jwk: RequestJwk): Promise<string[]> {
  const p = parseSignature(r.headers);
  if (typeof p === "string") return [p];
  const pre = httpSignaturePrecheck(r, p);
  return pre.length ? pre : verifyBytes(r, p, jwk);
}

/** verifyRequest on Web Crypto: [] when it verifies, covers what it must, is fresh, and matches its agent. */
export async function verifyRequestAsync(r: Req, keys: Record<string, WebCryptoRequestKey>, nowSeconds: number, toleranceSeconds = 300): Promise<string[]> {
  const p = parseSignature(r.headers);
  if (typeof p === "string") return [p];
  const pre = requestPrecheck(r, p, keys, nowSeconds, toleranceSeconds, await contentDigestAsync(r.body));
  return "issues" in pre ? pre.issues : verifyBytes(r, p, keys[pre.kid].jwk);
}

/** webBotAuthIssues on Web Crypto, against the directory its Signature-Agent names. */
export async function webBotAuthIssuesAsync(r: Req, directory: { keys?: unknown[] }, nowSeconds: number, toleranceSeconds = 300): Promise<string[]> {
  const p = parseSignature(r.headers);
  if (typeof p === "string") return [p];
  const prints = new Map<unknown, string>();
  for (const k of directory.keys ?? []) if (isRequestJwk(k)) prints.set(k, await jwkThumbprintAsync(k));
  const pre = webBotAuthPrecheck(r, p, directory, nowSeconds, toleranceSeconds, await contentDigestAsync(r.body), (k) => prints.get(k) ?? "");
  return "issues" in pre ? pre.issues : verifyBytes(r, p, pre.jwk);
}

/** verifyWebhook on Web Crypto: the Standard Webhooks signature, and a timestamp within `toleranceSeconds` of now. */
export async function verifyWebhookAsync(secret: string, headers: Record<string, string>, body: string, nowSeconds: number, toleranceSeconds = 300): Promise<boolean> {
  const ts = Number(headers["webhook-timestamp"]);
  if (!headers["webhook-id"] || !Number.isFinite(ts) || Math.abs(nowSeconds - ts) > toleranceSeconds) return false;
  let raw: Uint8Array<ArrayBuffer>;
  if (secret.startsWith("whsec_")) { const bin = atob(secret.slice(6)); raw = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i); }
  else raw = enc.encode(secret);
  const k = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = enc.encode(`v1,${b64(new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(`${headers["webhook-id"]}.${ts}.${body}`))))}`);
  return (headers["webhook-signature"] ?? "").split(" ").some((s) => {
    const got = enc.encode(s);
    if (got.length !== expected.length) return false;
    let d = 0;
    for (let i = 0; i < got.length; i++) d |= got[i] ^ expected[i];   // constant time over the length
    return d === 0;
  });
}
