/**
 * Self-describing digests: "<alg>:<lowercase hex>", the algorithm from a small registry and the hex the length that
 * algorithm gives. A digest field's name may say sha256 (preSigningSha256, headSha256): the name is historical, and the
 * value names its algorithm. Records written for 0.61.0 or later prefix every digest; earlier ones may hold bare
 * 64-character hex, which means sha256.
 *
 * Code that computes or compares a digest reads the algorithm from the value (digestMatches, sameDigest), produces
 * sha256 unless asked otherwise (digestOf), and refuses an algorithm it doesn't know.
 */
import { sha256, sha384, sha512 } from "@noble/hashes/sha2.js";
import { sha3_256, sha3_512 } from "@noble/hashes/sha3.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { z } from "zod";

/** The digest algorithms a value may name, and the hex length each gives. */
export const DIGEST_ALGS = { sha256: 64, sha384: 96, sha512: 128, "sha3-256": 64, "sha3-512": 128 } as const;
export type DigestAlg = keyof typeof DIGEST_ALGS;
export const DEFAULT_DIGEST_ALG: DigestAlg = "sha256";

const isAlg = (a: string): a is DigestAlg => Object.hasOwn(DIGEST_ALGS, a);
const BARE = /^[0-9a-f]{64}$/;

/** A digest's algorithm and hex, or undefined when it isn't one. Bare 64-character hex is sha256 (records before 0.61.0). */
export function parseDigest(value: unknown): { alg: DigestAlg; hex: string; prefixed: boolean } | undefined {
  if (typeof value !== "string") return undefined;
  if (BARE.test(value)) return { alg: "sha256", hex: value, prefixed: false };
  const i = value.indexOf(":");
  if (i < 1) return undefined;
  const alg = value.slice(0, i), hex = value.slice(i + 1);
  if (!isAlg(alg) || hex.length !== DIGEST_ALGS[alg] || !/^[0-9a-f]+$/.test(hex)) return undefined;
  return { alg, hex, prefixed: true };
}

/** Why a value isn't a digest, or undefined when it is one. */
export function digestProblem(value: unknown, requirePrefix = false): string | undefined {
  if (typeof value !== "string") return "a digest is a string";
  const d = parseDigest(value);
  if (d) return requirePrefix && !d.prefixed ? `a digest names its algorithm: "sha256:${value}"` : undefined;
  const i = value.indexOf(":");
  if (i > 0 && !isAlg(value.slice(0, i))) return `${value.slice(0, Math.min(i, 20))} isn't a digest algorithm this version knows (${Object.keys(DIGEST_ALGS).join(", ")})`;
  if (i > 0) return `a ${value.slice(0, i)} digest is ${DIGEST_ALGS[value.slice(0, i) as DigestAlg]} lowercase hex characters`;
  return "a digest is <alg>:<lowercase hex>, such as sha256:<64 hex>";
}

/**
 * A digest: "<alg>:<lowercase hex>" with a registered algorithm, or bare 64-character hex (sha256), which records
 * written for 0.61.0 or later may no longer use (digestShapeIssues, on the record, enforces that).
 */
const NAMED = Object.entries(DIGEST_ALGS).map(([a, n]) => `${a}:[0-9a-f]{${n}}`).join("|");
/** "<alg>:<hex>" for every registered algorithm, as a pattern JSON Schema carries too. */
export const PREFIXED_DIGEST_PATTERN = new RegExp(`^(?:${NAMED})$`);
const ANY_DIGEST_PATTERN = new RegExp(`^(?:[0-9a-f]{64}|${NAMED})$`);
const ALGS = Object.keys(DIGEST_ALGS).join(", ");
export const Digest = z.string().regex(ANY_DIGEST_PATTERN, `a digest is <alg>:<lowercase hex>, alg one of ${ALGS} (or, before 0.61.0, 64 hex characters: sha256)`);
/** A digest that always names its algorithm. */
export const PrefixedDigest = z.string().regex(PREFIXED_DIGEST_PATTERN, `a digest is <alg>:<lowercase hex>, alg one of ${ALGS}`);

// @noble/hashes (MIT), not node:crypto, so the schemas and canonical hashing run anywhere, a Cloudflare Worker included (0.80.1)
const HASH = { sha256, sha384, sha512, "sha3-256": sha3_256, "sha3-512": sha3_512 } as const;
const hexOf = (alg: DigestAlg, bytes: Uint8Array | string) => bytesToHex(HASH[alg](typeof bytes === "string" ? utf8ToBytes(bytes) : bytes));

/** The digest of bytes (a string is hashed as UTF-8) with an algorithm, sha256 by default: "<alg>:<hex>". */
export function digestOf(bytes: Uint8Array | string, alg: DigestAlg = DEFAULT_DIGEST_ALG): string {
  if (!isAlg(alg)) throw new Error(`${String(alg)} isn't a digest algorithm this version knows`);
  return `${alg}:${hexOf(alg, bytes)}`;
}

/** Whether bytes hash to a digest, by the algorithm the digest names. An unknown algorithm or a malformed digest never matches. */
export function digestMatches(value: unknown, bytes: Uint8Array | string): boolean {
  const d = parseDigest(value);
  return !!d && hexOf(d.alg, bytes) === d.hex;
}

/** A digest in its self-describing form: bare hex (sha256) gains its prefix. Undefined when it isn't a digest. */
export function normalDigest(value: unknown): string | undefined {
  const d = parseDigest(value);
  return d && `${d.alg}:${d.hex}`;
}

/**
 * Whether two digests name the same bytes: the same algorithm and hex, with bare hex read as sha256, so a link from a
 * record written before 0.61.0 to one written after still holds. Digests by different algorithms can't be compared
 * here, and don't match; neither does anything that isn't a digest.
 */
export function sameDigest(a: unknown, b: unknown): boolean {
  const x = normalDigest(a);
  return x !== undefined && x === normalDigest(b);
}

/** The algorithm a digest names (sha256 for bare hex), or undefined when it isn't one. */
export const digestAlgOf = (value: unknown): DigestAlg | undefined => parseDigest(value)?.alg;
