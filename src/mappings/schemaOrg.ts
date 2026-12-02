/**
 * schema.org JSON-LD for product pages, so search engines and LLMs read the same facts the schema holds.
 * Money is converted from integer minor units (cents) to decimal amounts only here, at the presentation edge.
 */
import type { z } from "zod";
import type { FinancingProduct } from "../core/financingProduct";
import type { DepositProduct } from "../core/depositProduct";
import type { Instrument } from "../core/instrument";
import type { Fee, GeoEligibility, GeoRef } from "../core/primitives";
import { fromMinorUnits, minorUnitExponent } from "./currency";

type Json = Record<string, unknown>;
const amountOf = (minor: number | null | undefined, currency: string) => (minor == null ? undefined : fromMinorUnits(minor, currency));
const range = (r: { min?: number | null; max?: number | null } | undefined, currency: string) =>
  r && { "@type": "MonetaryAmount", currency, minValue: amountOf(r.min, currency), maxValue: amountOf(r.max, currency) };
const months = (r: { min?: number | null; max?: number | null }) =>
  ({ "@type": "QuantitativeValue", minValue: r.min ?? undefined, maxValue: r.max ?? undefined, unitCode: "MON" });
const provider = (id: string) => ({ "@type": "FinancialService", "@id": id });

/** The 50 states and DC by USPS code: the US less some states is written as the states that remain (territories are left out, not claimed). */
const US_STATES = ("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY").split(" ");

type Ref = z.infer<typeof GeoRef>;
const place = (g: Ref, country: string): Json => {
  switch (g.kind) {
    case "country": return { "@type": "Country", name: g.code };
    case "state": return { "@type": "State", name: `US-${g.code}` };   // a state is US shorthand
    case "subdivision": return { "@type": "State", name: g.code };
    case "county": return { "@type": "AdministrativeArea", name: `county FIPS ${g.fips}` };
    case "census_tract": return { "@type": "AdministrativeArea", name: `census tract ${g.geoid} (${g.vintage})` };
    case "designation": return { "@type": "AdministrativeArea", name: ["designation", g.set, g.year, g.ref].filter((x) => x != null).join(" ") };
    default: return { "@type": "AdministrativeArea", name: `${g.kind} ${g.code}` };
  }
};
const sameRef = (a: Ref, b: Ref, country: string) => JSON.stringify(place(a, country)) === JSON.stringify(place(b, country));
/** A state exclusion as a US state code, whether written as a state (IL) or a subdivision (US-IL). */
const usStateOf = (g: Ref) => g.kind === "state" ? g.code : g.kind === "subdivision" && g.code.startsWith("US-") ? g.code.slice(3) : undefined;

/**
 * Where a product is offered, as schema.org places: a country, states, and finer areas (a county by its FIPS code, a
 * ZIP, a census tract, a designation) as administrative areas. Nowhere listed: the whole country. schema.org has no
 * way to say "except", so an excluded area is never advertised: an exclusion that matches an included area drops it,
 * and the US less some states becomes the states that remain. An exclusion that can't be written either way (a county
 * inside an included state, say) leaves areaServed out altogether rather than advertising the area it excludes.
 */
function areas(geo: z.infer<typeof GeoEligibility>, country: string): Json[] | undefined {
  const include: Ref[] = geo.include?.length ? geo.include : [{ kind: "country", code: country } as Ref];
  let out = include;
  for (const x of geo.exclude ?? []) {
    if (out.some((g) => sameRef(g, x, country))) { out = out.filter((g) => !sameRef(g, x, country)); continue; }
    const st = usStateOf(x), us = out.find((g) => g.kind === "country" && g.code === "US");
    if (st && us) { out = [...out.filter((g) => g !== us), ...US_STATES.map((code) => ({ kind: "state", code }) as Ref)].filter((g) => usStateOf(g) !== st); continue; }
    return undefined;
  }
  return out.map((g) => place(g, country));
}

const strip = (o: unknown): unknown =>
  Array.isArray(o) ? o.map(strip) : o && typeof o === "object"
    ? Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, strip(v)])) : o;

/** Fees as text (feesAndCommissionsSpecification is Text or URL): amounts in the product's currency, who pays when not the customer, and how often when recurring. */
const feeText = (fees: z.infer<typeof Fee>[], currency: string) => fees.map((f) =>
  `${f.type}: ${f.amountCents != null ? `${fromMinorUnits(f.amountCents, currency).toFixed(minorUnitExponent(currency))} ${currency}` : `${f.pct}%`}`
  + (f.recurring && f.recurring !== "once" ? ` (${f.recurring})` : "") + (f.paidBy && !["borrower", "holder"].includes(f.paidBy) ? ` (paid by ${f.paidBy})` : "")).join("; ");

export function financingToSchemaOrg(p: z.infer<typeof FinancingProduct>): Json {
  const type = p.extension.vertical === "mortgage" ? "MortgageLoan" : p.extension.vertical === "card" ? "CreditCard" : "LoanOrCredit";
  const t = p.terms;
  const cents = (b: unknown) => (typeof b === "number" ? b : null);   // schema.org can't express a published limit
  const amount = t.structure === "installment" ? range({ min: cents(t.amountCents.min), max: cents(t.amountCents.max) }, p.currency)
    : t.structure === "revolving" ? range(t.creditLimitCents, p.currency)
    : t.structure === "reverse" ? range({ min: cents(t.maxClaimAmountCents.min), max: cents(t.maxClaimAmountCents.max) }, p.currency)
    : range(t.investmentCents, p.currency);
  return strip({
    "@context": "https://schema.org", "@type": type, "@id": p.id,
    name: p.programName, provider: provider(p.institutionId), currency: p.currency, areaServed: areas(p.geo, p.country),
    amount, loanTerm: t.structure === "installment" || t.structure === "equity_share" ? months(t.termMonths) : undefined,
    loanType: p.extension.vertical === "mortgage" ? p.extension.mortgageType : p.extension.vertical,
    requiredCollateral: p.collateral.map((c) => c.kind).filter((k) => k !== "none").join(", ") || undefined,
    annualPercentageRate: p.pricing?.publishedAprRange && { "@type": "QuantitativeValue",
      minValue: p.pricing.publishedAprRange.min ?? undefined, maxValue: p.pricing.publishedAprRange.max ?? undefined },
    feesAndCommissionsSpecification: p.fees.length ? feeText(p.fees, p.currency) : undefined,
    availableLanguage: p.languagesSupported,
  }) as Json;
}

/**
 * Every APY tier, each with the balance it needs (QuantitativeValue's valueReference, as a MonetaryAmount), and the
 * promotional APY, labelled, when there is one: a top-tier APY alone would read as what any balance earns.
 */
export function depositToSchemaOrg(d: z.infer<typeof DepositProduct>): Json {
  const floor = d.opening.minBalanceForApyCents ?? 0;
  const tiers = d.rate.tiers.map((t) => {
    const min = Math.max(t.balanceCents.min ?? 0, floor), max = t.balanceCents.max ?? undefined;
    return { "@type": "QuantitativeValue", value: t.apy, unitText: "APY",
      valueReference: min > 0 || max != null ? { "@type": "MonetaryAmount", currency: d.currency, minValue: min > 0 ? amountOf(min, d.currency) : undefined, maxValue: amountOf(max, d.currency) } : undefined };
  });
  const promo = d.rate.promo && { "@type": "QuantitativeValue", value: d.rate.promo.apy, unitText: "APY",
    description: `Promotional APY for ${d.rate.promo.months} months${d.rate.promo.newMoneyOnly ? ", new money only" : ""}` };
  return strip({
    "@context": "https://schema.org", "@type": "DepositAccount", "@id": d.id,
    name: d.programName, provider: provider(d.institutionId), areaServed: areas(d.geo, d.country),
    interestRate: promo ? [...tiers, promo] : tiers.length === 1 ? tiers[0] : tiers,
    amount: { "@type": "MonetaryAmount", currency: d.currency, minValue: amountOf(d.opening.minDepositCents, d.currency) },
    feesAndCommissionsSpecification: d.fees.length ? feeText(d.fees, d.currency) : "No fees listed",
    availableLanguage: d.languagesSupported,
  }) as Json;
}

/**
 * schema.org gives a financial product no ticker, ISIN or CUSIP property (tickerSymbol is an Organization's), so they
 * go in identifier as PropertyValues; nor a currency (that's LoanOrCredit's), so the denomination is the currency of
 * `amount`, which carries no value.
 */
export function instrumentToSchemaOrg(i: z.infer<typeof Instrument>): Json | null {
  if (!i.listing.listed) return null;   // unlisted instruments get no public markup
  const fund = i.detail.assetClass === "etf" || i.detail.assetClass === "mutual_fund";
  const ids = ([["ticker", i.identifiers.ticker], ["ISIN", i.identifiers.isin], ["CUSIP", i.identifiers.cusip], ["FIGI", i.identifiers.figi]] as const)
    .filter(([, v]) => v).map(([propertyID, value]) => ({ "@type": "PropertyValue", propertyID, value }));
  return strip({
    "@context": "https://schema.org", "@type": fund ? "InvestmentFund" : "InvestmentOrDeposit", "@id": i.id,
    name: i.identifiers.ticker ?? i.identifiers.cusip ?? i.id, provider: provider(i.issuerId),
    identifier: ids.length ? ids : undefined,
    amount: { "@type": "MonetaryAmount", currency: i.currency },
    feesAndCommissionsSpecification: fund && "expenseRatio" in i.detail ? `Expense ratio ${i.detail.expenseRatio}%` : undefined,
  }) as Json;
}
