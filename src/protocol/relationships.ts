/**
 * Relationships: who may act for whom. A wholesale lender approves brokers; a carrier appoints agents; a franchise
 * brand has franchisees; a company employs or sponsors its loan officers and agents. Responses that act for someone
 * else, and people who respond for a company, must be backed by an active relationship covering the vertical,
 * product, and state on the date.
 */
import { z } from "zod";
import { UsState, IsoDate, IsoDateTime, RecordId, SchemaVersion } from "../core/primitives";

/**
 * wholesale_approval, correspondent: a lender and a broker or correspondent. carrier_appointment: a carrier appoints an
 * agency or producer. delegated_authority: a carrier gives a managing general agent authority to quote, underwrite, or
 * bind. producer_agreement: an MGA, wholesaler, network, or agency lets another sell under its appointment (a
 * sub-appointment). network_membership: an agency belongs to an agency network. clearing_agreement: a clearing firm
 * clears and carries accounts for an introducing broker. franchise, employment.
 */
export const RelationshipKind = z.enum(["wholesale_approval", "correspondent", "carrier_appointment", "delegated_authority", "producer_agreement", "network_membership", "clearing_agreement", "franchise", "employment"]);

export const Relationship = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  principalId: RecordId,                     // wholesale lender, carrier, franchisor, or employing company
  agentId: RecordId,                         // broker, agency, franchisee, or person
  kind: RelationshipKind,
  scope: z.object({
    verticals: z.array(z.string()).optional(),
    productIds: z.array(RecordId).optional(),
    states: z.array(UsState).optional(),
    /** Insurance lines of authority covered. */
    lines: z.array(z.enum(["property", "casualty", "personal_lines", "life", "health", "variable_life_annuity"])).optional(),
    /** What the agent may do for the principal: quote, underwrite, bind. Absent: quote only. */
    authority: z.object({ quote: z.boolean().default(true), underwrite: z.boolean().default(false), bind: z.boolean().default(false) }).optional(),
  }).default({}),
  status: z.enum(["active", "suspended", "terminated"]),
  effectiveFrom: IsoDate,
  expiresAt: IsoDate.optional(),
  source: z.enum(["principal_attested", "nmls_sponsorship", "state_appointment", "agreement_on_file", "network_attested"]),
  verifiedAt: IsoDateTime,
}).refine((r) => r.principalId !== r.agentId, { message: "a relationship joins two different parties" });
export type Relationship = z.infer<typeof Relationship>;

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

/** Which relationship kinds can join each hop of a distribution chain, from the principal (lender or carrier) down. */
export const FIRST_HOP = ["wholesale_approval", "correspondent", "carrier_appointment", "delegated_authority", "franchise"] as const;
export const LATER_HOPS = ["producer_agreement", "network_membership", "carrier_appointment", "franchise"] as const;

/**
 * Problems with a distribution chain: [principal, ...intermediaries, responding provider]. Every consecutive pair needs
 * an active relationship covering the vertical, state, product and date: the first from the principal (an approval,
 * appointment, delegated authority, or franchise), the rest sub-appointments, network memberships, appointments, or
 * franchises. With `needs` (e.g. bind), every hop's authority must include it. [] when the whole chain holds.
 */
export function chainIssues(rels: RelationshipT[], path: string[], at: { vertical?: string; state?: string; productId?: string; onDate: string }, needs?: "underwrite" | "bind"): string[] {
  if (path.length < 2) return ["a chain runs from a principal to a provider"];
  if (new Set(path).size !== path.length) return ["a chain doesn't loop back on itself"];
  for (let i = 0; i < path.length - 1; i++) {
    const r = findRelationship(rels, path[i], path[i + 1], [...(i === 0 ? FIRST_HOP : LATER_HOPS)], at);
    if (!r) return [`no active relationship lets ${path[i + 1]} act for ${path[i]} here`];
    if (needs && !r.scope.authority?.[needs]) return [`${path[i + 1]} has no authority to ${needs} for ${path[i]}`];
  }
  return [];
}

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type RelationshipKind = z.infer<typeof RelationshipKind>;
export type RelationshipInput = z.input<typeof Relationship>;
