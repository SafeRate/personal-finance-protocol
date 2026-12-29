/**
 * Events delivered to providers (and back to publishers), signed per the Standard Webhooks conventions:
 * headers webhook-id, webhook-timestamp, webhook-signature ("v1,<base64 HMAC-SHA256 of id.timestamp.body>").
 * Delivery is at least once: receivers deduplicate by webhook-id. A 2xx is an acknowledgment, not an answer;
 * answers come back as QuoteResponses through the protocol's operations.
 */
import { z } from "zod";
import { IsoDateTime, RecordId, SchemaVersion } from "../core/primitives";
export * from "./eventsSchema";

export { signWebhook, verifyWebhook } from "./webhookSig";   // 0.118.0: moved there, with no zod

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
