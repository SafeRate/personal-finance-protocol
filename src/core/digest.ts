/**
 * Self-describing digests: "<alg>:<lowercase hex>", the algorithm from a small registry and the hex the length that
 * algorithm gives. A digest field's name may say sha256 (preSigningSha256, headSha256): the name is historical, and the
 * value names its algorithm. Records written for 0.61.0 or later prefix every digest; earlier ones may hold bare
 * 64-character hex, which means sha256.
 *
 * Code that computes or compares a digest reads the algorithm from the value (digestMatches, sameDigest), produces
 * sha256 unless asked otherwise (digestOf), and refuses an algorithm it doesn't know.
 */
import { z } from "zod";
import { ANY_DIGEST_PATTERN, PREFIXED_DIGEST_PATTERN, ALGS } from "./digestCore";

export * from "./digestCore";

export const Digest = z.string().regex(ANY_DIGEST_PATTERN, `a digest is <alg>:<lowercase hex>, alg one of ${ALGS} (or, before 0.61.0, 64 hex characters: sha256)`);
/** A digest that always names its algorithm. */
export const PrefixedDigest = z.string().regex(PREFIXED_DIGEST_PATTERN, `a digest is <alg>:<lowercase hex>, alg one of ${ALGS}`);

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type Digest = z.infer<typeof Digest>;
export type PrefixedDigest = z.infer<typeof PrefixedDigest>;
