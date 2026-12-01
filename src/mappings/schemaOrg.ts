/**
 * schema.org JSON-LD for product pages, so search engines and LLMs read the same facts the schema holds.
 * Money is converted from integer cents to decimal amounts only here, at the presentation edge.
 */
import type { z } from "zod";
import type { FinancingProduct } from "../core/financingProduct";
import type { DepositProduct } from "../core/depositProduct";
import type { Instrument } from "../core/instrument";

type Json = Record<string, unknown>;
const dollars = (cents: number | null | undefined) => (cents == null ? undefined : cents / 100);
const range = (r: { min?: number | null; max?: number | null } | undefined, currency: string) =>
  r && { "@type": "MonetaryAmount", currency, minValue: dollars(r.min), maxValue: dollars(r.max) };
const months = (r: { min?: number | null; max?: number | null }) =>
  ({ "@type": "QuantitativeValue", minValue: r.min ?? undefined, maxValue: r.max ?? undefined, unitCode: "MON" });
const provider = (id: string) => ({ "@type": "FinancialService", "@id": id });
/** Where a product is offered, as schema.org places: a country, states, and finer areas (a county by its FIPS code, a ZIP) as administrative areas. Nowhere listed: the whole country. */
const areas = (geo: { include?: { kind: string; code?: string; fips?: string; zip?: string }[] }, country: string) => {
  if (!geo.include?.length) return [{ "@type": "Country", name: country }];
  return geo.include.map((g) => g.kind === "country" ? { "@type": "Country", name: g.code }
    : g.kind === "state" ? { "@type": "State", name: `${country}-${g.code}` } : g.kind === "subdivision" ? { "@type": "State", name: g.code }
    : { "@type": "AdministrativeArea", name: g.kind === "county" ? `county FIPS ${g.fips}` : `${g.kind} ${g.zip ?? g.code ?? g.fips ?? ""}`.trim() });
};
const strip = (o: unknown): unknown =>
  Array.isArray(o) ? o.map(strip) : o && typeof o === "object"
    ? Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, strip(v)])) : o;

export function financingToSchemaOrg(p: z.infer<typeof FinancingProduct>): Json {
  const type = p.extension.vertical === "mortgage" ? "MortgageLoan" : p.extension.vertical === "card" ? "CreditCard" : "LoanOrCredit";
  const t = p.terms;
  const cents = (b: unknown) => (typeof b === "number" ? b : null);   // schema.org can't express a published limit
  const amount = t.structure === "installment" ? range({ min: cents(t.amountCents.min), max: cents(t.amountCents.max) }, p.currency)
    : t.structure === "revolving" ? range(t.creditLimitCents, p.currency) : undefined;
  return strip({
    "@context": "https://schema.org", "@type": type, "@id": p.id,
    name: p.programName, provider: provider(p.institutionId), currency: p.currency, areaServed: areas(p.geo, p.country),
    amount, loanTerm: t.structure === "installment" ? months(t.termMonths) : undefined,
    loanType: p.extension.vertical === "mortgage" ? p.extension.mortgageType : p.extension.vertical,
    requiredCollateral: p.collateral.map((c) => c.kind).filter((k) => k !== "none").join(", ") || undefined,
    annualPercentageRate: p.pricing?.publishedAprRange && { "@type": "QuantitativeValue",
      minValue: p.pricing.publishedAprRange.min ?? undefined, maxValue: p.pricing.publishedAprRange.max ?? undefined },
    feesAndCommissionsSpecification: p.fees.length
      ? p.fees.map((f) => `${f.type}: ${f.amountCents != null ? `$${(f.amountCents / 100).toFixed(2)}` : `${f.pct}%`}`).join("; ") : undefined,
    availableLanguage: p.languagesSupported,
  }) as Json;
}

export function depositToSchemaOrg(d: z.infer<typeof DepositProduct>): Json {
  const top = Math.max(...d.rate.tiers.map((t) => t.apy));
  return strip({
    "@context": "https://schema.org", "@type": "DepositAccount", "@id": d.id,
    name: d.programName, provider: provider(d.institutionId), areaServed: areas(d.geo, d.country),
    interestRate: { "@type": "QuantitativeValue", value: top, unitText: "APY" },
    amount: { "@type": "MonetaryAmount", currency: d.currency, minValue: dollars(d.opening.minDepositCents) },
    feesAndCommissionsSpecification: d.fees.length ? d.fees.map((f) => f.type).join("; ") : "No fees listed",
    availableLanguage: d.languagesSupported,
  }) as Json;
}

export function instrumentToSchemaOrg(i: z.infer<typeof Instrument>): Json | null {
  if (!i.listing.listed) return null;   // unlisted instruments get no public markup
  const fund = i.detail.assetClass === "etf" || i.detail.assetClass === "mutual_fund";
  return strip({
    "@context": "https://schema.org", "@type": fund ? "InvestmentFund" : "InvestmentOrDeposit", "@id": i.id,
    name: i.identifiers.ticker ?? i.identifiers.cusip ?? i.id, provider: provider(i.issuerId),
    feesAndCommissionsSpecification: fund && "expenseRatio" in i.detail ? `Expense ratio ${i.detail.expenseRatio}%` : undefined,
  }) as Json;
}
