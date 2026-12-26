/**
 * Quote requests and responses. A quote request is anonymous: providers see the scenario, never who the shopper is.
 * The shopper reveals contact details to a specific provider only by consent, after seeing responses.
 * Every response, whether it arrives by API, portal, email, or a pricing engine, is the same QuoteResponse.
 */
import { writtenFor, SINCE_0_50, SINCE_0_61, referenceShapeIssues, digestProblem } from "../core/primitives";
import { z } from "zod";
import { DeidentifiedApplication } from "./deidentified";
import { IsoDateTime, RecordId, SchemaVersion } from "../core/primitives";
import { FIELDS } from "../core/fields";
import { Scenario } from "../core/shopper";
import { Quote } from "../core/quote";
import { InfoRequest } from "../core/infoRequests";
import { Attribution } from "../core/attribution";

/** The shortest time a request can give providers to respond. */
export const MIN_RESPONSE_WINDOW_MINUTES = 60;

export const QuoteRequest = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  scenario: Scenario,                                  // anonymous and strict; the base case
  /** Optionally, the full application's shape with nothing identifying (deidentified.ts), so providers can price for real. */
  application: DeidentifiedApplication.optional(),
  /**
   * Up to three more versions of the same shopper's situation: a different down payment, amount, term, product
   * type, or purchase price. Same state, family, and vertical; one request, one referral, one delivery per provider.
   */
  variants: z.array(Scenario).max(3).default([]),
  /** The request this one renews (0.101.0), when a shopper asks again after one expired or closed. Providers see the link; nothing else carries over. */
  previousRequestId: RecordId.optional(),
  requestType: z.enum(["quote_request", "application"]).default("quote_request"),
  routing: z.object({
    /**
     * chosen: the providers the shopper picked. matched: the best matches, up to maxProviders. exclusive: one provider.
     * open: every provider licensed in the state whose profile and products fit, until respondBy or maxResponses quotes.
     */
    mode: z.enum(["chosen", "matched", "exclusive", "open"]),
    providerIds: z.array(RecordId).optional(),          // for open requests, providers invited by name; others may still respond
    maxProviders: z.number().int().min(1).max(10).default(3),
    /** The request closes to new providers once this many have quoted. */
    maxResponses: z.number().int().min(1).max(50).default(10),
    /**
     * Individuals the shopper asked for, such as a loan officer whose link they followed. The provider receives the
     * preference with whether that person is employed and licensed for the request; who handles it stays its decision.
     */
    preferredOriginators: z.array(z.object({ providerId: RecordId, personId: z.string(), nmlsId: z.string().optional(),
      npn: z.string().regex(/^\d{1,10}$/).optional() })).max(10).optional(),   // npn: 0.101.0, an insurance producer's National Producer Number
  }),
  attribution: Attribution.optional(),               // which source originated it, and each provider's placement
  createdAt: IsoDateTime,
  respondBy: IsoDateTime.optional(),
  status: z.enum(["open", "closed", "withdrawn", "expired"]).default("open"),
}).superRefine((r, ctx) => {
  const all = [r.scenario, ...r.variants];
  if (new Set(all.map((s) => s.id)).size !== all.length) ctx.addIssue({ code: "custom", path: ["variants"], message: "each variant has its own scenario id" });
  for (const [i, v] of r.variants.entries()) {
    if (v.geo.state !== r.scenario.geo.state || v.family !== r.scenario.family || v.vertical !== r.scenario.vertical)
      ctx.addIssue({ code: "custom", path: ["variants", i], message: "variants share the base scenario's state, family, and vertical" });
    if (v.householdRef !== r.scenario.householdRef) ctx.addIssue({ code: "custom", path: ["variants", i], message: "variants belong to the same household" });
  }
  if (r.application && r.application.scenarioId !== r.scenario.id) ctx.addIssue({ code: "custom", path: ["application", "scenarioId"], message: "the de-identified application accompanies the request's scenario" });
  if ((r.routing.mode === "chosen" || r.routing.mode === "exclusive") && !r.routing.providerIds?.length) ctx.addIssue({ code: "custom", path: ["routing", "providerIds"], message: "chosen and exclusive requests name their providers" });
  if (r.routing.mode === "exclusive" && (r.routing.providerIds?.length ?? 0) !== 1) ctx.addIssue({ code: "custom", path: ["routing", "providerIds"], message: "exclusive requests name exactly one provider" });
  if (r.routing.mode === "open" && !r.respondBy) ctx.addIssue({ code: "custom", path: ["respondBy"], message: "open requests have a deadline" });
  if (r.respondBy && Date.parse(r.respondBy) - Date.parse(r.createdAt) < MIN_RESPONSE_WINDOW_MINUTES * 60000)
    ctx.addIssue({ code: "custom", path: ["respondBy"], message: `providers get at least ${MIN_RESPONSE_WINDOW_MINUTES} minutes to respond` });
});
export type QuoteRequest = z.infer<typeof QuoteRequest>;

/** Why a provider declined. Stable codes; they feed pull-through ratings and tell the shopper why. */
export const DECLINE_REASONS = [
  "not_licensed_in_state", "product_not_offered", "loan_amount_out_of_range", "credit_below_minimum", "ltv_too_high",
  "dti_too_high", "property_type_not_eligible", "occupancy_not_eligible", "income_documentation", "capacity", "other",
  "channel_refusal",   // 0.103.0: it doesn't take requests this way (a lender that quotes only through its own site or brokers)
] as const;

const fieldId = z.string().refine((f) => f in FIELDS, { message: "not a field in the dictionary" });   // for assumptions

export const QuoteResponse = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  requestId: RecordId,
  providerId: RecordId,
  /** Who actually did it: a person (a manual response) or the company's system (an engine, rating system, or automation). */
  respondedBy: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("person"), personId: RecordId, role: z.enum(["loan_officer", "processor", "agent", "manager"]), nmlsId: z.string().optional(), npn: z.string().optional() }),
    z.object({ kind: z.literal("system"), systemId: z.string(), description: z.string().optional() }),
  ]),
  /** The principal whose product is quoted: the wholesale lender, carrier, or franchise brand, when not the provider itself. */
  onBehalfOf: RecordId.optional(),
  /** The intermediaries between the principal and the provider, in order (an MGA, a wholesaler, a network), when it sells through them. */
  chain: z.array(RecordId).max(5).default([]),
  status: z.enum(["draft", "acknowledged", "quoted", "needs_info", "declined", "referred", "withdrawn"]),
  quotes: z.array(Quote).default([]),                   // several options allowed, e.g. rate versus points
  requests: z.array(InfoRequest).default([]),           // what the provider needs before it can quote (stage pre_quote)
  supersedes: RecordId.optional(),                      // an earlier response from this provider that this one replaces
  decline: z.object({ reasonCodes: z.array(z.enum(DECLINE_REASONS)).min(1), note: z.string().optional() }).optional(),
  referral: z.object({ institutionId: RecordId.optional(), productId: RecordId.optional() }).optional(),
  /** Where the provider priced something different from the request: shown to the shopper, never hidden in the rate. */
  assumptions: z.array(z.object({ field: fieldId, requested: z.unknown(), used: z.unknown(), scenarioId: z.string().optional() })).default([]),
  /** Variants this provider won't quote, each with reasons; it may quote the others. */
  declinedScenarios: z.array(z.object({ scenarioId: z.string(), reasonCodes: z.array(z.enum(DECLINE_REASONS)).min(1), note: z.string().optional() })).default([]),
  channel: z.enum(["api", "portal", "email", "sms", "pricing_engine"]),
  entry: z.enum(["priced", "manual", "extracted"]),    // engine output, typed by a person, or parsed from an email or document
  pricing: z.object({
    engine: z.string().optional(), pricedAt: IsoDateTime,
    scenarioHash: z.string().optional(),                 // one scenario: canonicalHash of it (from 0.61.0 a digest naming its algorithm)
    scenarioHashes: z.record(z.string(), z.string()).optional(),   // or one per variant, by scenario id
  }).refine((p) => p.scenarioHash || p.scenarioHashes, { message: "say which scenario was priced" }).optional(),
  documents: z.array(RecordId).default([]),
  confirmedBy: z.string().optional(),                  // required before an extracted response is shown
  confirmedAt: IsoDateTime.optional(),
  respondedAt: IsoDateTime,
}).superRefine((r, ctx) => {
  if (writtenFor(r.schemaVersion, SINCE_0_61) && r.pricing) {   // 0.61.0: a digest names its algorithm
    const check = (path: (string | number)[], v: unknown) => { const why = v === undefined ? undefined : digestProblem(v, true); if (why) ctx.addIssue({ code: "custom", path, message: why }); };
    check(["pricing", "scenarioHash"], r.pricing.scenarioHash);
    for (const [k, v] of Object.entries(r.pricing.scenarioHashes ?? {})) check(["pricing", "scenarioHashes", k], v);
  }
  if (writtenFor(r.schemaVersion, SINCE_0_50)) {   // 0.50.0: an NMLS id is its digits
    const by = r.respondedBy as { nmlsId?: string };
    if (by.nmlsId !== undefined && !/^\d{1,12}$/.test(by.nmlsId)) ctx.addIssue({ code: "custom", path: ["respondedBy", "nmlsId"], message: "an NMLS id is digits" });
  }
  // 0.50.0: reference fields hold record ids (records written for an earlier version keep its rules)
  if (writtenFor(r.schemaVersion, SINCE_0_50)) referenceShapeIssues(r, ["quotes[].productId", "quotes[].scenarioId", "declinedScenarios[].scenarioId"], (path, message) => ctx.addIssue({ code: "custom", path, message }));
  if (writtenFor(r.schemaVersion, SINCE_0_50)) {   // 0.50.0: requests keyed uniquely
    const keys = r.requests.map((x) => x.key);
    for (const k of new Set(keys.filter((x, i) => keys.indexOf(x) !== i))) ctx.addIssue({ code: "custom", path: ["requests"], message: `two requests with the key ${k}` });
  }
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (r.status === "quoted" && !r.quotes.length) issue(["quotes"], "a quoted response carries at least one quote");
  if (r.status !== "quoted" && r.status !== "draft" && r.quotes.length) issue(["quotes"], "only quoted responses carry quotes");
  if (r.status === "needs_info" && !r.requests.some((x) => x.status === "open")) issue(["requests"], "say what's needed, as open requests");
  r.requests.forEach((x, i) => { if (x.stage !== "pre_quote") issue(["requests", String(i), "stage"], "requests on a quote response are pre_quote; later ones are application conditions"); });
  if (r.status === "declined" && !r.decline) issue(["decline"], "declines carry reason codes");
  if (r.status === "referred" && !r.referral) issue(["referral"], "referrals name where to");
  for (const [i, q] of r.quotes.entries()) {
    if (q.kind === "estimate") issue(["quotes", String(i), "kind"], "providers send indicative or provider quotes, not estimates");
    if (q.provider.institutionId !== r.providerId) issue(["quotes", String(i), "provider"], "quotes come from the responding provider");
    const principal = q.lenderOfRecordId ?? q.carrierId;
    if (principal && principal !== r.providerId && principal !== r.onBehalfOf)
      issue(["onBehalfOf"], `the quote's ${q.lenderOfRecordId ? "lender of record" : "carrier"} ${principal} must be named in onBehalfOf`);
    if (r.onBehalfOf && principal !== r.onBehalfOf) issue(["quotes", String(i)], "quotes made on behalf of a principal name it as lender of record or carrier");
  }
  if (r.chain.length && !r.onBehalfOf) issue(["chain"], "a chain runs from the principal named in onBehalfOf");
  if (r.entry === "extracted" && r.status !== "draft" && !r.confirmedAt) issue(["confirmedAt"], "a response parsed from email or a document is a draft until the provider confirms it");
  if (r.entry === "priced" && !r.pricing) issue(["pricing"], "engine-priced responses say when and for which scenario");
  const declined = new Set(r.declinedScenarios.map((d) => d.scenarioId));
  if (r.quotes.some((q) => declined.has(q.scenarioId))) issue(["declinedScenarios"], "a variant is either quoted or declined, not both");
});
export type QuoteResponse = z.infer<typeof QuoteResponse>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type QuoteRequestInput = z.input<typeof QuoteRequest>;
export type QuoteResponseInput = z.input<typeof QuoteResponse>;
