/**
 * Audit and examination (under review). Two readers, kept apart:
 *  - A lender's own compliance staff read its audit trail through the `finance:audit` scope: a provider credential
 *    that reads, and can't quote, respond, underwrite or message. Each read is itself an entry in the trail.
 *  - A regulator never connects. When an examiner asks, the lender exports an exam package: the trail for a period,
 *    signed with the lender's registry key, which the examiner checks against the registry (verifyExamPackage) and
 *    whose timelines the examiner can recompute from the entries rather than take on trust. The lender may disclose
 *    to a regulator with jurisdiction without the shopper's consent (15 U.S.C. 6802(e)(8), checked 2026-11-30).
 *
 * The trail is a hash chain per lender: each entry names the hash of the one before, so an entry altered, removed or
 * reordered breaks every hash after it. An exam package carries every entry in its period, not a selection, so a gap
 * shows; and each export is itself an entry, so the next package shows the last one.
 *
 * Entries carry ids and hashes, never personal data: the loan files go to the examiner by the examination's own
 * process. Timelines are indicative, counted in weekdays, and not a compliance determination: whether an application
 * was complete, which days are the creditor's business days and whether a notice was adequate are the lender's
 * judgment and the examiner's.
 */
import { z } from "zod";
import { IsoDateTime, RecordId, SchemaVersion, Digest as Sha256, parseDigest, digestOf, digestMatches, sameDigest, writtenFor, SINCE_0_61, zodIssues, type DigestAlg } from "../core/primitives";
import { canonicalJson } from "./mandates";
import { checkSigned, Cosignatures, Jws, signClaims, type SignKey, type Signer, type SigningKey } from "./signatures";

/** What the router records on its own, as it happens. */
export const OBSERVED_ACTIONS = [
  "application_shared", "consent_revoked", "documents_shared", "document_fetched", "credit_pulled", "status_changed",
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

const packageBody = (p: Omit<ExamPackageT, "signature" | "cosignatures">) => { const { signature: _s, cosignatures: _c, ...rest } = p as ExamPackageT; return canonicalJson(rest); };
/**
 * What the lender signs. A package written for 0.61.0 or later names its hash's algorithm ("sha256:<hex>"); an
 * earlier one carries bare sha256 hex, as it always did. A verifier reads the algorithm from the signed claim.
 */
const packageClaims = (p: Omit<ExamPackageT, "signature" | "cosignatures">) => {
  const d = digestOf(packageBody(p));
  return { packageId: p.id, providerId: p.providerId, packageHash: writtenFor(p.schemaVersion, SINCE_0_61) ? d : d.slice("sha256:".length) };
};

/** Makes and signs a package from a lender's trail: every entry recorded in [from, to). */
export function buildExamPackage(trail: AuditEntryT[], meta: { id: string; schemaVersion?: string; providerId: string; request: ExamPackageT["request"]; period: ExamPackageT["period"]; applicationIds?: string[]; generatedAt: string },
  key: SignKey, kid: string, also: Signer[] = []): ExamPackageT {
  const entries = trail.filter((e) => e.providerId === meta.providerId && e.at >= meta.period.from && e.at < meta.period.to);
  const own = trail.filter((e) => e.providerId === meta.providerId), last = own.at(-1);
  const ref = (e: AuditEntryT | undefined) => (e ? { seq: e.seq, at: e.at, prevHash: e.prevHash, hash: e.hash } : null);
  const edges = { before: ref(own.filter((e) => e.at < meta.period.from).at(-1)), after: ref(own.find((e) => e.at >= meta.period.to)) };
  const body = ExamPackage.parse({ ...meta, applicationIds: meta.applicationIds ?? [], entries, head: { seq: last?.seq ?? 0, hash: last?.hash ?? GENESIS }, edges, signature: { format: "jws", token: "pending" } });
  const { signature: _s, cosignatures: _c, ...rest } = body;
  return { ...rest, ...signClaims("pf-exam+jwt", packageClaims(rest), { key, kid }, also) };
}

/** Problems at a package's edges: entries left out at the start or end of its period, which the chain inside can't show. */
function edgeIssues(p: ExamPackageT): string[] {
  if (!p.edges) return ["the package doesn't show the entries either side of its period, so entries left out at its edges can't be ruled out"];
  const { before, after } = p.edges, first = p.entries[0], last = p.entries.at(-1), out: string[] = [];
  const follows = (b: { seq: number; prevHash: string }, a: { seq: number; hash: string }) => b.seq === a.seq + 1 && sameDigest(b.prevHash, a.hash);
  if (before && !(before.at < p.period.from)) out.push(`entry ${before.seq}, given as before the period, isn't`);
  if (after && !(after.at >= p.period.to)) out.push(`entry ${after.seq}, given as after the period, isn't`);
  const start = first ?? after;
  if (before && start && !follows(start, before)) out.push(`entries between ${before.seq} and ${start.seq} are missing at the start of the period`);
  if (!before && start && !(start.seq === 0 && isGenesis(start.prevHash))) out.push(`the package shows nothing before entry ${start.seq}, so the entries before it at the start of the period are missing`);
  const end = last ?? before;
  if (after && end && first && !follows(after, end)) out.push(`entries between ${end.seq} and ${after.seq} are missing at the end of the period`);
  if (after && p.head.seq < after.seq) out.push("the head doesn't match the trail");
  if (!after && (end ? p.head.seq !== end.seq || !sameDigest(p.head.hash, end.hash) : p.head.seq !== 0 || !isGenesis(p.head.hash)))
    out.push("the trail goes on past the last entry shown, but nothing is shown after the period: entries at its end are missing");
  return out;
}

/**
 * Problems with a package, or []: signed with the lender's registry keys (every algorithm they require), unaltered,
 * every entry the lender's and inside the period, and the entries an unbroken chain. `at` is when the verifier
 * received it, by its own clock: keys are judged then, never at the package's own `generatedAt`, which whoever signed
 * it chose (a retired or leaked key could otherwise backdate one). `previous` is an earlier package from the same
 * lender: this one's trail must extend it.
 */
export function verifyExamPackage(input: unknown, keys: Record<string, SigningKey>, at: string, previous?: ExamPackageT): string[] {
  const parsed = ExamPackage.safeParse(input);
  if (!parsed.success) return zodIssues(parsed.error);
  const p = parsed.data, out: string[] = [];
  if (Date.parse(p.generatedAt) > Date.parse(at) + 5 * 60_000) return [`the package says it was made at ${p.generatedAt}, after it was received (${at})`];
  const r = checkSigned(p.signature, p.cosignatures, keys, at, `${p.providerId}'s`, "pf-exam+jwt");
  if (!r.ok) return [`the package: ${r.issue}`];
  const { signature: _s, cosignatures: _c, ...rest } = p;
  if (!digestMatches(r.primary.claims.packageHash, packageBody(rest)) || r.primary.claims.packageId !== p.id) return ["the package changed after it was signed"];
  for (const e of p.entries) {
    if (e.providerId !== p.providerId) { out.push(`entry ${e.seq} is from another lender's trail`); break; }
    if (e.at < p.period.from || e.at >= p.period.to) { out.push(`entry ${e.seq} is outside the period`); break; }
  }
  out.push(...chainIssues(p.entries));
  const last = p.entries.at(-1);
  if (last && (p.head.seq < last.seq || (p.head.seq === last.seq && !sameDigest(p.head.hash, last.hash)))) out.push("the head doesn't match the trail");
  out.push(...edgeIssues(p));
  if (previous) {
    if (previous.providerId !== p.providerId) out.push("the earlier package is another lender's");
    else if (previous.head.seq > p.head.seq) out.push("the trail is shorter than in the earlier package: entries were removed");
    else {
      const shown = [p.edges?.before, ...p.entries, p.edges?.after].filter((e) => !!e);
      const same = shown.find((e) => e.seq === previous.head.seq);
      if (same && !sameDigest(same.hash, previous.head.hash)) out.push(`entry ${same.seq} isn't what the earlier package said it was: the trail was rewritten`);
      if (!same && previous.head.seq < p.head.seq && (!shown[0] || previous.head.seq < shown[0].seq))
        out.push(`the package starts after entry ${previous.head.seq}, the earlier package's head, so it can't show the trail before its period wasn't rewritten`);
      if (previous.head.seq === p.head.seq && !sameDigest(previous.head.hash, p.head.hash)) out.push("the head isn't what the earlier package said it was: the trail was rewritten");
    }
  }
  return out;
}
