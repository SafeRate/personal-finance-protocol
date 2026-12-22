/**
 * Prequalification, preapproval, and letters for an offer.
 *
 * A shopper asks a provider to prequalify them: they share identity and income under consent and, where the provider
 * pulls credit, authorize the pull. The provider returns a prequalification: how much it would lend and on what basis.
 * A preapproval is the same record at a higher level: credit pulled and income verified, often with automated
 * underwriting. Neither is a commitment to lend.
 *
 * For a home purchase the shopper then asks for a letter for one offer: a property (or "to be determined") and a price
 * up to what they're approved for, so a seller sees the offer, not the ceiling. The provider signs the letter with a
 * key its own domain lists, so a listing agent can check it's genuine, unaltered, and unexpired.
 */
import { z } from "zod";
import { Cents, IsoDateTime, RecordId, SchemaVersion, Occupancy, zodIssues, Digest, digestsNameAlgorithm, PlainText } from "../core/primitives";
import { canonicalHash, canonicalHashMatches } from "./mandates";
import { checkSigned, Cosignatures, Jws, signClaims, windowOf, type SignKey, type Signer, unsignedFields } from "./signatures";
import type { SigningKey, HostGrant } from "./registry";
import { instant } from "../core/primitives";

export const Prequalification = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  providerId: RecordId,
  householdRef: z.string().min(1),
  people: z.array(RecordId).min(1),                     // the borrowers it covers
  requestId: RecordId.optional(),                       // the quote request it came from, if any
  level: z.enum(["prequalified", "preapproved"]),
  /** What it rests on: how credit was checked, what was verified, and any automated underwriting. */
  basis: z.object({
    credit: z.enum(["self_reported", "soft_pull", "hard_pull"]),
    incomeVerified: z.boolean(),
    assetsVerified: z.boolean(),
    employmentVerified: z.boolean(),
    automatedUnderwriting: z.object({ system: z.enum(["desktop_underwriter", "loan_product_advisor", "other"]), recommendation: z.string().min(1) }).optional(),
  }),
  maxLoanAmountCents: Cents.positive(),
  maxPurchasePriceCents: Cents.positive().optional(),
  /** 0.90.0: an upfront fee financed into the loan amount (VA's funding fee, USDA's guarantee fee, FHA's upfront premium), so the loan may exceed the price by it. */
  financedFeeCents: Cents.positive().optional(),
  /** What it assumes: the programs or products, occupancy, and anything priced in (a rate, taxes, insurance). */
  programs: z.array(z.string().min(1)).min(1),
  productIds: z.array(RecordId).default([]),
  occupancy: Occupancy,
  assumptions: z.array(z.string().min(1)).default([]),
  conditions: z.array(PlainText(500, 1)).max(50).default([]),   // e.g. "satisfactory appraisal", "no change in employment"
  issuedBy: z.object({ personId: RecordId.optional(), nmlsId: z.string().optional() }).optional(),
  issuedAt: IsoDateTime,
  expiresAt: IsoDateTime,
  status: z.enum(["active", "expired", "withdrawn", "superseded"]).default("active"),
}).superRefine((p, ctx) => {
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (p.level === "preapproved" && p.basis.credit === "self_reported") issue(["basis", "credit"], "a preapproval rests on a credit report, not self-reported credit");
  if (p.level === "preapproved" && !p.basis.incomeVerified) issue(["basis", "incomeVerified"], "a preapproval verifies income");
  // 0.90.0: less any upfront fee financed into it; a 100% VA or USDA loan with its fee financed is above the price by the fee
  for (const m of financedFeeIssues(p.maxLoanAmountCents, p.maxPurchasePriceCents, p.financedFeeCents)) issue(["maxPurchasePriceCents"], m);
  if (Date.parse(p.expiresAt) <= Date.parse(p.issuedAt)) issue(["expiresAt"], "expires after it's issued");
});
export type Prequalification = z.infer<typeof Prequalification>;
export type PrequalificationT = z.infer<typeof Prequalification>;

/**
 * 0.90.0: a loan may exceed the price only by an upfront fee financed into it. The fee is bounded at 5% of the base loan,
 * a sanity bound above each program's upfront fee (VA's funding fee, USDA's guarantee fee and FHA's upfront premium are
 * each a few percent of it), not a program's rate.
 */
export function financedFeeIssues(loan: number, price: number | undefined, fee: number | undefined): string[] {
  const out: string[] = [];
  if (fee != null && fee * 20 > loan - fee) out.push("a financed upfront fee is a few percent of the loan, at most 5% of its base amount");
  if (price != null && loan - (fee ?? 0) > price) out.push(fee ? "the loan, less the upfront fee financed into it, can't exceed the price" : "the loan can't exceed the price, unless an upfront fee is financed into it (financedFeeCents)");
  return out;
}

/** A letter for one offer, signed by the provider. It carries what a seller needs, and nothing more about the buyer. */
export const PrequalLetter = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  prequalificationId: RecordId,
  providerId: RecordId,
  lender: z.object({ name: z.string().min(1), nmlsId: z.string().min(1) }),
  loanOfficer: z.object({ name: z.string().min(1), nmlsId: z.string().min(1) }).optional(),
  level: z.enum(["prequalified", "preapproved"]),
  borrowers: z.array(z.object({ given: z.string().min(1), family: z.string().min(1) })).min(1),
  property: z.union([
    z.object({ line1: z.string().min(1), city: z.string().min(1), state: z.string().length(2), postalCode: z.string().regex(/^\d{5}(-\d{4})?$/) }),
    z.literal("to_be_determined"),
  ]),
  purchasePriceCents: Cents.positive(),
  loanAmountCents: Cents.positive(),
  /** 0.90.0: an upfront fee financed into the loan amount (VA's funding fee, USDA's guarantee fee, FHA's upfront premium). */
  financedFeeCents: Cents.positive().optional(),
  program: z.string().min(1),                           // e.g. "Conventional 30-year fixed"
  occupancy: Occupancy,
  conditions: z.array(PlainText(500, 1)).max(50).default([]),
  issuedAt: IsoDateTime,
  expiresAt: IsoDateTime,
  /** The printable letter, when there is one: its hash, so the PDF can be checked against this record. */
  document: z.object({ sha256: Digest, contentType: z.string().min(1) }).optional(),   // sha256: the name is historical, the value names its algorithm
  /** Set when the provider's managed host signed it on the provider's behalf: the host's domain. */
  host: z.string().optional(),
  signature: Jws,                                    // the provider's JWS over the letter (ES256 or ML-DSA)
  cosignatures: Cosignatures.optional(),             // hybrid: the same claims signed by another of its keys
}).superRefine((l, ctx) => {
  digestsNameAlgorithm(l, ["document.sha256"], ctx);   // 0.61.0: a digest names its algorithm
  for (const m of financedFeeIssues(l.loanAmountCents, l.purchasePriceCents, l.financedFeeCents)) ctx.addIssue({ code: "custom", path: ["loanAmountCents"], message: m });
  if (Date.parse(l.expiresAt) <= Date.parse(l.issuedAt)) ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "expires after it's issued" });
});
export type PrequalLetter = z.infer<typeof PrequalLetter>;
export type PrequalLetterT = z.infer<typeof PrequalLetter>;

const letterClaims = (l: Omit<PrequalLetterT, "signature" | "cosignatures">) =>
  ({ typ: "pf-prequal-letter", letterId: l.id, providerId: l.providerId, expiresAt: l.expiresAt, letterHash: canonicalHash({ ...l, signature: undefined, cosignatures: undefined }) });

/** The provider (or its managed host, naming itself in `host`) signs a letter. */
export function signLetter(l: z.input<typeof PrequalLetter> | Omit<z.input<typeof PrequalLetter>, "signature">, key: SignKey, kid: string, also: Signer[] = []): PrequalLetterT {
  const normal = PrequalLetter.parse({ ...l, signature: { format: "jws", token: "pending" }, cosignatures: undefined });
  const { cosignatures: _, ...rest } = normal;
  return { ...rest, ...signClaims("pf-letter+jwt", letterClaims(normal), { key, kid }, also) };
}

/**
 * Problems with a letter, or []: signed with one of the provider's keys (or by its managed host, when the provider's
 * manifest lets the host sign letters), unaltered, valid at `at`, and unexpired.
 */
export function verifyLetter(input: unknown, keys: Record<string, SigningKey>, host: (HostGrant & { letters?: boolean }) | undefined, at: string): string[] {
  const parsed = PrequalLetter.safeParse(input);
  if (!parsed.success) return zodIssues(parsed.error);
  const l = parsed.data;
  const extra = unsignedFields(input, l);
  if (extra.length) return [`the letter carries fields no signature covers (${extra.join(", ")})`];
  let ring = keys;
  if (l.host) {
    if (!host || host.domain !== l.host) return [`${l.host} isn't ${l.providerId}'s managed host`];
    if (!host.letters) return [`${l.providerId}'s managed host can't sign letters`];
    if (host.validUntil && Date.parse(at) >= Date.parse(host.validUntil)) return [`${l.providerId}'s grant to ${l.host} has ended`];
    ring = host.keys;
  }
  if (Date.parse(l.issuedAt) > Date.parse(at) + 5 * 60_000) return [`the letter is dated ${l.issuedAt}, in the future`];
  const r = checkSigned(l.signature, l.cosignatures, ring, at, `${l.providerId}'s`, "pf-letter+jwt");   // judged now, not at the date the letter states
  if (!r.ok) return [r.issue.startsWith("signed with a key") ? `the letter isn't signed with a key of ${l.providerId}` : r.issue === "a signature doesn't verify" ? "the letter's signature doesn't verify" : r.issue.startsWith("a signature is malformed") ? "the letter's signature is malformed" : `the letter: ${r.issue}`];
  if (r.all.some((c) => { const w = windowOf(c.entry); return w.validUntil && Date.parse(l.issuedAt) >= Date.parse(w.validUntil); })) return [`the key had stopped being valid when the letter was issued`];
  if (!canonicalHashMatches(r.primary.claims.letterHash, { ...l, signature: undefined, cosignatures: undefined })) return ["the letter changed after it was signed"];
  if (Date.parse(l.expiresAt) <= Date.parse(at)) return [`the letter expired at ${l.expiresAt}`];
  return [];
}

/** Problems with a letter against the prequalification it comes from: the same provider and level, active, within its amounts. */
export function letterFitsIssues(l: PrequalLetterT, p: PrequalificationT, at: string): string[] {
  const out: string[] = [];
  if (l.prequalificationId !== p.id || l.providerId !== p.providerId) out.push("the letter is for a different prequalification");
  if (p.status !== "active" || instant(p.expiresAt) <= instant(at)) out.push(`the prequalification is ${p.status === "active" ? "expired" : p.status}`);
  if (l.level !== p.level) out.push(`the letter says ${l.level}, the prequalification is ${p.level}`);
  if (l.loanAmountCents > p.maxLoanAmountCents) out.push("the loan amount is over what's approved");
  if (p.maxPurchasePriceCents != null && l.purchasePriceCents > p.maxPurchasePriceCents) out.push("the price is over what's approved");
  if (Date.parse(l.expiresAt) > Date.parse(p.expiresAt)) out.push("the letter outlasts the prequalification");
  if (l.occupancy !== p.occupancy) out.push("the letter's occupancy isn't the prequalification's");
  return out;
}
