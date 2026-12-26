/**
 * The schemas from protocol.ts (0.102.0), with nothing from node:, so personal-finance-protocol/schemas loads them in a
 * Worker or browser. protocol.ts re-exports them.
 */
import { z } from "zod";
import { IsoDateTime } from "../core/primitives";
import { Message } from "../core/messages";
import { PROTOCOL_NAME } from "./manifestSchema";
// ---------------------------------------------------------------- headers

/** Every request carries these. Idempotency-Key is required on every operation that changes state. */
export const HEADERS = {
  "agent-id": "Identifies the calling agent (for personal agents, its Poppy agent id).",
  "signature-input": "RFC 9421 HTTP Message Signatures: covered components and key id.",
  "signature": "RFC 9421 signature over the covered components.",
  "idempotency-key": "Unique per state-changing request; replays return the original result.",
  "request-id": "Caller's trace id, echoed in the response.",
  "protocol-version": "Capability version the caller expects (YYYY-MM-DD).",
} as const;

export const ProtocolError = z.object({
  error: z.object({
    code: z.enum([
      "protocol.missing_header", "protocol.invalid_signature", "protocol.unsupported_version", "protocol.unknown_operation",
      "protocol.invalid_request", "protocol.not_found", "protocol.idempotency_conflict", "protocol.unauthorized", "protocol.forbidden",
      "protocol.internal",   // the server's own fault (from 0.51.0)
      // from 0.62.0: a known operation this server doesn't serve (501), and too many requests (429, with Retry-After)
      "protocol.not_implemented", "protocol.rate_limited",
    ]),
    detail: z.string(),
  }),
  requestId: z.string().optional(),
});
export type ProtocolError = z.infer<typeof ProtocolError>;

// ---------------------------------------------------------------- envelopes

/** Business outcomes: HTTP 200 with status and messages. Only protocol problems use HTTP error codes. */
export const Envelope = <T extends z.ZodType>(data: T) => z.object({
  protocol: z.object({ name: z.literal(PROTOCOL_NAME), capability: z.string(), version: z.string() }),
  requestId: z.string(),
  status: z.enum(["ok", "needs_human", "rejected"]),
  data: data.optional(),
  messages: z.array(Message).default([]),
  /** A step only the person can do: e-sign, identity verification, entering an SSN, acknowledging disclosures. */
  requiresHuman: z.object({
    reason: z.enum(["identity_verification", "e_signature", "ssn_entry", "disclosure_acknowledgment", "provider_portal"]),
    continueUrl: z.url(),
    expiresAt: IsoDateTime,
  }).optional(),
});

export type ProtocolErrorInput = z.input<typeof ProtocolError>;
