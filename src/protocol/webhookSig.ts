/**
 * Standard Webhooks signatures (0.118.0, moved from events.ts so a Worker can check webhooks without the event schemas):
 * HMAC-SHA256 over `id.timestamp.body`. No zod.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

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

