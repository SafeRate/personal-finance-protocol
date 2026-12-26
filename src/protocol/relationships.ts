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
  /** invited and rejected (0.103.0): an approval asked for, or turned down. Kept between the two; a registry never publishes them. */
  status: z.enum(["active", "suspended", "terminated", "invited", "rejected"]),
  effectiveFrom: IsoDate,
  expiresAt: IsoDate.optional(),
  /**
   * Who says so. agent_self_reported (0.103.0): the broker or agent itself, published under its own namespace; it shows
   * as unverified by the principal, and a record the principal publishes for the same pair and kind overrides it.
   */
  source: z.enum(["principal_attested", "nmls_sponsorship", "state_appointment", "agreement_on_file", "network_attested", "agent_self_reported"]),
  verifiedAt: IsoDateTime,
}).refine((r) => r.principalId !== r.agentId, { message: "a relationship joins two different parties" });
export type Relationship = z.infer<typeof Relationship>;

export type RelationshipT = z.infer<typeof Relationship>;

/**
 * Is there an active relationship of one of `kinds` from principal to agent covering this vertical, state, and product
 * on `onDate`? An agent's own word (agent_self_reported) never lets it act for a principal (0.103.0): only the
 * principal, a public filing, an agreement on file or a network does.
 */
export function findRelationship(rels: RelationshipT[], principalId: string, agentId: string, kinds: z.infer<typeof RelationshipKind>[],
  at: { vertical?: string; state?: string; productId?: string; onDate: string }): RelationshipT | undefined {
  return rels.find((r) => r.principalId === principalId && r.agentId === agentId && kinds.includes(r.kind) && r.status === "active" && r.source !== "agent_self_reported"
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

/** How far to trust a published relationship, by who published it (0.103.0). */
export type RelationshipStanding = "principal" | "public_filing" | "self_reported";
const PUBLIC_FILINGS = ["nmls_sponsorship", "state_appointment"];

/**
 * Who may publish a relationship, and with which source (0.103.0): the principal, with any source but the agent's own;
 * the agent, only as agent_self_reported; anyone else, only from a public filing (an NMLS sponsorship, a state
 * appointment). An invitation or a refusal is never published. [] when it may.
 */
export function relationshipPublishIssues(publisherId: string, r: { principalId: string; agentId: string; source: string; status: string }): string[] {
  const out: string[] = [];
  if (r.status === "invited" || r.status === "rejected") out.push(`a relationship that's ${r.status} stays between the two: only active, suspended or terminated ones are published`);
  if (publisherId === r.principalId) { if (r.source === "agent_self_reported") out.push("the principal's own record isn't agent_self_reported"); }
  else if (publisherId === r.agentId) { if (r.source !== "agent_self_reported") out.push(`an agent publishes its relationship with ${r.principalId} as agent_self_reported: only the principal attests to it`); }
  else if (!PUBLIC_FILINGS.includes(r.source)) out.push(`${publisherId} is neither party: it publishes a relationship only from a public filing (nmls_sponsorship or state_appointment)`);
  return out;
}

/** A published relationship's standing: the principal's, from a public filing, or the agent's own word. */
export function relationshipStanding(publisherId: string, r: { principalId: string; source: string }): RelationshipStanding {
  return publisherId === r.principalId ? "principal" : r.source === "agent_self_reported" ? "self_reported" : "public_filing";
}

/**
 * The published relationships in force, one per principal, agent and kind: the principal's latest record wins, then a
 * public filing's, then the agent's own (0.103.0). A principal's suspended or terminated record so overrides an
 * agent's claim, without the principal having to publish every approval first.
 */
export function relationshipsInForce<T extends { publisherId: string; publishedAt: string; record: RelationshipT }>(published: readonly T[]): (T & { standing: RelationshipStanding })[] {
  const rank: Record<RelationshipStanding, number> = { principal: 0, public_filing: 1, self_reported: 2 };
  const best = new Map<string, T & { standing: RelationshipStanding }>();
  for (const p of published) {
    const standing = relationshipStanding(p.publisherId, p.record), key = `${p.record.principalId}|${p.record.agentId}|${p.record.kind}`, cur = best.get(key);
    if (!cur || rank[standing] < rank[cur.standing] || (rank[standing] === rank[cur.standing] && p.publishedAt > cur.publishedAt)) best.set(key, { ...p, standing });
  }
  return [...best.values()];
}

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type RelationshipKind = z.infer<typeof RelationshipKind>;
export type RelationshipInput = z.input<typeof Relationship>;
