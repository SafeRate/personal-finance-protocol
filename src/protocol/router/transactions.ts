/**
 * Transactions and participants: the purchase, its milestones, and the agents and title companies granted a view.
 * Methods of ReferenceRouter (src/protocol/router.ts), kept in their own module; they share the router's state.
 */
import { z } from "zod";
import { SignedMandate } from "../mandates";
import { mandateBasics, type MandateClaimsT } from "../mandates";
import { PurchaseTransaction, MILESTONES } from "../transaction";
import { participantLink } from "../shopper";
import type { ReferenceRouter } from "../router";
import { zodIssues } from "../../core/primitives";
import { instant } from "../../core/primitives";

export const transactionMethods = {
  // ---------------------------------------------------------------- transactions and participants

  /** The shopper records a purchase (or refinance) and its parties. Replaces an earlier version of the same transaction. */
  putTransaction(this: ReferenceRouter, input: z.input<typeof PurchaseTransaction>): string[] {
    const parsed = PurchaseTransaction.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const t = parsed.data, prior = this.transactions.get(t.id);
    if (prior && prior.householdRef !== t.householdRef) return ["a transaction with that id belongs to another household"];
    if (t.prequalificationId && this.prequalifications.get(t.prequalificationId)?.householdRef !== t.householdRef) return ["the prequalification isn't this household's"];
    // an application the router knows must be this household's: its milestones and views would otherwise reach another's buyers
    const known = [...this.shared.values()].filter((x) => x.application.id === t.applicationId);
    if (t.applicationId && known.length && !known.some((x) => x.application.householdRef === t.householdRef)) return ["the application isn't this household's"];
    this.transactions.set(t.id, { ...t, milestones: prior?.milestones.length && !t.milestones.length ? prior.milestones : t.milestones });
    return [];
  },

  /**
   * A milestone in the transaction, from the shopper, a provider, or a participant. A participant named by its party id
   * needs a live grant that includes milestones (the protocol's operations always name it).
   */
  addMilestone(this: ReferenceRouter, transactionId: string, kind: (typeof MILESTONES)[number], by: "shopper" | "provider" | "participant", participantId?: string): string[] {
    const t = this.transactions.get(transactionId);
    if (!t) return ["unknown transaction"];
    if (by === "participant" && participantId !== undefined && !this.participantView(transactionId, participantId)?.milestones) return [`${participantId}'s grant doesn't include milestones`];
    if (!MILESTONES.includes(kind)) return [`${kind} isn't a milestone`];
    t.milestones.push({ kind, at: this.o.now(), by });
    if (kind === "closed") t.status = "closed";
    if (kind === "cancelled") t.status = "cancelled";
    return [];
  },

  /**
   * Buyers grant a participant access, each with their own participant_access mandate. Milestones, letters and the
   * contract need one buyer's grant; each document needs a grant from every person whose data it holds. The participant
   * is sent a link to their view, at the email the transaction gives for them.
   */
  grantParticipant(this: ReferenceRouter, transactionId: string, mandates: z.infer<typeof SignedMandate>[]): string[] {
    const t = this.transactions.get(transactionId);
    if (!t) return ["unknown transaction"];
    if (!this.liveKeyring()) return ["no person keys to verify the grant"];
    const grants: Extract<MandateClaimsT, { type: "participant_access" }>[] = [];
    for (const m of mandates) {
      const v = this.check(m);
      if (!v.ok) return [v.message.content];
      const c = v.claims, basics = mandateBasics(c, ["participant_access"], t.householdRef, this.o.now()).map((x) => x.content);
      if (basics.length || c.type !== "participant_access") return basics;
      if (c.transactionId !== t.id) return ["the grant is for another transaction"];
      if (!t.buyers.some((b) => b.personId === c.personId)) return [`${c.personId} isn't a buyer in this transaction`];
      if (this.revokedMandates.has(c.id)) return ["that grant was withdrawn"];
      { const taken = this.claimConsent(c); if (taken) return [taken]; } grants.push(c);
    }
    const pids = new Set(grants.map((g) => g.participantId));
    if (pids.size !== 1) return ["grant one participant at a time"];
    const pid = [...pids][0], party = t.parties.find((x) => x.id === pid);
    if (!party) return [`${pid} isn't a party to this transaction`];
    const docIds = new Set(grants.flatMap((g) => g.documentIds ?? []));
    for (const id of docIds) {
      const held = this.documents.get(id);
      if (!held || held.householdRef !== t.householdRef) return [`${id} isn't one of this household's documents`];
      const people = held.doc.people ?? (held.doc.subject?.personId ? [held.doc.subject.personId] : []);
      const missing = people.filter((person) => !grants.some((g) => g.personId === person && g.documentIds?.includes(id)));
      if (missing.length) return [`${id} holds ${missing.join(", ")}'s data, who hasn't granted it`];
    }
    const key = `${t.id}|${pid}`, prev = this.participantGrants.get(key);
    const expiresAt = grants.map((g) => g.expiresAt).sort((a, b) => instant(a) - instant(b))[0];
    this.participantGrants.set(key, { transactionId: t.id, participantId: pid, scopes: new Set([...(prev && !prev.revokedAt ? prev.scopes : []), ...grants.flatMap((g) => g.scopes)]),
      documentIds: new Set([...(prev && !prev.revokedAt ? prev.documentIds : []), ...docIds]), mandateIds: [...(prev && !prev.revokedAt ? prev.mandateIds : []), ...grants.map((g) => g.id)], expiresAt });
    // a participant is recorded under a record id of its own, participant:<transaction>:<party>, in grants and the audit trail
    const holder = `participant:${t.id}:${pid}`;
    for (const id of docIds) this.documentGrants.set(`${holder}|${id}`, { providerId: holder, documentId: id, consentIds: grants.filter((g) => g.documentIds?.includes(id)).map((g) => g.id), expiresAt, updates: "none" });
    if (party.email) this.o.notify("email", party.email, "You've been given access to a transaction", `The buyers gave you access to their ${t.kind}. See it: ${participantLink(this.o.replySecret, this.o.portalUrl, t.id, pid, expiresAt)}`);
    return [];
  },

  /** What a participant sees: only the scopes the buyers granted, while the grant lasts. */
  participantView(this: ReferenceRouter, transactionId: string, participantId: string) {
    const g = this.participantGrants.get(`${transactionId}|${participantId}`), t = this.transactions.get(transactionId);
    if (!g || !t || g.revokedAt || instant(g.expiresAt) <= instant(this.o.now())) return undefined;
    const party = t.parties.find((x) => x.id === participantId)!;
    return {
      transactionId, kind: t.kind, status: t.status, you: { id: party.id, role: party.role }, ...(t.property ? { property: t.property } : {}),
      ...(g.scopes.has("milestones") ? { milestones: t.milestones } : {}),
      ...(g.scopes.has("contract") && t.contract ? { contract: t.contract, sellers: t.sellers } : {}),
      ...(g.scopes.has("letters") ? { letters: [...this.letters.values()].filter((l) => l.prequalificationId === t.prequalificationId) } : {}),
      ...(g.scopes.has("documents") ? { documents: [...g.documentIds].map((id) => ({ documentId: id, kind: this.documents.get(id)?.doc.kind, fetch: this.documentLink(id) })) } : {}),
    };
  },

  /** A participant fetches a document the buyers granted them, through the holder; logged like any fetch. */
  participantFetchDocument(this: ReferenceRouter, transactionId: string, participantId: string, documentId: string) {
    const g = this.participantGrants.get(`${transactionId}|${participantId}`);
    if (!g || g.revokedAt || !g.scopes.has("documents") || !g.documentIds.has(documentId)) return undefined;
    return this.fetchDocument(`participant:${transactionId}:${participantId}`, documentId);
  },
};
