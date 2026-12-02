/**
 * Verifying the published registry index (data.personalfinanceprotocol.org/index.json): its signature (ES256, and
 * ML-DSA too once the protocol cosigns) against the protocol's public keys (keys.json), and each file a consumer downloads against the sha256 the index lists.
 * A mirror can serve the files; this is how anyone checks they're the protocol's.
 */
import { digestMatches } from "../core/digest";
import { canonicalHashMatches } from "./mandates";
import { checkSigned, keyFromJwk, PublicJwk, type JwsT, type SigningKey } from "./signatures";

type IndexSignature = { format: string; kid: string; token: string };
type SignedIndex = { signature?: IndexSignature; cosignatures?: IndexSignature[]; [k: string]: unknown };
type IndexKey = { kid: string; jwk: unknown; required?: boolean; validFrom?: string; validUntil?: string };

/**
 * Problems with an index's signature, or [] when it verifies against keys.json and matches the index. A key marked
 * required there (an ML-DSA key, once the protocol cosigns) must have signed it too, so the index can't be stripped
 * back to ES256 alone.
 */
export function verifyRegistryIndex(index: SignedIndex, keys: { keys: IndexKey[] }, at: string = new Date().toISOString()): string[] {
  if (!index.signature) return ["the index isn't signed"];
  // Judged at the verifier's time, not the index's own publishedAt: a backdated index can't skip a key that's now required.
  const published = typeof index.publishedAt === "string" ? Date.parse(index.publishedAt) : NaN;
  if (Number.isNaN(published)) return ["the index has no publishedAt"];
  if (published > Date.parse(at) + 5 * 60_000) return [`the index is dated ${index.publishedAt}, in the future`];
  try {
    const ring: Record<string, SigningKey> = Object.fromEntries(keys.keys.flatMap((k) => { const j = PublicJwk.safeParse(k.jwk); return j.success ? [[k.kid, { key: keyFromJwk(j.data), required: k.required, validFrom: k.validFrom, validUntil: k.validUntil }]] : []; }));
    const jws = (s: IndexSignature): JwsT => ({ format: "jws", token: s.token });
    const r = checkSigned(jws(index.signature), index.cosignatures?.map(jws), ring, at, "keys.json's", "pf-registry-index+jwt");
    if (!r.ok) return [r.issue.startsWith("signed with a key") ? "the index is signed with a key keys.json doesn't list" : r.issue === "a signature doesn't verify" ? "the index signature doesn't verify" : `the index: ${r.issue}`];
    return canonicalHashMatches(r.primary.claims.indexHash, { ...index, signature: undefined, cosignatures: undefined }) ? [] : ["the index was changed after it was signed"];
  } catch { return ["the index signature is malformed"]; }
}

/** Whether downloaded bytes are the file the index lists. */
/** By the algorithm the listed digest names: bare hex is sha256; an unknown algorithm never matches. */
export const fileMatches = (bytes: Uint8Array, ref: { sha256: string }) => digestMatches(ref.sha256, bytes);
