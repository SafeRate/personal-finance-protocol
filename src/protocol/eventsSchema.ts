/**
 * The schemas from events.ts (0.102.0), with nothing from node:, so personal-finance-protocol/schemas loads them in a
 * Worker or browser. events.ts re-exports them.
 */
import { z } from "zod";
import { IsoDateTime, RecordId, SchemaVersion } from "../core/primitives";
export const EVENT_TYPES = [
  "quote_request.created", "quote_request.withdrawn", "quote_request.expired", "quote_request.closed", "quote_request.extended", "quote_request.assigned",
  "application.delivered", "application.withdrawn",
  "response.acknowledged", "response.quoted", "response.needs_info", "response.declined", "response.overdue",
  "contact.released", "lock.requested",
  "documents.signed", "signature.declined", "documents.shared", "document.updated", "documents.unshared", "prequalification.requested", "letter.requested",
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
export type EventInput = z.input<typeof Event>;
