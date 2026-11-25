/** The records a registry exchanges: a signed published record, a registry entry, and a publisher's record key. */
import { z } from "zod";
import { IsoDateTime, RecordId } from "../core/primitives";

/** Record types a provider can publish to a registry. */
export const PUBLISHABLE = ["financing-product", "deposit-product", "insurance-product", "provider-profile", "institution", "license", "guideline", "limit-table", "question-set"] as const;

export const PublishedRecord = z.object({
  kind: z.enum(PUBLISHABLE),
  record: z.record(z.string(), z.unknown()),   // checked against the kind's schema when published
  publisherId: RecordId,                       // the publishing institution; its namespace must own the record
  publishedAt: IsoDateTime,
  signature: z.object({ format: z.literal("jws-es256"), token: z.string() }),
});
export type PublishedRecordT = z.infer<typeof PublishedRecord>;

/** A record as a registry holds it: the signed record, its revision number, and when it arrived. */
export const RegistryEntry = z.object({ revision: z.number().int().min(1), receivedAt: IsoDateTime, published: PublishedRecord });
export type RegistryEntryT = z.infer<typeof RegistryEntry>;

/** A public key a publisher signs records with, listed in its manifest as a JWK. */
export const RecordKey = z.object({ kid: z.string().min(1), jwk: z.object({ kty: z.literal("EC"), crv: z.literal("P-256"), x: z.string(), y: z.string() }) });
