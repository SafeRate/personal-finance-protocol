/**
 * Personal Finance Protocol: the operations, discovery manifest, envelopes, and headers that carry the
 * schema between personal agents and financial providers. Follows the conventions of the agentic commerce
 * protocols: well-known discovery of independently versioned capabilities, transport-agnostic operations
 * (REST and MCP), mandatory agent, signature, idempotency, and request-id headers, business outcomes as
 * 200 + messages[], and signed mandates for anything that commits the person.
 */
import { ManagedHost, PUBLISHABLE, PublishedRecord, RecordKey, RegistryEntry } from "./registryRecords";
import { KeyChange } from "./keyPinning";
import { z } from "zod";
import { Cents, Hostname, IsoDate, IsoDateTime, RecordId, CreditModel, writtenFor, SINCE_0_67 } from "../core/primitives";
import { Message } from "../core/messages";
import { Scenario, Application } from "../core/shopper";
import { Quote } from "../core/quote";
import { SignedMandate } from "./mandates";
import { QuoteRequest, QuoteResponse } from "./requests";
import { ProviderProfile } from "./providers";
import { InfoRequest, Fulfillment, ThreadMessage } from "../core/infoRequests";
import { Document } from "../core/primitives";
import { Prequalification, PrequalLetter } from "./prequal";
import { SignatureRequest, SignatureEvidence } from "./signing";
import { ContactRelease, ShopperNotifications } from "./shopper";
import { PurchaseTransaction, MILESTONES } from "./transaction";
import { CreditReport, Verification, UnderwritingFindings, Appraisal, RateLock } from "./underwriting";
import { ClosingDisclosure, ChangedCircumstance, Closing, WireInstructions, Tolerance } from "./closing";
import { RateWatch, RateObservation } from "./watches";
import { OPERATION_ACCESS } from "./security";
import { PersonKeyBinding } from "./keyBindings";
import { CompetingOfferRequest, CompetingOfferResponse } from "./competing";
import { AuditEntry, ExamPackage, LENDER_ACTIONS } from "./audit";
import { DeidentifiedApplication } from "./deidentified";

export const PROTOCOL_NAME = "personal-finance";
export const CAPABILITY_VERSION = "2026-11-18";   // capabilities are versioned by date, independently of the schema

export const CAPABILITIES = {
  "org.personalfinanceprotocol.products": "Search and screen products for a scenario, with explanations.",
  "org.personalfinanceprotocol.estimates": "Publisher estimates for a scenario and product. Never commitments.",
  "org.personalfinanceprotocol.applications": "Create, consent, submit, and track applications to one provider.",
  "org.personalfinanceprotocol.quotes": "Retrieve provider quotes for an application.",
  "org.personalfinanceprotocol.locks": "Accept a quote's rate lock under a signed mandate.",
  "org.personalfinanceprotocol.watches": "Alerts when a rate, APY, payment, or premium crosses a shopper's threshold, or when they may newly qualify, for any product family.",
  "org.personalfinanceprotocol.requests": "Send anonymous quote requests to providers and collect their responses.",
  "org.personalfinanceprotocol.responses": "For providers: acknowledge, quote, ask for information, or decline a quote request.",
  "org.personalfinanceprotocol.providers": "Publish a provider's public profile: what it accepts, delivery, response channels, commitments.",
  "org.personalfinanceprotocol.registry": "Publish signed records (products, profiles, licenses) to a registry, and read them with their full history.",
  "org.personalfinanceprotocol.discovery": "Find providers by what they accept, and products a scenario qualifies for, across a registry.",
  "org.personalfinanceprotocol.notifications": "Keep a request's borrowers informed by email, text, or their own agent, and take quotes they forward.",
  "org.personalfinanceprotocol.prequalification": "Prequalify or preapprove borrowers under consent, and issue signed letters for an offer anyone can check.",
  "org.personalfinanceprotocol.signatures": "Ask borrowers to sign documents after E-SIGN consent, and take native signatures or a signing service's evidence.",
  "org.personalfinanceprotocol.documents": "Share a shopper's documents with providers by grant, fetched through the holder and logged.",
  "org.personalfinanceprotocol.transactions": "Record a purchase and its parties, and give participants scoped access.",
  "org.personalfinanceprotocol.closing": "Under review: Closing Disclosures, changed circumstances, the closing and funding, waiting periods and tolerances as indicative facts, and wire instructions anyone can check.",
  "org.personalfinanceprotocol.audit": "Under review: a lender's audit trail, a hash chain its compliance staff read under finance:audit, and signed exam packages it gives an examiner who asks.",
  "org.personalfinanceprotocol.underwriting": "Record credit reports, verifications, automated underwriting findings, the appraisal, application status, and rate-lock changes.",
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
  })).default([]),
  /**
   * Where the protocol is served, and whether sign-in is needed there: none (open operations only), optional (open
   * operations for anyone, and credentialed ones for a signed-in caller), or required.
   */
  bindings: z.array(z.object({ transport: z.enum(["rest", "mcp", "a2a"]), endpoint: z.url(), auth: z.enum(["none", "optional", "required"]).optional() })).default([]),
  /** Required once a listed capability has an operation that needs credentials (see the manifest rules below). */
  auth: z.object({
    poppy: z.url().optional(),                  // /.well-known/poppy.json: how a personal agent signs a person in
    /** An OAuth 2.1 authorization server that issues this publisher's access tokens; its metadata is at /.well-known/oauth-authorization-server. Any compliant issuer. */
    issuer: z.url().optional(),
    scopes: z.array(z.string()),
  }).optional(),
  /** Required once a listed capability has an operation that takes a mandate. */
  mandates: z.object({ formats: z.array(z.enum(["jws", "webauthn", "host-attested"])).min(1), keyDiscovery: z.string() }).optional(),
  /** Required once a listed capability has an operation that needs credentials and a REST binding is listed. */
  requestSigning: z.object({ standard: z.literal("rfc9421"), algorithms: z.array(z.string()) }).optional(),
  policies: z.object({ listingPolicy: z.url().optional(), ratingMethodology: z.url().optional(), disclosures: z.url().optional() }).default({}),
  /** Keys this publisher signs records with. Serving them from its own domain is what proves the domain to a registry. */
  recordKeys: z.array(RecordKey).optional(),
  /**
   * When this manifest adds or widens signing keys (record keys or a managed host): the publisher's statement, signed by
   * the keys a registry has pinned for it, that they authorize the new set. See keyPinning.ts and PROTOCOL section 11a.
   */
  keyChange: KeyChange.optional(),
  /**
   * Where a registry alerts this publisher when a change to its keys is held or adopted (0.71.0): an https webhook it
   * posts a notice to, signed with the registry's delivery key (RFC 9421). Pinned with the keys, so changing it is a key change.
   */
  keyAlerts: z.object({ webhook: z.url().refine((u) => u.startsWith("https://"), "the alert webhook is https") }).strict().optional(),
  /** A managed host that serves this manifest and may sign the listed kinds of record for the publisher, with its own keys. */
  host: ManagedHost.optional(),
  /**
   * 0.89.0: served at the publisher's domain itself, the subdomain its manifest is served from. A registry moves a
   * registration to a subdomain only when the domain's own manifest names it here: a subdomain can copy the domain's
   * public keys, so the keys alone don't show the domain chose it.
   */
  manifestHost: Hostname.optional(),
  /** A provider: where its signed provider profile (a published record) is hosted, on its own domain. 0.90.0: https. */
  profile: z.url().refine((u) => u.startsWith("https://"), "the profile URL is https").optional(),
  /**
   * A publisher: where it hosts its own signed records, as a JSON array of published records (schema: published-record),
   * or from 0.81.0 an index of pages (schema: hosted-record-index), on its own domain or a subdomain of it. A registry or agent can fetch them from there instead of waiting for them to
   * be pushed; each is checked against the keys in this manifest, as a pushed one is.
   */
  records: z.url().optional(),
  /** A router or publisher: keys it signs webhook deliveries with (RFC 9421), so providers can verify them without a shared secret. */
  deliveryKeys: z.array(RecordKey).optional(),
  /** Where this publisher's Universal Commerce Protocol profile is, when it also speaks UCP (it declares PFP there too). */
  ucp: z.url().optional(),
  /** Where this publisher's A2A Agent Card is (usually /.well-known/agent-card.json), when it also describes itself to A2A agents. */
  a2a: z.url().optional(),
  /** Registries this publisher publishes to. Its own manifest and records take precedence over their copies. */
  registries: z.array(z.url()).optional(),
  /** For a registry: what it hosts and the terms every record is under. */
  registry: z.object({
    hosts: z.array(z.enum(PUBLISHABLE)).min(1),
    listing: z.literal("every_valid_signed_record"),   // nothing is filtered at intake
    history: z.literal("append_only"),
    license: z.string().min(1),                         // SPDX id of the license records are published under, e.g. CC-BY-4.0
    snapshots: z.url().optional(),                      // where a full copy can be downloaded, for mirrors
  }).optional(),
}).superRefine((m, ctx) => {
  // A manifest lists at least one capability and where it's served. From 0.67.0 a manifest may instead only publish
  // keys, for a publisher that serves no operations, such as a signing service whose evidence routers verify.
  if (!m.capabilities.length && writtenFor(m.schemaVersion, SINCE_0_67)) {
    if (m.bindings.length) ctx.addIssue({ code: "custom", path: ["bindings"], message: "a manifest with no capabilities serves no operations: list no bindings" });
    if (!m.recordKeys?.length) ctx.addIssue({ code: "custom", path: ["recordKeys"], message: "a manifest with no capabilities publishes keys: list recordKeys" });
  } else {
    if (!m.capabilities.length) ctx.addIssue({ code: "custom", path: ["capabilities"], message: "list at least one capability" + (writtenFor(m.schemaVersion, SINCE_0_67) ? "" : " (a manifest that only publishes keys is valid from 0.67.0)") });
    if (!m.bindings.length) ctx.addIssue({ code: "custom", path: ["bindings"], message: "say where the listed capabilities are served (bindings)" });
  }
  // what the listed capabilities need: credentials for any non-open operation, mandates for any that take one,
  // request signing for credentialed operations over REST (MCP clients use the OAuth bearer instead)
  const ops = Object.entries(OPERATIONS).filter(([, o]) => m.capabilities.some((c) => c.name === o.capability));
  const credentialed = ops.some(([name]) => !OPERATION_ACCESS[name as OperationName].open);
  if (credentialed && !m.auth) ctx.addIssue({ code: "custom", path: ["auth"], message: "a listed capability has operations that need credentials: say how to get them (auth)" });
  if (m.bindings.some((b) => b.auth === "optional" || b.auth === "required") && !m.auth) ctx.addIssue({ code: "custom", path: ["auth"], message: "a binding takes sign-in: say how to get credentials (auth)" });
  if (ops.some(([, o]) => "mandate" in o) && !m.mandates) ctx.addIssue({ code: "custom", path: ["mandates"], message: "a listed capability takes mandates: say which formats and how person keys are found" });
  if (credentialed && m.bindings.some((b) => b.transport === "rest") && !m.requestSigning) ctx.addIssue({ code: "custom", path: ["requestSigning"], message: "credentialed operations over REST need request signing" });
  // a key id names one key within each list: a lookup by kid must not depend on which duplicate it finds (0.70.0)
  for (const [path, keys] of [["recordKeys", m.recordKeys], ["host", m.host?.keys], ["deliveryKeys", m.deliveryKeys]] as const) {
    const kids = (keys ?? []).map((k) => k.kid);
    if (new Set(kids).size !== kids.length) ctx.addIssue({ code: "custom", path: path === "host" ? ["host", "keys"] : [path], message: "each key has its own kid" });
  }
  const own = new Set(m.recordKeys?.map((k) => k.kid));
  if (m.host?.keys.some((k) => own.has(k.kid))) ctx.addIssue({ code: "custom", path: ["host", "keys"], message: "a host key can't share a kid with the publisher's own record keys" });
});
export type Manifest = z.infer<typeof Manifest>;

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

// ---------------------------------------------------------------- operations

const Screening = z.object({
  productId: RecordId, institutionId: RecordId, decision: z.enum(["eligible", "ineligible", "needs_info"]),
  messages: z.array(Message), fieldsUsed: z.array(z.object({ field: z.string(), value: z.unknown(), from: z.string(), estimate: z.boolean().optional() })),
  /** Deposit products: what the account pays for the scenario's amount, and the minimums. */
  deposit: z.object({
    apy: z.number(), promo: z.object({ apy: z.number(), months: z.number().int() }).optional(),
    minDepositCents: Cents, minBalanceForApyCents: Cents.optional(), termMonths: z.number().int().optional(),
    earningsMonths: z.number().int(), earningsCents: Cents.optional(), earlyWithdrawalPenaltyCents: Cents.optional(),
  }).optional(),
});

/**
 * The kinds of product discover_products screens: those with a screening engine. Investment products have none, so
 * they aren't searched.
 */
export const DISCOVERABLE_PRODUCTS = ["financing-product", "deposit-product", "insurance-product", "down-payment-assistance"] as const;   // down-payment-assistance: 0.83.0
/** The kinds searched when a request names none: the scenario's family's (insurance and annuities are insurance products). */
export const defaultDiscoveryKinds = (family: string): (typeof DISCOVERABLE_PRODUCTS)[number][] =>
  family === "deposit" ? ["deposit-product"] : family === "insurance" || family === "annuity" ? ["insurance-product"] : ["financing-product"];

/**
 * Operations renamed in a later release, by their old name: the name they have now, their old REST route, and request
 * members renamed with them. A provider answers the old name and route as the new operation, so callers written
 * before the rename keep working.
 */
export const DEPRECATED_OPERATIONS: Record<string, { now: OperationName; rest: string; renamed: Record<string, string> }> = {
  /** Renamed in 0.65.0, for US spelling. */
  fulfil_request: { now: "fulfill_request", rest: "POST /applications/{applicationId}/conditions/{key}/fulfil", renamed: { fulfilment: "fulfillment" } },
};

export const OPERATIONS = {
  search_products: { capability: "org.personalfinanceprotocol.products", rest: "POST /products/search", mutating: false,
    request: z.object({ scenario: Scenario, productIds: z.array(RecordId).optional() }), response: z.object({ results: z.array(Screening) }) },
  estimate: { capability: "org.personalfinanceprotocol.estimates", rest: "POST /estimates", mutating: false,
    request: z.object({ scenario: Scenario, productId: RecordId }), response: z.object({ screening: Screening, estimate: Quote.optional() }) },
  create_application: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications", mutating: true,
    request: z.object({ scenarioId: RecordId, productId: RecordId, providerId: RecordId, householdRef: RecordId }), response: z.object({ application: Application }) },
  submit_application: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications/{applicationId}/submit", mutating: true, mandate: "data_sharing_consent",
    /** propertyFacts (0.78.0): signed records from data services, checked against each service's keys when received. */
    request: z.object({ applicationId: RecordId, consent: SignedMandate, propertyFacts: z.array(z.record(z.string(), z.unknown())).max(20).optional() }), response: z.object({ application: Application }) },
  get_application: { capability: "org.personalfinanceprotocol.applications", rest: "GET /applications/{applicationId}", mutating: false,
    request: z.object({ applicationId: RecordId }), response: z.object({ application: Application }) },
  list_quotes: { capability: "org.personalfinanceprotocol.quotes", rest: "GET /applications/{applicationId}/quotes", mutating: false,
    request: z.object({ applicationId: RecordId }), response: z.object({ quotes: z.array(Quote) }) },
  request_lock: { capability: "org.personalfinanceprotocol.locks", rest: "POST /quotes/{quoteId}/lock", mutating: true, mandate: "lock_acceptance | intent",
    request: z.object({ quoteId: RecordId, lockDays: z.number().int().positive(), acceptance: SignedMandate,
                        disclosureAcknowledgment: SignedMandate.optional() }),
    response: z.object({ quoteId: RecordId, lock: z.object({ status: z.string(), lockedAt: IsoDateTime.optional(), expiresAt: IsoDateTime.optional() }) }) },
  create_quote_request: { capability: "org.personalfinanceprotocol.requests", rest: "POST /quote-requests", mutating: true,
    request: z.object({ request: QuoteRequest }), response: z.object({ requestId: RecordId, matched: z.array(RecordId) }) },
  list_quote_responses: { capability: "org.personalfinanceprotocol.requests", rest: "GET /quote-requests/{requestId}/responses", mutating: false,
    request: z.object({ requestId: RecordId }), response: z.object({ responses: z.array(QuoteResponse) }) },
  assign_quote_request: { capability: "org.personalfinanceprotocol.responses", rest: "PUT /quote-requests/{requestId}/assignment", mutating: true,
    request: z.object({ requestId: RecordId, personId: z.string(), nmlsId: z.string().optional() }), response: z.object({ requestId: RecordId, personId: z.string(), assignedAt: IsoDateTime }) },
  update_quote_request: { capability: "org.personalfinanceprotocol.requests", rest: "PATCH /quote-requests/{requestId}", mutating: true,
    request: z.object({ requestId: RecordId, action: z.enum(["extend", "withdraw"]), respondBy: IsoDateTime.optional() })
      .refine((x) => x.action !== "extend" || !!x.respondBy, { message: "extending names the new deadline", path: ["respondBy"] }),
    response: z.object({ requestId: RecordId, status: z.enum(["open", "closed", "withdrawn", "expired"]), respondBy: IsoDateTime.optional() }) },
  list_deliveries: { capability: "org.personalfinanceprotocol.responses", rest: "GET /deliveries", mutating: false,
    request: z.object({ after: z.string().optional() }), response: z.object({ events: z.array(z.record(z.string(), z.unknown())), next: z.string().optional() }) },
  list_open_requests: { capability: "org.personalfinanceprotocol.responses", rest: "GET /quote-requests/open", mutating: false,
    request: z.object({}), response: z.object({ requests: z.array(z.object({ requestId: RecordId, scenario: Scenario, variants: z.array(Scenario),
      application: DeidentifiedApplication.optional(),   // a de-identified application, when the request carries one
      respondBy: IsoDateTime, eligibleScenarioIds: z.array(RecordId) })) }) },
  submit_quote_response: { capability: "org.personalfinanceprotocol.responses", rest: "POST /quote-requests/{response.requestId}/responses", mutating: true,
    request: z.object({ response: QuoteResponse }), response: z.object({ responseId: RecordId, visible: z.boolean() }) },
  confirm_quote_response: { capability: "org.personalfinanceprotocol.responses", rest: "POST /quote-requests/{requestId}/responses/{responseId}/confirm", mutating: true,
    request: z.object({ requestId: RecordId, responseId: RecordId }), response: z.object({ responseId: RecordId, visible: z.boolean() }) },
  release_contact: { capability: "org.personalfinanceprotocol.requests", rest: "POST /quote-requests/{requestId}/contact", mutating: true, mandate: "data_sharing_consent",
    /** The consent of each person whose details are released (each releases only their own), their household, and the details. */
    request: z.object({ requestId: RecordId, providerId: RecordId, householdRef: RecordId, consents: z.array(SignedMandate).min(1), contact: ContactRelease }), response: z.object({ released: z.boolean() }) },
  get_released_contact: { capability: "org.personalfinanceprotocol.requests", rest: "GET /quote-requests/{requestId}/contact", mutating: false,
    /** For the provider the shopper chose: the contact details released to it, while the consent behind them stands. */
    request: z.object({ requestId: RecordId }), response: z.object({ contact: ContactRelease }) },
  open_conditions: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications/{applicationId}/conditions", mutating: true,
    request: z.object({ applicationId: RecordId, conditions: z.array(InfoRequest).min(1) }), response: z.object({ conditions: z.array(InfoRequest) }) },
  fulfill_request: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications/{applicationId}/conditions/{key}/fulfill", mutating: true, mandate: "data_sharing_consent | attestation",
    request: z.object({ applicationId: RecordId, key: z.string(), fulfillment: Fulfillment, consent: SignedMandate.optional(), attestation: SignedMandate.optional() }),
    response: z.object({ condition: InfoRequest }) },
  review_request: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications/{applicationId}/conditions/{key}/review", mutating: true,
    request: z.object({ applicationId: RecordId, key: z.string(), to: z.enum(["under_review", "cleared", "rejected", "waived"]), note: z.string().optional() }),
    response: z.object({ condition: InfoRequest }) },
  post_message: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications/{applicationId}/conditions/{key}/messages", mutating: true,
    request: z.object({ applicationId: RecordId, key: z.string(), message: ThreadMessage }), response: z.object({ condition: InfoRequest }) },
  indicate_intent_to_proceed: { capability: "org.personalfinanceprotocol.applications", rest: "POST /quotes/{quoteId}/intent-to-proceed", mutating: true, mandate: "intent_to_proceed",
    request: z.object({ quoteId: RecordId, mandate: SignedMandate }), response: z.object({ quoteId: RecordId, intentToProceedAt: IsoDateTime }) },
  revoke_consent: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications/{applicationId}/consent/revoke", mutating: true, mandate: "revocation",
    request: z.object({ applicationId: RecordId, revocation: SignedMandate }), response: z.object({ revokedAt: IsoDateTime, deletionDueBy: IsoDateTime }) },
  confirm_deletion: { capability: "org.personalfinanceprotocol.applications", rest: "POST /applications/{applicationId}/consent/deletion", mutating: true,
    request: z.object({ applicationId: RecordId, retained: z.array(z.object({ category: z.string(), basis: z.enum(["legal_retention", "legal_hold", "regulatory_reporting"]), until: z.union([IsoDate, IsoDateTime]).optional() })).default([]) }),
    response: z.object({ confirmedAt: IsoDateTime }) },
  put_provider_profile: { capability: "org.personalfinanceprotocol.providers", rest: "PUT /providers/{profile.institutionId}/profile", mutating: true,
    request: z.object({ profile: ProviderProfile }), response: z.object({ institutionId: RecordId, version: z.number() }) },
  // discovery
  find_providers: { capability: "org.personalfinanceprotocol.discovery", rest: "GET /registry/providers", mutating: false,
    request: z.object({ requestType: z.enum(["quote_request", "application", "prequalification", "preapproval", "competing_offer"]), vertical: z.string(), state: z.string().length(2),
      amountCents: Cents.optional(), creditScore: z.number().int().optional(), creditModel: CreditModel.optional(), purpose: z.string().optional(), feature: z.enum(["letters", "native_signatures", "shared_documents", "participants"]).optional() }),
    response: z.object({ providers: z.array(z.object({ institutionId: RecordId, accepts: z.array(z.unknown()), responseChannels: z.array(z.string()), commitments: z.unknown(), features: z.unknown() })) }) },
  discover_products: { capability: "org.personalfinanceprotocol.discovery", rest: "POST /registry/products/search", mutating: false,
    request: z.object({ scenario: Scenario, kinds: z.array(z.enum(DISCOVERABLE_PRODUCTS)).optional(), limit: z.number().int().min(1).max(100).default(25) }),
    response: z.object({ results: z.array(z.object({ productId: RecordId, institutionId: RecordId, decision: z.string(), messages: z.array(Message),
      /** 0.83.0: on a mortgage, the down payment assistance programs it pairs with, by record id. */
      downPaymentAssistance: z.array(RecordId).optional(),
      /** 0.83.0: on a down payment assistance program, what it would give, and the financing products that name it, by record id. */
      assistance: z.object({ form: z.string(), uses: z.array(z.string()), amountCents: z.number().int().optional(), homebuyerEducationRequired: z.boolean() }).passthrough().optional(),
      participatingProducts: z.array(RecordId).optional() })) }) },
  // notifications and forwarded quotes
  set_notifications: { capability: "org.personalfinanceprotocol.notifications", rest: "PUT /quote-requests/{notifications.requestId}/notifications", mutating: true,
    request: z.object({ notifications: ShopperNotifications }), response: z.object({ requestId: RecordId }) },
  confirm_forwarded_quote: { capability: "org.personalfinanceprotocol.notifications", rest: "POST /quote-requests/{requestId}/forwarded/{forwardedId}/confirm", mutating: true,
    request: z.object({ requestId: RecordId, forwardedId: RecordId, personId: RecordId, corrected: z.record(z.string(), z.number()).optional() }), response: z.object({ forwardedId: RecordId, confirmedAt: IsoDateTime }) },
  // prequalification
  request_prequalification: { capability: "org.personalfinanceprotocol.prequalification", rest: "POST /prequalifications", mutating: true, mandate: "data_sharing_consent, credit_authorization",
    request: z.object({ prequalificationId: RecordId, providerId: RecordId, householdRef: z.string(), people: z.array(RecordId).min(1), level: z.enum(["prequalified", "preapproved"]),
      requestId: RecordId.optional(), consents: z.array(SignedMandate).min(1) }), response: z.object({ prequalificationId: RecordId, status: z.literal("requested") }) },
  issue_prequalification: { capability: "org.personalfinanceprotocol.prequalification", rest: "PUT /prequalifications/{prequalification.id}", mutating: true,
    request: z.object({ prequalification: Prequalification }), response: z.object({ prequalificationId: RecordId }) },
  request_letter: { capability: "org.personalfinanceprotocol.prequalification", rest: "POST /prequalifications/{prequalificationId}/letters", mutating: true,
    request: z.object({ letterId: RecordId, prequalificationId: RecordId, purchasePriceCents: Cents.positive(), loanAmountCents: Cents.positive(), property: z.unknown() }), response: z.object({ letterId: RecordId }) },
  issue_letter: { capability: "org.personalfinanceprotocol.prequalification", rest: "PUT /letters/{letter.id}", mutating: true,
    request: z.object({ letter: PrequalLetter }), response: z.object({ letterId: RecordId }) },
  request_competing_offer: { capability: "org.personalfinanceprotocol.requests", rest: "POST /applications/{request.applicationId}/competing-offers", mutating: true, mandate: "data_sharing_consent",
    request: z.object({ request: CompetingOfferRequest, consents: z.array(SignedMandate).min(1), application: Application.optional() }), response: z.object({ competingOfferId: RecordId, status: z.literal("open") }) },
  respond_competing_offer: { capability: "org.personalfinanceprotocol.responses", rest: "POST /competing-offers/{response.requestId}/response", mutating: true,
    request: z.object({ response: CompetingOfferResponse }), response: z.object({ competingOfferId: RecordId, status: z.literal("answered") }) },
  get_competing_offer: { capability: "org.personalfinanceprotocol.requests", rest: "GET /competing-offers/{competingOfferId}", mutating: false,
    request: z.object({ competingOfferId: RecordId }), response: z.object({ status: z.enum(["open", "answered", "expired"]), provenance: z.enum(["matches_issuer", "shopper_document", "figures_only"]), comparison: z.unknown().optional() }) },
  verify_letter: { capability: "org.personalfinanceprotocol.prequalification", rest: "POST /letters/verify", mutating: false,
    request: z.object({ letter: PrequalLetter }), response: z.object({ valid: z.boolean(), issues: z.array(z.string()) }) },
  // signatures
  request_signatures: { capability: "org.personalfinanceprotocol.signatures", rest: "POST /signature-requests", mutating: true,
    request: z.object({ request: SignatureRequest }), response: z.object({ signatureRequestId: RecordId }) },
  give_esign_consent: { capability: "org.personalfinanceprotocol.signatures", rest: "POST /esign-consents", mutating: true, mandate: "esign_consent",
    request: z.object({ householdRef: z.string(), consent: SignedMandate }), response: z.object({ consentId: z.string() }) },
  sign_document: { capability: "org.personalfinanceprotocol.signatures", rest: "POST /signature-requests/{signatureRequestId}/signatures", mutating: true, mandate: "document_signature",
    // signatureRequestId, the request in the path, must be the one the signature names (from 0.51.0; optional)
    request: z.object({ householdRef: z.string(), signatureRequestId: RecordId.optional(), signature: SignedMandate }), response: z.object({ signatureRequestId: RecordId, status: z.string() }) },
  decline_signature: { capability: "org.personalfinanceprotocol.signatures", rest: "POST /signature-requests/{signatureRequestId}/decline", mutating: true,
    // ending the person's E-SIGN consent with the decline takes their signed revocation of it (section 13b), from 0.51.0
    request: z.object({ signatureRequestId: RecordId, personId: RecordId, reason: z.string().min(1), esignWithdrawnAt: IsoDateTime.optional(), withdrawal: SignedMandate.optional() })
      .refine((r) => !r.esignWithdrawnAt || !!r.withdrawal, { message: "withdrawing E-SIGN consent takes the person's signed revocation of it (withdrawal)", path: ["withdrawal"] }),
    response: z.object({ status: z.string() }) },
  void_signature_request: { capability: "org.personalfinanceprotocol.signatures", rest: "POST /signature-requests/{signatureRequestId}/void", mutating: true,
    request: z.object({ signatureRequestId: RecordId, reason: z.string().min(1) }), response: z.object({ status: z.literal("voided") }) },
  submit_signature_evidence: { capability: "org.personalfinanceprotocol.signatures", rest: "POST /signature-requests/{evidence.signatureRequestId}/evidence", mutating: true,
    request: z.object({ evidence: SignatureEvidence }), response: z.object({ status: z.string() }) },
  // shared documents
  share_documents: { capability: "org.personalfinanceprotocol.documents", rest: "POST /documents/shares", mutating: true, mandate: "data_sharing_consent",
    request: z.object({ providerId: RecordId, householdRef: z.string(), consents: z.array(SignedMandate).min(1) }), response: z.object({ shared: z.array(RecordId) }) },
  fetch_document: { capability: "org.personalfinanceprotocol.documents", rest: "GET /documents/{documentId}", mutating: false,
    request: z.object({ documentId: RecordId }), response: z.object({ document: Document, url: z.url() }) },
  list_document_access: { capability: "org.personalfinanceprotocol.documents", rest: "GET /documents/access", mutating: false,
    request: z.object({ householdRef: z.string() }), response: z.object({ access: z.array(z.object({ providerId: z.string(), documentId: RecordId, at: IsoDateTime })) }) },
  // transactions
  put_transaction: { capability: "org.personalfinanceprotocol.transactions", rest: "PUT /transactions/{transaction.id}", mutating: true,
    request: z.object({ transaction: PurchaseTransaction }), response: z.object({ transactionId: RecordId }) },
  add_milestone: { capability: "org.personalfinanceprotocol.transactions", rest: "POST /transactions/{transactionId}/milestones", mutating: true,
    request: z.object({ transactionId: RecordId, kind: z.enum(MILESTONES) }), response: z.object({ transactionId: RecordId }) },
  grant_participant: { capability: "org.personalfinanceprotocol.transactions", rest: "POST /transactions/{transactionId}/participants", mutating: true, mandate: "participant_access",
    request: z.object({ transactionId: RecordId, grants: z.array(SignedMandate).min(1) }), response: z.object({ participantId: z.string() }) },
  get_transaction: { capability: "org.personalfinanceprotocol.transactions", rest: "GET /transactions/{transactionId}", mutating: false,
    request: z.object({ transactionId: RecordId }), response: z.object({ transaction: z.unknown() }) },
  // person keys
  register_key_binding: { capability: "org.personalfinanceprotocol.applications", rest: "POST /person-key-bindings", mutating: true,
    request: z.object({ binding: PersonKeyBinding }), response: z.object({ bindingId: RecordId }) },
  // watches
  create_watch: { capability: "org.personalfinanceprotocol.watches", rest: "POST /watches", mutating: true,
    request: z.object({ watch: RateWatch }), response: z.object({ watchId: RecordId }) },
  update_watch: { capability: "org.personalfinanceprotocol.watches", rest: "PATCH /watches/{watchId}", mutating: true,
    request: z.object({ watchId: RecordId, status: z.enum(["active", "paused", "cancelled"]) }), response: z.object({ watchId: RecordId, status: z.string() }) },
  observe_prices: { capability: "org.personalfinanceprotocol.watches", rest: "POST /watches/observations", mutating: true,
    request: z.object({ observations: z.array(RateObservation).min(1) }), response: z.object({ accepted: z.number().int() }) },
  // closing (under review)
  issue_closing_disclosure: { capability: "org.personalfinanceprotocol.closing", rest: "POST /applications/{closingDisclosure.applicationId}/closing-disclosures", mutating: true,
    request: z.object({ closingDisclosure: ClosingDisclosure }), response: z.object({ closingDisclosureId: RecordId }) },
  record_changed_circumstance: { capability: "org.personalfinanceprotocol.closing", rest: "POST /applications/{changedCircumstance.applicationId}/changed-circumstances", mutating: true,
    request: z.object({ changedCircumstance: ChangedCircumstance }), response: z.object({ changedCircumstanceId: RecordId }) },
  schedule_closing: { capability: "org.personalfinanceprotocol.closing", rest: "PUT /closings/{closing.id}", mutating: true,
    request: z.object({ closing: Closing }), response: z.object({ closingId: RecordId }) },
  issue_wire_instructions: { capability: "org.personalfinanceprotocol.closing", rest: "POST /transactions/{wireInstructions.transactionId}/wire-instructions", mutating: true,
    request: z.object({ wireInstructions: WireInstructions }), response: z.object({ version: z.number().int() }) },
  get_closing: { capability: "org.personalfinanceprotocol.closing", rest: "GET /applications/{applicationId}/closing", mutating: false,
    // the Loan Estimate's delivery and fees, which the waiting period and the tolerance cure are counted from (optional)
    request: z.object({ applicationId: RecordId, loanEstimateDeliveredAt: IsoDateTime.optional(),
      loanEstimateFees: z.array(z.object({ key: z.string().min(1), tolerance: Tolerance, amountCents: Cents })).optional() }), response: z.object({ view: z.unknown() }) },
  // underwriting
  authorize_credit: { capability: "org.personalfinanceprotocol.underwriting", rest: "POST /credit-authorizations", mutating: true, mandate: "credit_authorization",
    request: z.object({ householdRef: z.string(), authorization: SignedMandate }), response: z.object({ authorizationId: z.string() }) },
  record_credit_report: { capability: "org.personalfinanceprotocol.underwriting", rest: "POST /credit-reports", mutating: true,
    request: z.object({ report: CreditReport }), response: z.object({ reportId: RecordId }) },
  record_verification: { capability: "org.personalfinanceprotocol.underwriting", rest: "POST /applications/{verification.applicationId}/verifications", mutating: true,
    request: z.object({ verification: Verification }), response: z.object({ verificationId: RecordId }) },
  record_findings: { capability: "org.personalfinanceprotocol.underwriting", rest: "POST /applications/{findings.applicationId}/findings", mutating: true,
    request: z.object({ findings: UnderwritingFindings }), response: z.object({ findingsId: RecordId }) },
  update_appraisal: { capability: "org.personalfinanceprotocol.underwriting", rest: "PUT /appraisals/{appraisal.id}", mutating: true,
    request: z.object({ appraisal: Appraisal }), response: z.object({ appraisalId: RecordId }) },
  update_application_status: { capability: "org.personalfinanceprotocol.underwriting", rest: "POST /applications/{applicationId}/status", mutating: true,
    request: z.object({ applicationId: RecordId, status: z.string() }), response: z.object({ applicationId: RecordId, status: z.string() }) },
  record_lock: { capability: "org.personalfinanceprotocol.underwriting", rest: "POST /locks", mutating: true,
    request: z.object({ lock: RateLock }), response: z.object({ lockId: RecordId }) },
  change_lock: { capability: "org.personalfinanceprotocol.underwriting", rest: "POST /locks/{lockId}/changes", mutating: true, mandate: "lock_change (when it costs or changes the rate)",
    request: z.object({ lockId: RecordId, change: z.unknown(), mandate: SignedMandate.optional(), householdRef: z.string().optional() }), response: z.object({ lock: RateLock }) },
  get_underwriting: { capability: "org.personalfinanceprotocol.underwriting", rest: "GET /applications/{applicationId}/underwriting", mutating: false,
    request: z.object({ applicationId: RecordId }), response: z.object({ view: z.unknown() }) },
  // audit and examination (under review)
  record_compliance_event: { capability: "org.personalfinanceprotocol.audit", rest: "POST /applications/{applicationId}/compliance-events", mutating: true,
    request: z.object({ applicationId: RecordId, action: z.enum(LENDER_ACTIONS), occurredAt: IsoDateTime, refs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional() }), response: z.object({ seq: z.number().int() }) },
  get_audit_trail: { capability: "org.personalfinanceprotocol.audit", rest: "GET /audit/entries", mutating: false,
    request: z.object({ applicationId: RecordId.optional() }), response: z.object({ entries: z.array(AuditEntry), timeline: z.unknown().optional() }) },
  export_exam_package: { capability: "org.personalfinanceprotocol.audit", rest: "POST /audit/exam-packages", mutating: true,
    request: z.object({ id: RecordId, request: z.object({ authority: z.string().min(1), reference: z.string().min(1), requestedAt: IsoDateTime }), period: z.object({ from: IsoDateTime, to: IsoDateTime }), applicationIds: z.array(RecordId).optional() }),
    response: z.object({ package: ExamPackage }) },
  publish_record: { capability: "org.personalfinanceprotocol.registry", rest: "POST /records", mutating: true,
    request: z.object({ published: PublishedRecord }), response: z.object({ recordId: z.string(), revision: z.number().int(), receivedAt: IsoDateTime }) },
  get_record: { capability: "org.personalfinanceprotocol.registry", rest: "GET /records/{recordId}", mutating: false,
    request: z.object({ recordId: z.string(), revision: z.number().int().optional() }), response: z.object({ entry: RegistryEntry }) },
  list_records: { capability: "org.personalfinanceprotocol.registry", rest: "GET /records", mutating: false,
    request: z.object({ publisherId: RecordId.optional(), kind: z.enum(PUBLISHABLE).optional() }), response: z.object({ entries: z.array(RegistryEntry) }) },
  record_history: { capability: "org.personalfinanceprotocol.registry", rest: "GET /records/{recordId}/history", mutating: false,
    request: z.object({ recordId: z.string() }), response: z.object({ entries: z.array(RegistryEntry) }) },
} as const;
export type OperationName = keyof typeof OPERATIONS;

/** MCP tool definitions derived from the operations: same names, same request schemas. */
export function mcpTools() {
  return Object.entries(OPERATIONS).map(([name, op]) => {
    const schema = z.toJSONSchema(op.request, { io: "input", unrepresentable: "any" }) as { properties?: Record<string, unknown>; required?: string[] };
    // what REST carries in headers, MCP carries as arguments: an idempotency key on every state-changing tool
    if (op.mutating) schema.properties = { ...(schema.properties ?? {}), idempotencyKey: { type: "string", minLength: 8, description: "Replays with the same key and arguments return the original result." } },
      schema.required = [...(schema.required ?? []), "idempotencyKey"];
    // the call's own id, echoed in the result, unless the operation already has a requestId (a quote request's id): that one stays
    if (!schema.properties?.requestId) schema.properties = { ...(schema.properties ?? {}), requestId: { type: "string", description: "Echoed in the result." } };
    return { name, description: `${CAPABILITIES[op.capability as Capability]}${op.mutating ? " Changes state: send an idempotency key." : ""}`, inputSchema: schema };
  });
}

