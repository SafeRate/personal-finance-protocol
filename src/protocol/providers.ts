/**
 * Provider profiles: the public part of a lender's settings. What it accepts, where requests go, how it can respond,
 * and what it commits to. Internal settings (who on the team is notified, auto-respond rules, templates) are not here:
 * they belong to the app the provider uses. See PROTOCOL.md, "What belongs where".
 */
import { z } from "zod";
import { UsState, IsoDateTime, RecordId, SchemaVersion, LanguageTag, Cents, Condition, ConditionGroup, TermKey, duplicateKeys, Hostname, CreditModel, creditScoreScale, writtenFor, SINCE_0_62, SINCE_0_103, IsoDate } from "../core/primitives";

/** Events a provider can route. Only quote_request.* carry nothing about who the shopper is. */
export const ROUTABLE_EVENTS = [
  "quote_request.created", "quote_request.withdrawn", "quote_request.expired", "quote_request.closed", "quote_request.extended",
  "contact.released", "application.delivered", "lock.requested", "consent.revoked", "documents.signed", "signature.declined", "documents.shared", "document.updated", "prequalification.requested", "letter.requested",
] as const;
const ANONYMOUS_EVENTS: readonly string[] = ["quote_request.created", "quote_request.withdrawn", "quote_request.expired", "quote_request.closed", "quote_request.extended"];

/**
 * One way to reach a provider. A route tries its channels in order: a webhook (retried, then the next channel), an
 * email or text with a signed link, the publisher's portal, or a queue the provider pulls from (list_deliveries).
 * Email and text carry a link, never request data, unless an email opts into anonymous quote-request details.
 */
export const Channel = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("webhook"), url: z.url(), signing: z.enum(["standard-webhooks", "rfc9421"]).default("standard-webhooks") }),
  z.object({ kind: z.literal("email"), to: z.array(z.email()).min(1), details: z.enum(["link", "anonymous_details"]).default("link") }),
  z.object({ kind: z.literal("sms"), to: z.array(z.string()).min(1) }),
  z.object({ kind: z.literal("portal") }),
  z.object({ kind: z.literal("pull") }),
]);

export const ProviderProfile = z.object({
  institutionId: RecordId,
  schemaVersion: SchemaVersion,
  version: z.number().int().positive(),                 // bumps on every change; routers never act on a stale profile
  updatedAt: IsoDateTime,
  hostedBy: z.enum(["provider", "registry"]),           // the provider's own manifest wins when both exist
  accepts: z.array(z.object({
    /**
     * quote_request: anonymous quote requests; application: applications; prequalification and preapproval: asked for
     * under consent; competing_offer: requests to beat another lender's Loan Estimate, with the shopper's application.
     */
    requestType: z.enum(["quote_request", "application", "prequalification", "preapproval", "competing_offer"]),
    verticals: z.array(z.string()).min(1),
    purposes: z.array(z.string()).optional(),
    productIds: z.array(RecordId).optional(),
    states: z.array(UsState).min(1),        // routers also require an active license in the state
    loanAmountCents: z.object({ min: Cents.optional(), max: Cents.optional() }).optional(),
    depositAmountCents: z.object({ min: Cents.optional(), max: Cents.optional() }).optional(),   // for deposit requests: the amounts it takes
    minCreditScore: z.number().int().optional(),
    /**
     * The model minCreditScore is on, so a minimum can be a FICO SBSS score, on its 0 to 300 scale. Absent: a consumer
     * score. Only a score on the same scale meets it (meetsMinimumScore).
     */
    minCreditScoreModel: CreditModel.optional(),
  })).min(1),
  delivery: z.object({
    webhook: z.object({ url: z.url(), signing: z.literal("standard-webhooks") }).optional(),   // the secret is exchanged privately
    fallback: z.object({ email: z.array(z.email()).default([]), sms: z.array(z.string()).default([]) }),   // a link to a portal; never request data
  }),
  responseChannels: z.array(z.enum(["api", "portal", "email", "sms", "pricing_engine"])).min(1),
  commitments: z.object({
    acknowledgeWithinMinutes: z.number().int().positive(),
    respondWithinHours: z.number().positive(),
    hours: z.object({ timezone: z.string(), weekdays: z.string(), saturday: z.string().optional(),   // e.g. "08:00-20:00"
      /** 0.103.0: local dates it's closed (YYYY-MM-DD), which don't count against its commitments. */
      holidays: z.array(IsoDate).max(60).optional() }).optional(),
  }),
  capacity: z.object({ maxPerDay: z.number().int().positive() }).optional(),
  /** For principals (wholesale lenders, carriers, franchise brands): deliver requests to agents with an active relationship. */
  network: z.object({
    deliverTo: z.enum(["self", "network", "both"]),
    relationshipKinds: z.array(z.enum(["wholesale_approval", "correspondent", "carrier_appointment", "franchise"])).min(1),
    maxAgents: z.number().int().positive().default(3),
  }).optional(),
  languages: z.array(LanguageTag).default(["en-US"]),
  /**
   * The lowest assurance this provider accepts, by kind of consent (e.g. data_sharing_consent) or by what's shared
   * ("ssn", "transactions", "hard_pull"): "person_key" for a passkey or wallet signature, or for host-attested consents
   * a verification level and/or a step-up, e.g. { ssn: { verifiedAtLeast: "phone_verified" } }. Absent: host_attested
   * consents are accepted wherever the protocol allows them.
   */
  minimumAssurance: z.record(z.string(), z.union([
    z.enum(["person_key", "host_attested"]),
    /** Or, for host-attested consents, what the host must have done: verified the person at least this well, and/or a step-up. */
    z.object({ verifiedAtLeast: z.enum(["email_verified", "phone_verified", "bank_account_verified", "document_and_selfie", "in_person"]).optional(), stepUp: z.boolean().optional(),
      /** 0.74.0: for a person identified by a DID, a consent counts only when the DID changed more than 72 hours before (did:plc's recovery window), whoever signed it (0.74.1). */
      finalizedDid: z.boolean().optional(),
      /** 0.74.1: "person_key" with the requirements above, such as a person's own key and a finalized DID together. */
      assurance: z.enum(["person_key", "host_attested"]).optional() }).strict(),
  ])).optional(),
  /** What else the provider supports, so agents and publishers can find it: letters, signatures, shared documents, transaction participants. */
  features: z.object({
    letters: z.boolean().default(false),               // signed prequalification letters for an offer
    signatures: z.object({
      native: z.boolean().default(false),              // document_signature mandates from borrowers' own keys
      evidenceFrom: z.array(Hostname).default([]),   // signing services whose evidence it accepts, by domain
    }).default({ native: false, evidenceFrom: [] }),
    sharedDocuments: z.boolean().default(false),       // fetches documents shoppers grant it through their holder
    participants: z.boolean().default(false),          // works with transaction participants (agents, settlement agents)
  }).default({ letters: false, signatures: { native: false, evidenceFrom: [] }, sharedDocuments: false, participants: false }),
  /**
   * How each kind of event reaches the provider, e.g. quote requests to a pricing engine's webhook, released contacts
   * to a loan officer by text. The first route whose events and condition (field-dictionary terms on the scenario)
   * match is used; an event no route matches goes by `delivery`. Who on a team is notified stays in the provider's app.
   */
  routes: z.array(z.object({
    key: TermKey,
    on: z.array(z.enum(ROUTABLE_EVENTS)).min(1),
    when: z.union([Condition, ConditionGroup]).optional(),
    channels: z.array(Channel).min(1),
  })).optional(),
}).superRefine((p, ctx) => {
  if (writtenFor(p.schemaVersion, SINCE_0_62)) p.accepts.forEach((a, i) => {   // 0.62.0: a minimum score is on its model's scale
    const { min, max } = creditScoreScale(a.minCreditScoreModel);
    if (a.minCreditScore != null && (a.minCreditScore < min || a.minCreditScore > max))
      ctx.addIssue({ code: "custom", path: ["accepts", i, "minCreditScore"], message: `a ${a.minCreditScoreModel === "fico_sbss" ? "FICO SBSS" : "consumer"} minimum score is from ${min} to ${max}` });
  });
  // 0.103.0: a hub that only passes requests to its network (deliverTo "network") is never sent one itself
  if (!p.delivery.webhook && !p.delivery.fallback.email.length && !p.delivery.fallback.sms.length && !(writtenFor(p.schemaVersion, SINCE_0_103) && p.network?.deliverTo === "network"))
    ctx.addIssue({ code: "custom", path: ["delivery"], message: "a provider must be reachable: a webhook, or a fallback email or SMS" });
  for (const k of duplicateKeys(p.routes)) ctx.addIssue({ code: "custom", path: ["routes"], message: `duplicate route key ${k}` });
  (p.routes ?? []).forEach((r, i) => {
    if (r.channels.some((c) => c.kind === "email" && c.details === "anonymous_details") && r.on.some((e) => !ANONYMOUS_EVENTS.includes(e)))
      ctx.addIssue({ code: "custom", path: ["routes", i], message: "only anonymous quote-request events can carry details by email; the rest go as a link" });
    if (r.channels.some((c) => c.kind === "webhook" && c.signing === "standard-webhooks") && !p.delivery.webhook)
      ctx.addIssue({ code: "custom", path: ["routes", i], message: "a standard-webhooks route needs the shared secret exchanged for delivery.webhook; use rfc9421 signing otherwise" });
  });
  if (p.responseChannels.includes("email") && !p.delivery.fallback.email.length)
    ctx.addIssue({ code: "custom", path: ["delivery", "fallback", "email"], message: "responding by email needs an email address to send requests to" });
});
export type ProviderProfile = z.infer<typeof ProviderProfile>;

/** Whether two models' scores are on the same scale: a FICO SBSS score and a consumer score never compare. No model is a consumer score. */
const sameScale = (a: string | undefined, b: string | undefined) => creditScoreScale(a) === creditScoreScale(b);
/**
 * Whether a score meets an accepts entry's minimum credit score: no minimum, or a score on the minimum's own scale
 * (minCreditScoreModel) at or above it. An SBSS score never meets a consumer minimum, nor the reverse.
 */
export function meetsMinimumScore(a: { minCreditScore?: number; minCreditScoreModel?: string }, score: number, model?: string): boolean {
  return a.minCreditScore == null || (sameScale(a.minCreditScoreModel, model) && score >= a.minCreditScore);
}

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type Channel = z.infer<typeof Channel>;
export type ProviderProfileInput = z.input<typeof ProviderProfile>;
