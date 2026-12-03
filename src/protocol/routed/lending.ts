/**
 * Lending, through the reference router and registry: closing, underwriting, audit and the registry's records.
 *
 * Ownership, on top of the role and scope the provider has already checked:
 *  - a provider acts as itself (principal.subjectId): what it records must name it as the provider, it can't overwrite
 *    another provider's record by reusing its id, and the router's own checks keep it to applications shared with it;
 *  - a shopper acts for its household (principal.subjectId), never for one a body names;
 *  - the closing and underwriting views are for the application's household and the provider it was shared with;
 *  - the audit operations read and export only the calling provider's own trail.
 */
import type { ReferenceRouter } from "../router";
import { RateLock, type RateLockT } from "../underwriting";
import { recordIdOf } from "../registry";
import { SCHEMA_VERSION } from "../../core/primitives";
import { done, type Adapter, type Adapters, type RoutedCtx, type RoutedResult } from "./types";

type Body = Record<string, unknown>;
type Owned = { id: string; providerId: string; applicationId?: string };

/** The caller's id: the provider, household or participant it acts as. The provider only routes non-open operations with a principal. */
const me = (ctx: RoutedCtx) => ctx.principal!.subjectId;

/** A record the provider is issuing: refused as not its own unless it names the caller as its provider. */
const notMine = (ctx: RoutedCtx, what: string, record: { providerId?: unknown }): RoutedResult | undefined =>
  record.providerId === me(ctx) ? undefined : { forbidden: `${what} names ${String(record.providerId)} as its provider, and you are ${me(ctx)}` };

/** A record id another provider already holds: reusing it would replace that provider's record. */
const takenByOther = (ctx: RoutedCtx, what: string, map: Map<string, Owned>, id: string): RoutedResult | undefined => {
  const prev = map.get(id);
  return prev && prev.providerId !== me(ctx) ? { forbidden: `${what} ${id} belongs to another provider` } : undefined;
};

/** Every router record that names an application (what makes an application "known" to the router). */
const recordMaps = (r: ReferenceRouter): Map<string, { applicationId?: string }>[] =>
  [r.closingDisclosures, r.changedCircumstances, r.closings, r.creditReports, r.verifications, r.findings, r.appraisals, r.locks];

/**
 * Who an application belongs to, from the router: the providers it's shared with now (consent in force, not withdrawn),
 * and the household that shared it (from the shared application itself, signed for by its people). A transaction
 * naming the application isn't trusted for this: any household can name any application id in one.
 */
function partiesOf(r: ReferenceRouter, applicationId: string) {
  // the router's own record of who it's between: a withdrawn consent ends a provider's share, an expired one doesn't
  const { householdRef, providers } = r.applicationParties(applicationId), households = new Set(householdRef ? [householdRef] : []);
  const known = providers.length > 0 || r.applicationStatus.has(applicationId) || recordMaps(r).some((m) => [...m.values()].some((x) => x.applicationId === applicationId));
  return { providers, households, known };
}

/** A view of one application: for its household or a provider it's shared with; anyone else is forbidden; unknown is not found. */
const view = (read: (r: ReferenceRouter, b: Body) => unknown): Adapter => (ctx) => {
  const applicationId = ctx.body.applicationId as string, p = ctx.principal!;
  const { providers, households, known } = partiesOf(ctx.router, applicationId);
  if (!known) return { notFound: `no application ${applicationId}` };
  const mine = p.role === "shopper" ? households.has(p.subjectId) : p.role === "provider" ? providers.includes(p.subjectId) : false;
  if (!mine) return { forbidden: `application ${applicationId} isn't yours` };
  return { ok: { view: read(ctx.router, ctx.body) } };
};

/** The claims a mandate carries (after the router has verified it): a JWS's payload, an attested consent's claims, a passkey's claims. */
function claimsOf(m: unknown): { id?: string } {
  const x = m as { format?: string; token?: string; claims?: string };
  try {
    if ((x.format ?? "").startsWith("webauthn")) return JSON.parse(Buffer.from(x.claims!, "base64url").toString());
    const payload = JSON.parse(Buffer.from(x.token!.split(".")[1], "base64url").toString());
    return (x.format ?? "").startsWith("host-attested") ? payload.claims ?? {} : payload;
  } catch { return {}; }
}


const ChangeSchema = RateLock.shape.changes.unwrap().element;
type Change = RateLockT["changes"][number];

const noRegistry = "this provider routes to no registry";

export const LENDING: Adapters = {
  // ---------------------------------------------------------------- closing

  issue_closing_disclosure: (ctx) => {
    const cd = ctx.body.closingDisclosure as Owned;
    return notMine(ctx, "the Closing Disclosure", cd) ?? takenByOther(ctx, "Closing Disclosure", ctx.router.closingDisclosures, cd.id)
      ?? done(ctx.router.issueClosingDisclosure(cd as never), () => ({ closingDisclosureId: cd.id }));
  },

  record_changed_circumstance: (ctx) => {
    const cc = ctx.body.changedCircumstance as Owned;
    return notMine(ctx, "the changed circumstance", cc) ?? takenByOther(ctx, "changed circumstance", ctx.router.changedCircumstances, cc.id)
      ?? done(ctx.router.recordChangedCircumstance(cc as never), () => ({ changedCircumstanceId: cc.id }));
  },

  schedule_closing: (ctx) => {
    const c = ctx.body.closing as Owned;
    return notMine(ctx, "the closing", c) ?? takenByOther(ctx, "closing", ctx.router.closings, c.id)
      ?? done(ctx.router.scheduleClosing(c as never), () => ({ closingId: c.id }));
  },

  /**
   * From the transaction's settlement agent, escrow officer or closing attorney (the router checks the party and its
   * institution's signature). The caller must be that issuer: the participant record id the router gives the party
   * (participant:<transaction>:<party>), or the issuing institution itself.
   */
  issue_wire_instructions: (ctx) => {
    const w = ctx.body.wireInstructions as { transactionId: string; version: number; issuedBy: { institutionId: string; partyId: string } };
    if (!ctx.router.transactions.has(w.transactionId)) return { notFound: `no transaction ${w.transactionId}` };
    const caller = me(ctx);
    if (caller !== `participant:${w.transactionId}:${w.issuedBy.partyId}` && caller !== w.issuedBy.institutionId)
      return { forbidden: `the wire instructions are issued by ${w.issuedBy.partyId} (${w.issuedBy.institutionId}), and you are ${caller}` };
    // the record as received, so a field the signature doesn't cover is refused rather than silently dropped
    const raw = (ctx.raw as { wireInstructions?: unknown } | undefined)?.wireInstructions ?? w;
    return done(ctx.router.issueWireInstructions(raw as never), () => ({ version: w.version }));
  },

  // the Loan Estimate's delivery and fees, when given, count the waiting period and the tolerance cure
  get_closing: view((r, b) => r.closingView(b.applicationId as string, {
    ...(b.loanEstimateDeliveredAt ? { loanEstimateDeliveredAt: b.loanEstimateDeliveredAt as string } : {}),
    ...(b.loanEstimateFees ? { loanEstimateFees: b.loanEstimateFees as { key: string; tolerance: "zero" | "ten_percent" | "unlimited"; amountCents: number }[] } : {}),
  })),

  // ---------------------------------------------------------------- underwriting

  /** The shopper's own household authorizes: a body naming another household is refused. */
  authorize_credit: (ctx) => {
    if (ctx.body.householdRef !== me(ctx)) return { forbidden: `you act for ${me(ctx)}, not ${String(ctx.body.householdRef)}` };
    const id = claimsOf(ctx.body.authorization).id;
    return done(ctx.router.authorizeCredit(ctx.body.authorization as never, me(ctx)), () => ({ authorizationId: id! }));
  },

  record_credit_report: (ctx) => {
    const cr = ctx.body.report as Owned & { prequalificationId?: string };
    const pq = cr.prequalificationId ? ctx.router.prequalifications.get(cr.prequalificationId) : undefined;
    if (pq && pq.providerId !== me(ctx)) return { forbidden: `prequalification ${cr.prequalificationId} is another provider's` };
    return notMine(ctx, "the credit report", cr) ?? takenByOther(ctx, "credit report", ctx.router.creditReports, cr.id)
      ?? done(ctx.router.recordCreditReport(cr as never), () => ({ reportId: cr.id }));
  },

  record_verification: (ctx) => {
    const v = ctx.body.verification as Owned;
    return notMine(ctx, "the verification", v) ?? takenByOther(ctx, "verification", ctx.router.verifications, v.id)
      ?? done(ctx.router.recordVerification(v as never), () => ({ verificationId: v.id }));
  },

  record_findings: (ctx) => {
    const f = ctx.body.findings as Owned;
    return notMine(ctx, "the findings", f) ?? takenByOther(ctx, "findings", ctx.router.findings, f.id)
      ?? done(ctx.router.recordFindings(f as never), () => ({ findingsId: f.id }));
  },

  update_appraisal: (ctx) => {
    const a = ctx.body.appraisal as Owned;
    return notMine(ctx, "the appraisal", a) ?? takenByOther(ctx, "appraisal", ctx.router.appraisals, a.id)
      ?? done(ctx.router.updateAppraisal(a as never), () => ({ appraisalId: a.id }));
  },

  /** As the calling provider: the router refuses an application not shared with it. */
  update_application_status: (ctx) => {
    const { applicationId, status } = ctx.body as { applicationId: string; status: string };
    return done(ctx.router.updateApplicationStatus(applicationId, me(ctx), status as never), () => ({ applicationId, status }));
  },

  record_lock: (ctx) => {
    const l = ctx.body.lock as Owned;
    return notMine(ctx, "the lock", l) ?? takenByOther(ctx, "lock", ctx.router.locks, l.id)
      ?? done(ctx.router.recordLock(l as never), () => ({ lockId: l.id }));
  },

  /**
   * A change to the calling provider's own lock. One that costs the borrower or changes the rate carries a borrower's
   * lock_change mandate (the router checks it against the household named): that household must be the one whose
   * application the lock is on. A mandate id in the change itself is ignored; the router sets it from the mandate.
   */
  change_lock: (ctx) => {
    const { lockId, householdRef } = ctx.body as { lockId: string; householdRef?: string };
    const l = ctx.router.locks.get(lockId);
    if (!l) return { notFound: `no lock ${lockId}` };
    if (l.providerId !== me(ctx)) return { forbidden: `lock ${lockId} is another provider's` };
    const parsed = ChangeSchema.safeParse(ctx.body.change);
    if (!parsed.success) return { refused: parsed.error.issues.map((i) => `change.${i.path.join(".")}: ${i.message}`) };
    const { mandateId: _ignored, ...change } = parsed.data;
    if (householdRef && l.applicationId) {
      const app = ctx.router.getApplication(me(ctx), l.applicationId);
      if (app && app.householdRef !== householdRef) return { refused: [`the lock is on ${l.applicationId}, whose borrowers are ${app.householdRef}, not ${householdRef}`] };
    }
    return done(ctx.router.changeLock(lockId, me(ctx), change as Change, ctx.body.mandate as never, householdRef), () => ({ lock: ctx.router.locks.get(lockId)! }));
  },

  get_underwriting: view((r, b) => r.underwritingView(b.applicationId as string)),

  // ---------------------------------------------------------------- audit (the calling provider's own trail only)

  record_compliance_event: (ctx) => {
    const b = ctx.body as { applicationId: string; action: string; occurredAt: string; refs?: Record<string, string | number | boolean> };
    return done(ctx.router.recordComplianceEvent(me(ctx), b.applicationId, b.action as never, b.occurredAt, b.refs ?? {}), () => ({ seq: ctx.router.trailHead(me(ctx))! }));
  },

  get_audit_trail: (ctx) => ({ ok: ctx.router.auditTrail(me(ctx), me(ctx), ctx.body.applicationId as string | undefined) as Body }),

  export_exam_package: (ctx) => {
    if (!ctx.examKey) return { refused: ["this provider has no audit key to sign exam packages with (routing.examKey)"] };
    const b = ctx.body as { id: string; request: { authority: string; reference: string; requestedAt: string }; period: { from: string; to: string }; applicationIds?: string[] };
    const pkg = ctx.router.exportExamPackage({ id: b.id, schemaVersion: SCHEMA_VERSION, providerId: me(ctx), by: me(ctx), request: b.request, period: b.period,
      ...(b.applicationIds ? { applicationIds: b.applicationIds } : {}) }, ctx.examKey.key, ctx.examKey.kid, ctx.examKey.also ?? []);
    return { ok: { package: pkg } };
  },

  // ---------------------------------------------------------------- registry (publish refuses without a registry; reads are not found)

  /** A record the caller publishes as itself: its publisherId must be the caller. The registry checks the signature and the rest. */
  publish_record: (ctx) => {
    if (!ctx.registry) return { refused: [noRegistry] };
    const p = ctx.body.published as { kind: string; publisherId: string; record: Record<string, unknown> };
    if (p.publisherId !== me(ctx)) return { forbidden: `the record is published by ${p.publisherId}, and you are ${me(ctx)}` };
    const r = ctx.registry.publish(p);
    return r.ok ? { ok: { recordId: recordIdOf(p.kind, p.record), revision: r.entry.revision, receivedAt: r.entry.receivedAt } } : { refused: r.issues };
  },

  get_record: (ctx) => {
    if (!ctx.registry) return { notFound: noRegistry };
    const { recordId, revision } = ctx.body as { recordId: string; revision?: number };
    const entry = ctx.registry.get(recordId, revision);
    return entry ? { ok: { entry } } : { notFound: `no record ${recordId}${revision ? ` revision ${revision}` : ""}` };
  },

  list_records: (ctx) => {
    if (!ctx.registry) return { notFound: noRegistry };
    const { publisherId, kind } = ctx.body as { publisherId?: string; kind?: string };
    return { ok: { entries: ctx.registry.list({ ...(publisherId ? { publisherId } : {}), ...(kind ? { kind } : {}) }) } };
  },

  record_history: (ctx) => {
    if (!ctx.registry) return { notFound: noRegistry };
    const entries = ctx.registry.history(ctx.body.recordId as string);
    return entries.length ? { ok: { entries } } : { notFound: `no record ${String(ctx.body.recordId)}` };
  },
};
