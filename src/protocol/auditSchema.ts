/**
 * The schemas from audit.ts (0.102.0), with nothing from node:, so personal-finance-protocol/schemas loads them in a
 * Worker or browser. audit.ts re-exports them.
 */
import { z } from "zod";
import { IsoDateTime, RecordId, SchemaVersion, Digest as Sha256, parseDigest, digestOf, digestMatches, sameDigest, type DigestAlg } from "../core/primitives";
import { canonicalJson } from "../core/canonical";
import { Cosignatures, Jws } from "./jws";
/** What the router records on its own, as it happens. */
export const OBSERVED_ACTIONS = [
  "application_shared", "consent_revoked", "documents_shared", "documents_unshared", "document_fetched", "credit_pulled", "status_changed",
  "lock_recorded", "lock_changed", "closing_disclosure_issued", "changed_circumstance_recorded", "closing_updated",
  "competing_offer_received", "competing_offer_answered", "audit_read", "exam_exported",
] as const;
/** What the lender records about what it did outside the protocol (record_compliance_event): when, in its own words. */
export const LENDER_ACTIONS = ["loan_estimate_delivered", "action_notice_sent", "intent_to_proceed_received", "deletion_confirmed"] as const;
export const AUDIT_ACTIONS = [...OBSERVED_ACTIONS, ...LENDER_ACTIONS] as const;

export const GENESIS = "0".repeat(64);

/**
 * A ref's text holds no personal data: record ids (one, or several separated by spaces), dates, sha256 hashes and short
 * codes ("electronic", "esign"). Only `authority` and `reference`, a regulator's name and its examination reference,
 * are text, and even they can't hold an email address, an SSN or a phone number.
 */
const REF_TEXT_KEYS = new Set(["authority", "reference"]);
const PERSONAL = /@|\b\d{3}-?\d{2}-?\d{4}\b|\+?\d[\d\s().-]{8,}\d/;
const RECORD_IDS = /^[a-z0-9][a-z0-9_-]*:[A-Za-z0-9][A-Za-z0-9_.:\/-]*( [a-z0-9][a-z0-9_-]*:[A-Za-z0-9][A-Za-z0-9_.:\/-]*)*$/;
function refIssue(key: string, v: string | number | boolean): string | null {
  if (typeof v !== "string") return null;
  if (REF_TEXT_KEYS.has(key)) return PERSONAL.test(v) ? "holds what looks like an email address, an SSN or a phone number" : null;
  // also an opaque id, such as a mandate's UUID or "m-doc-1", which mandates may use; never one that looks like personal data
  const ok = RECORD_IDS.test(v) || /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?Z)?$/.test(v) || !!parseDigest(v) || /^[a-z][a-z0-9_]{0,39}$/.test(v)
    || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)   // a UUID, whose digit runs can look like a phone number
    || (/^[A-Za-z0-9_-]{1,64}$/.test(v) && !PERSONAL.test(v));
  return ok ? null : "is an id, a date, a hash or a short code, never free text (names, contact details)";
}

export const AuditEntry = z.object({
  seq: z.number().int().nonnegative(),                  // 0, 1, 2, … in the lender's trail
  at: IsoDateTime,                                      // when it was recorded
  occurredAt: IsoDateTime.optional(),                   // when the lender says it happened, for its own actions
  providerId: RecordId,                                 // whose trail
  applicationId: RecordId.optional(),
  action: z.enum(AUDIT_ACTIONS),
  actor: z.object({ role: z.enum(["shopper", "provider", "participant", "router"]), id: RecordId.optional() }).strict(),   // a record id, never a name
  /** Ids, hashes, statuses and dates: never names, contact details, or figures from the application. */
  refs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  /**
   * The chain's digests. Each names its algorithm ("sha256:<hex>", "sha384:<hex>", ...), or is bare 64-character hex,
   * meaning sha256: an entry carries no schemaVersion, so it keeps the earliest rules and a trail begun before 0.61.0
   * goes on as it began. Links are compared with bare hex read as sha256.
   */
  prevHash: Sha256,
  hash: Sha256,
}).strict().superRefine((e, ctx) => {
  for (const [k, v] of Object.entries(e.refs)) { const why = refIssue(k, v); if (why) ctx.addIssue({ code: "custom", path: ["refs", k], message: `${k} ${why}` }); }
  if ((LENDER_ACTIONS as readonly string[]).includes(e.action) && (e.actor.role !== "provider" || !e.occurredAt)) ctx.addIssue({ code: "custom", path: ["occurredAt"], message: "a lender's own action is recorded by the lender, with when it happened" });
});
export type AuditEntry = z.infer<typeof AuditEntry>;
export type AuditEntryT = z.infer<typeof AuditEntry>;

const entryBody = (e: Omit<AuditEntryT, "hash">) => { const { hash: _, ...rest } = e as AuditEntryT; return canonicalJson(rest); };
/**
 * An entry's hash: a digest over canonical JSON of everything but the hash, the previous hash included. With an
 * algorithm it names it ("sha256:<hex>"); without, it's bare sha256 hex, as trails begun before 0.61.0 are.
 */
export function entryHash(e: Omit<AuditEntryT, "hash">, alg?: DigestAlg): string {
  const d = digestOf(entryBody(e), alg ?? "sha256");
  return alg ? d : d.slice("sha256:".length);
}
/** Whether an entry hashes to the hash it carries, by the algorithm that hash names (bare hex is sha256). */
export const entryMatches = (e: AuditEntryT): boolean => digestMatches(e.hash, entryBody(e));
const isGenesis = (h: string) => sameDigest(h, GENESIS);

/**
 * The next entry in a trail. Its hash takes the form of the one before it: bare sha256 hex in a trail begun that way,
 * or the previous entry's named algorithm. `alg` starts (or switches to) a named algorithm.
 */
export function chainEntry(prev: AuditEntryT | undefined, e: Omit<AuditEntryT, "seq" | "prevHash" | "hash" | "refs"> & { refs?: AuditEntryT["refs"] }, alg?: DigestAlg): AuditEntryT {
  const body = { ...e, refs: e.refs ?? {}, seq: prev ? prev.seq + 1 : 0, prevHash: prev ? prev.hash : GENESIS };
  const prior = prev && parseDigest(prev.hash);
  return { ...body, hash: entryHash(body, alg ?? (prior?.prefixed ? prior.alg : undefined)) };
}

/** Problems with a run of entries: each links to the one before and hashes to what it says, one lender, in order. */
export function chainIssues(entries: AuditEntryT[], startsAfter?: string): string[] {
  const out: string[] = [];
  entries.forEach((e, i) => {
    const prev = entries[i - 1];
    if (!entryMatches(e)) out.push(`entry ${e.seq} doesn't hash to what it says: it was altered`);
    if (prev && !sameDigest(e.prevHash, prev.hash)) out.push(`entry ${e.seq} doesn't follow entry ${prev.seq}: one was removed, altered or reordered`);
    if (prev && e.seq !== prev.seq + 1) out.push(`entry ${e.seq} follows ${prev.seq}: entries are missing`);
    if (prev && Date.parse(e.at) < Date.parse(prev.at)) out.push(`entry ${e.seq} is recorded before the entry it follows`);
    if (prev && e.providerId !== prev.providerId) out.push(`entry ${e.seq} is from another lender's trail`);
  });
  if (startsAfter && entries[0] && !sameDigest(entries[0].prevHash, startsAfter)) out.push("the first entry doesn't follow the entry given");
  const first = entries[0];
  if (first && (first.seq === 0) !== isGenesis(first.prevHash)) out.push(`entry ${first.seq} ${first.seq === 0 ? "is the trail's first but follows another entry" : "claims to start the trail but isn't its first"}`);
  return out;
}

// ---------------------------------------------------------------- timelines

/** A date some weekdays after another: an indicative count, since a creditor's business days are its own. */
export function weekdaysAfter(date: string, days: number): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  let left = days;
  while (left > 0) { d.setUTCDate(d.getUTCDate() + 1); const w = d.getUTCDay(); if (w !== 0 && w !== 6) left--; }
  return d.toISOString().slice(0, 10);
}
const addDays = (date: string, n: number) => { const d = new Date(`${date.slice(0, 10)}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const addMonths = (date: string, n: number) => { const d = new Date(`${date.slice(0, 10)}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };

/** Where each indicative date comes from, as checked on 2026-11-30 (Cornell LII copies of the eCFR). */
export const TIMELINE_BASIS = {
  loanEstimate: "12 CFR 1026.19(e)(1)(iii)(A): delivered or mailed by the third business day after the creditor receives the application (1026.2(a)(3)); business day in the general sense of 1026.2(a)(6), the creditor's own",
  actionNotice: "12 CFR 1002.9(a)(1)(i): notice of approval, counteroffer or adverse action within 30 days after receiving a completed application",
  retention: "12 CFR 1002.12(b)(1): records kept 25 months after the applicant is notified of action taken. 0.90.0: and, for a closed mortgage, evidence of the Loan Estimate kept three years after consummation (1026.25(c)(1)(i)) and the Closing Disclosure five years (1026.25(c)(1)(ii))",
  undecided: "12 CFR 1002.9(a)(1)(i): 30 days after a completed application with no decision or notice recorded; the application may have become complete later than it was shared, which the trail doesn't show",
} as const;

const DECISIONS = ["approved", "conditionally_approved", "counteroffered", "denied"];

/**
 * One application's indicative timeline, recomputed from the trail: when the lender received it, when its Loan
 * Estimate was due and went out, when it decided and when the notice was due and went out, consents withdrawn and
 * deletions due and confirmed. `warnings` flags what looks late or missing as of `asOf`; they're prompts to look, not
 * findings.
 */
export function complianceTimeline(entries: AuditEntryT[], applicationId: string, asOf: string) {
  const mine = entries.filter((e) => e.applicationId === applicationId), when = (e: AuditEntryT) => e.occurredAt ?? e.at;
  const first = (a: string, f: (e: AuditEntryT) => boolean = () => true) => mine.find((e) => e.action === a && f(e));
  const warnings: string[] = [], day = asOf.slice(0, 10);
  const received = first("application_shared");
  const receivedAt = received ? when(received) : undefined;
  const le = first("loan_estimate_delivered"), leDueBy = receivedAt ? weekdaysAfter(receivedAt, 3) : undefined;
  const decision = first("status_changed", (e) => DECISIONS.includes(String(e.refs.status)));
  const withdrawn = first("status_changed", (e) => e.refs.status === "withdrawn");
  if (leDueBy && !withdrawn) {
    if (le && when(le).slice(0, 10) > leDueBy) warnings.push(`the Loan Estimate went out ${when(le).slice(0, 10)}, after ${leDueBy}, three weekdays after the application`);
    if (!le && day > leDueBy) warnings.push(`no Loan Estimate recorded, and it was due by ${leDueBy}`);
  }
  const notice = first("action_notice_sent"), noticeDueBy = receivedAt ? addDays(receivedAt, 30) : undefined;
  if (decision && noticeDueBy) {
    if (notice && when(notice).slice(0, 10) > noticeDueBy) warnings.push(`the notice of action taken went out ${when(notice).slice(0, 10)}, after ${noticeDueBy}`);
    if (!notice && day > noticeDueBy) warnings.push(`${decision.refs.status}, and no notice of action taken recorded by ${noticeDueBy}`);
  }
  // 0.90.0: no decision at all 30 days on (Reg B's clock runs from a completed application, which may be later than sharing)
  if (!decision && !withdrawn && !notice && noticeDueBy && day > noticeDueBy) warnings.push(`no decision or notice of action taken recorded 30 days after the application (${noticeDueBy}); if it was complete by then, notice was due`);
  const closed = [...mine].reverse().find((e) => e.action === "closing_updated" && e.refs.status === "completed" && e.refs.consummatedAt);
  const consummatedAt = closed ? String(closed.refs.consummatedAt) : undefined;
  const revocations = mine.filter((e) => e.action === "consent_revoked").map((e) => ({ at: e.at, consentId: String(e.refs.consentId), deletionDueBy: String(e.refs.deletionDueBy) }));
  const deletion = [...mine].reverse().find((e) => e.action === "deletion_confirmed");
  for (const r of revocations) if (!(deletion && when(deletion) >= r.at) && day > r.deletionDueBy.slice(0, 10)) warnings.push(`consent withdrawn ${r.at.slice(0, 10)}; deletion was due by ${r.deletionDueBy.slice(0, 10)} and isn't confirmed`);
  return {
    applicationId, indicative: true as const, underReview: true as const,
    receivedAt,
    loanEstimate: { dueBy: leDueBy, deliveredAt: le && when(le) },
    decision: decision && { status: String(decision.refs.status), at: decision.at },
    actionNotice: { dueBy: decision ? noticeDueBy : undefined, sentAt: notice && when(notice) },
    retainUntil: notice ? addMonths(when(notice), 25) : undefined,
    // 0.90.0: TRID's longer periods for a closed loan, each from consummation
    ...(consummatedAt ? { retention: { actionTakenUntil: notice ? addMonths(when(notice), 25) : undefined, loanEstimateUntil: addMonths(consummatedAt, 36), closingDisclosureUntil: addMonths(consummatedAt, 60) } } : {}),
    consentsWithdrawn: revocations, deletionConfirmedAt: deletion && when(deletion),
    creditPulls: mine.filter((e) => e.action === "credit_pulled").length,
    documentFetches: mine.filter((e) => e.action === "document_fetched").length,
    competingOffers: mine.filter((e) => e.action === "competing_offer_received").length,
    warnings, basis: TIMELINE_BASIS,
  };
}

// ---------------------------------------------------------------- exam packages

/**
 * An entry outside a package's period, by reference: enough to link it to the entries inside. Its hashes, like the
 * head's, are the entries' own, so they keep the entries' rules (bare sha256 hex in a trail begun that way) whatever
 * version the package is written for.
 */
const EdgeEntry = z.object({ seq: z.number().int().nonnegative(), at: IsoDateTime, prevHash: Sha256, hash: Sha256 }).strict();

export const ExamPackage = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  providerId: RecordId,
  /** Who asked: the authority, its reference for the examination, and when. Recorded as the lender received it. */
  request: z.object({ authority: z.string().min(1), reference: z.string().min(1), requestedAt: IsoDateTime }).strict(),
  period: z.object({ from: IsoDateTime, to: IsoDateTime }).strict(),
  /** The loans the examiner sampled; their files go by the examination's process, not in the package. */
  applicationIds: z.array(RecordId).default([]),
  /** Every entry recorded in the period, in order: the trail between two points, with nothing left out. */
  entries: z.array(AuditEntry),
  /** The trail's last entry when the package was made, so later packages can be checked against this one. */
  head: z.object({ seq: z.number().int().nonnegative(), hash: Sha256 }).strict(),
  /**
   * The entries either side of the period, so one left out at its start or end shows: the last before it (null when
   * the trail starts inside the period) and the first after it (null when none was recorded by the time the package
   * was made). A package without them can't rule out omissions at its edges.
   */
  edges: z.object({ before: EdgeEntry.nullable(), after: EdgeEntry.nullable() }).strict().optional(),
  generatedAt: IsoDateTime,
  signature: Jws,
  cosignatures: Cosignatures.optional(),
}).strict().superRefine((p, ctx) => {
  if (!(p.period.from < p.period.to)) ctx.addIssue({ code: "custom", path: ["period"], message: "the period ends after it starts" });
  if (Date.parse(p.generatedAt) < Date.parse(p.request.requestedAt)) ctx.addIssue({ code: "custom", path: ["generatedAt"], message: "a package is made after it's asked for" });
});
export type ExamPackage = z.infer<typeof ExamPackage>;
export type ExamPackageT = z.infer<typeof ExamPackage>;
