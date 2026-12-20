/**
 * Closing (under review): Closing Disclosures, changed circumstances, the closing, wire instructions, and the closing view.
 * Methods of ReferenceRouter (src/protocol/router.ts), kept in their own module; they share the router's state.
 */
import { z } from "zod";
import { ClosingDisclosure, ChangedCircumstance, Closing, WireInstructions, verifyWireInstructions, earliestConsummation, toleranceCure, rescissionEnds } from "../closing";
import type { ReferenceRouter } from "../router";
import { zodIssues } from "../../core/primitives";

export const closingMethods = {

  /** A Closing Disclosure for an application shared with the provider: numbered in order; electronic delivery under the borrowers' E-SIGN consents. */
  issueClosingDisclosure(this: ReferenceRouter, input: z.input<typeof ClosingDisclosure>): string[] {
    const parsed = ClosingDisclosure.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const c = parsed.data;
    if (!this.sharedWith(c.applicationId, c.providerId)) return [`${c.applicationId} wasn't shared with ${c.providerId}`];
    { const taken = this.takenBy(this.closingDisclosures, c.id, c.providerId, c.applicationId); if (taken) return [taken]; }
    const last = Math.max(0, ...[...this.closingDisclosures.values()].filter((x) => x.applicationId === c.applicationId).map((x) => x.version));
    if (c.version !== last + 1) return [`the next Closing Disclosure is version ${last + 1}`];
    { const why = c.delivery.method === "electronic" ? this.esignCovers(c.delivery.esignConsentIds!, c.providerId, c.applicationId, ["disclosure"]) : undefined; if (why) return [why]; }   // 0.89.0
    this.closingDisclosures.set(c.id, c);
    this.audit(c.providerId, "closing_disclosure_issued", { applicationId: c.applicationId, actor: { role: "provider", id: c.providerId }, refs: { closingDisclosureId: c.id, version: c.version, delivery: c.delivery.method } });
    return [];
  },

  /** A changed circumstance, and the revised Loan Estimate it led to, for an application shared with the provider. */
  recordChangedCircumstance(this: ReferenceRouter, input: z.input<typeof ChangedCircumstance>): string[] {
    const parsed = ChangedCircumstance.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const c = parsed.data;
    if (!this.sharedWith(c.applicationId, c.providerId)) return [`${c.applicationId} wasn't shared with ${c.providerId}`];
    { const taken = this.takenBy(this.changedCircumstances, c.id, c.providerId, c.applicationId); if (taken) return [taken]; }
    this.changedCircumstances.set(c.id, c);
    this.audit(c.providerId, "changed_circumstance_recorded", { applicationId: c.applicationId, actor: { role: "provider", id: c.providerId }, refs: { changedCircumstanceId: c.id, reason: c.reason, learnedAt: c.learnedAt } });
    return [];
  },

  /** The closing: scheduled, rescheduled, completed, cancelled; funded. Scheduling, closing and funding are milestones. */
  scheduleClosing(this: ReferenceRouter, input: z.input<typeof Closing>): string[] {
    const parsed = Closing.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const c = parsed.data, prev = this.closings.get(c.id);
    if (!this.sharedWith(c.applicationId, c.providerId)) return [`${c.applicationId} wasn't shared with ${c.providerId}`];
    { const taken = this.takenBy(this.closings, c.id, c.providerId, c.applicationId); if (taken) return [taken]; }
    this.closings.set(c.id, c);
    this.audit(c.providerId, "closing_updated", { applicationId: c.applicationId, actor: { role: "provider", id: c.providerId }, refs: { closingId: c.id, status: c.status, scheduledAt: c.scheduledAt, ...(c.consummatedAt ? { consummatedAt: c.consummatedAt } : {}) } });
    if (!prev || prev.scheduledAt !== c.scheduledAt) this.milestoneFor(c.applicationId, "closing_scheduled", "provider");
    if (c.status === "completed" && prev?.status !== "completed") this.milestoneFor(c.applicationId, "closed", "provider");
    if (c.fundedAt && !prev?.fundedAt) this.milestoneFor(c.applicationId, "funded", "provider");
    return [];
  },

  /**
   * Wire instructions from the transaction's settlement agent (or escrow officer, or closing attorney), signed with a
   * key of its institution. The buyers are told; a new version that changes where the money goes is flagged to them
   * as a warning, at once, on every channel.
   */
  issueWireInstructions(this: ReferenceRouter, input: z.input<typeof WireInstructions>): string[] {
    const parsed = WireInstructions.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const w = parsed.data, t = this.transactions.get(w.transactionId);
    if (!t) return ["unknown transaction"];
    const party = t.parties.find((x) => x.id === w.issuedBy.partyId);
    if (!party || !["settlement_agent", "escrow_officer", "closing_attorney"].includes(party.role) || party.institutionId !== w.issuedBy.institutionId)
      return ["wire instructions come only from the transaction's settlement agent, escrow officer, or closing attorney"];
    const issues = verifyWireInstructions(input, this.o.providerKeys?.[w.issuedBy.institutionId]?.keys, this.o.now());   // as received: unknown fields refused, not dropped
    if (issues.length) return issues;
    const history = this.wires.get(t.id) ?? [], prev = history.at(-1);
    if (prev && w.version !== prev.version + 1) return [`the next version is ${prev.version + 1}`];
    if (!prev && w.version !== 1) return ["the first version is 1"];
    this.wires.set(t.id, [...history, w]);
    const changed = prev && (prev.beneficiary.accountNumber !== w.beneficiary.accountNumber || prev.beneficiary.routingNumber !== w.beneficiary.routingNumber || prev.beneficiary.name !== w.beneficiary.name);
    if (t.requestId) this.tellShopper(changed ? "wire_instructions.changed" : "wire_instructions.issued", t.requestId, { lender: w.issuedBy.name, onlyPersonIds: t.buyers.map((b) => b.personId) });
    return [];
  },

  /**
   * The closing as the borrowers see it, with indicative dates (counted in the specific business days of 1026.2(a)(6))
   * and warnings. Not a compliance determination.
   */
  closingView(this: ReferenceRouter, applicationId: string, o: { loanEstimateDeliveredAt?: string; loanEstimateFees?: { key: string; tolerance: "zero" | "ten_percent" | "unlimited"; amountCents: number }[] } = {}) {
    const cds = [...this.closingDisclosures.values()].filter((c) => c.applicationId === applicationId).sort((a, b) => a.version - b.version);
    const ccs = [...this.changedCircumstances.values()].filter((c) => c.applicationId === applicationId);
    const closing = [...this.closings.values()].find((c) => c.applicationId === applicationId && c.status !== "cancelled");
    const revised = ccs.flatMap((c) => (c.revisedLoanEstimate ? [c.revisedLoanEstimate.delivery] : []));
    const earliest = earliestConsummation({ loanEstimateDeliveredAt: o.loanEstimateDeliveredAt, revisedLoanEstimates: revised, closingDisclosures: cds, timeZone: closing?.timeZone });
    const warnings: string[] = [];
    if (closing && earliest.date && closing.scheduledAt.slice(0, 10) < earliest.date) warnings.push(`the closing is scheduled for ${closing.scheduledAt.slice(0, 10)}, before the waiting periods allow (${earliest.date})`);
    const firstCd = cds[0];
    for (const c of ccs) if (c.revisedLoanEstimate && firstCd && c.revisedLoanEstimate.delivery.at.slice(0, 10) >= firstCd.issuedAt.slice(0, 10)) warnings.push(`a revised Loan Estimate (${c.id}) was provided on or after the Closing Disclosure (1026.19(e)(4)(ii))`);
    const latest = cds.at(-1);
    const cure = latest && o.loanEstimateFees ? toleranceCure(o.loanEstimateFees, latest.fees) : undefined;
    for (const m of cure?.bucketMismatches ?? []) warnings.push(`${m.key} is a ${m.loanEstimate} fee on the Loan Estimate and a ${m.closingDisclosure} fee on the Closing Disclosure; judged as ${m.judgedAs}`);
    if (cure && cure.totalCents > 0) warnings.push(`fees exceed the tolerances by ${cure.totalCents} cents: a refund may be owed within 60 days after consummation (1026.19(f)(2)(v))`);
    // the right to rescind runs from the notice: with none recorded, no end is reported, and the gap is a warning
    const rescindable = closing?.consummatedAt && closing.primaryResidence && closing.purpose !== "purchase";
    if (rescindable && !closing!.rescissionNoticeAt) warnings.push("no rescission notice is recorded, so the right to rescind hasn't started running");
    const rescission = rescindable && closing!.rescissionNoticeAt
      ? rescissionEnds({ consummatedAt: closing!.consummatedAt!, rescissionNoticeAt: closing!.rescissionNoticeAt, materialDisclosuresAt: closing!.materialDisclosuresAt }, closing!.timeZone) : undefined;
    const t = closing?.transactionId ? this.transactions.get(closing.transactionId) : undefined;
    return { underReview: true, applicationId, closingDisclosures: cds.map((c) => ({ id: c.id, version: c.version, apr: c.apr, cashToCloseCents: c.cashToCloseCents, revision: c.revision ?? null })),
      changedCircumstances: ccs.map((c) => ({ id: c.id, reason: c.reason, learnedAt: c.learnedAt, revisedLoanEstimate: !!c.revisedLoanEstimate })),
      closing: closing ?? null, earliestConsummation: earliest, ...(cure ? { toleranceCure: cure } : {}), ...(rescission ? { rescissionEnds: rescission } : {}),
      wireInstructions: t ? (this.wires.get(t.id) ?? []).map((w) => ({ version: w.version, issuedBy: w.issuedBy.name, validUntil: w.validUntil })) : [], warnings };
  },
};
