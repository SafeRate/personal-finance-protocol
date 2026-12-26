/**
 * Public keys as JWKs (0.95.0, from signatures.ts): an ES256 key ("EC", P-256) or an ML-DSA key ("AKP"), each refused
 * when it carries a private member. No node: and no Buffer, so the manifest schemas load in a Worker without
 * nodejs_compat (personal-finance-protocol/manifest). signatures.ts re-exports them.
 */
import { z } from "zod";
import { ML_DSA, onP256, akpPubOk, type MlDsaAlg } from "./jwkCheck";
export { ML_DSA, type MlDsaAlg };

/**
 * 0.91.0: a JWK carrying its private key (EC `d`, ML-DSA `priv` or `seed`) is refused rather than silently stripped, so a
 * publisher that leaked its private key finds out at once instead of publishing it. Other JWK members (kid, use, alg,
 * key_ops, ext, as browsers' exportKey adds) are still dropped.
 */
const privateMember = () => z.never({ error: "this is a private key member: a JWK published here carries only the public key" }).optional();
/** An ES256 public key as a JWK: a point on P-256, so loading it can't throw (one bad key would stop every check after it). */
export const EcJwk = z.object({ kty: z.literal("EC"), crv: z.literal("P-256"), x: z.string(), y: z.string(), d: privateMember() })
  .refine((k) => onP256(k.x, k.y), { message: "the key isn't a point on P-256" });
/** An ML-DSA public key as a JWK ("AKP", the IETF draft for ML-DSA in JOSE): its algorithm and raw public key, base64url. */
/**
 * `pub` is strict base64url (RFC 4648 section 5, no padding, nothing else: Buffer.from would skip stray characters and
 * read standard base64 too), and decodes to the public key size of its parameter set (FIPS 204 table 2: ML-DSA-44 1,312
 * bytes, ML-DSA-65 1,952, ML-DSA-87 2,592, as @noble/post-quantum's `lengths.publicKey` gives them). The length is
 * checked on the text too, so a non-canonical final character can't make two strings one key.
 */
export const AkpJwk = z.object({ kty: z.literal("AKP"), alg: z.enum(ML_DSA), pub: z.string().regex(/^[A-Za-z0-9_-]+$/, "the public key is base64url, with no padding"), priv: privateMember(), seed: privateMember() })
  .refine((k) => akpPubOk(k.alg, k.pub), { path: ["pub"], message: "the public key isn't the length its algorithm's is" });
export const PublicJwk = z.union([EcJwk, AkpJwk]);
export type PublicJwkT = z.infer<typeof PublicJwk>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type EcJwk = z.infer<typeof EcJwk>;
export type AkpJwk = z.infer<typeof AkpJwk>;
