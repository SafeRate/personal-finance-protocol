/**
 * Property insurance terms shared by an InsuranceProduct (what a carrier offers) and an insurance quote's detail
 * (what it priced): deductibles by peril, flat or a percentage of the dwelling limit; how the dwelling and the roof are
 * valued; endorsements and exclusions; the mortgagee clause; and the carrier's financial-strength ratings.
 *
 * Homeowners is an early preview: these shapes are experimental and may change before they are marked stable.
 */
import { z } from "zod";
import { Cents, IsoDate, UsState } from "./primitives";

/**
 * The perils a deductible can apply to. all_other_perils is the policy's ordinary deductible; the others replace it
 * for a loss from that peril, as the policy (and, for hurricanes, the state's law) defines it.
 */
export const Peril = z.enum(["all_other_perils", "wind_hail", "named_storm", "hurricane", "earthquake", "wildfire"]);   // wildfire: 0.101.0
export type PerilT = z.infer<typeof Peril>;

/** A percentage of the dwelling limit (Coverage A), above 0 and at most 100: 2 means 2%. */
const PctOfDwelling = z.number().gt(0).max(100);

const deductibleShape = {
  peril: Peril,
  /** A flat deductible, in cents. */
  amountCents: Cents.nonnegative().optional(),
  /** A deductible as a percentage of the dwelling limit (Coverage A): 2 means 2% of it. */
  pctOfDwelling: PctOfDwelling.optional(),
  /** For a percentage deductible: the least it can be, in cents, whatever the percentage comes to. */
  minCents: Cents.nonnegative().optional(),
};
const oneBasis = (d: { amountCents?: number; pctOfDwelling?: number; minCents?: number }, ctx: z.RefinementCtx) => {
  if ((d.amountCents == null) === (d.pctOfDwelling == null)) ctx.addIssue({ code: "custom", path: ["amountCents"], message: "a deductible is a flat amount or a percentage of the dwelling limit, not both" });
  if (d.minCents != null && d.pctOfDwelling == null) ctx.addIssue({ code: "custom", path: ["minCents"], message: "only a percentage deductible has a minimum" });
};

/** One deductible a product offers for a peril. A product lists each choice it offers; several for a peril are options. */
export const DeductibleOption = z.object({ key: z.string().regex(/^[a-z0-9][a-z0-9-]*$/), ...deductibleShape }).superRefine(oneBasis);
/** The deductible a quote priced for a peril, with what it comes to in cents on the quoted dwelling limit. */
export const QuotedDeductible = z.object({
  ...deductibleShape,
  /** What a percentage deductible comes to on the quoted dwelling limit, in cents (at least minCents). */
  appliedCents: Cents.nonnegative().optional(),
}).superRefine(oneBasis);

/**
 * What a percentage of the dwelling limit comes to, in whole cents: the percentage is taken to basis points so the
 * product is an exact integer, then rounded half up to the cent, and raised to the minimum when there is one.
 */
export function deductibleCents(d: { amountCents?: number; pctOfDwelling?: number; minCents?: number }, dwellingCents?: number): number | undefined {
  if (d.amountCents != null) return d.amountCents;
  if (d.pctOfDwelling == null || dwellingCents == null) return undefined;
  const bps = Math.round(d.pctOfDwelling * 100);
  const cents = Math.floor((dwellingCents * bps + 5000) / 10000);
  return Math.max(cents, d.minCents ?? 0);
}

/**
 * How a loss to the dwelling is settled. rcv: replacement cost, up to the limit. acv: actual cash value (replacement
 * cost less depreciation). extended_rcv: replacement cost up to a stated share above the limit. guaranteed_rcv:
 * replacement cost whatever it comes to, with no cap at the limit.
 */
export const DwellingValuation = z.enum(["rcv", "acv", "extended_rcv", "guaranteed_rcv"]);

/**
 * How a roof loss is settled: replacement cost, actual cash value, or a schedule paying a share of replacement cost by
 * the roof's age. Each schedule step applies from its age (in whole years) until the next step's.
 */
export const RoofValuation = z.object({
  basis: z.enum(["rcv", "acv", "schedule"]),
  schedule: z.array(z.object({ fromAgeYears: z.number().int().min(0), pctOfReplacement: z.number().min(0).max(100) })).min(1).optional(),
}).superRefine((r, ctx) => {
  if ((r.basis === "schedule") !== (r.schedule != null)) ctx.addIssue({ code: "custom", path: ["schedule"], message: "a roof schedule, and only it, lists its steps" });
  const s = r.schedule ?? [];
  if (s.length && s[0].fromAgeYears !== 0) ctx.addIssue({ code: "custom", path: ["schedule", 0, "fromAgeYears"], message: "a roof schedule starts at age 0" });
  for (let i = 1; i < s.length; i++) if (s[i].fromAgeYears <= s[i - 1].fromAgeYears) ctx.addIssue({ code: "custom", path: ["schedule", i, "fromAgeYears"], message: "a roof schedule's ages rise" });
});

const extendedPct = z.number().gt(100).max(200).optional();
const extendedNeedsIt = (dwelling: string[], pct: number | undefined, ctx: z.RefinementCtx) => {
  if ((pct != null) !== dwelling.includes("extended_rcv")) ctx.addIssue({ code: "custom", path: ["extendedRcvPct"], message: "extended replacement cost, and only it, states how far above the limit it pays" });
};
/** The valuations a product offers. */
export const ProductValuation = z.object({
  dwelling: z.array(DwellingValuation).min(1),
  /** With extended_rcv: the most it pays, as a percentage of the dwelling limit (125 means 125%). */
  extendedRcvPct: extendedPct,
  roof: RoofValuation.optional(),
}).superRefine((v, ctx) => {
  extendedNeedsIt(v.dwelling, v.extendedRcvPct, ctx);
  if (new Set(v.dwelling).size !== v.dwelling.length) ctx.addIssue({ code: "custom", path: ["dwelling"], message: "a valuation is listed once" });
});
/** The valuation a quote priced. */
export const QuotedValuation = z.object({
  dwelling: DwellingValuation,
  extendedRcvPct: extendedPct,
  roof: RoofValuation.optional(),
}).superRefine((v, ctx) => extendedNeedsIt([v.dwelling], v.extendedRcvPct, ctx));

/**
 * An endorsement (coverage added or changed) or an exclusion (coverage taken away): a code, such as the carrier's or
 * a standard form number, a name, and a limit when it has one.
 */
export const PolicyTerm = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  limitCents: Cents.nonnegative().optional(),
});
/** An endorsement by name (as before 0.63.0) or as a structured term. */
export const EndorsementEntry = z.union([z.string(), PolicyTerm]);

/** A postal address in the US, for a mortgagee. */
export const MailingAddress = z.object({
  lines: z.array(z.string().min(1)).min(1),
  city: z.string().min(1),
  state: UsState,
  postalCode: z.string().regex(/^\d{5}(-\d{4})?$/),
});

/**
 * A mortgagee clause: the lender named on the policy, in lien position. isaoaAtima says the clause adds "its
 * successors and/or assigns, as their interests may appear" (ISAOA/ATIMA), so the protection follows the loan when it
 * is sold. The loan number is the lender's reference for the loan.
 */
export const MortgageeClause = z.object({
  position: z.number().int().min(1),
  name: z.string().min(1),
  isaoaAtima: z.boolean(),
  address: MailingAddress,
  loanNumber: z.string().min(1).optional(),
});
export const Mortgagees = z.array(MortgageeClause).refine((ms) => new Set(ms.map((m) => m.position)).size === ms.length, { message: "one mortgagee per lien position" });

/**
 * AM Best's Financial Strength Rating scale, best first: the 13 rating symbols from A++ to D that AM Best has used
 * since 1992 (AM Best Rating Disclosure Report, insurance company default rates by FSR; checked 2026-12-02). AM Best's
 * non-rating designations and modifiers aren't listed here.
 */
export const AM_BEST_FSR = ["A++", "A+", "A", "A-", "B++", "B+", "B", "B-", "C++", "C+", "C", "C-", "D"] as const;
/**
 * Demotech's Financial Stability Rating scale, best first: A'' and A' (Unsurpassed), A (Exceptional), S
 * (Substantial), M (Moderate), and L (Licensed: state-licensed, but not qualifying for a category above). Demotech,
 * Financial Stability Ratings definitions, https://www.demotech.com/financial-stability-ratings/definitions/, checked
 * 2026-12-02. NR (not rated) is an absence of a rating, so it isn't listed.
 */
export const DEMOTECH_FSR = ["A''", "A'", "A", "S", "M", "L"] as const;

/** A carrier's financial-strength rating from a rating agency, on that agency's published scale. */
export const FinancialStrengthRating = z.discriminatedUnion("agency", [
  z.object({ agency: z.literal("am_best"), rating: z.enum(AM_BEST_FSR), asOf: IsoDate.optional() }),
  z.object({ agency: z.literal("demotech"), rating: z.enum(DEMOTECH_FSR), asOf: IsoDate.optional() }),
]);
export const FinancialStrengthRatings = z.array(FinancialStrengthRating).refine((rs) => new Set(rs.map((r) => r.agency)).size === rs.length, { message: "one rating per agency" });

/** The perils of a list of deductibles that appear more than once. */
export const repeatedPerils = (ds: { peril: string }[]) => [...new Set(ds.map((d) => d.peril).filter((p, i, a) => a.indexOf(p) !== i))];

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type DeductibleOption = z.infer<typeof DeductibleOption>;
export type QuotedDeductible = z.infer<typeof QuotedDeductible>;
export type DwellingValuation = z.infer<typeof DwellingValuation>;
export type RoofValuation = z.infer<typeof RoofValuation>;
export type ProductValuation = z.infer<typeof ProductValuation>;
export type QuotedValuation = z.infer<typeof QuotedValuation>;
export type PolicyTerm = z.infer<typeof PolicyTerm>;
export type EndorsementEntry = z.infer<typeof EndorsementEntry>;
export type MailingAddress = z.infer<typeof MailingAddress>;
export type MortgageeClause = z.infer<typeof MortgageeClause>;
export type Mortgagees = z.infer<typeof Mortgagees>;
export type FinancialStrengthRating = z.infer<typeof FinancialStrengthRating>;
export type FinancialStrengthRatings = z.infer<typeof FinancialStrengthRatings>;
