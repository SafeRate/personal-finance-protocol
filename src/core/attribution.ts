/**
 * Attribution: which protocol source originated a request, application, or action, through which touches, and how
 * each provider came to be in front of the shopper (a placement). Signed by the originating publisher so no one else
 * can claim it. The protocol records what happened; who gets credit, and any fee, is the publisher's own policy.
 */
import { SchemaVersionTag } from "./primitives";
import { z } from "zod";
import { IsoDateTime, RecordId } from "./primitives";

/**
 * How a provider came to be in front of the shopper. A recommendation states its rank and methodology, and whether
 * compensation affected the placement; that record is what makes a neutral recommendation provable.
 */
export const Placement = z.object({
  providerId: RecordId,
  basis: z.enum(["recommended", "shopper_selected", "matched", "agent_selected", "exclusive", "provider_direct", "open"]),
  rank: z.number().int().positive().optional(),
  shownWith: z.number().int().nonnegative().optional(),   // how many other providers were shown alongside
  methodology: z.object({ id: z.string(), version: z.string() }).optional(),
  paid: z.boolean(),                                       // the provider pays the publisher for this kind of placement
  compensationAffectedPlacement: z.boolean(),              // payment changed whether or where it appeared
  affiliated: z.boolean(),
  disclosures: z.array(z.string()).default([]),            // codes shown with the placement
  at: IsoDateTime,
}).superRefine((p, ctx) => {
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (p.basis === "recommended" && (!p.rank || !p.methodology)) issue(["methodology"], "a recommendation states its rank and the methodology behind it");
  if (p.affiliated && !p.disclosures.includes("affiliated_lender")) issue(["disclosures"], "an affiliated provider's placement carries the affiliation disclosure");
  if (p.compensationAffectedPlacement && !p.disclosures.includes("paid_placement")) issue(["disclosures"], "a placement that payment affected must be disclosed as paid");
  if (p.compensationAffectedPlacement && !p.paid) issue(["paid"], "compensation can't affect an unpaid placement");
});

export const Attribution = z.object({
  schemaVersion: SchemaVersionTag,            // the version it was written for (from 0.50.0; optional)
  referralId: z.string().min(12),                          // opaque; never identifies the shopper
  originator: z.object({ publisherId: RecordId, kind: z.enum(["publisher", "agent_platform", "provider_direct"]) }),
  touches: z.array(z.object({
    kind: z.enum(["publisher", "agent"]), id: z.string(),
    // The agent platform a touch came through (e.g. "chatgpt", "claude"), as a lowercase slug so reports group
    // consistently. The brand lives here, as data; `channel` says only how the touch arrived.
    platform: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, "platform is a lowercase slug, e.g. chatgpt").optional(),
    channel: z.enum(["web", "mcp", "api", "email", "phone"]), at: IsoDateTime,
  })).min(1),                                              // e.g. an AI assistant, then a comparison site
  placements: z.array(Placement).default([]),
  campaign: z.string().optional(),
  firstTouchAt: IsoDateTime,
  signature: z.object({ format: z.enum(["jws", "jws-es256"]), token: z.string() }).optional(),   // by the originating publisher; "jws-es256", from before 0.54, means ES256 only
  /** More signatures by the originating publisher over the same claims, with other keys (a hybrid record: ES256 and ML-DSA). */
  cosignatures: z.array(z.object({ format: z.literal("jws"), token: z.string() })).min(1).max(3).optional(),
}).superRefine((a, ctx) => {
  if (a.cosignatures && !a.signature) ctx.addIssue({ code: "custom", path: ["cosignatures"], message: "cosignatures go with a signature" });
  const ids = a.placements.map((p) => p.providerId);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", path: ["placements"], message: "one placement per provider" });
  if (a.touches.some((t) => Date.parse(t.at) < Date.parse(a.firstTouchAt))) ctx.addIssue({ code: "custom", path: ["touches"], message: "no touch comes before firstTouchAt" });
});
export type Attribution = z.infer<typeof Attribution>;
export type AttributionT = z.infer<typeof Attribution>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type Placement = z.infer<typeof Placement>;
export type AttributionInput = z.input<typeof Attribution>;
