/**
 * The schemas from prequal.ts (0.102.0), with nothing from node:, so personal-finance-protocol/schemas loads them in a
 * Worker or browser. prequal.ts re-exports them.
 */
import { z } from "zod";
import { Cents, IsoDateTime, RecordId, SchemaVersion, Occupancy, Digest, digestsNameAlgorithm, PlainText } from "../core/primitives";
import { Cosignatures, Jws } from "./jws";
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
export type PrequalificationInput = z.input<typeof Prequalification>;
export type PrequalLetterInput = z.input<typeof PrequalLetter>;
