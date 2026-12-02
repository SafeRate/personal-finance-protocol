/**
 * Canned, anonymous scenarios the file checker screens each product against, so an author sees how the product answers
 * ordinary shoppers before publishing it: say, that it accidentally turns away single-family homes. They are fictional
 * and illustrative, not market data: no figure here is a typical price, rate or score for any place.
 *
 * Each is a Scenario (core/shopper.ts) without its id, asOf and state, which the checker fills in: the state from the
 * product's own geography when it names one, so a product offered only in Texas is screened in Texas.
 */
export type SampleScenario = { key: string; label: string; scenario: Record<string, unknown> };

const property = (propertyType: string, valueCents: number, purchase: boolean, extra: Record<string, unknown> = {}) =>
  ({ kind: "property", propertyType, ...(purchase ? { purchasePriceCents: valueCents } : { estimatedValueCents: valueCents }), ...extra });
const an = (w: string) => { const t = w.replace(/_/g, " "); return `${/^[aeiou]/.test(t) ? "an" : "a"} ${t}`; };
const score = (n: number) => ({ score: n, pull: "self_reported" });

/** Mortgages: a purchase, a refinance and an investment purchase, on three kinds of property. */
const MORTGAGE: SampleScenario[] = [
  { key: "purchase-sfr", label: "purchase of a single-family primary home, 20% down, score 760",
    scenario: { family: "financing", vertical: "mortgage", purpose: "purchase", occupancy: "primary", amountCents: 32_000_000, creditScore: score(760), dti: 36,
      residency: "us_citizen", collateral: [property("sfr", 40_000_000, true, { units: 1 })] } },
  { key: "refinance-condo", label: "rate-and-term refinance of a condo, 75% LTV, score 700",
    scenario: { family: "financing", vertical: "mortgage", purpose: "rate_term_refi", occupancy: "primary", amountCents: 22_500_000, creditScore: score(700), dti: 40,
      residency: "us_citizen", collateral: [property("condo", 30_000_000, false, { units: 1 })] } },
  { key: "purchase-2-unit-investment", label: "purchase of a two-unit investment property, 25% down, score 720",
    scenario: { family: "financing", vertical: "mortgage", purpose: "purchase", occupancy: "investment", amountCents: 37_500_000, creditScore: score(720), dti: 38,
      residency: "us_citizen", collateral: [property("two_to_four_unit", 50_000_000, true, { units: 2 })] } },
];

/** Other lending: one ordinary request per vertical. Anything the product needs that isn't here comes back as needs_info. */
const LENDING: Record<string, SampleScenario[]> = {
  auto: [{ key: "used-car", label: "used car purchase, $25,000, score 700",
    scenario: { family: "financing", vertical: "auto", purpose: "purchase", amountCents: 2_000_000, creditScore: score(700),
      collateral: [{ kind: "vehicle", year: 2022, make: "Example", model: "Sedan", mileage: 30_000, vehicleType: "car", titleStatus: "clean", valueCents: 2_500_000, condition: "used" }] } }],
  personal: [{ key: "debt-consolidation", label: "$15,000 debt consolidation loan, score 690",
    scenario: { family: "financing", vertical: "personal", purpose: "debt_consolidation", amountCents: 1_500_000, creditScore: score(690), dti: 30 } }],
  card: [{ key: "card", label: "credit card, score 720", scenario: { family: "financing", vertical: "card", creditScore: score(720) } }],
};
const lendingFallback = (vertical: string): SampleScenario[] =>
  [{ key: "basic", label: `${an(vertical)} request for $50,000, score 720`, scenario: { family: "financing", vertical, amountCents: 5_000_000, creditScore: score(720) } }];

/** Deposits: a small and a larger opening deposit, for the product's own account type (a CD for its own term). */
const deposits = (accountType: string, termMonths?: number): SampleScenario[] => [
  { key: "deposit-small", label: `${accountType.replace(/_/g, " ")} opened with $500`, scenario: { family: "deposit", vertical: accountType, amountCents: 50_000, residency: "us_citizen", ...(termMonths != null ? { termMonths } : {}) } },
  { key: "deposit-large", label: `${accountType.replace(/_/g, " ")} opened with $25,000`, scenario: { family: "deposit", vertical: accountType, amountCents: 2_500_000, residency: "us_citizen", ...(termMonths != null ? { termMonths } : {}) } },
];

/** Insurance: property lines on a few kinds of home; other lines, one plain request. */
const homes = (line: string): SampleScenario[] => [
  { key: "home-sfr", label: `${line} policy on a single-family home, $400,000 dwelling`,
    scenario: { family: "insurance", vertical: line, collateral: [{ kind: "property", propertyType: "sfr" }], coverages: [{ kind: "dwelling", limitCents: 40_000_000 }] } },
  { key: "home-townhome", label: `${line} policy on a townhome, $300,000 dwelling`,
    scenario: { family: "insurance", vertical: line, collateral: [{ kind: "property", propertyType: "townhome" }], coverages: [{ kind: "dwelling", limitCents: 30_000_000 }] } },
];
const INSURANCE: Record<string, SampleScenario[]> = {
  homeowners: homes("homeowners"),
  landlord: homes("landlord"),
  condo: [{ key: "condo-unit", label: "condo unit policy", scenario: { family: "insurance", vertical: "condo", collateral: [{ kind: "property", propertyType: "condo" }] } }],
  renters: [{ key: "renter", label: "renters policy", scenario: { family: "insurance", vertical: "renters" } }],
};
const insuranceFallback = (line: string): SampleScenario[] =>
  [{ key: "basic", label: `${an(line)} policy`, scenario: { family: line === "annuity" ? "annuity" : "insurance", vertical: line } }];

/** The samples for a product, by its family and vertical (a financing product's extension.vertical, a deposit's account type, a policy's line). */
export function sampleScenariosFor(product: { family: "financing" | "deposit" | "insurance"; vertical: string; termMonths?: number }): SampleScenario[] {
  if (product.family === "deposit") return deposits(product.vertical, product.termMonths);
  if (product.family === "insurance") return INSURANCE[product.vertical] ?? insuranceFallback(product.vertical);
  if (product.vertical === "mortgage") return MORTGAGE;
  return LENDING[product.vertical] ?? lendingFallback(product.vertical);
}

/** The state a sample is screened in when the product doesn't name one. */
export const SAMPLE_DEFAULT_STATE = "IL";
/** States to try, in order, when a nationwide product excludes the default. */
export const SAMPLE_STATES = ["IL", "TX", "CA", "NY", "FL", "PA", "OH", "GA", "NC", "WA"] as const;
