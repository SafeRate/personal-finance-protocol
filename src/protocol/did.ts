/**
 * A person identified by a DID (0.74.0): did:plc, atproto's method, or did:web on a domain the person controls.
 *
 * The custodian that enrolls the person manages the DID, as a Bluesky host manages its users' DIDs. Its DID document
 * lists one verification method, `pfp_custodian`: a P-256 key the custodian made for this person alone, so the public
 * document never names which company holds someone's finances. Each person-key binding for a DID carries a `didProof`,
 * a JWS by that key over the binding, so only the DID's custodian can vouch for keys under it.
 *
 * Verifiers resolve a DID once, record what they found and when, and judge a binding as it was when they received it,
 * as registries judge records by `pinnedAt`. A did:plc operation can be undone within 72 hours by a key that ranked
 * higher before it (did:plc v0.3.0, "a 72hr window", checked 2026-12-08), so a binding whose DID changed less than 72
 * hours earlier is accepted provisionally and checked again once the window has passed.
 */
import { createPublicKey, type KeyObject } from "node:crypto";
import { getDomain } from "tldts";
import { b64u, signEs256, verifyEs256 } from "./es256";
import { canonicalB64u, keyObjectAlg } from "./signatures";

/** did:plc: "did:plc:" and 24 base32 characters (did:plc v0.3.0). */
export const DID_PLC = /^did:plc:[a-z2-7]{24}$/;
/** did:web on a bare hostname: no port, no path. */
const DID_WEB = /^did:web:([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/;
/** How long a did:plc operation can be undone by a key that ranked above the one that made it. */
export const PLC_RECOVERY_HOURS = 72;
/** What a DID document fetch may be: at most 64 KB, answered within 5 seconds, never by a redirect. */
export const DID_FETCH_LIMIT_BYTES = 64 * 1024;
export const DID_FETCH_TIMEOUT_MS = 5000;

export const isDid = (id: string) => id.startsWith("did:");

/** The host of a did:web, or undefined when the id isn't a did:web this protocol accepts. */
export function didWebHost(did: string): string | undefined {
  const m = DID_WEB.exec(did);
  if (!m) return undefined;
  const host = m[1];
  if (host === "localhost" || host.endsWith(".localhost") || /^[0-9.]+$/.test(host)) return undefined;   // no loopback, no IP literal
  return getDomain(host) ? host : undefined;   // a registrable domain, under a public suffix
}

/** Why a person id that is a DID isn't one this protocol accepts, or undefined when it is. */
export function didIssue(did: string): string | undefined {
  if (DID_PLC.test(did) || didWebHost(did)) return undefined;
  if (did.startsWith("did:web:")) return "a did:web person id is a bare domain name under a public suffix: no port, path, IP address or localhost";
  if (did.startsWith("did:plc:")) return "a did:plc is \"did:plc:\" and 24 base32 characters";
  return "a person's DID is did:plc or did:web";
}

/**
 * Why a did:web can't be this person's id for this enroller: a DID on the custodian's own registrable domain names the
 * custodian forever and could never move with the person.
 */
export function didWebOnEnrollerDomain(did: string, enrollerDomain: string): boolean {
  const host = didWebHost(did);
  return !!host && getDomain(host) === getDomain(enrollerDomain);
}

// ---------------------------------------------------------------- did:key (P-256 only)

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58decode(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) { const i = B58.indexOf(c); if (i < 0) throw new Error("not base58btc"); n = n * 58n + BigInt(i); }
  const bytes: number[] = [];
  while (n > 0n) { bytes.unshift(Number(n & 0xffn)); n >>= 8n; }
  for (const c of s) { if (c !== "1") break; bytes.unshift(0); }
  return Uint8Array.from(bytes);
}
function b58encode(b: Uint8Array): string {
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  let s = "";
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const x of b) { if (x !== 0) break; s = "1" + s; }
  return s;
}
/** The multicodec prefix of a compressed P-256 public key (p256-pub, 0x1200), as a varint. */
const P256_PUB = [0x80, 0x24];

// P-256 (FIPS 186-5): y² = x³ − 3x + b over p. Since p ≡ 3 (mod 4), a square root is a^((p+1)/4).
const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const modPow = (a: bigint, e: bigint) => { let r = 1n; a %= P; while (e > 0n) { if (e & 1n) r = (r * a) % P; a = (a * a) % P; e >>= 1n; } return r; };
const toBig = (b: Uint8Array) => b.reduce((n, x) => (n << 8n) | BigInt(x), 0n);
const to32 = (n: bigint) => { const out = new Uint8Array(32); for (let i = 31; i >= 0; i--) { out[i] = Number(n & 0xffn); n >>= 8n; } return out; };
/** The full point from a compressed one; throws when x is off the curve. */
function decompress(c: Uint8Array): { x: Uint8Array; y: Uint8Array } {
  if (c.length !== 33 || (c[0] !== 2 && c[0] !== 3)) throw new Error("not a compressed P-256 point");
  const x = toBig(c.subarray(1));
  if (x >= P) throw new Error("not a P-256 point");
  const rhs = ((x * x % P) * x - 3n * x + B) % P, y0 = modPow((rhs + P) % P, (P + 1n) / 4n);
  if ((y0 * y0) % P !== (rhs + P) % P) throw new Error("not a point on P-256");
  const y = (y0 & 1n) === BigInt(c[0] & 1) ? y0 : P - y0;
  return { x: c.slice(1), y: to32(y) };
}

/** A P-256 public key as a JWK, from a did:key. Throws for any other key type or a point not on the curve. */
export function didKeyToJwk(didKey: string): JsonWebKey {
  const mb = didKey.startsWith("did:key:") ? didKey.slice(8) : didKey;
  if (!mb.startsWith("z")) throw new Error("a did:key is base58btc multibase, starting with z");
  if (mb.length > 64) throw new Error("a P-256 did:key is under 64 characters");   // before any big-number work on untrusted input
  const raw = b58decode(mb.slice(1));
  if (raw.length !== 35 || raw[0] !== P256_PUB[0] || raw[1] !== P256_PUB[1]) throw new Error("a pfp_custodian key is a compressed P-256 key");
  const { x, y } = decompress(raw.subarray(2));   // throws off the curve
  return { kty: "EC", crv: "P-256", x: b64u(Buffer.from(x)), y: b64u(Buffer.from(y)) };
}

/** A P-256 public key as a did:key, for a custodian writing a DID document. */
export function jwkToDidKey(jwk: JsonWebKey): string {
  if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.x || !jwk.y) throw new Error("a pfp_custodian key is P-256");
  const x = Buffer.from(jwk.x, "base64url"), y = Buffer.from(jwk.y, "base64url");
  if (x.length !== 32 || y.length !== 32) throw new Error("a pfp_custodian key is P-256");
  return `did:key:z${b58encode(Uint8Array.from([...P256_PUB, 2 + (y[31] & 1), ...x]))}`;
}

const p256Jwk = (jwk: unknown): JsonWebKey | undefined => {
  const j = jwk as JsonWebKey | undefined;
  if (!j || j.kty !== "EC" || j.crv !== "P-256" || typeof j.x !== "string" || typeof j.y !== "string" || "d" in j) return undefined;
  try { createPublicKey({ key: { kty: "EC", crv: "P-256", x: j.x, y: j.y }, format: "jwk" }); } catch { return undefined; }   // on the curve
  return { kty: "EC", crv: "P-256", x: j.x, y: j.y };
};

// ---------------------------------------------------------------- resolving

/** What a verifier found when it resolved a DID, and when. */
export type ResolvedDid = {
  did: string;
  method: "plc" | "web";
  /** The DID's `pfp_custodian` key, when its document has one. */
  custodianKey?: JsonWebKey;
  /** For did:plc: when the directory accepted the operation now in force. did:web has no history. */
  opAt?: string;
  /** For did:plc: the DID was permanently deactivated. */
  tombstoned: boolean;
  resolvedAt: string;
};

/**
 * A did:plc as its directory's audit log shows it (`GET https://plc.directory/<did>/log/audit`): each entry has the
 * operation, `nullified` when a recovery undid it, and `createdAt`, when the directory accepted it. The operation in
 * force is the last one not nullified. The directory is trusted to order operations, as did:plc says it must be.
 */
export function resolvedFromPlcLog(did: string, log: unknown, resolvedAt: string): ResolvedDid {
  if (!DID_PLC.test(did)) throw new Error(didIssue(did));
  if (!Array.isArray(log)) throw new Error("a did:plc audit log is a list");
  const live = log.filter((e) => e && typeof e === "object" && (e as { did?: unknown }).did === did && !(e as { nullified?: unknown }).nullified);
  const last = live.at(-1) as { operation?: Record<string, unknown>; createdAt?: unknown } | undefined;
  if (!last?.operation || typeof last.createdAt !== "string" || Number.isNaN(Date.parse(last.createdAt))) throw new Error(`no operation in force for ${did}`);
  const op = last.operation;
  if (op.type === "plc_tombstone") return { did, method: "plc", opAt: last.createdAt, tombstoned: true, resolvedAt };
  const methods = (op.verificationMethods ?? {}) as Record<string, unknown>;
  let custodianKey: JsonWebKey | undefined;
  if (typeof methods.pfp_custodian === "string") { try { custodianKey = didKeyToJwk(methods.pfp_custodian); } catch { custodianKey = undefined; } }
  return { did, method: "plc", ...(custodianKey ? { custodianKey } : {}), opAt: last.createdAt, tombstoned: false, resolvedAt };
}

/** A did:web from its document at https://<host>/.well-known/did.json: the `pfp_custodian` method's P-256 key. */
export function resolvedFromWebDocument(did: string, doc: unknown, resolvedAt: string): ResolvedDid {
  if (!didWebHost(did)) throw new Error(didIssue(did));
  const d = doc as { id?: unknown; verificationMethod?: unknown };
  if (!d || d.id !== did) throw new Error(`the document at the did:web address isn't ${did}'s`);
  const methods = Array.isArray(d.verificationMethod) ? d.verificationMethod as Record<string, unknown>[] : [];
  const m = methods.find((x) => x && (x.id === `${did}#pfp_custodian` || x.id === "#pfp_custodian"));
  let custodianKey: JsonWebKey | undefined;
  if (m) {
    if (m.publicKeyJwk) custodianKey = p256Jwk(m.publicKeyJwk);
    else if (typeof m.publicKeyMultibase === "string") { try { custodianKey = didKeyToJwk(m.publicKeyMultibase); } catch { custodianKey = undefined; } }
  }
  return { did, method: "web", ...(custodianKey ? { custodianKey } : {}), tombstoned: false, resolvedAt };
}

/** Fetches JSON with the limits a DID document fetch has: no redirect, 64 KB, 5 seconds. */
async function fetchJson(url: string, fetchImpl: typeof fetch): Promise<unknown> {
  const r = await fetchImpl(url, { redirect: "manual", headers: { accept: "application/json" }, signal: AbortSignal.timeout(DID_FETCH_TIMEOUT_MS) });
  if (r.status !== 200) { await r.body?.cancel(); throw new Error(`${url} answered ${r.status}`); }
  const declared = Number(r.headers.get("content-length") ?? "0");
  if (declared > DID_FETCH_LIMIT_BYTES) { await r.body?.cancel(); throw new Error(`${url} is larger than ${DID_FETCH_LIMIT_BYTES} bytes`); }
  const reader = r.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    if (!reader) break;
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > DID_FETCH_LIMIT_BYTES) { await reader.cancel(); throw new Error(`${url} is larger than ${DID_FETCH_LIMIT_BYTES} bytes`); }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/**
 * Resolves a person's DID. did:plc reads the directory's audit log; did:web fetches the document from the person's
 * domain. Cache the result: a verifier records what it found when it received a binding, and nothing needs the
 * directory to be live for every check.
 */
export async function resolveDid(did: string, o: { fetch?: typeof fetch; now?: () => string; plcDirectory?: string } = {}): Promise<ResolvedDid> {
  const f = o.fetch ?? fetch, at = (o.now ?? (() => new Date().toISOString()))();
  if (DID_PLC.test(did)) return resolvedFromPlcLog(did, await fetchJson(`${o.plcDirectory ?? "https://plc.directory"}/${did}/log/audit`, f), at);
  const host = didWebHost(did);
  if (host) return resolvedFromWebDocument(did, await fetchJson(`https://${host}/.well-known/did.json`, f), at);
  throw new Error(didIssue(did));
}

// ---------------------------------------------------------------- the custodian's proof over a binding

export const DID_PROOF_TYP = "pf-did-proof+jwt";
export type DidProofClaims = { typ: "pf-did-proof"; did: string; bindingId: string; enroller: string; bindingHash: string };

// 0.91.0: each part in canonical base64url, as checkJws requires, so one proof has one spelling
const segments = (token: string) => { const t = token.split("."); return t.length === 3 && t.every((x) => x && canonicalB64u(x)) ? t as [string, string, string] : undefined; };

/** The DID's custodian signs a binding's claims with the person's `pfp_custodian` key. */
export function signDidProof(claims: DidProofClaims, key: KeyObject): string {
  const head = b64u(JSON.stringify({ alg: "ES256", typ: DID_PROOF_TYP, kid: "pfp_custodian" })), body = b64u(JSON.stringify(claims));
  return `${head}.${body}.${b64u(signEs256(`${head}.${body}`, key))}`;
}

/** Problems with a didProof: signed by the DID's `pfp_custodian` key, of its own type, over exactly these claims. */
export function didProofIssues(token: string | undefined, expected: DidProofClaims, custodianKey: JsonWebKey | undefined): string[] {
  if (!token) return ["a binding for a DID carries a didProof by the DID's custodian key"];
  if (!custodianKey) return [`${expected.did}'s document has no pfp_custodian key`];
  const s = segments(token);
  if (!s) return ["the didProof isn't a compact JWS"];
  let header: { alg?: unknown; typ?: unknown }, claims: Record<string, unknown>;
  try { header = JSON.parse(Buffer.from(s[0], "base64url").toString()); claims = JSON.parse(Buffer.from(s[1], "base64url").toString()); }
  catch { return ["the didProof isn't a compact JWS"]; }
  // 0.90.0: both parts are JSON objects (a "null" header would otherwise throw below)
  if (!header || typeof header !== "object" || !claims || typeof claims !== "object") return ["the didProof isn't a compact JWS"];
  if (header.alg !== "ES256" || header.typ !== DID_PROOF_TYP) return [`the didProof is ES256 with typ ${DID_PROOF_TYP}`];
  let key: KeyObject;
  try { key = createPublicKey({ key: custodianKey as never, format: "jwk" }); } catch { return [`${expected.did}'s pfp_custodian key isn't a P-256 key`]; }
  // 0.90.0: and it is P-256: another curve or key type isn't the custodian key ES256 names
  // 0.91.0: read as signatures.ts reads any key, so a runtime that names the curve differently, or not at all, agrees
  if (keyObjectAlg(key) !== "ES256") return [`${expected.did}'s pfp_custodian key isn't a P-256 key`];
  let ok = false;
  try { ok = verifyEs256(`${s[0]}.${s[1]}`, Buffer.from(s[2], "base64url"), key); } catch { ok = false; }
  if (!ok) return [`the didProof isn't signed by ${expected.did}'s custodian key`];
  for (const k of Object.keys(expected) as (keyof DidProofClaims)[]) if (claims[k] !== expected[k]) return [`the didProof is for a different ${k === "bindingHash" ? "binding" : k}`];
  return [];
}

/** Whether a did:plc operation is still inside its recovery window at `at`. */
export const withinRecoveryWindow = (r: ResolvedDid, at: string) => {
  if (r.method !== "plc" || !r.opAt) return false;
  const age = Date.parse(at) - Date.parse(r.opAt);
  return Number.isNaN(age) || age < PLC_RECOVERY_HOURS * 3600_000;   // 0.90.0: a time that won't parse counts as inside the window, never as settled
};

