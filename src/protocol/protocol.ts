/**
 * Personal Finance Protocol: the operations, discovery manifest, envelopes, and headers that carry the
 * schema between personal agents and financial providers. Follows the conventions of the agentic commerce
 * protocols: well-known discovery of independently versioned capabilities, transport-agnostic operations
 * (REST and MCP), mandatory agent, signature, idempotency, and request-id headers, business outcomes as
 * 200 + messages[], and signed mandates for anything that commits the person.
 */
import { ManagedHost, PUBLISHABLE, PublishedRecord, RecordKey, RegistryEntry } from "./registryRecords";
import { z } from "zod";
import { Cents, IsoDateTime, RecordId, SCHEMA_VERSION } from "../core/primitives";
import { Message } from "../core/messages";
import { Scenario, Application } from "../core/shopper";
import { Quote } from "../core/quote";
import { SignedMandate } from "./mandates";
import { QuoteRequest, QuoteResponse } from "./requests";
import { ProviderProfile } from "./providers";
import { InfoRequest, Fulfilment, ThreadMessage } from "../core/infoRequests";

export const PROTOCOL_NAME = "personal-finance";
export const CAPABILITY_VERSION = "2026-11-18";   // capabilities are versioned by date, independently of the schema

export const CAPABILITIES = {
  "org.personalfinanceprotocol.products": "Search and screen products for a scenario, with explanations.",
  "org.personalfinanceprotocol.estimates": "Publisher estimates for a scenario and product. Never commitments.",
  "org.personalfinanceprotocol.applications": "Create, consent, submit, and track applications to one provider.",
  "org.personalfinanceprotocol.quotes": "Retrieve provider quotes for an application.",
  "org.personalfinanceprotocol.locks": "Accept a quote's rate lock under a signed mandate.",
  "org.personalfinanceprotocol.watches": "Alerts when products, quotes, or rates change.",
  "org.personalfinanceprotocol.requests": "Send anonymous quote requests to providers and collect their responses.",
  "org.personalfinanceprotocol.responses": "For providers: acknowledge, quote, ask for information, or decline a quote request.",
  "org.personalfinanceprotocol.providers": "Publish a provider's public profile: what it accepts, delivery, response channels, commitments.",
  "org.personalfinanceprotocol.registry": "Publish signed records (products, profiles, licenses) to a registry, and read them with their full history.",
} as const;
export type Capability = keyof typeof CAPABILITIES;

// ---------------------------------------------------------------- discovery

/** Served at /.well-known/personal-finance.json. Agents read it before calling anything. */
export const Manifest = z.object({
  protocol: z.literal(PROTOCOL_NAME),
  schemaVersion: z.string(),
  publisher: z.object({ name: z.string(), url: z.url(), institutionId: RecordId.optional() }),
  capabilities: z.array(z.object({
    name: z.enum(Object.keys(CAPABILITIES) as [Capability, ...Capability[]]),
    version: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    spec: z.url(),
  })).min(1),
  bindings: z.array(z.object({ transport: z.enum(["rest", "mcp", "a2a"]), endpoint: z.url() })).min(1),
  auth: z.object({
    poppy: z.url().optional(),                  // /.well-known/poppy.json: how a personal agent signs a person in
    /** An OAuth 2.1 authorization server that issues this publisher's access tokens; its metadata is at /.well-known/oauth-authorization-server. Any compliant issuer. */
    issuer: z.url().optional(),
    scopes: z.array(z.string()),
  }),
  mandates: z.object({ formats: z.array(z.literal("jws-es256")), keyDiscovery: z.string() }),
  requestSigning: z.object({ standard: z.literal("rfc9421"), algorithms: z.array(z.string()) }),
  policies: z.object({ listingPolicy: z.url().optional(), ratingMethodology: z.url().optional(), disclosures: z.url().optional() }).default({}),
  /** Keys this publisher signs records with. Serving them from its own domain is what proves the domain to a registry. */
  recordKeys: z.array(RecordKey).optional(),
  /** A managed host that serves this manifest and may sign the listed kinds of record for the publisher, with its own keys. */
  host: ManagedHost.optional(),
  /** A provider: where its signed provider profile (a published record) is hosted, on its own domain. */
  profile: z.url().optional(),
  /** A router or publisher: keys it signs webhook deliveries with (RFC 9421), so providers can verify them without a shared secret. */
  deliveryKeys: z.array(RecordKey).optional(),
  /** Registries this publisher publishes to. Its own manifest and records take precedence over their copies. */
  registries: z.array(z.url()).optional(),
  /** For a registry: what it hosts and the terms every record is under. */
  registry: z.object({
    hosts: z.array(z.enum(PUBLISHABLE)).min(1),
    listing: z.literal("every_valid_signed_record"),   // nothing is filtered at intake
    history: z.literal("append_only"),
    license: z.string().min(1),                         // SPDX id of the licence records are published under, e.g. CC-BY-4.0
    snapshots: z.url().optional(),                      // where a full copy can be downloaded, for mirrors
  }).optional(),
}).superRefine((m, ctx) => {
  const own = new Set(m.recordKeys?.map((k) => k.kid));
  if (m.host?.keys.some((k) => own.has(k.kid))) ctx.addIssue({ code: "custom", path: ["host", "keys"], message: "a host key can't share a kid with the publisher's own record keys" });
});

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
    ]),
    detail: z.string(),
  }),
  requestId: z.string().optional(),
});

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

// ---------------------------------------------------------------- operations

const Screening = z.object({
  productId: RecordId, institutionId: RecordId, decision: z.enum(["eligible", "ineligible", "needs_info"]),
  messages: z.array(Message), fieldsUsed: z.array(z.object({ field: z.string(), value: z.unknown(), from: z.string(), estimate: z.boolean().optional() })),
  /** Deposit products: what the account pays for the scenario's amount, and the minimums. */
  deposit: z.object({
    apy: z.number(), promo: z.object({ apy: z.number(), months: z.number().int() }).optional(),
    minDepositCents: Cents, minBalanceForApyCents: Cents.optional(), termMonths: z.number().int().optional(),
    earningsMonths: z.number().int(), earningsCents: Cents, earlyWithdrawalPenaltyCents: Cents.optional(),
  }).optional(),
});

export const OPERATIONS = {
  search_products: { capability: "org.personalfinanceprotocol.products", rest: "POST /products/search", mutating: false,
    request: z.object({ scenario: Scenario, productIds: z.array(RecordId).optional() }), response: z.object({ results: z.array(Screening) }) },
  estimate: { capability: "org.personalfinanceprotocol.estimates", rest: "POST /estimates", mutating: false,
    request: z.object({ scenario: Scenario, productId: RecordId }), response: z.object({ screening: Screening, estimate: Quote.optional() }) },
  create_application: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications", mutating: true,
    request: z.object({ scenarioId: RecordId, productId: RecordId, providerId: RecordId, householdRef: RecordId }), response: z.object({ application: Application }) },
  submit_application: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications/{id}/submit", mutating: true, mandate: "data_sharing_consent",
    request: z.object({ applicationId: RecordId, consent: SignedMandate }), response: z.object({ application: Application }) },
  get_application: { capability: "org.personalfinanceprotocol.applications", rest: "GET /applications/{id}", mutating: false,
    request: z.object({ applicationId: RecordId }), response: z.object({ application: Application }) },
  list_quotes: { capability: "org.personalfinanceprotocol.quotes", rest: "GET /applications/{id}/quotes", mutating: false,
    request: z.object({ applicationId: RecordId }), response: z.object({ quotes: z.array(Quote) }) },
  request_lock: { capability: "org.personalfinanceprotocol.locks", rest: "POST /quotes/{id}/lock", mutating: true, mandate: "lock_acceptance | intent",
    request: z.object({ quoteId: RecordId, lockDays: z.number().int().positive(), acceptance: SignedMandate,
                        disclosureAcknowledgment: SignedMandate.optional() }),
    response: z.object({ quoteId: RecordId, lock: z.object({ status: z.string(), lockedAt: IsoDateTime.optional(), expiresAt: IsoDateTime.optional() }) }) },
  create_quote_request: { capability: "org.personalfinanceprotocol.requests", rest: "POST /quote-requests", mutating: true,
    request: z.object({ request: QuoteRequest }), response: z.object({ requestId: RecordId, matched: z.array(RecordId) }) },
  list_quote_responses: { capability: "org.personalfinanceprotocol.requests", rest: "GET /quote-requests/{id}/responses", mutating: false,
    request: z.object({ requestId: RecordId }), response: z.object({ responses: z.array(QuoteResponse) }) },
  assign_quote_request: { capability: "org.personalfinanceprotocol.responses", rest: "PUT /quote-requests/{id}/assignment", mutating: true,
    request: z.object({ requestId: RecordId, personId: z.string(), nmlsId: z.string().optional() }), response: z.object({ requestId: RecordId, personId: z.string(), assignedAt: IsoDateTime }) },
  update_quote_request: { capability: "org.personalfinanceprotocol.requests", rest: "PATCH /quote-requests/{id}", mutating: true,
    request: z.object({ requestId: RecordId, action: z.enum(["extend", "withdraw"]), respondBy: IsoDateTime.optional() })
      .refine((x) => x.action !== "extend" || !!x.respondBy, { message: "extending names the new deadline", path: ["respondBy"] }),
    response: z.object({ requestId: RecordId, status: z.enum(["open", "closed", "withdrawn", "expired"]), respondBy: IsoDateTime.optional() }) },
  list_deliveries: { capability: "org.personalfinanceprotocol.responses", rest: "GET /deliveries", mutating: false,
    request: z.object({ after: z.string().optional() }), response: z.object({ events: z.array(z.record(z.string(), z.unknown())), next: z.string().optional() }) },
  list_open_requests: { capability: "org.personalfinanceprotocol.responses", rest: "GET /quote-requests/open", mutating: false,
    request: z.object({}), response: z.object({ requests: z.array(z.object({ requestId: RecordId, scenario: Scenario, variants: z.array(Scenario),
      respondBy: IsoDateTime, eligibleScenarioIds: z.array(RecordId) })) }) },
  submit_quote_response: { capability: "org.personalfinanceprotocol.responses", rest: "POST /quote-requests/{id}/responses", mutating: true,
    request: z.object({ response: QuoteResponse }), response: z.object({ responseId: RecordId, visible: z.boolean() }) },
  confirm_quote_response: { capability: "org.personalfinanceprotocol.responses", rest: "POST /quote-requests/{id}/responses/{responseId}/confirm", mutating: true,
    request: z.object({ requestId: RecordId, responseId: RecordId }), response: z.object({ responseId: RecordId, visible: z.boolean() }) },
  release_contact: { capability: "org.personalfinanceprotocol.requests", rest: "POST /quote-requests/{id}/responses/{responseId}/release-contact", mutating: true, mandate: "data_sharing_consent",
    request: z.object({ requestId: RecordId, providerId: RecordId, consent: SignedMandate }), response: z.object({ released: z.boolean() }) },
  open_conditions: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications/{id}/conditions", mutating: true,
    request: z.object({ applicationId: RecordId, conditions: z.array(InfoRequest).min(1) }), response: z.object({ conditions: z.array(InfoRequest) }) },
  fulfil_request: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications/{id}/conditions/{key}/fulfil", mutating: true, mandate: "data_sharing_consent | attestation",
    request: z.object({ applicationId: RecordId, key: z.string(), fulfilment: Fulfilment, consent: SignedMandate.optional(), attestation: SignedMandate.optional() }),
    response: z.object({ condition: InfoRequest }) },
  review_request: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications/{id}/conditions/{key}/review", mutating: true,
    request: z.object({ applicationId: RecordId, key: z.string(), to: z.enum(["under_review", "cleared", "rejected", "waived"]), note: z.string().optional() }),
    response: z.object({ condition: InfoRequest }) },
  post_message: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications/{id}/conditions/{key}/messages", mutating: true,
    request: z.object({ applicationId: RecordId, key: z.string(), message: ThreadMessage }), response: z.object({ condition: InfoRequest }) },
  indicate_intent_to_proceed: { capability: "org.personalfinanceprotocol.applications", rest: "POST /quotes/{id}/intent-to-proceed", mutating: true, mandate: "intent_to_proceed",
    request: z.object({ quoteId: RecordId, mandate: SignedMandate }), response: z.object({ quoteId: RecordId, intentToProceedAt: IsoDateTime }) },
  revoke_consent: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications/{id}/consent/revoke", mutating: true, mandate: "revocation",
    request: z.object({ applicationId: RecordId, revocation: SignedMandate }), response: z.object({ revokedAt: IsoDateTime, deletionDueBy: IsoDateTime }) },
  confirm_deletion: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications/{id}/consent/deletion", mutating: true,
    request: z.object({ applicationId: RecordId, retained: z.array(z.object({ category: z.string(), basis: z.enum(["legal_retention", "legal_hold", "regulatory_reporting"]), until: z.string().optional() })).default([]) }),
    response: z.object({ confirmedAt: IsoDateTime }) },
  put_provider_profile: { capability: "org.personalfinanceprotocol.providers", rest: "PUT /providers/{id}/profile", mutating: true,
    request: z.object({ profile: ProviderProfile }), response: z.object({ institutionId: RecordId, version: z.number() }) },
  publish_record: { capability: "org.personalfinanceprotocol.registry", rest: "POST /records", mutating: true,
    request: z.object({ published: PublishedRecord }), response: z.object({ recordId: z.string(), revision: z.number().int(), receivedAt: IsoDateTime }) },
  get_record: { capability: "org.personalfinanceprotocol.registry", rest: "GET /records/{id}", mutating: false,
    request: z.object({ recordId: z.string(), revision: z.number().int().optional() }), response: z.object({ entry: RegistryEntry }) },
  list_records: { capability: "org.personalfinanceprotocol.registry", rest: "GET /records", mutating: false,
    request: z.object({ publisherId: RecordId.optional(), kind: z.enum(PUBLISHABLE).optional() }), response: z.object({ entries: z.array(RegistryEntry) }) },
  record_history: { capability: "org.personalfinanceprotocol.registry", rest: "GET /records/{id}/history", mutating: false,
    request: z.object({ recordId: z.string() }), response: z.object({ entries: z.array(RegistryEntry) }) },
} as const;
export type OperationName = keyof typeof OPERATIONS;

/** MCP tool definitions derived from the operations: same names, same request schemas. */
export function mcpTools() {
  return Object.entries(OPERATIONS).map(([name, op]) => ({
    name, description: `${CAPABILITIES[op.capability as Capability]}${op.mutating ? " Changes state: send an idempotency key." : ""}`,
    inputSchema: z.toJSONSchema(op.request, { io: "input", unrepresentable: "any" }),
  }));
}

export const PROTOCOL_INFO = { name: PROTOCOL_NAME, capabilityVersion: CAPABILITY_VERSION, schemaVersion: SCHEMA_VERSION };
