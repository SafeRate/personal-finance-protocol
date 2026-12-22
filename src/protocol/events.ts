/**
 * Events delivered to providers (and back to publishers), signed per the Standard Webhooks conventions:
 * headers webhook-id, webhook-timestamp, webhook-signature ("v1,<base64 HMAC-SHA256 of id.timestamp.body>").
 * Delivery is at least once: receivers deduplicate by webhook-id. A 2xx is an acknowledgment, not an answer;
 * answers come back as QuoteResponses through the protocol's operations.
 */
import { z } from "zod";
import { createHmac, timingSafeEqual } from "node:crypto";
import { IsoDateTime, RecordId, SchemaVersion } from "../core/primitives";

export const EVENT_TYPES = [
  "quote_request.created", "quote_request.withdrawn", "quote_request.expired", "quote_request.closed", "quote_request.extended", "quote_request.assigned",
  "application.delivered", "application.withdrawn",
  "response.acknowledged", "response.quoted", "response.needs_info", "response.declined", "response.overdue",
  "contact.released", "lock.requested",
  "documents.signed", "signature.declined", "documents.shared", "document.updated", "prequalification.requested", "letter.requested",
  "competing_offer.requested", "competing_offer.expired",
  // outcomes, flowing back to the originating publisher with the referral id
  "application.decided", "account.opened", "account.funded", "bonus.earned", "loan.funded", "loan.withdrawn",
  // privacy
  "consent.revoked", "data.deletion_confirmed",
] as const;

export const Event = z.object({
  id: z.string().min(8),                                // also the webhook-id; receivers deduplicate on it
  schemaVersion: SchemaVersion,
  type: z.enum(EVENT_TYPES),
  occurredAt: IsoDateTime,
  subject: z.object({ requestId: RecordId.optional(), applicationId: RecordId.optional(), responseId: RecordId.optional(), providerId: RecordId.optional() }),
  data: z.record(z.string(), z.unknown()).default({}),  // minimal: an anonymous scenario for requests; contact details only in a contact.released webhook to its provider
});
export type Event = z.infer<typeof Event>;

const b64 = (b: Buffer) => b.toString("base64");
/** Signs a webhook body. `secret` is the endpoint's shared secret (raw bytes, or "whsec_<base64>"). */
export function signWebhook(secret: string, id: string, timestampSeconds: number, body: string): Record<string, string> {
  const key = secret.startsWith("whsec_") ? Buffer.from(secret.slice(6), "base64") : Buffer.from(secret);
  const sig = createHmac("sha256", key).update(`${id}.${timestampSeconds}.${body}`).digest();
  return { "webhook-id": id, "webhook-timestamp": String(timestampSeconds), "webhook-signature": `v1,${b64(sig)}` };
}

/** Verifies a webhook: signature, and a timestamp within `toleranceSeconds` of now (replay protection). */
export function verifyWebhook(secret: string, headers: Record<string, string>, body: string, nowSeconds: number, toleranceSeconds = 300): boolean {
  const ts = Number(headers["webhook-timestamp"]);
  if (!headers["webhook-id"] || !Number.isFinite(ts) || Math.abs(nowSeconds - ts) > toleranceSeconds) return false;
  const expected = Buffer.from(signWebhook(secret, headers["webhook-id"], ts, body)["webhook-signature"]);
  return (headers["webhook-signature"] ?? "").split(" ").some((s) => { const got = Buffer.from(s); return got.length === expected.length && timingSafeEqual(got, expected); });
}
