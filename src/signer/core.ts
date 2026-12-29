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
 *
 * `published` is the manifest's recordKeys, loaded from a committed or stored file that keeps the key history
 * (validFrom, validUntil, compromised). Never derive it from the secrets being signed with: the check above would then
 * compare the keys with themselves, and a rotation would drop every retired key (0.104.0).
 */
import { ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { publishedRecordClaims, RECORD_TYP, PAGE_TYP, pageClaims, pageEnvelope, pageRoot, STANDALONE, type PublishableKind, MAX_HOSTED_RECORDS, MAX_HOSTED_PAGE_BYTES, MAX_HOSTED_PAGES, type PageRecordT, type PageEnvelopeT } from "../protocol/recordClaims";
import { digestOf } from "../core/digestCore";
import { canonicalJson } from "../core/canonical";
import { SCHEMA_VERSION } from "../core/version";
import { evidenceClaims, withEvidenceDefaults, EVIDENCE_TYP } from "../protocol/evidenceClaims";
import { recordKeyFieldIssues } from "../protocol/jwkCheck";

export { canonicalJson, canonicalHash } from "../core/canonical";
export { evidenceClaims, withEvidenceDefaults, EVIDENCE_TYP } from "../protocol/evidenceClaims";
export { SCHEMA_VERSION } from "../core/version";
export { recordKeyIssues, recordKeyFieldIssues } from "../protocol/jwkCheck";
export { publishedRecordClaims, RECORD_TYP, PAGE_TYP, pageClaims, pageEnvelope, pageRoot, recordLeaf, MAX_HOSTED_RECORDS, MAX_HOSTED_PAGE_BYTES, MAX_HOSTED_PAGES, type PageRecordT, type PageEnvelopeT } from "../protocol/recordClaims";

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
  /**
   * 0.94.0: signs a whole record list as signed pages and the hosted record index that lists them, ready to write out
   * as they are: each page's `body` is the exact text to serve, and its `sha256` and `bytes` are of that text, so the
   * index can't disagree with what's served. Pages hold at most 1,000 records and weigh at most 8 MB (or less, by
   * `maxRecords` and `maxBytes`). Serve `index` at the manifest's `records` URL and each page at its `url`.
   *
   * A signature is different every time it's made, so a page signed again has a new hash and every registry reads it
   * again. To keep unchanged pages, pass the last run's result as `previous`: a page whose URL, envelope and records are
   * the same, signed by this signer's current kids, is kept as it was, body, hash and updatedAt. With `shard`, records
   * are grouped by its key (sorted) and each group fills its own pages, so a change re-signs only its group's pages.
   * Give each group's records in a stable order (by id, say). `pageUrl(index, { shard, part })` names each page; `part`
   * counts within a shard from 0.
   *
   * 0.95.0: a page is kept by its content: the same records (kind, publisher, host, record) in the same order,
   * publishedAt aside, so a job that stamps every run with a new publishedAt (or leaves it to opts.publishedAt) keeps
   * unchanged pages, which keep the publishedAt they were signed with. (In 0.94 a new publishedAt re-signed every page.)
   * The index carries the package's schemaVersion, so it's a HostedRecordIndex as returned.
   *
   * 0.96.4: a kept page's signature isn't verified again. It's kept when its kids name this signer's keys, its text
   * hashes to the sha256 you stored, and its records hash to the claims its token carries, which catches a changed
   * record or page. A signature replaced by one from other keys under the same kids isn't caught here: if you don't
   * trust your store, check what you'll serve with expandPage and checkPublish (or verifyRecord) before serving it.
   */
  signPages(records: SignPagesRecord[], opts: SignPagesOptions): Promise<SignedPages>;
  /**
   * 0.95.0: signs a signing service's evidence, as signEvidence does (protocol/signing): the schema's defaults filled
   * in, then the claims over its hash, typed pf-evidence+jwt. It doesn't check the evidence's shape (that takes zod):
   * check it with validateWith(SignatureEvidence, …) or evidenceSignatureIssues in your tests.
   */
  signEvidence<T extends { signatureRequestId: string; envelopeId: string }>(evidence: T): Promise<Omit<T, "signature" | "cosignatures"> & { test: boolean } & Signed>;
}

/** A record for signPages (0.95.0: publishedAt may be left to opts.publishedAt). */
export type SignPagesRecord = Omit<PageRecordT, "publishedAt"> & { publishedAt?: string };
/** How signPages lays records out (0.94.0). */
export type SignPagesOptions = {
  /** Names each page. 0.95.0: `standalone` is set for a page of records signed on their own. */
  pageUrl: (index: number, page: { shard?: string; part: number; standalone?: true }) => string;
  shard?: (record: PageRecordT) => string;
  maxRecords?: number;
  maxBytes?: number;
  /** The index's updatedAt for every page signed now; the signer's clock when not given. */
  updatedAt?: string;
  /** The last run's result (its `pages` are enough), so pages that didn't change are kept rather than signed again. */
  previous?: { pages: readonly (HostedIndexPage & { body: string })[] };
  /** 0.95.0: the publishedAt of records signed now that don't carry one. Records on a kept page keep the one they had. */
  publishedAt?: string;
  /**
   * 0.95.0: records that must stand alone (institution, license, person profile, provider profile) or that you want
   * signed on their own: each signed by itself and served on pages that are JSON arrays of published records, after
   * the signed pages (not sharded; pageUrl gets standalone: true), kept from `previous` the same way.
   */
  standalone?: SignPagesRecord[];
};
/** A page entry in a hosted record index, as HostedRecordIndex reads it. */
export type HostedIndexPage = { url: string; kind?: PublishableKind; count: number; bytes: number; sha256: string; updatedAt: string };
/** What signPages returns: the index to serve at `records`, and each page's exact text with its URL. */
export type SignedPages = { index: { schemaVersion: string; pages: HostedIndexPage[] }; pages: (HostedIndexPage & { body: string })[] };
/** Room left on a page for its envelope and signatures (an ML-DSA-87 signature is about 6 KB as base64url). */
const PAGE_OVERHEAD = 32 * 1024;

const ML = { "ML-DSA-65": ml_dsa65, "ML-DSA-87": ml_dsa87 } as const;
const B64U = /^[A-Za-z0-9_-]+$/;
const PRIVATE_FIELDS = ["d", "p", "q", "dp", "dq", "qi", "k", "seed", "priv", "secretKey"];

/** Why a signer refused, as a stable code (0.92.0). Match on the code, never on the message. */
export type SignerErrorCode =
  | "missing-key" | "missing-kid" | "same-kid" | "bad-es256-key" | "bad-mldsa-key"
  | "private-field-in-manifest" | "duplicate-kid" | "key-not-listed" | "key-mismatch" | "ambiguous-key"
  | "key-compromised" | "key-not-yet-valid" | "key-expired" | "bad-key-date"
  | "bad-token-type" | "bad-page" | "page-too-large" | "bad-attribute" | "bad-evidence" | "unregistered-value" | "misspelt-key-field"
  | "bad-quote"   // 0.104.0
  | "bad-handover"   // 0.112.0
  | "bad-attestation" | "bad-binding"   // 0.113.0
  | "bad-letter" | "bad-attribution" | "bad-vouch" | "bad-key" | "bad-request";   // 0.117.0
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
import { payloadSigners } from "./internal";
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
  // 0.97.0: a key field that looks like a known one misspelt (valid_until) would be dropped by every reader, leaving the
  // key's window not what the file says, so the signer won't start on it
  const misspelt = recordKeyFieldIssues(published ?? []).misspelt;
  if (misspelt.length) fail("misspelt-key-field", `the manifest's keys: ${misspelt.join("; ").slice(0, 400)}`);
}

/** Refuses a public key that appears under any kid marked compromised, whichever kid the caller chose. */
function compromisedCheck(publicKey: string, published: readonly PublishedKey[] | undefined) {
  const bad = (published ?? []).find((k) => k?.compromised && publicOf(k.jwk) === publicKey);
  if (bad) fail("key-compromised", `this key is listed as compromised under ${bad.kid}: it signs nothing, under any kid`);
}

/** The ML-DSA public key a seed derives, base64url, checking the algorithm and seed first. */
/**
 * 0.95.0: the ML-DSA public key (an AKP JWK) a seed determines, so a Worker can list or check its own key without a
 * second pin of @noble/post-quantum. Throws a SignerError (bad-mldsa-key) for ML-DSA-44 or a seed that isn't 32 bytes.
 */
export function mlDsaPublicFromSeed(alg: "ML-DSA-65" | "ML-DSA-87", seed: Uint8Array | string): { kty: "AKP"; alg: "ML-DSA-65" | "ML-DSA-87"; pub: string } {
  const k = mlDsaPublic(alg, seed);
  return { kty: "AKP", alg: k.alg, pub: k.pub };
}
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
 * ("ambiguous-key"), or under any kid marked compromised. `published` is the persisted key list (key history), never
 * one built from these secrets. Returns the keys with their kids, for createEdgeSigner:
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
 * there under its kid, with the same public key, valid now. It comes from the persisted key list, with its retired
 * and compromised keys, never derived from `keys` at run time. `now` is for tests.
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

  // 0.117.0: signs a payload string under typ, with each key's header built by `header`; signClaims is the usual case
  const signPayload = async (typ: string, payload: string, header: (alg: string, kid: string) => Record<string, unknown>): Promise<Signed> => {
    if (typeof typ !== "string" || !/^pf-[a-z-]+\+jwt$/.test(typ)) fail("bad-token-type", `${String(typ).slice(0, 60)} isn't a protocol token type (pf-…+jwt)`);
    windowCheck(e, now()); windowCheck(m, now());   // a key can expire while a Worker runs
    const p = b64u(payload);
    const h1 = b64u(JSON.stringify(header("ES256", es256.kid)));
    const s1 = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, priv, enc.encode(`${h1}.${p}`)));   // raw r||s, as JWS wants
    const h2 = b64u(JSON.stringify(header(mlDsa.alg, mlDsa.kid)));
    const s2 = ml.sign(enc.encode(`${h2}.${p}`), pair.secretKey);
    return { signature: { format: "jws", token: `${h1}.${p}.${b64uBytes(s1)}` }, cosignatures: [{ format: "jws", token: `${h2}.${p}.${b64uBytes(s2)}` }] };
  };
  const signClaims = (typ: string, claims: unknown): Promise<Signed> => signPayload(typ, JSON.stringify(claims), (alg, kid) => ({ alg, typ, kid }));

  const signPage = async (records: PageRecordT[], page: string) => {
    const e = pageEnvelope(records, page);
    if (!e.ok) fail("bad-page", e.issue);
    return { batch: { envelope: e.envelope, ...(await signClaims(PAGE_TYP, pageClaims(e.envelope))) }, records };
  };

  const signer: RecordSigner = {
    kids: { es256: es256.kid, mlDsa: mlDsa.kid },
    signClaims,
    async signRecord(p) { return { ...p, ...(await signClaims(RECORD_TYP, publishedRecordClaims(p))) }; },
    signPage,
    async signEvidence(evidence) {
      if (!evidence || typeof evidence.signatureRequestId !== "string" || typeof evidence.envelopeId !== "string") fail("bad-evidence", "evidence needs its signatureRequestId and envelopeId");
      const { signature: _s, cosignatures: _c, ...rest } = evidence as typeof evidence & { signature?: unknown; cosignatures?: unknown };
      const normal = withEvidenceDefaults(rest as typeof rest & { signatureRequestId: string; envelopeId: string }) as Omit<typeof evidence, "signature" | "cosignatures"> & { test: boolean };
      return { ...normal, ...(await signClaims(EVIDENCE_TYP, evidenceClaims(normal as never))) };
    },
    async signPages(records, opts) {
      const o = opts ?? ({} as SignPagesOptions);
      const standalone = o.standalone ?? [];
      if (!Array.isArray(records) || !Array.isArray(standalone) || records.length + standalone.length === 0) fail("bad-page", "there are no records to sign");
      if (typeof o.pageUrl !== "function") fail("bad-page", "signPages needs pageUrl, which names each page's URL");
      const maxRecords = o.maxRecords ?? MAX_HOSTED_RECORDS, maxBytes = o.maxBytes ?? MAX_HOSTED_PAGE_BYTES;
      if (!Number.isInteger(maxRecords) || maxRecords < 1 || maxRecords > MAX_HOSTED_RECORDS) fail("bad-page", `maxRecords is 1 to ${MAX_HOSTED_RECORDS}`);
      if (!Number.isInteger(maxBytes) || maxBytes <= PAGE_OVERHEAD || maxBytes > MAX_HOSTED_PAGE_BYTES) fail("bad-page", `maxBytes is more than ${PAGE_OVERHEAD} and at most ${MAX_HOSTED_PAGE_BYTES}`);
      const alone = records.find((r) => (STANDALONE as readonly string[]).includes(r?.kind));
      if (alone) fail("bad-page", `${alone.kind} records stand alone: pass them as standalone, never on a signed page`);
      const updatedAt = o.updatedAt ?? now().toISOString();
      if (Number.isNaN(Date.parse(updatedAt))) fail("bad-key-date", `updatedAt ${String(updatedAt).slice(0, 40)} isn't a time`);
      if (o.publishedAt !== undefined && Number.isNaN(Date.parse(o.publishedAt))) fail("bad-key-date", `publishedAt ${String(o.publishedAt).slice(0, 40)} isn't a time`);
      // 0.95.0: a record without publishedAt takes opts.publishedAt (records kept from previous keep theirs)
      const stamp = (r: SignPagesRecord): PageRecordT => {
        const at = r.publishedAt ?? o.publishedAt;
        if (!at) fail("bad-page", "a record needs its publishedAt, or give opts.publishedAt for records signed now");
        return { ...r, publishedAt: at } as PageRecordT;
      };
      /** What a record says, publishedAt aside: a page or record whose content is unchanged is kept. */
      const contentOf = (r: { kind?: unknown; record?: unknown; publisherId?: unknown; host?: unknown }) => canonicalJson({ kind: r.kind, record: r.record, publisherId: r.publisherId, ...(r.host ? { host: r.host } : {}) });

      // group by shard (sorted keys, so input order doesn't move a group), then fill pages by count and estimated size
      const budget = maxBytes - PAGE_OVERHEAD, size = (r: SignPagesRecord) => enc.encode(JSON.stringify(r)).length + 1;
      const chunk = (list: SignPagesRecord[], perRecordExtra: number, sharded: boolean) => {
        const groups = new Map<string | undefined, SignPagesRecord[]>();
        for (const r of list) { const k = sharded && o.shard ? String(o.shard(stamp(r))) : undefined; (groups.get(k) ?? groups.set(k, []).get(k)!).push(r); }
        const keys = [...groups.keys()].sort((x, y) => (x ?? "") < (y ?? "") ? -1 : (x ?? "") > (y ?? "") ? 1 : 0);
        const out: { shard?: string; records: SignPagesRecord[] }[] = [];
        for (const k of keys) {
          let cur: SignPagesRecord[] = [], used = 0;
          for (const r of groups.get(k)!) {
            const s = size(r) + perRecordExtra;
            if (s > budget) fail("page-too-large", `a record (${String(r.kind).slice(0, 40)}) weighs ${s} bytes, more than a page of at most ${maxBytes} bytes can carry`);
            if (cur.length && (cur.length >= maxRecords || used + s > budget)) { out.push({ shard: k, records: cur }); cur = []; used = 0; }
            cur.push(r); used += s;
          }
          if (cur.length) out.push({ shard: k, records: cur });
        }
        return out;
      };
      const SIGNATURES = 12 * 1024;   // a record signed on its own carries both signatures, about 9 KB with ML-DSA-87
      // standalone records aren't sharded: they're few, and shard is written for the paged ones
      const chunks = [...chunk(records, 0, true).map((c) => ({ ...c, standalone: false })), ...chunk(standalone, SIGNATURES, false).map((c) => ({ ...c, standalone: true }))];
      if (chunks.length > MAX_HOSTED_PAGES) fail("page-too-large", `the records need ${chunks.length} pages; an index lists at most ${MAX_HOSTED_PAGES}`);

      // a previous page is kept when it's the same page by content: its URL, and its records' kinds, publisher, host and
      // records, in order, publishedAt aside; its body untouched (its records still hash to what was signed); and signed
      // by this signer's kids, so a rotation re-signs everything
      const before = new Map((o.previous?.pages ?? []).map((pg) => [pg.url, pg]));
      const headerOf = (t: unknown) => { try { return JSON.parse(atob(String(t).split(".")[0].replace(/-/g, "+").replace(/_/g, "/"))) as { kid?: unknown }; } catch { return {}; } };
      const payloadOf = (t: unknown) => { try { return new TextDecoder().decode(fromB64u(String(t).split(".")[1])); } catch { return ""; } };
      const ours = (sig: { token?: unknown } | undefined, cos: { token?: unknown }[] | undefined) => {
        const kids = [headerOf(sig?.token).kid, ...(cos ?? []).map((c) => headerOf(c?.token).kid)];
        return kids.length === 2 && kids[0] === es256.kid && kids[1] === mlDsa.kid;
      };
      const keep = (url: string, recs: SignPagesRecord[], alone: boolean): (HostedIndexPage & { body: string }) | undefined => {
        const pg = before.get(url);
        if (!pg || typeof pg.body !== "string" || digestOf(pg.body) !== pg.sha256) return undefined;
        const bytes = enc.encode(pg.body).length;
        if (bytes > maxBytes) return undefined;
        try {
          const old = JSON.parse(pg.body) as unknown;
          let kept: { kind?: unknown; record?: unknown; publisherId?: unknown; host?: unknown }[];
          if (alone) {
            if (!Array.isArray(old)) return undefined;
            const list = old as (PageRecordT & Signed & { cosignatures?: Jws[] })[];
            // each record still says what its own signature covers, and is signed by these kids
            if (!list.every((r) => ours(r?.signature, r?.cosignatures) && payloadOf(r.signature.token) === JSON.stringify(publishedRecordClaims(r)))) return undefined;
            kept = list;
          } else {
            const page = old as { batch?: { envelope?: PageEnvelopeT; signature?: { token?: unknown }; cosignatures?: { token?: unknown }[] }; records?: PageRecordT[] };
            const e = page.batch?.envelope;
            if (!e || !Array.isArray(page.records) || e.page !== url || e.leafCount !== page.records.length || pageRoot(page.records) !== e.merkleRoot) return undefined;
            if (!ours(page.batch?.signature, page.batch?.cosignatures) || payloadOf(page.batch?.signature?.token) !== JSON.stringify(pageClaims(e))) return undefined;
            kept = page.records;
          }
          if (kept.length !== recs.length || kept.some((r, i) => contentOf(r) !== contentOf(recs[i]))) return undefined;
          const kinds = new Set(recs.map((r) => r.kind));
          return { url, ...(kinds.size === 1 ? { kind: recs[0].kind as PublishableKind } : {}), count: recs.length, bytes, sha256: pg.sha256, updatedAt: pg.updatedAt, body: pg.body };
        } catch { return undefined; }
      };

      const out: (HostedIndexPage & { body: string })[] = [], seen = new Set<string>(), parts = new Map<string, number>();
      const place = async (shard: string | undefined, recs: SignPagesRecord[], alone: boolean): Promise<void> => {
        const partKey = `${alone ? "s" : "p"}:${shard ?? ""}`, part = parts.get(partKey) ?? 0, index = out.length;
        if (index >= MAX_HOSTED_PAGES) fail("page-too-large", `the records need more than ${MAX_HOSTED_PAGES} pages, the most an index may list`);
        const url = o.pageUrl(index, { ...(shard !== undefined ? { shard } : {}), part, ...(alone ? { standalone: true as const } : {}) });
        if (typeof url !== "string" || !url) fail("bad-page", `pageUrl gave no URL for page ${index}`);
        if (seen.has(url)) fail("bad-page", `pageUrl gave ${url.slice(0, 200)} for two pages`);
        const kept = keep(url, recs, alone);
        if (kept) { seen.add(url); parts.set(partKey, part + 1); out.push(kept); return; }
        const stamped = recs.map(stamp);
        const body = alone ? JSON.stringify(await Promise.all(stamped.map(async (r) => ({ ...r, ...(await signClaims(RECORD_TYP, publishedRecordClaims(r))) }))))
          : JSON.stringify(await signPage(stamped, url));
        const bytes = enc.encode(body).length;
        if (bytes > maxBytes) {   // the estimate fell short (rare): halve the page and place both halves
          if (recs.length === 1) fail("page-too-large", `a page of one record is ${bytes} bytes, more than ${maxBytes}`);
          const mid = Math.ceil(recs.length / 2);
          await place(shard, recs.slice(0, mid), alone); await place(shard, recs.slice(mid), alone); return;
        }
        seen.add(url); parts.set(partKey, part + 1);
        const kinds = new Set(recs.map((r) => r.kind));
        out.push({ url, ...(kinds.size === 1 ? { kind: recs[0].kind as PublishableKind } : {}), count: recs.length, bytes, sha256: digestOf(body), updatedAt, body });
      };
      for (const c of chunks) await place(c.shard, c.records, c.standalone);
      return { index: { schemaVersion: SCHEMA_VERSION, pages: out.map(({ body: _b, ...page }) => page) }, pages: out };
    },
  };
  payloadSigners.set(signer, signPayload);
  return signer;
}
