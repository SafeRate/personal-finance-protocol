/**
 * Audit and examination (under review): the lender's own compliance events, its audit trail, and exam packages.
 * Methods of ReferenceRouter (src/protocol/router.ts), kept in their own module; they share the router's state.
 */
import { AuditEntry, chainEntry, complianceTimeline, LENDER_ACTIONS, type AuditEntryT } from "../audit";
import type { ReferenceRouter } from "../router";
import { buildExamPackage, type ExamPackageT } from "../audit";
import type { SignKey, Signer } from "../signatures";
import { zodIssues } from "../../core/primitives";

export const auditMethods = {

  /**
   * The lender records what it did outside the protocol, for its own trail: a Loan Estimate delivered, a notice of
   * action taken sent, intent to proceed received, data deleted. When it happened is the lender's statement; when it
   * was recorded is the router's.
   */
  recordComplianceEvent(this: ReferenceRouter, providerId: string, applicationId: string, action: (typeof LENDER_ACTIONS)[number], occurredAt: string, refs: AuditEntryT["refs"] = {}): string[] {
    if (!(LENDER_ACTIONS as readonly string[]).includes(action)) return [`${action} isn't something a lender records`];
    if (!this.trails.get(providerId)?.some((e) => e.applicationId === applicationId && e.action === "application_shared")) return [`${applicationId} wasn't shared with ${providerId}`];
    if (Date.parse(occurredAt) > Date.parse(this.o.now())) return ["that hasn't happened yet"];
    const trail = this.trails.get(providerId) ?? [];
    const candidate = AuditEntry.safeParse(chainEntry(trail.at(-1), { at: this.o.now(), providerId, action, applicationId, actor: { role: "provider", id: providerId }, occurredAt, refs }));
    if (!candidate.success) return zodIssues(candidate.error);
    this.audit(providerId, action, { applicationId, actor: { role: "provider", id: providerId }, occurredAt, refs });
    return [];
  },

  /**
   * A lender's trail, for its compliance staff (finance:audit), whole or for one application with its indicative
   * timeline. The read is recorded too, with who read it.
   */
  auditTrail(this: ReferenceRouter, providerId: string, by: string, applicationId?: string) {
    this.audit(providerId, "audit_read", { ...(applicationId ? { applicationId } : {}), actor: { role: "provider", id: by } });
    const trail = this.trails.get(providerId) ?? [];
    const entries = applicationId ? trail.filter((e) => e.applicationId === applicationId) : [...trail];
    return { entries, ...(applicationId ? { timeline: complianceTimeline(trail, applicationId, this.o.now()) } : {}) };
  },

  /**
   * An exam package, for an examiner who asked: every entry in the period, signed with the lender's registry key. The
   * export is then recorded, so the next package shows it. The examiner checks it with verifyExamPackage.
   */
  exportExamPackage(this: ReferenceRouter, meta: { id: string; schemaVersion: string; providerId: string; by: string; request: ExamPackageT["request"]; period: ExamPackageT["period"]; applicationIds?: string[] }, key: SignKey, kid: string, also: Signer[] = []): ExamPackageT {
    const { by, ...m } = meta;
    const pkg = buildExamPackage(this.trails.get(meta.providerId) ?? [], { ...m, generatedAt: this.o.now() }, key, kid, also);
    this.audit(meta.providerId, "exam_exported", { actor: { role: "provider", id: by }, refs: { packageId: pkg.id, authority: pkg.request.authority, reference: pkg.request.reference, entries: pkg.entries.length, headSeq: pkg.head.seq } });
    return pkg;
  },
};
