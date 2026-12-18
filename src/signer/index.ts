/**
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
 */
import { ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { publishedRecordClaims, RECORD_TYP, PAGE_TYP, pageClaims, pageEnvelope, type PageRecordT, type PageEnvelopeT } from "../protocol/recordClaims";
import { normalPropertyFacts, propertyFactsClaims, PROPERTY_FACTS_TYP, type PropertyFacts, type PropertyFactsT } from "../protocol/propertyFactsRecord";
import type { z } from "zod";

export { canonicalJson, canonicalHash } from "../core/canonical";
export { publishedRecordClaims, RECORD_TYP, PAGE_TYP, pageClaims, pageEnvelope, pageRoot, recordLeaf, type PageRecordT, type PageEnvelopeT } from "../protocol/recordClaims";
export { propertyFactsClaims, normalPropertyFacts, PROPERTY_FACTS_TYP } from "../protocol/propertyFactsRecord";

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

export interface EdgeSigner {
  readonly kids: { es256: string; mlDsa: string };
  /** Signs claims under a token type (such as pf-record+jwt): an ES256 signature and an ML-DSA cosignature over one payload. */
  signClaims(typ: string, claims: unknown): Promise<Signed>;
  /** Signs a record for publishing, as signRecord does (protocol/registry). */
  signRecord<T extends RecordToSign>(p: T): Promise<T & Signed>;
  /** Signs property facts, as signPropertyFacts does: read through the schema first, defaults filled in, so the hash matches. */
  signPropertyFacts(r: Omit<z.input<typeof PropertyFacts>, "signature" | "cosignatures">): Promise<PropertyFactsT>;
  /**
   * Signs a page of records with one hybrid signature (0.82.0), as signPage does: they share a publisher, publishedAt
   * and host, and none must stand alone. `page` is the URL the page will be served at.
   */
  signPage(records: PageRecordT[], page: string): Promise<{ batch: { envelope: PageEnvelopeT } & Signed; records: PageRecordT[] }>;
}

const ML = { "ML-DSA-65": ml_dsa65, "ML-DSA-87": ml_dsa87 } as const;
const B64U = /^[A-Za-z0-9_-]+$/;
const PRIVATE_FIELDS = ["d", "p", "q", "dp", "dq", "qi", "k", "seed", "priv", "secretKey"];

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
    if (d !== undefined && Number.isNaN(Date.parse(d))) throw new Error(`key ${k.kid}'s ${f} (${d}) isn't a date: it signs nothing until the manifest is fixed`);
  if (k.compromised) throw new Error(`key ${k.kid} is marked compromised in the manifest: it signs nothing`);
  if (k.validFrom && t < Date.parse(k.validFrom)) throw new Error(`key ${k.kid} isn't valid until ${k.validFrom}`);
  if (k.validUntil && t >= Date.parse(k.validUntil)) throw new Error(`key ${k.kid} stopped being valid at ${k.validUntil}: a verifier would refuse what it signs`);
}

/**
 * A hybrid signer for a publisher or data service. `published` is the manifest's recordKeys: each key must be listed
 * there under its kid, with the same public key, valid now. `now` is for tests.
 */
export async function createEdgeSigner(keys: EdgeSignerKeys, published: readonly PublishedKey[], opts: { now?: () => Date } = {}): Promise<EdgeSigner> {
  const now = opts.now ?? (() => new Date());
  const { es256, mlDsa } = keys ?? ({} as EdgeSignerKeys);
  if (!es256 || !mlDsa) throw new Error("a signer needs an ES256 key and an ML-DSA key: every signature is hybrid");
  if (!es256.kid || !mlDsa.kid) throw new Error("each key needs the kid the manifest lists it by");
  if (es256.kid === mlDsa.kid) throw new Error("the ES256 and ML-DSA keys need different kids");

  // ES256: P-256 only, non-extractable, and a matching pair
  const j = es256.jwk;
  if (j?.kty !== "EC" || j.crv !== "P-256") throw new Error(`the ES256 key must be an EC key on P-256, not ${j?.kty ?? "nothing"}${j?.crv ? ` ${j.crv}` : ""}`);
  if (![j.x, j.y, j.d].every((v) => typeof v === "string" && B64U.test(v))) throw new Error("the ES256 JWK needs x, y and d, base64url");
  const curve = { name: "ECDSA", namedCurve: "P-256" } as const;
  const notAPair = "the ES256 JWK isn't a P-256 key pair: its d doesn't belong to its x and y, or a value is malformed";
  let priv: CryptoKey, pub: CryptoKey;
  try {
    priv = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: j.x, y: j.y, d: j.d }, curve, false, ["sign"]);
    pub = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: j.x, y: j.y }, curve, false, ["verify"]);
  } catch { throw new Error(notAPair); }   // some runtimes check the pair on import; the probe below checks it everywhere
  const probe = enc.encode("pfp edge signer key check");
  const probeSig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, priv, probe);
  if (!(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, probeSig, probe))) throw new Error(notAPair);

  // ML-DSA: 65 or 87, derived from its seed
  if (!Object.hasOwn(ML, mlDsa.alg)) throw new Error(`the ML-DSA key must be ML-DSA-65 or ML-DSA-87, not ${String(mlDsa.alg)}: ML-DSA-44 doesn't meet the requirement`);
  const seed = typeof mlDsa.seed === "string" ? fromB64u(mlDsa.seed) : mlDsa.seed;
  if (!(seed instanceof Uint8Array) || seed.length !== 32) throw new Error("an ML-DSA seed is 32 bytes");
  const ml = ML[mlDsa.alg], pair = ml.keygen(seed), mlPub = b64uBytes(pair.publicKey);

  // no key in the manifest, active or not, may carry a private field: the public key file has leaked a secret
  for (const k of published ?? []) {
    const leaked = PRIVATE_FIELDS.filter((f) => Object.hasOwn(k?.jwk ?? {}, f));
    if (leaked.length) throw new Error(`the manifest's key ${k.kid} carries a private field (${leaked.join(", ")}): the public key file has leaked a secret; take it down and rotate`);
  }
  // the manifest must publish exactly these public keys, valid now
  const listed = (kid: string) => {
    const k = published?.find((p) => p?.kid === kid);
    if (!k) throw new Error(`the manifest doesn't list key ${kid}: publish its public half before signing with it`);
    windowCheck(k, now());
    return k;
  };
  const e = listed(es256.kid), m = listed(mlDsa.kid);
  if (e.jwk.kty !== "EC" || e.jwk.crv !== "P-256" || e.jwk.x !== j.x || e.jwk.y !== j.y)
    throw new Error(`the ES256 key isn't the one the manifest publishes as ${es256.kid}: a rotated secret beside a stale public key file?`);
  if (m.jwk.kty !== "AKP" || m.jwk.alg !== mlDsa.alg || m.jwk.pub !== mlPub)
    throw new Error(`the ML-DSA key isn't the one the manifest publishes as ${mlDsa.kid}: a rotated secret beside a stale public key file?`);

  const signClaims = async (typ: string, claims: unknown): Promise<Signed> => {
    if (typeof typ !== "string" || !/^pf-[a-z-]+\+jwt$/.test(typ)) throw new Error(`${String(typ)} isn't a protocol token type (pf-…+jwt)`);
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
      if (!e.ok) throw new Error(e.issue);
      return { batch: { envelope: e.envelope, ...(await signClaims(PAGE_TYP, pageClaims(e.envelope))) }, records };
    },
    async signPropertyFacts(r) {
      const normal = normalPropertyFacts(r);
      return { ...normal, ...(await signClaims(PROPERTY_FACTS_TYP, propertyFactsClaims(normal))) };
    },
  };
}
