/**
 * Closing: the Closing Disclosure, changed circumstances and revised Loan Estimates, fee tolerances, the waiting
 * periods, the closing itself, funding, rescission, and wire instructions anyone can check.
 *
 * UNDER REVIEW. These records and helpers record facts and compute indicative dates and amounts from Regulation Z
 * (12 CFR 1026.19, 1026.2(a)(6), 1026.23), checked 2026-11-29. They are not a compliance determination: the creditor
 * decides what its disclosures must say and when, applying its own business days where the rule uses them and its own
 * judgment on changed circumstances and tolerances. Pending legal review, they may change in any version.
 */
import { z } from "zod";
import { Cents, IsoDate, IsoDateTime, RecordId, SchemaVersion, Digest as Sha256, digestsNameAlgorithm, zodIssues } from "../core/primitives";
import { canonicalHash, canonicalHashMatches } from "./mandates";
import { checkSigned, Cosignatures, Jws, signClaims, type SignKey, type Signer, unsignedFields } from "./signatures";
import type { SigningKey } from "./registry";

const Delivery = z.object({
  method: z.enum(["electronic", "mail", "in_person"]),
  at: IsoDateTime,                                      // delivered, or placed in the mail
  receivedAt: IsoDateTime.optional(),                   // actual receipt, when known (otherwise the mailbox rule)
  esignConsentIds: z.array(z.string().min(1)).optional(),
}).refine((d) => d.method !== "electronic" || d.esignConsentIds?.length, { path: ["esignConsentIds"], message: "electronic delivery names the E-SIGN consents it went under" });

/** Which tolerance a fee falls in (1026.19(e)(3)): zero, the 10% cumulative bucket, or none. */
export const Tolerance = z.enum(["zero", "ten_percent", "unlimited"]);
const ClosingFee = z.object({ key: z.string().min(1), description: z.string().min(1), section: z.enum(["A", "B", "C", "E", "F", "G", "H"]), tolerance: Tolerance, amountCents: Cents.nonnegative() });

/** A Closing Disclosure the creditor provided: its terms, fees by tolerance, delivery, and why it was revised. */
export const ClosingDisclosure = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  providerId: RecordId,
  applicationId: RecordId,
  version: z.number().int().min(1),
  issuedAt: IsoDateTime,
  delivery: Delivery,
  consummationDate: IsoDate,                            // scheduled
  loanAmountCents: Cents.positive(),
  noteRate: z.number(),
  apr: z.number(),
  product: z.string().min(1),                           // e.g. "30 Year Fixed Rate", as disclosed
  prepaymentPenalty: z.boolean(),
  fees: z.array(ClosingFee).default([]),
  cashToCloseCents: Cents,
  document: z.object({ documentId: RecordId, sha256: Sha256 }).optional(),
  /** For a revised Closing Disclosure: why. APR inaccuracy, a product change, or an added prepayment penalty restart the wait (1026.19(f)(2)(ii)). */
  revision: z.object({ reasons: z.array(z.enum(["apr_inaccurate", "product_changed", "prepayment_penalty_added", "other"])).min(1), note: z.string().optional() }).optional(),
}).superRefine((c, ctx) => {
  digestsNameAlgorithm(c, ["document.sha256"], ctx);   // 0.61.0: a digest names its algorithm
  if (c.version > 1 && !c.revision) ctx.addIssue({ code: "custom", path: ["revision"], message: "a revised Closing Disclosure says why" });
});
export type ClosingDisclosure = z.infer<typeof ClosingDisclosure>;
export type ClosingDisclosureT = z.infer<typeof ClosingDisclosure>;

/** A changed circumstance behind a revised Loan Estimate (1026.19(e)(3)(iv)(A)-(F)), and when the creditor learned of it. */
export const ChangedCircumstance = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  providerId: RecordId,
  applicationId: RecordId,
  reason: z.enum(["settlement_charges", "eligibility", "borrower_requested", "rate_lock", "intent_to_proceed_late", "new_construction"]),
  learnedAt: IsoDateTime,                               // received information sufficient to establish the reason
  description: z.string().min(1),
  revisedLoanEstimate: z.object({ quoteId: RecordId, delivery: Delivery }).optional(),
});
export type ChangedCircumstance = z.infer<typeof ChangedCircumstance>;
export type ChangedCircumstanceT = z.infer<typeof ChangedCircumstance>;

/** The closing: when and how, who settles it, and what happened. */
export const Closing = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  providerId: RecordId,
  applicationId: RecordId,
  transactionId: RecordId.optional(),
  purpose: z.enum(["purchase", "refinance", "home_equity"]),
  primaryResidence: z.boolean(),
  scheduledAt: IsoDateTime,
  /** Where the property is, as an IANA time zone (e.g. America/Los_Angeles): business days and midnight are counted there. UTC if omitted. */
  timeZone: z.string().refine((tz) => { try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; } }, { message: "an IANA time zone, e.g. America/Chicago" }).optional(),
  format: z.enum(["in_person", "remote_online_notarization", "hybrid"]),
  settlementAgentPartyId: z.string().optional(),        // the party in the transaction
  status: z.enum(["scheduled", "rescheduled", "completed", "cancelled"]),
  consummatedAt: IsoDateTime.optional(),
  rescissionNoticeAt: IsoDateTime.optional(),           // when the notice of the right to rescind was delivered, where it applies
  materialDisclosuresAt: IsoDateTime.optional(),        // when all the material disclosures (1026.23(a)(3)(ii)) were delivered, if after consummation
  fundedAt: IsoDateTime.optional(),
  disbursedAt: IsoDateTime.optional(),
}).superRefine((c, ctx) => {
  if (c.status === "completed" && !c.consummatedAt) ctx.addIssue({ code: "custom", path: ["consummatedAt"], message: "a completed closing says when it was consummated" });
  if (c.fundedAt && (!c.consummatedAt || Date.parse(c.fundedAt) < Date.parse(c.consummatedAt))) ctx.addIssue({ code: "custom", path: ["fundedAt"], message: "funded after consummation" });
  if (c.disbursedAt && c.fundedAt && Date.parse(c.disbursedAt) < Date.parse(c.fundedAt)) ctx.addIssue({ code: "custom", path: ["disbursedAt"], message: "disbursed after funding" });
});
export type Closing = z.infer<typeof Closing>;
export type ClosingT = z.infer<typeof Closing>;

// ---------------------------------------------------------------- business days and the waiting periods (indicative)

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const nthWeekday = (y: number, m: number, weekday: number, n: number) => { const d = new Date(Date.UTC(y, m, 1)); while (d.getUTCDay() !== weekday) d.setUTCDate(d.getUTCDate() + 1); d.setUTCDate(d.getUTCDate() + 7 * (n - 1)); return ymd(d); };
const lastWeekday = (y: number, m: number, weekday: number) => { const d = new Date(Date.UTC(y, m + 1, 0)); while (d.getUTCDay() !== weekday) d.setUTCDate(d.getUTCDate() - 1); return ymd(d); };

/**
 * The legal public holidays of 5 U.S.C. 6103(a) in a year, on their statutory dates. A fixed-date holiday on a
 * Saturday may be observed on the Friday, but comment 2(a)(6)-2 treats the observed day as a business day, so the
 * statutory date is what's excluded. The comment speaks only of Saturdays (checked 2026-12-01). A holiday on a Sunday
 * falls on a day excluded anyway, and its Monday observance is read the same way, as a business day: an
 * interpretation by analogy, not something the comment says. A creditor that treats that Monday as a holiday counts
 * one day later.
 */
export function legalPublicHolidays(year: number): Set<string> {
  const f = (m: number, d: number) => ymd(new Date(Date.UTC(year, m, d)));
  return new Set([f(0, 1), nthWeekday(year, 0, 1, 3), nthWeekday(year, 1, 1, 3), lastWeekday(year, 4, 1), f(5, 19), f(6, 4),
    nthWeekday(year, 8, 1, 1), nthWeekday(year, 9, 1, 2), f(10, 11), nthWeekday(year, 10, 4, 4), f(11, 25)]);
}

/** A business day under the specific definition (1026.2(a)(6)): every calendar day except Sundays and those holidays. */
export function isSpecificBusinessDay(date: string): boolean {
  const day = date.slice(0, 10), d = new Date(`${day}T00:00:00Z`);   // a date, or the date part of a timestamp
  return d.getUTCDay() !== 0 && !legalPublicHolidays(d.getUTCFullYear()).has(day);
}

/**
 * The calendar date of an instant where the property is (an IANA time zone; UTC if none is given). Business days are
 * counted in local days: a closing at 4:30 p.m. Friday in California is 00:30 Saturday in UTC.
 */
export function localDate(at: string, timeZone = "UTC"): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(at)) return at;
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
}

/** The last second of a local calendar day, as an instant (UTC), so "midnight" names one moment wherever it's read. */
export function endOfLocalDay(date: string, timeZone = "UTC"): string {
  const wall = Date.parse(`${date}T23:59:59Z`);
  const offset = (t: number) => {   // local time minus UTC at an instant, in ms
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - t;
  };
  const t = wall - offset(wall - offset(wall));   // twice, so a daylight-saving change that day is accounted for
  return new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** The date `n` specific business days after `date` (the day itself not counted). */
export function addSpecificBusinessDays(date: string, n: number): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  let left = n;
  while (left > 0) { d.setUTCDate(d.getUTCDate() + 1); if (isSpecificBusinessDay(ymd(d))) left--; }
  return ymd(d);
}

/** When a disclosure counts as received: actual receipt if known; in person, that day; otherwise three specific business days after delivery or mailing (1026.19(f)(1)(iii), (e)(4)(ii)). Days are local to `timeZone`. */
export function receivedOn(d: z.infer<typeof Delivery>, timeZone = "UTC"): string {
  if (d.receivedAt) return localDate(d.receivedAt, timeZone);
  return d.method === "in_person" ? localDate(d.at, timeZone) : addSpecificBusinessDays(localDate(d.at, timeZone), 3);
}

/**
 * The earliest consummation the waiting periods allow, indicatively, and why: seven specific business days after the
 * first Loan Estimate is delivered or mailed (1026.19(e)(1)(iii)(B)); four after the last revised Loan Estimate is
 * received ((e)(4)(ii)); three after the Closing Disclosure that started the current wait is received ((f)(1)(ii)(A)),
 * where a revision for APR inaccuracy, a product change, or an added prepayment penalty starts a new wait ((f)(2)(ii)).
 */
export function earliestConsummation(input: { loanEstimateDeliveredAt?: string; revisedLoanEstimates?: z.infer<typeof Delivery>[]; closingDisclosures: ClosingDisclosureT[]; timeZone?: string }): { date?: string; because: string[] } {
  const dates: { date: string; why: string }[] = [], tz = input.timeZone ?? "UTC";
  if (input.loanEstimateDeliveredAt) dates.push({ date: addSpecificBusinessDays(localDate(input.loanEstimateDeliveredAt, tz), 7), why: "seven business days after the Loan Estimate was delivered or mailed (1026.19(e)(1)(iii)(B))" });
  const lastRevised = (input.revisedLoanEstimates ?? []).map((d) => receivedOn(d, tz)).sort().at(-1);
  if (lastRevised) dates.push({ date: addSpecificBusinessDays(lastRevised, 4), why: "four business days after the last revised Loan Estimate was received (1026.19(e)(4)(ii))" });
  const cds = [...input.closingDisclosures].sort((a, b) => a.version - b.version);
  const resetting = cds.filter((c, i) => i === 0 || c.revision?.reasons.some((r) => r !== "other")).at(-1);
  if (resetting) dates.push({ date: addSpecificBusinessDays(receivedOn(resetting.delivery, tz), 3), why: `three business days after Closing Disclosure version ${resetting.version} was received (1026.19(f)(1)(ii)(A)${resetting.version > 1 ? ", a new wait under (f)(2)(ii)" : ""})` });
  if (!dates.length) return { because: ["no disclosures yet"] };
  const latest = dates.sort((a, b) => a.date.localeCompare(b.date)).at(-1)!;
  return { date: latest.date, because: dates.map((d) => `${d.date}: ${d.why}`) };
}

/**
 * What a creditor may owe back under the tolerances, indicatively: any increase in a zero-tolerance fee, and the
 * amount by which the 10% bucket's total exceeds 110% of what the Loan Estimate disclosed (1026.19(e)(3)(i)-(ii)),
 * refundable within 60 days after consummation ((f)(2)(v)). A revised Loan Estimate for a valid changed circumstance
 * resets the comparison; pass the amounts it disclosed.
 *
 * 0.90.0: a smaller lender credit at closing than the Loan Estimate disclosed is a zero-tolerance increase (Comment
 * 19(e)(3)(i)-5), when `lenderCredits` is given. And a 10%-bucket service disclosed on the Loan Estimate but not charged
 * at closing is left out of both totals (Comment 19(e)(3)(ii)-2), so its estimate can't absorb other charges' rises.
 * The comment numbers are as a 2026-12-20 audit cited them; they weren't checked against the official interpretations here.
 */
export function toleranceCure(loanEstimate: { key: string; tolerance: z.infer<typeof Tolerance>; amountCents: number }[], closing: { key: string; tolerance: z.infer<typeof Tolerance>; amountCents: number }[],
  lenderCredits?: { loanEstimateCents: number; closingCents: number }) {
  const le = new Map(loanEstimate.map((f) => [f.key, f])), cd = new Map(closing.map((f) => [f.key, f]));
  const keys = [...new Set([...cd.keys(), ...le.keys()])];
  // A charge's bucket is set by what it is (1026.19(e)(3)), not by each disclosure separately: a fee placed in different
  // buckets on the two is judged by the stricter one and reported, since one of the disclosures has it wrong.
  const RANK = { zero: 0, ten_percent: 1, unlimited: 2 } as const;
  const bucket = (k: string) => [le.get(k)?.tolerance, cd.get(k)?.tolerance].filter((t): t is keyof typeof RANK => !!t).sort((a, b) => RANK[a] - RANK[b])[0];
  const amount = (m: typeof le, k: string) => m.get(k)?.amountCents ?? 0;
  const zero = keys.filter((k) => bucket(k) === "zero").map((k) => ({ key: k, overCents: Math.max(0, amount(cd, k) - amount(le, k)) })).filter((x) => x.overCents > 0);
  const ten = keys.filter((k) => bucket(k) === "ten_percent" && amount(cd, k) > 0);   // charged at closing
  const tenLe = ten.reduce((s, k) => s + amount(le, k), 0), tenCd = ten.reduce((s, k) => s + amount(cd, k), 0);
  const tenOver = Math.max(0, tenCd - Math.floor(tenLe * 1.1));
  const mismatched = keys.filter((k) => le.has(k) && cd.has(k) && le.get(k)!.tolerance !== cd.get(k)!.tolerance)
    .map((k) => ({ key: k, loanEstimate: le.get(k)!.tolerance, closingDisclosure: cd.get(k)!.tolerance, judgedAs: bucket(k)! }));
  const creditOver = lenderCredits ? Math.max(0, lenderCredits.loanEstimateCents - lenderCredits.closingCents) : 0;
  const notCharged = keys.filter((k) => bucket(k) === "ten_percent" && amount(cd, k) === 0 && amount(le, k) > 0);
  return { zeroTolerance: zero, tenPercent: { loanEstimateCents: tenLe, closingCents: tenCd, overCents: tenOver, ...(notCharged.length ? { notCharged } : {}) },
    ...(lenderCredits ? { lenderCreditOverCents: creditOver } : {}), totalCents: zero.reduce((s, z) => s + z.overCents, 0) + tenOver + creditOver,
    ...(mismatched.length ? { bucketMismatches: mismatched } : {}) };
}

/**
 * When the right to rescind ends (a refinance or home equity loan on the principal dwelling, 1026.23(a)(3)(i)):
 * midnight of the third specific business day after the last of consummation, the rescission notice, and the
 * material disclosures, counted in the property's local days and returned as an instant. Pass the dates that are
 * known; a caller with no notice recorded shouldn't report an end at all (the router doesn't).
 */
export function rescissionEnds(c: { consummatedAt: string; rescissionNoticeAt?: string; materialDisclosuresAt?: string }, timeZone = "UTC"): string {
  const last = [c.consummatedAt, c.rescissionNoticeAt, c.materialDisclosuresAt].filter(Boolean).map((x) => localDate(x!, timeZone)).sort().at(-1)!;
  return endOfLocalDay(addSpecificBusinessDays(last, 3), timeZone);
}

// ---------------------------------------------------------------- wire instructions anyone can check

/**
 * Wire instructions from the settlement agent, signed with a key its own domain lists, so the borrowers (and their
 * agent) can check they're genuine before sending money. A change of account is the classic fraud: every new version
 * is flagged to the borrowers, who should confirm by phone at a number they already have.
 */
export const WireInstructions = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  transactionId: RecordId,
  version: z.number().int().min(1),
  issuedBy: z.object({ institutionId: RecordId, name: z.string().min(1), partyId: z.string().min(1) }),
  beneficiary: z.object({ name: z.string().min(1), bankName: z.string().min(1), routingNumber: z.string().regex(/^\d{9}$/), accountNumber: z.string().regex(/^\d{4,17}$/), reference: z.string().min(1) }),
  amountCents: Cents.positive().optional(),
  issuedAt: IsoDateTime,
  validUntil: IsoDateTime,
  signature: Jws,                                       // ES256 or ML-DSA
  cosignatures: Cosignatures.optional(),                // hybrid: the same claims signed by another of the institution's keys
});
export type WireInstructions = z.infer<typeof WireInstructions>;
export type WireInstructionsT = z.infer<typeof WireInstructions>;

const wireClaims = (w: Omit<WireInstructionsT, "signature" | "cosignatures">) => ({ typ: "pf-wire-instructions", id: w.id, transactionId: w.transactionId, version: w.version, hash: canonicalHash({ ...w, signature: undefined, cosignatures: undefined }) });

/** An ABA routing number's checksum. */
export function routingNumberValid(r: string): boolean {
  if (!/^\d{9}$/.test(r)) return false;
  const d = r.split("").map(Number);
  return (3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8])) % 10 === 0;
}

export function signWireInstructions(w: Omit<z.input<typeof WireInstructions>, "signature" | "cosignatures">, key: SignKey, kid: string, also: Signer[] = []): WireInstructionsT {
  const { cosignatures: _, ...normal } = WireInstructions.parse({ ...w, signature: { format: "jws", token: "pending" } });
  return { ...normal, ...signClaims("pf-wire+jwt", wireClaims(normal), { key, kid }, also) };
}

/** Problems with wire instructions: signed by a key of the issuing institution, unaltered, a valid routing number, and not expired. */
export function verifyWireInstructions(input: unknown, keys: Record<string, SigningKey> | undefined, at: string): string[] {
  const parsed = WireInstructions.safeParse(input);
  if (!parsed.success) return zodIssues(parsed.error);
  const w = parsed.data;
  const extra = unsignedFields(input, w);
  if (extra.length) return [`the instructions carry fields no signature covers (${extra.join(", ")}): don't send money`];
  if (!keys) return [`no keys on file for ${w.issuedBy.institutionId}: don't send money`];
  if (!routingNumberValid(w.beneficiary.routingNumber)) return ["the routing number isn't valid"];
  if (Date.parse(w.issuedAt) > Date.parse(at) + 5 * 60_000) return [`the instructions are dated ${w.issuedAt}, in the future: don't send money`];
  // judged now: a key the institution has retired or reported compromised signs nothing, whatever date it puts on it
  const r = checkSigned(w.signature, w.cosignatures, keys, at, `${w.issuedBy.institutionId}'s`, "pf-wire+jwt");
  if (!r.ok) return [r.issue.startsWith("signed with a key") ? `not signed with a key of ${w.issuedBy.institutionId}: don't send money` : r.issue === "a signature doesn't verify" ? "the signature doesn't verify: don't send money" : r.issue === "a signature is malformed" ? "the signature is malformed: don't send money" : `${r.issue}: don't send money`];
  if (!canonicalHashMatches(r.primary.claims.hash, { ...w, signature: undefined, cosignatures: undefined })) return ["the instructions changed after they were signed: don't send money"];
  if (Date.parse(w.validUntil) <= Date.parse(at)) return ["these instructions have expired"];
  return [];
}
