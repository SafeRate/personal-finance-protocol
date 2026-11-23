/**
 * Relationships: who may act for whom. A wholesale lender approves brokers; a carrier appoints agents; a franchise
 * brand has franchisees; a company employs or sponsors its loan officers and agents. Responses that act for someone
 * else, and people who respond for a company, must be backed by an active relationship covering the vertical,
 * product, and state on the date.
 */
import { z } from "zod";
import { IsoDate, IsoDateTime, RecordId, SchemaVersion } from "../core/primitives";

export const RelationshipKind = z.enum(["wholesale_approval", "correspondent", "carrier_appointment", "franchise", "employment"]);

export const Relationship = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  principalId: RecordId,                     // wholesale lender, carrier, franchisor, or employing company
  agentId: RecordId,                         // broker, agency, franchisee, or person
  kind: RelationshipKind,
  scope: z.object({
    verticals: z.array(z.string()).optional(),
    productIds: z.array(RecordId).optional(),
    states: z.array(z.string().length(2)).optional(),
  }).default({}),
  status: z.enum(["active", "suspended", "terminated"]),
  effectiveFrom: IsoDate,
  expiresAt: IsoDate.optional(),
  source: z.enum(["principal_attested", "nmls_sponsorship", "state_appointment", "agreement_on_file"]),
  verifiedAt: IsoDateTime,
}).refine((r) => r.principalId !== r.agentId, { message: "a relationship joins two different parties" });

export type RelationshipT = z.infer<typeof Relationship>;

/** Is there an active relationship of one of `kinds` from principal to agent covering this vertical, state, and product on `onDate`? */
export function findRelationship(rels: RelationshipT[], principalId: string, agentId: string, kinds: z.infer<typeof RelationshipKind>[],
  at: { vertical?: string; state?: string; productId?: string; onDate: string }): RelationshipT | undefined {
  return rels.find((r) => r.principalId === principalId && r.agentId === agentId && kinds.includes(r.kind) && r.status === "active"
    && r.effectiveFrom <= at.onDate && (!r.expiresAt || r.expiresAt >= at.onDate)
    && (!r.scope.verticals || !at.vertical || r.scope.verticals.includes(at.vertical))
    && (!r.scope.states || !at.state || r.scope.states.includes(at.state))
    && (!r.scope.productIds || !at.productId || r.scope.productIds.includes(at.productId)));
}
