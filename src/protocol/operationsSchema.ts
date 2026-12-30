/**
 * The operations' schemas (0.104.0, from protocol.ts): OPERATIONS, each operation's request and response, and the
 * screening search_products and estimate return. It imports only modules with nothing from node:, so
 * personal-finance-protocol/schemas carries them for a Worker or browser that checks a request or response. protocol.ts
 * re-exports all of it, with mcpTools().
 */
import { z } from "zod";
import { Cents, IsoDate, IsoDateTime, RecordId, CreditModel, Document } from "../core/primitives";
import { Message } from "../core/messages";
import { Scenario, Application } from "../core/shopper";
import { Quote } from "../core/quote";
import { SignedMandate } from "./mandatesSchema";
import { QuoteRequest, QuoteResponse } from "./requests";
import { ProviderProfile } from "./providers";
import { InstrumentSearch, InvestmentProductSearch } from "./marketSearch";
import { InfoRequest, Fulfillment, ThreadMessage } from "../core/infoRequests";
import { Prequalification, PrequalLetter } from "./prequalSchema";
import { SignatureRequest, SignatureEvidence } from "./signingSchema";
import { ContactRelease, ShopperNotifications } from "./shopperSchema";
import { PurchaseTransaction, MILESTONES } from "./transaction";
import { CreditReport, Verification, UnderwritingFindings, Appraisal, RateLock } from "./underwriting";
import { ClosingDisclosure, ChangedCircumstance, Closing, WireInstructions, Tolerance } from "./closingSchema";
import { RateWatch, RateObservation } from "./watchesSchema";
import { InstrumentPrice, InstrumentBenchmark } from "../core/instrument";
import { ReferenceIndex, Observation } from "../core/referenceIndex";
import { PersonKeyBinding } from "./keyBindingsSchema";
import { CompetingOfferRequest, CompetingOfferResponse } from "./competing";
import { AuditEntry, ExamPackage, LENDER_ACTIONS } from "./auditSchema";
import { DeidentifiedApplication } from "./deidentified";
import { PUBLISHABLE, PublishedRecord, RegistryEntry } from "./registryRecords";
import { Manifest } from "./manifestSchema";
import type { PropertyFactsInput } from "./propertyFactsRecord";
import type { Event as EventT } from "./eventsSchema";
import type { ProviderProfile as ProviderProfileT } from "./providers";
import type { PurchaseTransactionT } from "./transaction";
import type { RateLockT } from "./underwriting";
import type { complianceTimeline } from "./audit";

// ---------------------------------------------------------------- discovery

// Manifest moved to manifestSchema.ts (0.95.0), which needs no crypto: personal-finance-protocol/manifest.

/** What search_products and estimate return for each product screened (exported from 0.104.0). */
export const Screening = z.object({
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

// ---------------------------------------------------------------- operations

/**
 * 0.102.0: a slot that stays as loose as it was at run time (and in the JSON Schema), typed as what it holds. Signed
 * property facts stay unparsed so their signature still covers them; the rest are a server's own records.
 */
const typed = <T>(schema: z.ZodType = z.unknown()) => schema as unknown as z.ZodType<T>;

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
    request: z.object({ applicationId: RecordId, consent: SignedMandate, propertyFacts: z.array(typed<PropertyFactsInput>(z.record(z.string(), z.unknown()))).max(20).optional() }), response: z.object({ application: Application }) },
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
    request: z.object({ after: z.string().optional() }), response: z.object({ events: z.array(typed<EventT>(z.record(z.string(), z.unknown()))), next: z.string().optional() }) },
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
  /** 1.1.0: withdraw an intent to proceed, with the person's signed revocation naming it. Fees already charged stand; the application stays. */
  withdraw_intent_to_proceed: { capability: "org.personalfinanceprotocol.applications", rest: "POST /quotes/{quoteId}/intent-to-proceed/withdraw", mutating: true, mandate: "revocation",
    request: z.object({ quoteId: RecordId, revocation: SignedMandate }), response: z.object({ quoteId: RecordId, withdrawnAt: IsoDateTime }) },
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
    response: z.object({ providers: z.array(z.object({ institutionId: RecordId, accepts: z.array(typed<NonNullable<ProviderProfileT["accepts"]>[number]>()), responseChannels: z.array(z.string()), commitments: typed<ProviderProfileT["commitments"]>(), features: typed<ProviderProfileT["features"]>() })) }) },
  discover_products: { capability: "org.personalfinanceprotocol.discovery", rest: "POST /registry/products/search", mutating: false,
    request: z.object({ scenario: Scenario, kinds: z.array(z.enum(DISCOVERABLE_PRODUCTS)).optional(), limit: z.number().int().min(1).max(100).default(25) }),
    response: z.object({ results: z.array(z.object({ productId: RecordId, institutionId: RecordId, decision: z.string(), messages: z.array(Message),
      /** 0.83.0: on a mortgage, the down payment assistance programs it pairs with, by record id. */
      downPaymentAssistance: z.array(RecordId).optional(),
      /** 0.83.0: on a down payment assistance program, what it would give, and the financing products that name it, by record id. */
      assistance: z.object({ form: z.string(), uses: z.array(z.string()), amountCents: z.number().int().optional(), homebuyerEducationRequired: z.boolean() }).passthrough().optional(),
      participatingProducts: z.array(RecordId).optional() })) }) },
  // notifications and forwarded quotes
  // 0.110.0: what can be owned, filtered by published facts (src/protocol/marketSearch.ts)
  search_instruments: { capability: "org.personalfinanceprotocol.discovery", rest: "POST /registry/instruments/search", mutating: false,
    request: InstrumentSearch,
    response: z.object({ results: z.array(z.object({ instrumentId: RecordId, publisherId: RecordId, assetClass: z.string(), kind: z.string().optional(), cusip: z.string().optional(),
      couponRate: z.number().optional(), maturityDate: IsoDate.optional(),
      price: z.object({ priceId: RecordId, asOf: IsoDate, source: z.string(), buy: z.number().optional(), sell: z.number().optional(), endOfDay: z.number().optional(), yieldToMaturity: z.number().optional() }).optional() })),
      searched: z.number().int(), incomplete: z.boolean().optional() }) },
  search_investment_products: { capability: "org.personalfinanceprotocol.discovery", rest: "POST /registry/investment-products/search", mutating: false,
    request: InvestmentProductSearch,
    response: z.object({ results: z.array(z.object({ productId: RecordId, institutionId: z.string(), programName: z.string(), kind: z.string(), wrappers: z.array(z.string()), minimumOpeningCents: Cents,
      advisoryFeePct: z.number().optional(), sipcMember: z.boolean(), treasuryAuctions: z.boolean(), fractionalShares: z.boolean(), custody: z.string().optional() })),
      searched: z.number().int(), incomplete: z.boolean().optional() }) },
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
  // 0.103.0: take documents out of a share without revoking the consent; adding one is share_documents, with a new consent
  narrow_document_share: { capability: "org.personalfinanceprotocol.documents", rest: "POST /documents/shares/narrow", mutating: true,
    request: z.object({ providerId: RecordId, householdRef: z.string(), documentIds: z.array(RecordId).min(1).max(100) }), response: z.object({ unshared: z.array(RecordId) }) },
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
    request: z.object({ transactionId: RecordId }), response: z.object({ transaction: typed<PurchaseTransactionT>() }) },
  // person keys
  register_key_binding: { capability: "org.personalfinanceprotocol.applications", rest: "POST /person-key-bindings", mutating: true,
    request: z.object({ binding: PersonKeyBinding }), response: z.object({ bindingId: RecordId }) },
  // watches
  create_watch: { capability: "org.personalfinanceprotocol.watches", rest: "POST /watches", mutating: true,
    request: z.object({ watch: RateWatch }), response: z.object({ watchId: RecordId }) },
  update_watch: { capability: "org.personalfinanceprotocol.watches", rest: "PATCH /watches/{watchId}", mutating: true,
    // 0.103.0: preferences too (channels, cadence, quiet hours, expiry), checked as create_watch checks a new watch
    request: z.object({ watchId: RecordId, status: z.enum(["active", "paused", "cancelled"]).optional(),
      channels: RateWatch.shape.channels.optional(), frequency: z.enum(["immediate", "daily", "weekly", "monthly"]).optional(),
      quietHours: RateWatch.shape.quietHours, expiresAt: IsoDateTime.optional() })
      .refine((r) => r.status || r.channels || r.frequency || r.quietHours || r.expiresAt, { message: "say what changes" }),
    response: z.object({ watchId: RecordId, status: z.string() }) },
  // 0.103.0: the caller's own watches
  list_watches: { capability: "org.personalfinanceprotocol.watches", rest: "GET /watches", mutating: false,
    request: z.object({}), response: z.object({ watches: z.array(RateWatch) }) },
  observe_prices: { capability: "org.personalfinanceprotocol.watches", rest: "POST /watches/observations", mutating: true,
    request: z.object({ observations: z.array(RateObservation).min(1) }), response: z.object({ accepted: z.number().int() }) },
  // 0.114.0: a publisher's signed end-of-day instrument prices, and the benchmarks they resolve by, for instrument watches;
  // 0.115.0: or its signed index observations, and the indexes, for watches on an index's value
  observe_instrument_prices: { capability: "org.personalfinanceprotocol.watches", rest: "POST /watches/instrument-prices", mutating: true,
    request: z.object({ publisherId: RecordId, prices: z.array(InstrumentPrice).optional(), benchmarks: z.array(InstrumentBenchmark).optional(),
      observations: z.array(Observation).optional(), indexes: z.array(ReferenceIndex).optional() })
      .refine((r) => (r.prices?.length ?? 0) + (r.observations?.length ?? 0) > 0, "prices or observations"),
    response: z.object({ accepted: z.number().int() }) },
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
    request: z.object({ lockId: RecordId, change: typed<RateLockT["changes"][number]>(), mandate: SignedMandate.optional(), householdRef: z.string().optional() }), response: z.object({ lock: RateLock }) },
  get_underwriting: { capability: "org.personalfinanceprotocol.underwriting", rest: "GET /applications/{applicationId}/underwriting", mutating: false,
    request: z.object({ applicationId: RecordId }), response: z.object({ view: z.unknown() }) },
  // audit and examination (under review)
  record_compliance_event: { capability: "org.personalfinanceprotocol.audit", rest: "POST /applications/{applicationId}/compliance-events", mutating: true,
    request: z.object({ applicationId: RecordId, action: z.enum(LENDER_ACTIONS), occurredAt: IsoDateTime, refs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional() }), response: z.object({ seq: z.number().int() }) },
  get_audit_trail: { capability: "org.personalfinanceprotocol.audit", rest: "GET /audit/entries", mutating: false,
    request: z.object({ applicationId: RecordId.optional() }), response: z.object({ entries: z.array(AuditEntry), timeline: typed<ReturnType<typeof complianceTimeline>>().optional() }) },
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
export type Screening = z.infer<typeof Screening>;
