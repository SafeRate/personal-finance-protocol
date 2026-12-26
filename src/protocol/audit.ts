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
export * from "./auditSchema";
import { ExamPackage, GENESIS, chainIssues, type AuditEntryT, type ExamPackageT } from "./auditSchema";
const isGenesis = (h: string) => sameDigest(h, GENESIS);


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
