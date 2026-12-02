/**
 * SBA figures from a product's own terms: the guaranty on a loan amount, the upfront guaranty fee for a fiscal year's
 * schedule, and a 504 borrower's contribution. Nothing here holds a fee or percentage of its own: the program's
 * figures are cited facts in the registry (pfp:sba-7a, pfp:sba-504) and products state theirs.
 */
import type { z } from "zod";
import type { Sba504Structure, SbaExtension } from "../core/financingProduct";

type Sba = z.infer<typeof SbaExtension>;

/** SBA's fiscal year for a date: October 1 starts the next one (2026-10-01 is in fiscal year 2027). */
export function sbaFiscalYear(isoDate: string): number {
  const [y, m] = isoDate.split("-").map(Number);
  return m >= 10 ? y + 1 : y;
}

/** The guaranty on a loan amount: the tier it falls in, or the product's guarantyPct without tiers. Cents round half up. */
export function sbaGuaranty(e: Sba, loanAmountCents: number): { pct: number; guaranteedCents: number } {
  const tier = e.guarantyTiers?.find((t) => t.maxAmountCents == null || loanAmountCents <= t.maxAmountCents);
  const pct = tier?.pct ?? e.guarantyPct;
  return { pct, guaranteedCents: Math.round(loanAmountCents * pct / 100) };
}

export type SbaFee =
  | { fiscalYear: number; guarantyPct: number; guaranteedCents: number; feeCents: number; line: number }
  | { unknown: string };

/**
 * The upfront guaranty fee on a loan approved on `approvedOn`, from the product's schedule. A schedule is for its own
 * fiscal year only: a loan approved in another year gets `unknown`, never last year's fee. The fee is the line's
 * percentage of the guaranteed portion (with `above`, the part over its amount at its own percentage), rounded to the cent.
 */
export function sbaUpfrontFee(e: Sba, loan: { loanAmountCents: number; termMonths: number; approvedOn: string }): SbaFee {
  const s = e.guarantyFees;
  if (!s) return { unknown: "The product states no guaranty fee schedule." };
  const fy = sbaFiscalYear(loan.approvedOn);
  if (fy !== s.fiscalYear) return { unknown: `The product's fee schedule is for fiscal year ${s.fiscalYear}; a loan approved on ${loan.approvedOn} is in fiscal year ${fy}.` };
  const line = s.upfront.findIndex((l) => (l.maxMaturityMonths == null || loan.termMonths <= l.maxMaturityMonths) && (l.maxAmountCents == null || loan.loanAmountCents <= l.maxAmountCents));
  const l = s.upfront[line];   // the schedule's last line is open on both, so one always matches
  const { pct, guaranteedCents } = sbaGuaranty(e, loan.loanAmountCents);
  const over = l.above && guaranteedCents > l.above.guaranteedCents ? guaranteedCents - l.above.guaranteedCents : 0;
  const fee = (guaranteedCents - over) * l.pctOfGuaranteed / 100 + over * (l.above?.pctOfGuaranteed ?? 0) / 100;
  return { fiscalYear: s.fiscalYear, guarantyPct: pct, guaranteedCents, feeCents: Math.round(fee), line };
}

/** The contribution a 504 borrower makes, percent of the project cost, for a new business, a special-purpose building, both, or neither. */
export function sba504Contribution(s: z.infer<typeof Sba504Structure>, f: { newBusiness: boolean; specialPurpose: boolean }): number {
  const base = s.borrowerContributionPct;
  const nb = s.contributionNewBusinessPct ?? base, sp = s.contributionSpecialPurposePct ?? base;
  if (f.newBusiness && f.specialPurpose) return s.contributionBothPct ?? Math.max(nb, sp);
  return f.newBusiness ? nb : f.specialPurpose ? sp : base;
}
