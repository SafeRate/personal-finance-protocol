/**
 * Provider profiles: the public part of a lender's settings. What it accepts, where requests go, how it can respond,
 * and what it commits to. Internal settings (who on the team is notified, auto-respond rules, templates) are not here:
 * they belong to the app the provider uses. See PROTOCOL.md, "What belongs where".
 */
import { z } from "zod";
import { IsoDateTime, RecordId, SchemaVersion, LanguageTag, Cents } from "../core/primitives";

export const ProviderProfile = z.object({
  institutionId: RecordId,
  schemaVersion: SchemaVersion,
  version: z.number().int().positive(),                 // bumps on every change; routers never act on a stale profile
  updatedAt: IsoDateTime,
  hostedBy: z.enum(["provider", "registry"]),           // the provider's own manifest wins when both exist
  accepts: z.array(z.object({
    requestType: z.enum(["quote_request", "application"]),
    verticals: z.array(z.string()).min(1),
    purposes: z.array(z.string()).optional(),
    productIds: z.array(RecordId).optional(),
    states: z.array(z.string().length(2)).min(1),        // routers also require an active license in the state
    loanAmountCents: z.object({ min: Cents.optional(), max: Cents.optional() }).optional(),
    depositAmountCents: z.object({ min: Cents.optional(), max: Cents.optional() }).optional(),   // for deposit requests: the amounts it takes
    minCreditScore: z.number().int().optional(),
  })).min(1),
  delivery: z.object({
    webhook: z.object({ url: z.url(), signing: z.literal("standard-webhooks") }).optional(),   // the secret is exchanged privately
    fallback: z.object({ email: z.array(z.email()).default([]), sms: z.array(z.string()).default([]) }),   // a link to a portal; never request data
  }),
  responseChannels: z.array(z.enum(["api", "portal", "email", "pricing_engine"])).min(1),
  commitments: z.object({
    acknowledgeWithinMinutes: z.number().int().positive(),
    respondWithinHours: z.number().positive(),
    hours: z.object({ timezone: z.string(), weekdays: z.string(), saturday: z.string().optional() }).optional(),   // e.g. "08:00-20:00"
  }),
  capacity: z.object({ maxPerDay: z.number().int().positive() }).optional(),
  /** For principals (wholesale lenders, carriers, franchise brands): deliver requests to agents with an active relationship. */
  network: z.object({
    deliverTo: z.enum(["self", "network", "both"]),
    relationshipKinds: z.array(z.enum(["wholesale_approval", "correspondent", "carrier_appointment", "franchise"])).min(1),
    maxAgents: z.number().int().positive().default(3),
  }).optional(),
  languages: z.array(LanguageTag).default(["en-US"]),
}).superRefine((p, ctx) => {
  if (!p.delivery.webhook && !p.delivery.fallback.email.length && !p.delivery.fallback.sms.length)
    ctx.addIssue({ code: "custom", path: ["delivery"], message: "a provider must be reachable: a webhook, or a fallback email or SMS" });
  if (p.responseChannels.includes("email") && !p.delivery.fallback.email.length)
    ctx.addIssue({ code: "custom", path: ["delivery", "fallback", "email"], message: "responding by email needs an email address to send requests to" });
});
