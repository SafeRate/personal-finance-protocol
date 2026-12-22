/**
 * The edge signer's core (0.92.0: `personal-finance-protocol/signer/records`): signs published records and pages of
 * them, with no zod and no property-facts schema, so a Worker that signs only those stays small. The full signer
 * (`personal-finance-protocol/signer`, signer/index.ts) adds property facts.
 *
 * The edge signer (0.80.1): signs published records, pages of them (0.82.0) and property facts, hybrid (ES256 and ML-DSA), in any runtime with
 * Web Crypto, a Cloudflare Worker included, without nodejs_compat. It imports nothing from node: and no Buffer.
 *
 *   import { createEdgeSigner } from "personal-finance-protocol/signer";
 *   const signer = await createEdgeSigner(keys, manifest.recordKeys);   // refuses keys the manifest doesn't publish
 *   const published = await signer.signRecord({ kind: "instrument-price", record, publisherId, publishedAt });
 *
 * It signs with the same code verifiers check with: canonical JSON and its hash (core/canonical), the claims over a
 * published record (protocol/recordClaims), and the property facts schema with its defaults (protocol/propertyFactsRecord).
 * So what it signs is what verifyRecord and propertyFactsIssues expect, byte for byte. test/edge-signer.test.ts checks
 * that in Bun and inside workerd.
 *
 * The guardrails:
 *  - Hybrid only: it needs an ES256 key and an ML-DSA-65 or ML-DSA-87 key, and every signature it makes carries both.
 *    ES256 alone has been refused since PQ_REQUIRED_FROM; ML-DSA-44 is below the accepted category.
 *  - ES256 keys are P-256 only, imported as non-extractable CryptoKeys, and checked to be a matching pair.
 *  - At load, each key's public half must equal the one the manifest publishes under its kid, valid now and not
 *    compromised. A rotated secret beside a stale public key file fails here, at startup, rather than in a verifier.
 *  - A published key carrying a private field (`d`, a seed) is refused: the public key file has leaked a secret.
 *  - 0.92.0: a manifest listing a kid twice is refused, and so is a key whose public half appears under any kid marked
 *    compromised. Every refusal is a SignerError with a stable `code`, so a scheduled job can record why it signed nothing.
 *  - 0.92.0: kidsFromManifest finds each key's kid by its public half, which stays right during a rotation, when old
 *    and new keys are listed side by side.
 */
import { ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { publishedRecordClaims, RECORD_TYP, PAGE_TYP, pageClaims, pageEnvelope, type PageRecordT, type PageEnvelopeT } from "../protocol/recordClaims";

export { canonicalJson, canonicalHash } from "../core/canonical";
export { publishedRecordClaims, RECORD_TYP, PAGE_TYP, pageClaims, pageEnvelope, pageRoot, recordLeaf, type PageRecordT, type PageEnvelopeT } from "../protocol/recordClaims";

/** An ES256 private key as a JWK: P-256 only. */
export type Es256PrivateJwk = { kty: "EC"; crv: "P-256"; x: string; y: string; d: string };
/** The keys a signer holds: one ES256 and one ML-DSA (65 or 87), each under the kid the manifest lists it by. */
export type EdgeSignerKeys = {
  es256: { kid: string; jwk: Es256PrivateJwk };
  /** The 32-byte FIPS 204 seed, as bytes or base64url: the key pair is derived from it. */
  mlDsa: { kid: string; alg: "ML-DSA-65" | "ML-DSA-87"; seed: Uint8Array | string };
};
/** A record key as the manifest publishes it (`recordKeys`). */
export type PublishedKey = { kid: string; jwk: Record<string, unknown>; validFrom?: string; validUntil?: string; compromised?: boolean; required?: boolean };
export type Jws = { format: "jws"; token: string };
export type Signed = { signature: Jws; cosignatures: [Jws] };
/** A record to publish, as signRecord takes it; the result is a PublishedRecord. */
export type RecordToSign = { kind: string; record: Record<string, unknown>; publisherId: string; publishedAt: string; host?: string };

/** A signer for records and pages (0.92.0: `personal-finance-protocol/signer/records`, which carries no zod). */
export interface RecordSigner {
  readonly kids: { es256: string; mlDsa: string };
  /** Signs claims under a token type (such as pf-record+jwt): an ES256 signature and an ML-DSA cosignature over one payload. */
  signClaims(typ: string, claims: unknown): Promise<Signed>;
  /** Signs a record for publishing, as signRecord does (protocol/registry). */
  signRecord<T extends RecordToSign>(p: T): Promise<T & Signed>;
  /**
   * Signs a page of records with one hybrid signature (0.82.0), as signPage does: they share a publisher, publishedAt
   * and host, and none must stand alone. `page` is the URL the page will be served at.
   */
  signPage(records: PageRecordT[], page: string): Promise<{ batch: { envelope: PageEnvelopeT } & Signed; records: PageRecordT[] }>;
}

const ML = { "ML-DSA-65": ml_dsa65, "ML-DSA-87": ml_dsa87 } as const;
const B64U = /^[A-Za-z0-9_-]+$/;
const PRIVATE_FIELDS = ["d", "p", "q", "dp", "dq", "qi", "k", "seed", "priv", "secretKey"];

/** Why a signer refused, as a stable code (0.92.0). Match on the code, never on the message. */
export type SignerErrorCode =
  | "missing-key" | "missing-kid" | "same-kid" | "bad-es256-key" | "bad-mldsa-key"
  | "private-field-in-manifest" | "duplicate-kid" | "key-not-listed" | "key-mismatch" | "ambiguous-key"
  | "key-compromised" | "key-not-yet-valid" | "key-expired" | "bad-key-date"
  | "bad-token-type" | "bad-page";
/**
 * A signer's refusal (0.92.0): an Error, so existing catch blocks keep working, with a stable `code`. Its message names
 * kids, fields and dates only, never key material.
 */
export class SignerError extends Error {
  readonly code: SignerErrorCode;
  constructor(code: SignerErrorCode, message: string) { super(message); this.name = "SignerError"; this.code = code; }
}
function fail(code: SignerErrorCode, message: string): never { throw new SignerError(code, message); }

const enc = new TextEncoder();
function b64uBytes(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const b64u = (s: string) => b64uBytes(enc.encode(s));
function fromB64u(s: string): Uint8Array {
  if (!B64U.test(s)) throw new Error("not base64url");
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Throws unless the key is valid at `now` and not compromised. */
function windowCheck(k: PublishedKey, now: Date) {
  const t = now.getTime();
  // an unreadable date fails closed, as windowIssue does for verifiers: NaN compares false both ways
  for (const [f, d] of [["validFrom", k.validFrom], ["validUntil", k.validUntil]] as const)
    if (d !== undefined && Number.isNaN(Date.parse(d))) fail("bad-key-date", `key ${k.kid}'s ${f} (${String(d).slice(0, 40)}) isn't a date: it signs nothing until the manifest is fixed`);
  if (k.compromised) fail("key-compromised", `key ${k.kid} is marked compromised in the manifest: it signs nothing`);
  if (k.validFrom && t < Date.parse(k.validFrom)) fail("key-not-yet-valid", `key ${k.kid} isn't valid until ${k.validFrom}`);
  if (k.validUntil && t >= Date.parse(k.validUntil)) fail("key-expired", `key ${k.kid} stopped being valid at ${k.validUntil}: a verifier would refuse what it signs`);
}

/** The public half a published key carries, as one comparable string: an EC key's x and y, an ML-DSA key's alg and pub. */
const publicOf = (jwk: Record<string, unknown> | undefined): string | undefined =>
  jwk?.kty === "EC" && jwk.crv === "P-256" && typeof jwk.x === "string" && typeof jwk.y === "string" ? `EC:${jwk.x}.${jwk.y}`
  : jwk?.kty === "AKP" && typeof jwk.alg === "string" && typeof jwk.pub === "string" ? `AKP:${jwk.alg}:${jwk.pub}` : undefined;

/** Checks every key the manifest lists, active or not: no private field, and no kid listed twice. */
function manifestCheck(published: readonly PublishedKey[] | undefined) {
  const seen = new Set<string>();
  for (const k of published ?? []) {
    const leaked = PRIVATE_FIELDS.filter((f) => Object.hasOwn(k?.jwk ?? {}, f));
    if (leaked.length) fail("private-field-in-manifest", `the manifest's key ${k.kid} carries a private field (${leaked.join(", ")}): the public key file has leaked a secret; take it down and rotate`);
    if (seen.has(k?.kid)) fail("duplicate-kid", `the manifest lists key ${k.kid} twice: a verifier can't tell which one it means`);
    seen.add(k?.kid);
  }
}

/** Refuses a public key that appears under any kid marked compromised, whichever kid the caller chose. */
function compromisedCheck(publicKey: string, published: readonly PublishedKey[] | undefined) {
  const bad = (published ?? []).find((k) => k?.compromised && publicOf(k.jwk) === publicKey);
  if (bad) fail("key-compromised", `this key is listed as compromised under ${bad.kid}: it signs nothing, under any kid`);
}

/** The ML-DSA public key a seed derives, base64url, checking the algorithm and seed first. */
function mlDsaPublic(alg: unknown, seedIn: unknown): { alg: "ML-DSA-65" | "ML-DSA-87"; seed: Uint8Array; pub: string } {
  if (typeof alg !== "string" || !Object.hasOwn(ML, alg)) fail("bad-mldsa-key", `the ML-DSA key must be ML-DSA-65 or ML-DSA-87, not ${String(alg).slice(0, 20)}: ML-DSA-44 doesn't meet the requirement`);
  let seed: unknown = seedIn;
  if (typeof seedIn === "string") { try { seed = fromB64u(seedIn); } catch { fail("bad-mldsa-key", "the ML-DSA seed isn't base64url"); } }
  if (!(seed instanceof Uint8Array) || seed.length !== 32) fail("bad-mldsa-key", "an ML-DSA seed is 32 bytes");
  const a = alg as "ML-DSA-65" | "ML-DSA-87", s = seed as Uint8Array;
  return { alg: a, seed: s, pub: b64uBytes(ML[a].keygen(s).publicKey) };
}

/** Private keys without their kids, for kidsFromManifest. */
export type EdgeSignerSecrets = { es256: { jwk: Es256PrivateJwk; kid?: string }; mlDsa: { alg: "ML-DSA-65" | "ML-DSA-87"; seed: Uint8Array | string; kid?: string } };

/**
 * The kid the manifest publishes each key under, found by its public half (0.92.0), so it stays right during a
 * rotation, when old and new keys are listed side by side. Among the manifest's entries for that public key, the one
 * valid now is chosen. It refuses (SignerError) when the key is listed under no kid, under two kids valid now
 * ("ambiguous-key"), or under any kid marked compromised. Returns the keys with their kids, for createEdgeSigner:
 *
 *   const signer = await createEdgeSigner(kidsFromManifest(secrets, manifest.recordKeys), manifest.recordKeys);
 */
export function kidsFromManifest(secrets: EdgeSignerSecrets, published: readonly PublishedKey[], opts: { now?: () => Date } = {}): EdgeSignerKeys {
  const now = (opts.now ?? (() => new Date()))();
  if (!secrets?.es256?.jwk || !secrets?.mlDsa) fail("missing-key", "a signer needs an ES256 key and an ML-DSA key: every signature is hybrid");
  manifestCheck(published);
  const j = secrets.es256.jwk;
  if (j?.kty !== "EC" || j.crv !== "P-256" || ![j.x, j.y].every((v) => typeof v === "string" && B64U.test(v))) fail("bad-es256-key", "the ES256 key must be an EC key on P-256 with base64url x and y");
  const ml = mlDsaPublic(secrets.mlDsa.alg, secrets.mlDsa.seed);
  const kidFor = (publicKey: string, which: string): string => {
    compromisedCheck(publicKey, published);
    const matches = (published ?? []).filter((k) => publicOf(k?.jwk) === publicKey);
    if (!matches.length) fail("key-not-listed", `the manifest doesn't publish this ${which} key under any kid: publish its public half before signing with it`);
    const live = matches.filter((k) => { try { windowCheck(k, now); return true; } catch { return false; } });
    if (live.length > 1) fail("ambiguous-key", `the manifest lists this ${which} key under ${live.length} kids valid now (${live.map((k) => k.kid).join(", ")}): list it under one`);
    if (!live.length) windowCheck(matches[matches.length - 1], now);   // throws the window's own code (expired, not yet valid, bad date)
    return live[0].kid;
  };
  return {
    es256: { kid: kidFor(`EC:${j.x}.${j.y}`, "ES256"), jwk: j },
    mlDsa: { kid: kidFor(`AKP:${ml.alg}:${ml.pub}`, "ML-DSA"), alg: ml.alg, seed: secrets.mlDsa.seed },
  };
}

/**
 * A hybrid signer for a publisher or data service. `published` is the manifest's recordKeys: each key must be listed
 * there under its kid, with the same public key, valid now. `now` is for tests.
 */
export async function createEdgeSigner(keys: EdgeSignerKeys, published: readonly PublishedKey[], opts: { now?: () => Date } = {}): Promise<RecordSigner> {
  const now = opts.now ?? (() => new Date());
  const { es256, mlDsa } = keys ?? ({} as EdgeSignerKeys);
  if (!es256 || !mlDsa) fail("missing-key", "a signer needs an ES256 key and an ML-DSA key: every signature is hybrid");
  if (!es256.kid || !mlDsa.kid) fail("missing-kid", "each key needs the kid the manifest lists it by (kidsFromManifest finds it)");
  if (es256.kid === mlDsa.kid) fail("same-kid", "the ES256 and ML-DSA keys need different kids");

  // ES256: P-256 only, non-extractable, and a matching pair
  const j = es256.jwk;
  if (j?.kty !== "EC" || j.crv !== "P-256") fail("bad-es256-key", `the ES256 key must be an EC key on P-256, not ${String(j?.kty ?? "nothing").slice(0, 10)}${j?.crv ? ` ${String(j.crv).slice(0, 10)}` : ""}`);
  if (![j.x, j.y, j.d].every((v) => typeof v === "string" && B64U.test(v))) fail("bad-es256-key", "the ES256 JWK needs x, y and d, base64url");
  const curve = { name: "ECDSA", namedCurve: "P-256" } as const;
  const notAPair = "the ES256 JWK isn't a P-256 key pair: its d doesn't belong to its x and y, or a value is malformed";
  let priv: CryptoKey, pub: CryptoKey;
  try {
    priv = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: j.x, y: j.y, d: j.d }, curve, false, ["sign"]);
    pub = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: j.x, y: j.y }, curve, false, ["verify"]);
  } catch { fail("bad-es256-key", notAPair); }   // some runtimes check the pair on import; the probe below checks it everywhere
  const probe = enc.encode("pfp edge signer key check");
  const probeSig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, priv, probe);
  if (!(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, probeSig, probe))) fail("bad-es256-key", notAPair);

  // ML-DSA: 65 or 87, derived from its seed
  const { seed, pub: mlPub } = mlDsaPublic(mlDsa.alg, mlDsa.seed);
  const ml = ML[mlDsa.alg], pair = ml.keygen(seed);

  // no key in the manifest, active or not, may carry a private field, and no kid may be listed twice
  manifestCheck(published);
  // the manifest must publish exactly these public keys, valid now; a public key listed as compromised under any kid
  // signs nothing
  const listed = (kid: string) => {
    const k = published?.find((p) => p?.kid === kid);
    if (!k) fail("key-not-listed", `the manifest doesn't list key ${kid}: publish its public half before signing with it`);
    windowCheck(k!, now());
    return k!;
  };
  const e = listed(es256.kid), m = listed(mlDsa.kid);
  if (e.jwk.kty !== "EC" || e.jwk.crv !== "P-256" || e.jwk.x !== j.x || e.jwk.y !== j.y)
    fail("key-mismatch", `the ES256 key isn't the one the manifest publishes as ${es256.kid}: a rotated secret beside a stale public key file? (kidsFromManifest finds the right kid)`);
  if (m.jwk.kty !== "AKP" || m.jwk.alg !== mlDsa.alg || m.jwk.pub !== mlPub)
    fail("key-mismatch", `the ML-DSA key isn't the one the manifest publishes as ${mlDsa.kid}: a rotated secret beside a stale public key file? (kidsFromManifest finds the right kid)`);
  compromisedCheck(`EC:${j.x}.${j.y}`, published);
  compromisedCheck(`AKP:${mlDsa.alg}:${mlPub}`, published);

  const signClaims = async (typ: string, claims: unknown): Promise<Signed> => {
    if (typeof typ !== "string" || !/^pf-[a-z-]+\+jwt$/.test(typ)) fail("bad-token-type", `${String(typ).slice(0, 60)} isn't a protocol token type (pf-…+jwt)`);
    windowCheck(e, now()); windowCheck(m, now());   // a key can expire while a Worker runs
    const p = b64u(JSON.stringify(claims));
    const h1 = b64u(JSON.stringify({ alg: "ES256", typ, kid: es256.kid }));
    const s1 = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, priv, enc.encode(`${h1}.${p}`)));   // raw r||s, as JWS wants
    const h2 = b64u(JSON.stringify({ alg: mlDsa.alg, typ, kid: mlDsa.kid }));
    const s2 = ml.sign(enc.encode(`${h2}.${p}`), pair.secretKey);
    return { signature: { format: "jws", token: `${h1}.${p}.${b64uBytes(s1)}` }, cosignatures: [{ format: "jws", token: `${h2}.${p}.${b64uBytes(s2)}` }] };
  };

  return {
    kids: { es256: es256.kid, mlDsa: mlDsa.kid },
    signClaims,
    async signRecord(p) { return { ...p, ...(await signClaims(RECORD_TYP, publishedRecordClaims(p))) }; },
    async signPage(records, page) {
      const e = pageEnvelope(records, page);
      if (!e.ok) fail("bad-page", e.issue);
      return { batch: { envelope: e.envelope, ...(await signClaims(PAGE_TYP, pageClaims(e.envelope))) }, records };
    },
  };
}
