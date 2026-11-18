/**
 * US regulatory reference rules: checks that encode law or program rules rather than structure.
 * Opt-in, dated, and sourced. Each rule says whether its source has been verified or still needs
 * counsel review. Structural validity never depends on these.
 */
import type { z } from "zod";
import type { FinancingProduct } from "../core/financingProduct";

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
];

/** Run the rules in force on `asOf` against a product. */
export function regulatoryIssues(p: Product, asOf: string, rules = US_REGULATORY_RULES) {
  return rules
    .filter((r) => r.effectiveFrom <= asOf && (p.country ?? "US") === r.jurisdiction)
    .flatMap((r) => { const m = r.check(p); return m ? [{ ruleId: r.id, message: m, source: r.source, reviewStatus: r.reviewStatus }] : []; });
}
