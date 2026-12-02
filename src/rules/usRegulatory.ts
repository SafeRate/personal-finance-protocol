/**
 * US regulatory reference rules: checks that encode law or program rules rather than structure.
 * Opt-in, dated, and sourced. Each rule says whether its source has been verified or still needs
 * counsel review. Structural validity never depends on these.
 */
import type { z } from "zod";
import type { FinancingProduct } from "../core/financingProduct";
import type { Quote } from "../core/quote";

type Product = z.infer<typeof FinancingProduct>;

export type RegulatoryRule = {
  id: string;
  title: string;
  jurisdiction: "US";
  source: string;
  effectiveFrom: string;                 // ISO date the rule applies from
  reviewStatus: "sourced" | "needs_counsel_review";
  check: (p: Product) => string | null;  // a message when the product conflicts with the rule
};

const isMortgage = (p: Product) => p.extension.vertical === "mortgage";

export const US_REGULATORY_RULES: RegulatoryRule[] = [
  {
    id: "us.fha.residency",
    title: "FHA: no non-permanent residents",
    jurisdiction: "US",
    source: "HUD Mortgagee Letter 2025-09",
    effectiveFrom: "2025-05-25",
    reviewStatus: "sourced",
    check: (p) => isMortgage(p) && p.extension.vertical === "mortgage" && p.extension.mortgageType === "fha"
      && p.borrower.residencies.some((r) => !["us_citizen", "permanent_resident"].includes(r))
      ? "FHA products are limited to US citizens and permanent residents" : null,
  },
  {
    id: "us.irc25d.expired",
    title: "Residential clean energy credit (Section 25D) ended",
    jurisdiction: "US",
    source: "Internal Revenue Code Section 25D, as amended in 2025: no credit for expenditures after 2025-12-31",
    effectiveFrom: "2026-01-01",
    reviewStatus: "sourced",
    check: (p) => p.extension.vertical === "energy" && p.extension.reamortization?.assumedPaydownSource === "federal_25d"
      ? "a re-amortization can't assume the federal 25D credit" : null,
  },
  {
    id: "us.hecm.fha_insured",
    title: "HECMs are FHA-insured",
    jurisdiction: "US",
    source: "HECM program, 12 U.S.C. 1715z-20",
    effectiveFrom: "1989-01-01",
    reviewStatus: "sourced",
    check: (p) => p.extension.vertical === "mortgage" && p.extension.reverse?.program === "hecm" && p.extension.mortgageType !== "fha"
      ? "HECMs must be FHA mortgage type" : null,
  },
  {
    id: "us.hecm.min_age",
    title: "HECM youngest borrower 62 or older",
    jurisdiction: "US",
    source: "HUD HECM program rules",
    effectiveFrom: "1989-01-01",
    reviewStatus: "needs_counsel_review",
    check: (p) => p.extension.vertical === "mortgage" && p.extension.reverse?.program === "hecm"
      && (p.borrower.qualifiers?.minBorrowerAge ?? 0) < 62 ? "HECM youngest borrower must be 62+" : null,
  },
  {
    id: "us.hecm.fixed_lump_sum",
    title: "Fixed-rate HECMs disburse as a single lump sum",
    jurisdiction: "US",
    source: "HUD HECM program rules",
    effectiveFrom: "2013-01-01",
    reviewStatus: "needs_counsel_review",
    check: (p) => p.extension.vertical === "mortgage" && p.extension.reverse?.program === "hecm" && p.terms.structure === "reverse"
      && p.terms.rate.type === "fixed" && p.terms.payoutOptions.some((o) => o !== "lump_sum")
      ? "fixed-rate HECMs offer only a lump sum" : null,
  },
  // SBA (checked against eCFR on 2026-12-02; effectiveFrom is the Federal Register date of the amendment each section cites)
  {
    id: "us.sba.7a_max_amount",
    title: "SBA 7(a): no loan above $5,000,000",
    jurisdiction: "US",
    source: "13 CFR 120.151 (eCFR, checked 2026-12-02)",
    effectiveFrom: "2011-10-12",
    reviewStatus: "sourced",
    check: (p) => {
      const max = sba7a(p) && "amountCents" in p.terms ? p.terms.amountCents?.max : undefined;
      return typeof max === "number" && max > 500000000 ? "a 7(a) loan is at most $5,000,000" : null;
    },
  },
  {
    id: "us.sba.7a_guaranty",
    title: "SBA 7(a): a guaranty of at most 85% up to $150,000 and 75% above",
    jurisdiction: "US",
    source: "13 CFR 120.210 (eCFR, checked 2026-12-02). Not applied to SBA Express (50%, Small Business Act 7(a)(31)) or export loans.",
    effectiveFrom: "2011-10-12",
    reviewStatus: "sourced",
    check: (p) => {
      if (p.extension.vertical !== "sba" || !["7a", "7a_small", "caplines"].includes(p.extension.sbaProgram)) return null;
      const e = p.extension;
      // without tiers, guarantyPct is checked against the higher limit only; a tier holding any loan above $150,000 is capped at 75%
      const over = e.guarantyPct > 85 || (e.guarantyTiers ?? []).some((t) => t.pct > 85 || (t.pct > 75 && (t.maxAmountCents == null || t.maxAmountCents > 15000000)));
      return over ? "a 7(a) guaranty is at most 85% on loans up to $150,000 and 75% above" : null;
    },
  },
  {
    id: "us.sba.504_structure",
    title: "SBA 504: a debenture of at most 40% and a borrower contribution of at least 10% (15% for a new business or a special-purpose building, 20% for both)",
    jurisdiction: "US",
    source: "13 CFR 120.801(c) and 120.910(a) (eCFR, checked 2026-12-02)",
    effectiveFrom: "1999-01-13",
    reviewStatus: "sourced",
    check: (p) => {
      const s = p.extension.vertical === "sba" ? p.extension.sba504 : undefined;
      if (!s) return null;
      const low = s.cdcDebenturePct > 40 || s.borrowerContributionPct < 10 || (s.contributionNewBusinessPct ?? 15) < 15
        || (s.contributionSpecialPurposePct ?? 15) < 15 || (s.contributionBothPct ?? 20) < 20;
      return low ? "a 504 debenture is at most 40% of the project, and the borrower contributes at least 10% (15% for a new business or a special-purpose building, 20% for both)" : null;
    },
  },
  {
    id: "us.sba.occupancy",
    title: "SBA real estate: the business occupies at least 51% of an existing building and 60% of a new one",
    jurisdiction: "US",
    source: "13 CFR 120.131 and 120.870(b) (eCFR, checked 2026-12-02)",
    effectiveFrom: "2003-08-28",
    reviewStatus: "sourced",
    check: (p) => {
      const o = p.extension.vertical === "sba" ? p.extension.realEstate?.minOccupancyPct : undefined;
      return o && (o.existing < 51 || o.newConstruction < 60) ? "an SBA borrower occupies at least 51% of an existing building and 60% of new construction" : null;
    },
  },
];

const sba7a = (p: Product) => p.extension.vertical === "sba" && ["7a", "7a_small", "express", "caplines"].includes(p.extension.sbaProgram);

/** Run the rules in force on `asOf` against a product. */
export function regulatoryIssues(p: Product, asOf: string, rules = US_REGULATORY_RULES) {
  return rules
    .filter((r) => r.effectiveFrom <= asOf && (p.country ?? "US") === r.jurisdiction)
    .flatMap((r) => { const m = r.check(p); return m ? [{ ruleId: r.id, message: m, source: r.source, reviewStatus: r.reviewStatus }] : []; });
}

// ---------------------------------------------------------------- quotes

type QuoteT = z.infer<typeof Quote>;
type FinancingDetail = Extract<QuoteT["detail"], { family: "financing" }>;

/** A rule that encodes law about a quote's terms, like a product rule: opt-in, dated and sourced. */
export type QuoteRegulatoryRule = Omit<RegulatoryRule, "check"> & { check: (q: QuoteT) => string | null };

const financing = (q: QuoteT): FinancingDetail | undefined => q.detail.family === "financing" ? q.detail : undefined;

export const US_QUOTE_REGULATORY_RULES: QuoteRegulatoryRule[] = [
  {
    id: "us.hpa.pmi_termination",
    title: "Homeowners Protection Act: private MI cancels on request at 80% and ends automatically at 78%",
    jurisdiction: "US",
    source: "12 U.S.C. 4901(2), (7) and (18) and 4902(a)-(c), (g), checked 2026-12-02: cancelled on the borrower's request once the balance is first scheduled to reach 80% of original value, ended automatically at 78%, and at the latest after the midpoint of the amortization period. High-risk loans (4902(g)) end at 77% or the midpoint instead, which this rule doesn't model",
    effectiveFrom: "1999-07-29",
    reviewStatus: "sourced",
    check: (q) => {
      const t = financing(q)?.mortgageInsurance?.termination;
      if (t?.rule !== "hpa") return null;
      if (t.requestAtLtv < 80) return `cancellation on request is available once the balance is scheduled to reach 80% of original value, not only at ${t.requestAtLtv}%`;
      if (t.automaticAtLtv < 78) return `private mortgage insurance ends automatically at a scheduled 78% of original value, not ${t.automaticAtLtv}%`;
      return null;
    },
  },
  {
    id: "us.fha.annual_mip_duration",
    title: "FHA annual MIP: 11 years at an LTV of 90% or less, else the loan term",
    jurisdiction: "US",
    source: "HUD Mortgagee Letter 2013-04, for FHA case numbers assigned on or after 2013-06-03 (the LTV leaves out a financed upfront MIP), checked 2026-12-02. Later mortgagee letters changed the premium rates; whether any changed the duration was not checked",
    effectiveFrom: "2013-06-03",
    reviewStatus: "needs_counsel_review",
    check: (q) => {
      const d = financing(q), mi = d?.mortgageInsurance;
      if (mi?.program !== "fha_annual_mip" || !mi.termination || d?.ltv == null) return null;
      const short = d.termMonths != null && d.termMonths <= 132;   // a term of 11 years or less ends first: either way, the whole term
      if (d.ltv <= 90 && !short && !(mi.termination.rule === "fixed_years" && mi.termination.years === 11)) return "at an LTV of 90% or less, FHA's annual MIP runs 11 years";
      if (d.ltv > 90 && mi.termination.rule !== "life_of_loan") return "above 90% LTV, FHA's annual MIP runs for the loan term";
      return null;
    },
  },
  {
    id: "us.regz.no_dual_compensation",
    title: "Regulation Z: a broker the creditor pays takes no compensation from the borrower",
    jurisdiction: "US",
    source: "12 CFR 1026.36(d)(2)(i), checked 2026-12-02: when the consumer pays a loan originator directly, no one else may compensate that originator for the transaction, and an originator the creditor compensates may not take compensation from the consumer. A fee typed broker_compensation is the borrower's payment",
    effectiveFrom: "2011-04-06",
    reviewStatus: "needs_counsel_review",
    check: (q) => {
      const bc = financing(q)?.brokerCompensation;
      if (bc?.type !== "lender_paid") return null;
      return q.fees.some((f) => f.type === "broker_compensation" && (f.paidBy ?? "borrower") === "borrower")
        ? "a broker paid by the lender charges the borrower no broker compensation" : null;
    },
  },
];

/** Run the quote rules in force on `asOf` against a quote. */
export function quoteRegulatoryIssues(q: QuoteT, asOf: string, rules = US_QUOTE_REGULATORY_RULES) {
  return rules
    .filter((r) => r.effectiveFrom <= asOf)
    .flatMap((r) => { const m = r.check(q); return m ? [{ ruleId: r.id, message: m, source: r.source, reviewStatus: r.reviewStatus }] : []; });
}
