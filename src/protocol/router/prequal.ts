/**
 * Prequalification, preapproval, and letters: asked for, issued, withdrawn, and the letters an offer carries.
 * Methods of ReferenceRouter (src/protocol/router.ts), kept in their own module; they share the router's state.
 */
import { z } from "zod";
import { SignedMandate } from "../mandates";
import { mandateBasics, type MandateClaimsT } from "../mandates";
import { Prequalification, PrequalLetter, verifyLetter, letterFitsIssues, financedFeeIssues } from "../prequal";
import type { ReferenceRouter } from "../router";
import { zodIssues } from "../../core/primitives";
import { instant } from "../../core/primitives";

export const prequalMethods = {
  // ---------------------------------------------------------------- prequalification, preapproval, letters

  /**
   * The shopper asks a provider to prequalify (or preapprove) the borrowers. Each person shares their data with a
   * data-sharing consent naming the provider and this prequalification, and authorizes any credit pull with their own
   * credit_authorization (a hard pull with the person present). The provider gets prequalification.requested with a
   * link; the data is fetched through the API under the consents, never sent in the event.
   */
  requestPrequalification(this: ReferenceRouter, ask: { id: string; providerId: string; householdRef: string; people: string[]; level: "prequalified" | "preapproved"; requestId?: string },
    consents: z.infer<typeof SignedMandate>[]): string[] {
    const p = this.profiles.get(ask.providerId);
    if (!p) return [`${ask.providerId} has no profile`];
    if (this.prequalAsks.has(ask.id) || this.prequalifications.has(ask.id)) return ["a prequalification with that id exists"];
    if (!this.liveKeyring()) return ["no person keys to verify consent"];
    const shares: Extract<MandateClaimsT, { type: "data_sharing_consent" }>[] = [], pulls: Record<string, "soft" | "hard" | undefined> = {};
    for (const m of consents) {
      const v = this.check(m);
      if (!v.ok) return [v.message.content];
      const c = v.claims, basics = mandateBasics(c, ["data_sharing_consent", "credit_authorization"], ask.householdRef, this.o.now()).map((x) => x.content);
      if (basics.length) return basics;
      if (this.revokedMandates.has(c.id)) return ["that consent was withdrawn"];
      if (c.type === "data_sharing_consent") {
        if (c.providerId !== ask.providerId || c.prequalificationId !== ask.id) return [`${c.personId}'s consent names a different provider or prequalification`];
        { const taken = this.claimConsent(c); if (taken) return [taken]; } shares.push(c);
      } else if (c.type === "credit_authorization") {
        if (c.providerId !== ask.providerId || (c.prequalificationId && c.prequalificationId !== ask.id)) return [`${c.personId}'s credit authorization names a different provider or prequalification`];
        if (c.pull === "hard" && !c.humanPresent) return [`a hard pull needs ${c.personId} present`];
        pulls[c.personId] = c.pull === "hard" || pulls[c.personId] === "hard" ? "hard" : "soft";
        { const taken = this.claimConsent(c); if (taken) return [taken]; } this.creditAuths.set(c.id, c);
      }
    }
    const missing = ask.people.filter((x) => !shares.some((c) => c.personId === x));
    if (missing.length) return [`${missing.join(", ")} hasn't consented to sharing their data for this`];
    if (ask.level === "preapproved" && ask.people.some((x) => !pulls[x])) return ["a preapproval needs each borrower to authorize a credit pull"];
    this.prequalAsks.set(ask.id, { ...ask, pulls, consentIds: shares.map((c) => c.id), askedAt: this.o.now() });
    this.dispatch(p, this.event("prequalification.requested", { providerId: ask.providerId, ...(ask.requestId ? { requestId: ask.requestId } : {}) },
      { prequalificationId: ask.id, level: ask.level, borrowers: ask.people.length, fetch: `${this.o.portalUrl}/prequalifications/${encodeURIComponent(ask.id)}` }));
    return [];
  },

  /**
   * The provider issues the prequalification (or preapproval) it was asked for, at the level asked or lower. Its basis
   * can't claim a credit pull the borrowers didn't authorize. The shopper is told.
   */
  issuePrequalification(this: ReferenceRouter, input: z.input<typeof Prequalification>): string[] {
    const parsed = Prequalification.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const q = parsed.data, ask = this.prequalAsks.get(q.id);
    if (!ask) return ["no prequalification was asked for with that id"];
    if (ask.providerId !== q.providerId || ask.householdRef !== q.householdRef) return ["it isn't the prequalification asked of this provider"];
    if (q.people.some((x) => !ask.people.includes(x))) return ["it covers someone who didn't ask"];
    if (ask.level === "prequalified" && q.level === "preapproved") return ["a prequalification was asked for, not a preapproval"];
    if (q.basis.credit === "hard_pull" && q.people.some((x) => ask.pulls[x] !== "hard")) return ["a hard pull wasn't authorized by every borrower"];
    if (q.basis.credit === "soft_pull" && q.people.some((x) => !ask.pulls[x])) return ["a credit pull wasn't authorized by every borrower"];
    this.prequalifications.set(q.id, q);
    this.prequalAsks.delete(q.id);
    if (q.requestId) this.tellShopper("prequalification.issued", q.requestId, { lender: this.institutions.get(q.providerId)?.legalName, onlyPersonIds: q.people });
    return [];
  },

  /** The provider withdraws a prequalification (credit changed, say); letters from it stop fitting it. */
  withdrawPrequalification(this: ReferenceRouter, id: string, providerId: string): string[] {
    const q = this.prequalifications.get(id);
    if (!q || q.providerId !== providerId) return ["no such prequalification from this provider"];
    q.status = "withdrawn";
    return [];
  },

  /**
   * The shopper asks for a letter for one offer: a property (or to be determined) and a price, with a loan amount, up
   * to what they're approved for. The provider gets letter.requested.
   */
  requestLetter(this: ReferenceRouter, letterId: string, prequalificationId: string, offer: { purchasePriceCents: number; loanAmountCents: number; property: unknown }, householdRef?: string): string[] {
    const q = this.prequalifications.get(prequalificationId);
    if (!q) return ["no such prequalification"];
    if (q.status !== "active" || instant(q.expiresAt) <= instant(this.o.now())) return [`the prequalification is ${q.status === "active" ? "expired" : q.status}`];
    if (offer.loanAmountCents > q.maxLoanAmountCents) return ["the loan amount is over what's approved"];
    if (q.maxPurchasePriceCents != null && offer.purchasePriceCents > q.maxPurchasePriceCents) return ["the price is over what's approved"];
    // 0.90.1: less the upfront fee the prequalification says is financed into the loan (a VA funding fee, USDA's guarantee
    // fee), as the letter itself allows; at most that fee, and at most 5% of the offer's base loan
    { const fee = financedFeeIssues(offer.loanAmountCents, offer.purchasePriceCents, q.financedFeeCents); if (fee.length) return fee; }
    // a letter id is one letter: an ask can't replace another prequalification's, or one already issued
    if (this.letters.has(letterId)) return [`letter ${letterId} has already been issued`];
    const asked = this.letterAsks.get(letterId);
    if (asked && asked.prequalificationId !== prequalificationId) return [`letter ${letterId} was asked for under another prequalification`];
    if (householdRef !== undefined && q.householdRef !== householdRef) return ["the prequalification is another household's"];
    this.letterAsks.set(letterId, { prequalificationId, ...offer, askedAt: this.o.now() });
    const p = this.profiles.get(q.providerId);
    if (p) this.dispatch(p, this.event("letter.requested", { providerId: q.providerId }, { letterId, prequalificationId, purchasePriceCents: offer.purchasePriceCents, loanAmountCents: offer.loanAmountCents }));
    return [];
  },

  /**
   * The provider issues a signed letter: it verifies against the provider's keys (or its managed host's, where the
   * host may sign letters), matches what was asked, and fits the prequalification. The shopper is told.
   */
  issueLetter(this: ReferenceRouter, input: z.input<typeof PrequalLetter>): string[] {
    const parsed = PrequalLetter.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const l = parsed.data, ask = this.letterAsks.get(l.id), q = this.prequalifications.get(l.prequalificationId);
    if (!ask || ask.prequalificationId !== l.prequalificationId) return ["no letter was asked for with that id"];
    if (!q) return ["no such prequalification"];
    const k = this.o.providerKeys?.[l.providerId];
    if (!k) return [`no keys on file for ${l.providerId}`];
    const issues = [...verifyLetter(input, k.keys, k.host, this.o.now()), ...letterFitsIssues(l, q, this.o.now())];   // as received: unknown fields refused, not dropped
    if (l.purchasePriceCents !== ask.purchasePriceCents || l.loanAmountCents !== ask.loanAmountCents) issues.push("the letter's amounts aren't the ones asked for");
    if (issues.length) return issues;
    this.letters.set(l.id, l);
    this.letterAsks.delete(l.id);
    if (q.requestId) this.tellShopper("letter.issued", q.requestId, { lender: l.lender.name, onlyPersonIds: q.people });
    return [];
  },
};
