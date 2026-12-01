/**
 * Underwriting: credit authorizations and reports, verifications, AUS findings, appraisals, status, rate locks, and the borrowers' view.
 * Methods of ReferenceRouter (src/protocol/router.ts), kept in their own module; they share the router's state.
 */
import { z } from "zod";
import { SignedMandate } from "../mandates";
import { mandateBasics } from "../mandates";
import { MILESTONES } from "../transaction";
import { CreditReport, Verification, UnderwritingFindings, Appraisal, RateLock, appraisalCopyDue, type RateLockT } from "../underwriting";
import { ApplicationStatus } from "../../core/shopper";
import type { ReferenceRouter } from "../router";
import { zodIssues } from "../../core/primitives";

export const underwritingMethods = {
  /** A borrower authorizes a provider to pull their credit (credit_authorization; a hard pull with the person present). */
  authorizeCredit(this: ReferenceRouter, mandate: z.infer<typeof SignedMandate>, householdRef: string): string[] {
    if (!this.liveKeyring()) return ["no person keys to verify the authorization"];
    const v = this.check(mandate);
    if (!v.ok) return [v.message.content];
    const c = v.claims, problems = mandateBasics(c, ["credit_authorization"], householdRef, this.o.now()).map((m) => m.content);
    if (problems.length || c.type !== "credit_authorization") return problems;
    if (this.revokedMandates.has(c.id)) return ["that authorization was withdrawn"];
    if (c.pull === "hard" && !c.humanPresent) return ["a hard pull needs the person present"];
    { const taken = this.claimConsent(c); if (taken) return [taken]; } this.creditAuths.set(c.id, c);
    return [];
  },

  /**
   * A provider records a credit report it pulled. Each person on it needs their own authorization among the report's,
   * for this provider, covering the pull (a hard pull needs a hard authorization), unexpired and unwithdrawn when pulled,
   * and for this application or prequalification. The household can list every pull (creditInquiries).
   */
  recordCreditReport(this: ReferenceRouter, input: z.input<typeof CreditReport>): string[] {
    const parsed = CreditReport.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const r = parsed.data, problems: string[] = [];
    if (r.applicationId && !this.sharedWith(r.applicationId, r.providerId)) return [`${r.applicationId} wasn't shared with ${r.providerId}`];
    { const taken = this.takenBy(this.creditReports, r.id, r.providerId, r.applicationId); if (taken) return [taken]; }
    if (r.prequalificationId && !this.prequalifications.has(r.prequalificationId) && !this.prequalAsks.has(r.prequalificationId)) return ["no such prequalification"];
    for (const person of r.people) {
      const ok = r.authorizationIds.map((id) => this.creditAuths.get(id)).some((a) => a && a.personId === person && a.providerId === r.providerId && !this.revokedMandates.has(a.id)
        && (r.pull === "soft" || a.pull === "hard") && Date.parse(a.issuedAt) <= Date.parse(r.pulledAt) && Date.parse(r.pulledAt) < Date.parse(a.expiresAt)
        && (!a.applicationId || a.applicationId === r.applicationId) && (!a.prequalificationId || a.prequalificationId === r.prequalificationId));
      if (!ok) problems.push(`${person} didn't authorize a ${r.pull} pull by ${r.providerId} for this`);
    }
    if (problems.length) return problems;
    this.creditReports.set(r.id, r);
    this.audit(r.providerId, "credit_pulled", { ...(r.applicationId ? { applicationId: r.applicationId } : {}), actor: { role: "provider", id: r.providerId }, refs: { reportId: r.id, pull: r.pull, pulledAt: r.pulledAt, authorizations: r.authorizationIds.join(" ") } });
    return [];
  },

  /** Every credit pull on a household's people, for them to see. */
  creditInquiries(this: ReferenceRouter, householdRef: string) {
    const people = new Set([...this.creditAuths.values()].filter((a) => a.subject === householdRef).map((a) => a.personId));
    return [...this.creditReports.values()].filter((r) => r.people.some((p) => people.has(p))).map((r) => ({ id: r.id, providerId: r.providerId, pull: r.pull, bureaus: r.bureaus, pulledAt: r.pulledAt, people: r.people }));
  },

  /** A provider records how it verified something about a borrower on an application shared with it, under that borrower's consent. */
  recordVerification(this: ReferenceRouter, input: z.input<typeof Verification>): string[] {
    const parsed = Verification.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const v = parsed.data, s = this.sharedWith(v.applicationId, v.providerId);
    if (!s) return [`${v.applicationId} wasn't shared with ${v.providerId}`];
    { const taken = this.takenBy(this.verifications, v.id, v.providerId, v.applicationId); if (taken) return [taken]; }
    if (s.application.applicants && !s.application.applicants.some((a) => a.personId === v.personId)) return [`${v.personId} isn't an applicant`];
    if (s.application.applicants && !s.consentIds.some((id) => this.consentBy.get(id) === v.personId)) return [`${v.personId} hasn't consented to sharing their data with ${v.providerId}`];
    this.verifications.set(v.id, v);
    return [];
  },

  /** Automated underwriting findings for an application shared with the provider; each run numbered after the last for that system. */
  recordFindings(this: ReferenceRouter, input: z.input<typeof UnderwritingFindings>): string[] {
    const parsed = UnderwritingFindings.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const f = parsed.data;
    if (!this.sharedWith(f.applicationId, f.providerId)) return [`${f.applicationId} wasn't shared with ${f.providerId}`];
    { const taken = this.takenBy(this.findings, f.id, f.providerId, f.applicationId); if (taken) return [taken]; }
    const last = Math.max(0, ...[...this.findings.values()].filter((x) => x.applicationId === f.applicationId && x.system === f.system).map((x) => x.submission));
    if (f.submission !== last + 1) return [`the next ${f.system} submission is ${last + 1}`];
    this.findings.set(f.id, f);
    return [];
  },

  /** Problems with conditions that say they came from automated underwriting: the findings exist, for this application, with that condition. */
  conditionSourceIssues(this: ReferenceRouter, applicationId: string, conditions: { key: string; source?: { kind: string; findingsId?: string; conditionKey?: string } }[]): string[] {
    return conditions.filter((c) => c.source?.kind === "automated_underwriting").flatMap((c) => {
      const f = this.findings.get(c.source!.findingsId!);
      if (!f || f.applicationId !== applicationId) return [`${c.key} points to findings this application doesn't have`];
      return f.conditions.some((x) => x.key === c.source!.conditionKey) ? [] : [`${c.key} points to a condition the findings don't raise`];
    });
  },

  /**
   * The provider records the appraisal's progress. An electronic copy names E-SIGN consents the borrowers gave this
   * provider. Ordering and receiving it are transaction milestones.
   */
  updateAppraisal(this: ReferenceRouter, input: z.input<typeof Appraisal>): string[] {
    const parsed = Appraisal.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const a = parsed.data;
    if (!this.sharedWith(a.applicationId, a.providerId)) return [`${a.applicationId} wasn't shared with ${a.providerId}`];
    { const taken = this.takenBy(this.appraisals, a.id, a.providerId, a.applicationId); if (taken) return [taken]; }
    if (a.copyDelivered?.method === "electronic" && a.copyDelivered.esignConsentIds!.some((id) => this.esignConsents.get(id)?.providerId !== a.providerId))
      return ["an electronic copy goes only under E-SIGN consents the borrowers gave this provider, still in force"];
    const prev = this.appraisals.get(a.id);
    this.appraisals.set(a.id, a);
    if (a.status === "ordered" && !prev) this.milestoneFor(a.applicationId, "appraisal_ordered", "provider");
    if (["received", "reviewed"].includes(a.status) && !["received", "reviewed"].includes(prev?.status ?? "")) this.milestoneFor(a.applicationId, "appraisal_received", "provider");
    return [];
  },

  /**
   * The provider reports an application's status (processing, submitted to underwriting, conditionally approved, clear
   * to close, closing scheduled, closed, funded...). Statuses that are transaction milestones become milestones.
   */
  updateApplicationStatus(this: ReferenceRouter, applicationId: string, providerId: string, status: z.infer<typeof ApplicationStatus>): string[] {
    if (!ApplicationStatus.safeParse(status).success) return [`${status} isn't an application status`];
    if (!this.sharedWith(applicationId, providerId)) return [`${applicationId} wasn't shared with ${providerId}`];
    this.applicationStatus.set(applicationId, [...(this.applicationStatus.get(applicationId) ?? []), { status, at: this.o.now(), providerId }]);
    this.audit(providerId, "status_changed", { applicationId, actor: { role: "provider", id: providerId }, refs: { status } });
    const asMilestone = ({ submitted_to_underwriting: "application_submitted", conditionally_approved: "conditionally_approved", clear_to_close: "clear_to_close",
      closing_scheduled: "closing_scheduled", closed: "closed", funded: "funded" } as Record<string, (typeof MILESTONES)[number]>)[status];
    if (asMilestone) this.milestoneFor(applicationId, asMilestone, "provider");
    return [];
  },

  /** The provider records a lock the borrower accepted. */
  recordLock(this: ReferenceRouter, input: z.input<typeof RateLock>): string[] {
    const parsed = RateLock.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const l = parsed.data;
    if (l.applicationId && !this.sharedWith(l.applicationId, l.providerId)) return [`${l.applicationId} wasn't shared with ${l.providerId}`];
    { const taken = this.takenBy(this.locks, l.id, l.providerId, l.applicationId); if (taken) return [taken]; }
    // one live lock per application, as the shopper's side holds: a loan closes on one rate
    const now = this.o.now(), live = l.applicationId && l.status === "active" ? [...this.locks.values()].find((x) => x.id !== l.id && x.applicationId === l.applicationId && x.status === "active" && Date.parse(x.expiresAt) > Date.parse(now)) : undefined;
    if (live) return [`${l.applicationId} already has a live lock (${live.id}, until ${live.expiresAt}): record its expiry or cancellation first`];
    this.locks.set(l.id, l);
    this.audit(l.providerId, "lock_recorded", { ...(l.applicationId ? { applicationId: l.applicationId } : {}), actor: { role: "provider", id: l.providerId }, refs: { lockId: l.id, noteRate: l.noteRate, expiresAt: l.expiresAt } });
    return [];
  },

  /**
   * A change to a lock. One that costs the borrower, moves points, or changes the rate (an extension with a fee, a
   * float-down, a relock) needs a borrower's lock_change mandate with exactly those terms; a free extension doesn't.
   * Expiry and cancellation are recorded as they happen.
   */
  changeLock(this: ReferenceRouter, lockId: string, providerId: string, change: RateLockT["changes"][number], mandate?: z.infer<typeof SignedMandate>, householdRef?: string): string[] {
    const l = this.locks.get(lockId);
    if (!l || l.providerId !== providerId) return ["no such lock from this provider"];
    if (l.status !== "active") return [`the lock is ${l.status}`];
    const needsConsent = (change.costCents ?? 0) > 0 || (change.pointsChange ?? 0) !== 0 || change.noteRate != null;
    if (["extended", "relocked"].includes(change.kind) && !change.expiresAt) return [`a ${change.kind} lock has a new expiry`];
    if (needsConsent) {
      if (!mandate || !householdRef || !this.liveKeyring()) return ["this change costs the borrower or changes the rate: it needs their lock_change mandate"];
      const v = this.check(mandate, providerId);
      if (!v.ok) return [v.message.content];
      const c = v.claims, basics = mandateBasics(c, ["lock_change"], householdRef, this.o.now()).map((m) => m.content);
      if (basics.length || c.type !== "lock_change") return basics;
      if (this.spentMandates.has(c.id)) return ["that lock change mandate was already used"];
      if (this.revokedMandates.has(c.id)) return ["that lock change mandate was withdrawn"];
      if (c.lockId !== lockId || c.change !== change.kind || c.newExpiresAt !== change.expiresAt || c.noteRate !== change.noteRate || (c.costCents ?? 0) !== (change.costCents ?? 0) || (c.pointsChange ?? 0) !== (change.pointsChange ?? 0))
        return ["the borrower agreed to different terms"];
      change = { ...change, mandateId: c.id };
      this.spentMandates.add(c.id);
    }
    l.changes.push({ ...change, at: change.at ?? this.o.now() });
    if (change.expiresAt) l.expiresAt = change.expiresAt;
    if (change.noteRate != null) l.noteRate = change.noteRate;
    if (change.kind === "expired") l.status = "expired";
    if (change.kind === "cancelled") l.status = "cancelled";
    this.audit(providerId, "lock_changed", { ...(l.applicationId ? { applicationId: l.applicationId } : {}), actor: { role: "provider", id: providerId }, refs: { lockId, change: change.kind, ...(change.mandateId ? { mandateId: change.mandateId } : {}) } });
    return [];
  },

  underwritingView(this: ReferenceRouter, applicationId: string) {
    const t = [...this.transactions.values()].find((x) => x.applicationId === applicationId);
    return {
      applicationId, status: this.applicationStatus.get(applicationId)?.at(-1)?.status, statusHistory: this.applicationStatus.get(applicationId) ?? [],
      creditReports: [...this.creditReports.values()].filter((r) => r.applicationId === applicationId).map((r) => ({ id: r.id, pull: r.pull, bureaus: r.bureaus, pulledAt: r.pulledAt })),
      verifications: [...this.verifications.values()].filter((v) => v.applicationId === applicationId).map((v) => ({ personId: v.personId, kind: v.kind, method: v.method, result: v.result, verifiedAt: v.verifiedAt })),
      findings: [...this.findings.values()].filter((f) => f.applicationId === applicationId).map((f) => ({ system: f.system, submission: f.submission, recommendation: f.recommendation, conditions: f.conditions.length })),
      appraisals: [...this.appraisals.values()].filter((a) => a.applicationId === applicationId).map((a) => ({ id: a.id, kind: a.kind, status: a.status, copyDelivered: a.copyDelivered ?? null, copy: appraisalCopyDue(a, t?.contract?.closingDate) })),
      // a lock past its expiry with nothing recorded since reads as expired; the record keeps "active", so a relock or
      // extension can still be recorded against it
      locks: [...this.locks.values()].filter((l) => l.applicationId === applicationId)
        .map((l) => (l.status === "active" && Date.parse(l.expiresAt) <= Date.parse(this.o.now()) ? { ...l, status: "expired" as const, expiredBy: "time" as const } : l)),
    };
  },
};
