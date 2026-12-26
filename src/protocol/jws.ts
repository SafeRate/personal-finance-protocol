/**
 * The shapes of compact JWS signatures on records. No node: imports, so the edge signer (src/signer) and the schemas
 * that carry signatures load anywhere, a Cloudflare Worker included (0.80.1).
 */
import { z } from "zod";
import { SchemaVersionTag } from "../core/primitives";

export const Jws = z.object({ format: z.literal("jws"), token: z.string() });
export type JwsT = z.infer<typeof Jws>;
/**
 * More signatures over the same claims, by other keys: a hybrid record carries ES256 and ML-DSA. Every signature on a
 * record must verify; none can be dropped once its algorithm is required.
 */
export const Cosignatures = z.array(Jws).min(1).max(3);
/** What travels in a request: the signed token. Claims are read only after verification. */
/**
 * Format names don't name an algorithm; the signature does. The names from before 0.54, ending in -es256, stay valid,
 * since signed mandates are stable, and mean what they always meant: ES256 only. New mandates use the short names.
 */
export const JwsMandate = z.object({ schemaVersion: SchemaVersionTag, format: z.enum(["jws", "jws-es256"]), token: z.string() });

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type Cosignatures = z.infer<typeof Cosignatures>;
export type JwsMandate = z.infer<typeof JwsMandate>;
