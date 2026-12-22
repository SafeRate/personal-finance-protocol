/**
 * Signature algorithms, chosen by each signature's header: ES256 (ECDSA P-256, the default) and ML-DSA (FIPS 204,
 * post-quantum: ML-DSA-44, ML-DSA-65, ML-DSA-87). A quantum computer would break ES256 but not ML-DSA; a record can
 * carry both (hybrid), so it stays verifiable however that turns out.
 *
 * ES256 goes through node:crypto (es256.ts). ML-DSA goes through @noble/post-quantum (MIT), because Cloudflare Workers
 * and older Node can't verify it natively yet; Bun's native ML-DSA produces and accepts the same bytes.
 */
import { createHash, createPublicKey, KeyObject } from "node:crypto";
import { z } from "zod";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { signEs256, verifyEs256, b64u } from "./es256";
import { Jws, Cosignatures, type JwsT } from "./jws";
export { Jws, Cosignatures, type JwsT };

export const ML_DSA = ["ML-DSA-44", "ML-DSA-65", "ML-DSA-87"] as const;
export type MlDsaAlg = (typeof ML_DSA)[number];
export type SignatureAlg = "ES256" | MlDsaAlg;
const impl = { "ML-DSA-44": ml_dsa44, "ML-DSA-65": ml_dsa65, "ML-DSA-87": ml_dsa87 } as const;

/** A post-quantum public key: its algorithm and raw bytes (the JWK's `pub`). */
export type MlDsaPublicKey = { alg: MlDsaAlg; pub: Uint8Array };
/** A post-quantum signing key, for signers: its algorithm and secret key bytes. */
export type MlDsaSecretKey = { alg: MlDsaAlg; secretKey: Uint8Array };

type MlDsaPair = { publicKey: MlDsaPublicKey; secretKey: MlDsaSecretKey; jwk: { kty: "AKP"; alg: MlDsaAlg; pub: string } };
/** The ML-DSA key pair a 32-byte seed determines (FIPS 204 key generation), so a signer need store only the seed. */
export function mlDsaFromSeed(alg: MlDsaAlg, seed: Uint8Array): MlDsaPair {
  if (seed.length !== 32) throw new Error("an ML-DSA seed is 32 bytes");
  const k = impl[alg].keygen(seed);
  return { publicKey: { alg, pub: k.publicKey }, secretKey: { alg, secretKey: k.secretKey }, jwk: { kty: "AKP", alg, pub: Buffer.from(k.publicKey).toString("base64url") } };
}
/** A fresh ML-DSA key pair, and its seed. */
export function generateMlDsa(alg: MlDsaAlg = "ML-DSA-65"): MlDsaPair & { seed: Uint8Array } {
  const seed = new Uint8Array(32); crypto.getRandomValues(seed);
  return { ...mlDsaFromSeed(alg, seed), seed };
}

/** The names runtimes give P-256 (asymmetricKeyDetails.namedCurve is OpenSSL's: prime256v1). */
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
const describe = (key: KeyObject) => key.type === "secret" ? "a secret key" : `a ${key.asymmetricKeyType ?? "unknown"}${key.asymmetricKeyDetails?.namedCurve ? ` (${key.asymmetricKeyDetails.namedCurve})` : ""} key`;
/** The algorithm of a KeyObject meant to sign or verify, or an error saying why it can't. */
function es256Only(key: KeyObject): "ES256" {
  const alg = keyObjectAlg(key);
  if (!alg) throw new Error(`a KeyObject signs only as ES256 (an EC key on P-256); this is ${describe(key)}`);
  return alg;
}

/** Signs a JWS signing input with ES256 (a P-256 KeyObject) or ML-DSA (secret key bytes); returns the raw signature. Any other KeyObject throws. */
export function signWith(data: string, key: KeyObject | MlDsaSecretKey): { alg: SignatureAlg; sig: Buffer } {
  if (key instanceof KeyObject) return { alg: es256Only(key), sig: signEs256(data, key) };
  return { alg: key.alg, sig: Buffer.from(impl[key.alg].sign(new TextEncoder().encode(data), key.secretKey)) };
}

/** Whether a raw signature over a JWS signing input verifies, for the algorithm its header names and a key of that kind. */
export function verifyWith(alg: string, data: string, sig: Uint8Array, key: KeyObject | MlDsaPublicKey): boolean {
  try {
    if (alg === "ES256") return key instanceof KeyObject && keyObjectAlg(key) === "ES256" && verifyEs256(data, sig, key);
    // 0.91.0: a signature or public key of the wrong size for its parameter set fails before any decoding or hashing
    if ((ML_DSA as readonly string[]).includes(alg) && !(key instanceof KeyObject) && key.alg === alg) {
      const { lengths } = impl[key.alg];
      return sig.length === lengths.signature && key.pub.length === lengths.publicKey && impl[key.alg].verify(sig, new TextEncoder().encode(data), key.pub);
    }
    return false;
  } catch { return false; }
}


/** A compact JWS with whichever algorithm the key is. */
export function signJws(header: Record<string, unknown>, payload: string, key: KeyObject | MlDsaSecretKey): string {
  const alg = key instanceof KeyObject ? es256Only(key) : key.alg;
  const h = b64u(JSON.stringify({ ...header, alg })), p = b64u(payload);
  return `${h}.${p}.${b64u(signWith(`${h}.${p}`, key).sig)}`;
}

// ---- keys as JWKs, keyrings, and checking signatures


/**
 * 0.91.0: a JWK carrying its private key (EC `d`, ML-DSA `priv` or `seed`) is refused rather than silently stripped, so a
 * publisher that leaked its private key finds out at once instead of publishing it. Other JWK members (kid, use, alg,
 * key_ops, ext, as browsers' exportKey adds) are still dropped.
 */
const privateMember = () => z.never({ error: "this is a private key member: a JWK published here carries only the public key" }).optional();
/** An ES256 public key as a JWK: a point on P-256, so loading it can't throw (one bad key would stop every check after it). */
export const EcJwk = z.object({ kty: z.literal("EC"), crv: z.literal("P-256"), x: z.string(), y: z.string(), d: privateMember() })
  .refine((k) => onP256(k.x, k.y), { message: "the key isn't a point on P-256" });
const P256 = { p: 2n ** 256n - 2n ** 224n + 2n ** 192n + 2n ** 96n - 1n, b: 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn };
function onP256(xs: string, ys: string): boolean {
  // 0.90.0: canonical base64url only, so a key has one spelling
  const coord = (s: string) => { const b = /^[A-Za-z0-9_-]{43}$/.test(s) ? Buffer.from(s, "base64url") : undefined; return b?.length === 32 && b.toString("base64url") === s ? BigInt(`0x${b.toString("hex")}`) : undefined; };
  const x = coord(xs), y = coord(ys), { p, b } = P256;
  if (x === undefined || y === undefined || x >= p || y >= p) return false;
  return (y * y - (x * x * x - 3n * x + b)) % p === 0n;
}
/** An ML-DSA public key as a JWK ("AKP", the IETF draft for ML-DSA in JOSE): its algorithm and raw public key, base64url. */
/**
 * `pub` is strict base64url (RFC 4648 section 5, no padding, nothing else: Buffer.from would skip stray characters and
 * read standard base64 too), and decodes to the public key size of its parameter set (FIPS 204 table 2: ML-DSA-44 1,312
 * bytes, ML-DSA-65 1,952, ML-DSA-87 2,592, as @noble/post-quantum's `lengths.publicKey` gives them). The length is
 * checked on the text too, so a non-canonical final character can't make two strings one key.
 */
export const AkpJwk = z.object({ kty: z.literal("AKP"), alg: z.enum(ML_DSA), pub: z.string().regex(/^[A-Za-z0-9_-]+$/, "the public key is base64url, with no padding"), priv: privateMember(), seed: privateMember() })
  .refine((k) => k.pub.length === Math.ceil(PUBLIC_KEY_BYTES[k.alg] * 4 / 3) && Buffer.from(k.pub, "base64url").length === PUBLIC_KEY_BYTES[k.alg]
    && Buffer.from(k.pub, "base64url").toString("base64url") === k.pub, { path: ["pub"], message: "the public key isn't the length its algorithm's is" });
export const PublicJwk = z.union([EcJwk, AkpJwk]);
export type PublicJwkT = z.infer<typeof PublicJwk>;
const PUBLIC_KEY_BYTES: Record<MlDsaAlg, number> = { "ML-DSA-44": 1312, "ML-DSA-65": 1952, "ML-DSA-87": 2592 };

/** A key that verifies: ES256 as a KeyObject, ML-DSA as its bytes. */
export type VerifyKey = KeyObject | MlDsaPublicKey;
/** A key that signs. */
export type SignKey = KeyObject | MlDsaSecretKey;
/** A key's signature algorithm, read from the key: undefined for a KeyObject that isn't P-256 (keyObjectAlg), which nothing signs or verifies with. */
export const algOf = (k: VerifyKey | SignKey): SignatureAlg | undefined => (k instanceof KeyObject ? keyObjectAlg(k) : k.alg);

/** The verifying key a JWK describes. */
export function keyFromJwk(jwk: PublicJwkT): VerifyKey {
  if (jwk.kty === "AKP") return { alg: jwk.alg, pub: new Uint8Array(Buffer.from(jwk.pub, "base64url")) };
  return createPublicKey({ key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, format: "jwk" });
}

/**
 * A key in a keyring, and the window it may sign in. `required` marks a key whose algorithm every record signed while
 * it's valid must carry: once a publisher lists a required ML-DSA key, a record with only an ES256 signature (one a
 * quantum computer could forge, or one stripped of its ML-DSA signature) fails.
 */
export type SigningKey = KeyObject | { key: VerifyKey; validFrom?: string; validUntil?: string; required?: boolean };
export const keyOf = (k: SigningKey): VerifyKey => (k instanceof KeyObject ? k : k.key);
export const windowOf = (k: SigningKey): { validFrom?: string; validUntil?: string; required?: boolean } => (k instanceof KeyObject ? {} : k);

/** A compact JWS. Its header names the algorithm, ES256 or ML-DSA, and the key it cites must be of that algorithm. */

export type JwsCheck = { ok: true; kid: string; alg: SignatureAlg; entry: SigningKey; header: Record<string, unknown>; claims: Record<string, unknown>; payload: string } | { ok: false; why: "unknown_key" | "bad_signature" | "malformed" } | { ok: false; why: "bad_key"; kid: string };

/**
 * 0.82.1: a token that verified under a public key verifies under it again, so a check is remembered: a page's one
 * signature, carried by each of its records, is checked once per page rather than once per record. Only a signature
 * that verified is remembered, by its whole token, its algorithm and the public key's bytes (never a kid), and the
 * memory is small. Each use still judges the key's window, typ, claims and proof.
 */
const VERIFIED = new Map<string, true>(), VERIFIED_MAX = 256;
function verifiedBefore(alg: string, token: string, key: VerifyKey, verify: () => boolean): boolean {
  let pub: string;
  try { pub = key instanceof KeyObject ? JSON.stringify(key.export({ format: "jwk" })) : Buffer.from(key.pub).toString("base64url"); } catch { return verify(); }
  const k = createHash("sha256").update(`${alg}\n${pub}\n${token}`).digest("hex");
  if (VERIFIED.has(k)) return true;
  if (!verify()) return false;
  if (VERIFIED.size >= VERIFIED_MAX) VERIFIED.delete(VERIFIED.keys().next().value!);
  VERIFIED.set(k, true);
  return true;
}

/** Whether a string is canonical base64url: no padding, no stray characters, no set trailing bits, so it has one spelling. */
export const canonicalB64u = (x: string) => /^[A-Za-z0-9_-]*$/.test(x) && Buffer.from(x, "base64url").toString("base64url") === x;

const plainObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/**
 * 0.91.3: whether a keyring entry is a SigningKey: a KeyObject, or { key } holding a KeyObject or an ML-DSA key's bytes.
 * A JWK, or a bare { alg, pub }, put in the ring by mistake is the caller's error, said as such ("bad_key"), not
 * mistaken for a malformed token.
 */
// Judged by shape, not instanceof: the browser file check carries its own KeyObject (scripts/browser/node-crypto.ts).
const keyObjectLike = (k: unknown) => k instanceof KeyObject || (plainObject(k) && typeof k.asymmetricKeyType === "string");
function isSigningKey(e: unknown): e is SigningKey {
  if (keyObjectLike(e)) return true;
  if (!plainObject(e)) return false;
  const k = e.key;
  return keyObjectLike(k) || (plainObject(k) && typeof k.alg === "string" && ArrayBuffer.isView(k.pub));
}

/** What a keyring entry that isn't a SigningKey should have been, for the message a caller sees. */
export const BAD_KEY_HINT = "an entry is a KeyObject or { key: keyFromJwk(jwk) }, and an ML-DSA key goes in as { key: keyFromJwk(jwk) }, not as its JWK or a bare { alg, pub }";

/** Checks one compact JWS against a keyring: a key it lists, of the algorithm the header names, and a signature that verifies. */
export function checkJws(sig: JwsT, ring: Record<string, SigningKey>): JwsCheck {
  try {
    const [h, p, s, extra] = sig.token.split(".");
    if (!h || !p || !s || extra !== undefined) return { ok: false, why: "malformed" };
    // 0.90.0: each part in canonical base64url (no padding, no stray characters, no set trailing bits), so one signature
    // has one spelling: a respelled token can't pass as new, or crowd the verified-signature cache
    if (![h, p, s].every(canonicalB64u)) return { ok: false, why: "malformed" };
    const header = JSON.parse(Buffer.from(h, "base64url").toString());
    if (!plainObject(header)) return { ok: false, why: "malformed" };
    const entry = typeof header.kid === "string" && Object.hasOwn(ring, header.kid) ? ring[header.kid] : undefined;   // own keys only: not "constructor"
    if (!entry || typeof header.alg !== "string") return { ok: false, why: "unknown_key" };
    if (!isSigningKey(entry)) return { ok: false, why: "bad_key", kid: header.kid as string };
    const key = keyOf(entry);
    const keyAlg = algOf(key);
    if (!keyAlg || keyAlg !== header.alg) return { ok: false, why: "unknown_key" };
    if (!verifiedBefore(keyAlg, sig.token, key, () => verifyWith(keyAlg, `${h}.${p}`, Buffer.from(s, "base64url"), key))) return { ok: false, why: "bad_signature" };
    // 0.91.0: the claims are a JSON object, so a signed "null" or array can't throw in the verifier reading them
    const claims: unknown = JSON.parse(Buffer.from(p, "base64url").toString());
    if (!plainObject(claims)) return { ok: false, why: "malformed" };
    return { ok: true, kid: header.kid as string, alg: keyAlg, entry, header, claims, payload: p };
  } catch { return { ok: false, why: "malformed" }; }
}

/**
 * Whether a key could sign at a time: on or after its validFrom and before its validUntil (a retired key's last moment,
 * or when a compromised one stopped being trusted). Returns the problem, or undefined.
 */
export function windowIssue(entry: SigningKey, kid: string, at: string): string | undefined {
  const t = Date.parse(at);
  if (Number.isNaN(t)) return `${at} isn't a time a signature can be judged at`;
  const { validFrom, validUntil } = windowOf(entry);
  // 0.91.0: a window bound that isn't a time fails closed, rather than comparing false and lifting the bound
  if ((validFrom && Number.isNaN(Date.parse(validFrom))) || (validUntil && Number.isNaN(Date.parse(validUntil)))) return `key ${kid} has a validity window that isn't a time`;
  if (validFrom && t < Date.parse(validFrom)) return `key ${kid} wasn't valid yet at ${at}`;
  if (validUntil && t >= Date.parse(validUntil)) return `key ${kid} stopped being valid at ${validUntil}`;
  return undefined;
}

/**
 * Paths in a record as received that its schema doesn't know, so its signature can't cover them (a schema drops unknown
 * fields before hashing). A verifier refuses a record carrying any: otherwise an added field, such as "for further
 * credit to" on wire instructions, would arrive looking verified.
 */
export function unsignedFields(received: unknown, parsed: unknown, path = ""): string[] {
  if (Array.isArray(received) && Array.isArray(parsed)) return received.flatMap((x, i) => unsignedFields(x, parsed[i], `${path}[${i}]`));
  if (!received || typeof received !== "object" || !parsed || typeof parsed !== "object" || Array.isArray(received)) return [];
  return Object.keys(received).flatMap((k) => !Object.hasOwn(parsed, k) ? [path ? `${path}.${k}` : k]
    : unsignedFields((received as Record<string, unknown>)[k], (parsed as Record<string, unknown>)[k], path ? `${path}.${k}` : k));
}

/**
 * From this time (0.68.0), every signature checked is hybrid: an ML-DSA-65 or ML-DSA-87 signature beside or instead of
 * ES256, whatever the signer's keyring marks required. Judged at the verifier's time, never at a time the document
 * states: a forger who could make ES256 signatures could also backdate one. A record signed with ES256 alone before then
 * survives only where something post-quantum vouched for it first, such as the registry's hybrid-signed index.
 */
export const PQ_REQUIRED_FROM = "2026-12-03T00:00:00Z";
/** The ML-DSA parameter sets that meet the requirement: NIST category 3 and above (FIPS 204). */
export const PQ_ACCEPTED: readonly SignatureAlg[] = ["ML-DSA-65", "ML-DSA-87"];
/** Whether a verifier at this time requires a post-quantum signature. 0.91.0: a time that isn't one requires it (fails closed). */
export const pqRequiredAt = (at: string) => { const t = Date.parse(at); return Number.isNaN(t) || t >= Date.parse(PQ_REQUIRED_FROM); };

/**
 * The algorithms a keyring requires at a time: those of its required keys valid then. 0.91.0: a required key whose window,
 * or the time, isn't a time counts as required (fails closed).
 */
export function requiredAlgs(ring: Record<string, SigningKey>, at: string): (SignatureAlg | "unsupported-key")[] {
  const t = Date.parse(at);
  return [...new Set(Object.values(ring).filter((e) => {
    const w = windowOf(e), from = w.validFrom ? Date.parse(w.validFrom) : -Infinity, until = w.validUntil ? Date.parse(w.validUntil) : Infinity;
    return w.required && (Number.isNaN(t) || Number.isNaN(from) || Number.isNaN(until) || (from <= t && t < until));
  }).map((e) => algOf(keyOf(e)) ?? "unsupported-key"))];   // a required key nothing can sign with fails closed
}

/** A key to sign with and its kid. */
export type Signer = { key: SignKey; kid: string };

/** Signs claims as a compact JWS, and cosigns them with any other keys over the identical payload (a hybrid signature). */
export function signClaims(typ: string, claims: unknown, primary: Signer, also: Signer[] = []): { signature: JwsT; cosignatures?: JwsT[] } {
  const p = b64u(JSON.stringify(claims));
  const one = ({ key, kid }: Signer): JwsT => {
    const alg = key instanceof KeyObject ? es256Only(key) : key.alg, h = b64u(JSON.stringify({ alg, typ, kid }));
    return { format: "jws", token: `${h}.${p}.${b64u(signWith(`${h}.${p}`, key).sig)}` };
  };
  return { signature: one(primary), ...(also.length ? { cosignatures: also.map(one) } : {}) };
}

/**
 * Checks a signature and its cosignatures together: each by a key in the ring that was valid at `at`, verifying, over one
 * payload, and between them covering every algorithm the ring requires at `at`. Returns the primary's check and any
 * problem. `at` is the verifier's trusted time (now, or when a registry received the record), never a time the signed
 * document states about itself: a key stolen after it was retired could backdate that.
 */
/**
 * `typ` is the kind of token expected, such as pf-letter+jwt. One publisher's keys sign records, letters, wire
 * instructions and more, so a signature made for one kind must not pass as another.
 */
export function checkSigned(signature: JwsT, cosignatures: JwsT[] | undefined, ring: Record<string, SigningKey>, at: string, whose: string, typ: string):
  { ok: true; primary: Extract<JwsCheck, { ok: true }>; all: Extract<JwsCheck, { ok: true }>[] } | { ok: false; issue: string } {
  const all: Extract<JwsCheck, { ok: true }>[] = [];
  for (const s of [signature, ...(cosignatures ?? [])]) {
    const c = checkJws(s, ring);
    if (!c.ok && c.why === "bad_key") return { ok: false, issue: `the keyring's entry for ${c.kid} isn't a signing key: ${BAD_KEY_HINT}` };
    if (!c.ok) return { ok: false, issue: c.why === "unknown_key" ? `signed with a key that isn't ${whose}` : c.why === "bad_signature" ? "a signature doesn't verify" : "a signature is malformed" };
    if (c.header.typ !== typ) return { ok: false, issue: `a signature is a ${String(c.header.typ)} token, not ${typ}` };
    all.push(c);
  }
  if (Number.isNaN(Date.parse(at))) return { ok: false, issue: `${at} isn't a time a signature can be judged at` };
  for (const c of all) { const w = windowIssue(c.entry, c.kid, at); if (w) return { ok: false, issue: w }; }
  if (new Set(all.map((c) => c.payload)).size !== 1) return { ok: false, issue: "the signatures aren't over the same claims" };
  if (new Set(all.map((c) => c.kid)).size !== all.length) return { ok: false, issue: "each signature is by a different key" };
  const missing = requiredAlgs(ring, at).filter((a) => !all.some((c) => c.alg === a));
  if (missing.length) return { ok: false, issue: `${whose} keys require an ${missing.join(" and an ")} signature, and this has none` };
  if (pqRequiredAt(at) && !all.some((c) => PQ_ACCEPTED.includes(c.alg))) return { ok: false, issue: `a signature by ES256 alone is refused from ${PQ_REQUIRED_FROM}: it needs an ML-DSA-65 or ML-DSA-87 signature too` };
  return { ok: true, primary: all[0], all };
}

/**
 * A checkSigned problem in the words a record's verifier uses: `what` is the record ("the binding"), `domain` whose
 * keys it should be signed with, and `whose` names that party's key in a window problem ("the enroller's").
 */
export function signedIssue(issue: string, what: string, domain: string, whose: string): string {
  if (issue.startsWith("signed with a key")) return `${what} isn't signed with a key of ${domain}`;
  if (issue === "a signature doesn't verify") return `${what}'s signature doesn't verify`;
  if (issue === "a signature is malformed") return `${what}'s signature is malformed`;
  if (/^key .* (wasn't valid yet|stopped being valid)/.test(issue)) return `${whose} ${issue}`;
  return `${what}: ${issue}`;
}
