/** Derived fields. Each returns undefined when its inputs are missing, so the rule becomes "unknown". */
import type { Context } from "./resolve";
import { MAJOR_CREDIT_EVENTS } from "../core/primitives";
import { resolvePath } from "./resolve";
import { lookupLimit } from "./limits";
import { avgMonthlyDeposits, avgMonthlyDirectDeposit, annualSpendByCategory, nsfCount, avgMonthlyRecurringDebt, lowBalance } from "./transactions";

type TxCtx = { txs: Parameters<typeof avgMonthlyDeposits>[0]; asOf: string };
/** Transactions and as-of date from the context, or undefined when there are none to derive from. */
function txContext(ctx: Context): TxCtx | undefined {
  const txs = (ctx.household as { transactions?: TxCtx["txs"] } | undefined)?.transactions;
  const asOf = ctx.asOf ?? (resolvePath(ctx, "scenario.asOf") as string | undefined);
  return txs?.length && asOf ? { txs, asOf } : undefined;
}

type Get = (field: string) => { value: unknown };

/**
 * A ratio of two amounts in cents, as a percentage to three decimals, rounded up. Rounding up means a ratio a hair over
 * a limit is never shown, or compared, as at it: $320,001.60 on $400,000 is 80.001%, above an 80% maximum, not 80%.
 * The division of whole numbers is exact whenever the quotient is whole, so a ratio exactly at a limit stays at it.
 */
export const pctUp = (part: number, whole: number) => Math.ceil((part * 100_000) / whole) / 1000;

/** Whether a credit event is of a type, or in a class: "major", "bankruptcy", or "all". */
const eventIs = (event: string, type: string) => type === "all" || event === type
  || (type === "bankruptcy" && event.startsWith("bankruptcy_")) || (type === "major" && (MAJOR_CREDIT_EVENTS as readonly string[]).includes(event));

export const DERIVATIONS: Record<string, (get: Get, ctx: Context, inputs: string[]) => { value: unknown; estimate?: boolean } | undefined> = {
  /** Purchase: lesser of price and appraisal. Refinance: appraisal. Before an appraisal: the estimate (flagged). */
  ltvValueBasis(get) {
    const purpose = get("purpose").value as string | undefined;
    const price = get("purchasePriceCents").value as number | undefined;
    const appraised = get("appraisedValueCents").value as number | undefined;
    const estimate = get("estimatedValueCents").value as number | undefined;
    if (purpose === "purchase" || purpose === "purchase_piggyback") {
      if (price != null && appraised != null) return { value: Math.min(price, appraised) };
      if (price != null) return { value: estimate != null ? Math.min(price, estimate) : price, estimate: true };
      return undefined;   // a purchase is valued at the lesser of price and appraisal: without the price, ask for it
    } else if (appraised != null) return { value: appraised };
    return estimate != null ? { value: estimate, estimate: true } : undefined;
  },
  ltv(get) {
    const loan = get("loanAmountCents").value as number | undefined, basis = get("ltvValueBasisCents").value as number | undefined;
    return loan != null && basis ? { value: pctUp(loan, basis) } : undefined;
  },
  /**
   * The new loan and the other liens on the home. A second lien (home equity, or a piggyback closed with the purchase
   * first) sits behind the first lien, so its balance is needed: unknown is unknown, never zero. A new first lien sits
   * behind nothing (a purchase has no first lien before it, and a refinance pays the existing one off), but 0.90.0 counts
   * the financing that will sit behind it, subordinateFinancingCents: a down payment assistance second, a piggyback
   * second, a resubordinated line. Absent, there's none. The lien position is the screened product's when there is one,
   * and otherwise follows from the purpose.
   */
  cltv(get, ctx) {
    const loan = get("loanAmountCents").value as number | undefined, basis = get("ltvValueBasisCents").value as number | undefined;
    const purpose = get("purpose").value as string | undefined;
    const position = ctx.lienPosition ?? (purpose == null ? undefined : purpose === "home_equity" || purpose === "purchase_piggyback" ? "second" : "first");
    if (loan == null || !basis || position == null) return undefined;
    const behind = position === "second" ? get("firstLienBalanceCents").value as number | undefined : (get("subordinateFinancingCents").value as number | undefined) ?? 0;
    return behind == null ? undefined : { value: pctUp(loan + behind, basis) };
  },
  /** conforming, high_balance, or jumbo: the loan amount against the county's published baseline and limit on the as-of date. */
  loanLimitClass(get, ctx) {
    const amt = get("loanAmountCents").value as number | undefined, county = get("countyFips").value as string | undefined, units = get("units").value as number | undefined;
    const asOf = ctx.asOf ?? (resolvePath(ctx, "scenario.asOf") as string | undefined);
    if (amt == null || !county || units == null || !asOf) return undefined;
    const base = lookupLimit(ctx.limits ?? [], "conforming_baseline", asOf, county, units), cap = lookupLimit(ctx.limits ?? [], "county_conforming", asOf, county, units);
    if (!base || !cap) return undefined;
    return { value: amt <= base.valueCents ? "conforming" : amt <= cap.valueCents ? "high_balance" : "jumbo" };
  },
  /**
   * VA guaranty available on this loan (VA Pamphlet 26-7, Chapter 3, Topic 4). Full entitlement: Table 3, 25% of the
   * loan above $144,000. Partial (unrestored) entitlement: above $144,000, 25% of the county's one-unit conforming limit
   * less the entitlement in use; at or below, the $36,000 basic entitlement less it; never below zero, and never more
   * than full entitlement would give on the same loan.
   */
  vaAvailableGuaranty(get, ctx) {
    const amt = get("loanAmountCents").value as number | undefined, used = get("vaEntitlementUsedCents").value as number | undefined;
    if (amt == null || used == null) return undefined;
    const full = amt <= 4_500_000 ? Math.round(amt * 0.5) : amt <= 5_625_000 ? 2_250_000 : amt <= 14_400_000 ? Math.min(Math.round(amt * 0.4), 3_600_000) : Math.round(amt * 0.25);
    if (used === 0) return { value: full };
    if (amt <= 14_400_000) return { value: Math.min(full, Math.max(0, 3_600_000 - used)) };
    const county = get("countyFips").value as string | undefined, asOf = ctx.asOf ?? (resolvePath(ctx, "scenario.asOf") as string | undefined);
    if (!county || !asOf) return undefined;
    const cll = lookupLimit(ctx.limits ?? [], "county_conforming", asOf, county, 1);
    if (!cll) return undefined;
    return { value: Math.min(full, Math.max(0, Math.round(cll.valueCents * 0.25) - used)) };
  },
  /**
   * Late housing payments in a window, from the scenario's credit history: inputs are mortgage or housing (mortgage and
   * rent), the days late (a later payment counts too), and the months. No history: unknown; an empty list: zero.
   */
  housingLates(_get, ctx, [kind, days, months]) {
    const lates = (resolvePath(ctx, "scenario.creditHistory") as { housingLates?: { daysLate: number; monthsAgo: number; type: string }[] } | undefined)?.housingLates;
    if (!lates) return undefined;
    return { value: lates.filter((l) => (kind === "housing" || l.type === kind) && l.daysLate >= Number(days) && l.monthsAgo < Number(months)).length };
  },
  /** Months since the most recent credit event of a type (or a class: major, bankruptcy), from the scenario's credit history; 1200 when none is reported. */
  monthsSinceEvent(_get, ctx, [type]) {
    const events = (resolvePath(ctx, "scenario.creditHistory") as { events?: { type: string; monthsAgo: number }[] } | undefined)?.events;
    if (!events) return undefined;
    const ms = events.filter((e) => eventIs(e.type, type)).map((e) => e.monthsAgo);
    return { value: ms.length ? Math.min(...ms) : 1200 };
  },
  /** Credit events of a type (or class, or all) within a number of months, from the scenario's credit history. */
  eventCount(_get, ctx, [type, months]) {
    const events = (resolvePath(ctx, "scenario.creditHistory") as { events?: { type: string; monthsAgo: number }[] } | undefined)?.events;
    if (!events) return undefined;
    return { value: events.filter((e) => eventIs(e.type, type) && e.monthsAgo < Number(months)).length };
  },
  /** The borrowers' (and coborrowers') monthly income in the household, × 12. */
  annualIncome(_get, ctx) {
    const h = ctx.household as { people?: { id: string; roles: string[] }[]; income?: { personId: string; monthlyCents: { value: number } }[] } | undefined;
    const borrowers = new Set((h?.people ?? []).filter((p) => p.roles.some((r) => r === "borrower" || r === "coborrower")).map((p) => p.id));
    const rows = (h?.income ?? []).filter((i) => borrowers.has(i.personId));
    return rows.length ? { value: rows.reduce((a, i) => a + i.monthlyCents.value, 0) * 12 } : undefined;
  },
  /** Whether any borrower has self-employment income in the household: unknown when the household lists no borrower income. */
  selfEmployed(_get, ctx) {
    const h = ctx.household as { people?: { id: string; roles: string[] }[]; income?: { personId: string; kind: string }[] } | undefined;
    const borrowers = new Set((h?.people ?? []).filter((p) => p.roles.some((r) => r === "borrower" || r === "coborrower")).map((p) => p.id));
    const rows = (h?.income ?? []).filter((i) => borrowers.has(i.personId));
    return rows.length ? { value: rows.some((i) => i.kind === "self_employment") } : undefined;
  },
  /**
   * Income as a percentage of one publisher's tract area median income (inputs: the income field, the tract field, the
   * publisher). Each agency publishes its own AMI, so the field names whose; no table from that publisher: unknown.
   */
  incomePctOfAmi(get, ctx, [incomeField, tractField, publisher]) {
    const income = get(incomeField).value as number | undefined, tract = get(tractField).value as string | undefined;
    const asOf = ctx.asOf ?? (resolvePath(ctx, "scenario.asOf") as string | undefined);
    if (income == null || !tract || !asOf) return undefined;
    const ami = lookupLimit(ctx.limits ?? [], "area_median_income", asOf, undefined, undefined, { keyedBy: "census_tract", tract, publisher });
    return ami?.valueCents ? { value: pctUp(income, ami.valueCents) } : undefined;
  },
  /** Loan amount over a collateral value (vehicle, vessel, manufactured home): inputs are the loan and the value field. */
  collateralLtv(get, _ctx, inputs) {
    const loan = get(inputs[0]).value as number | undefined, value = get(inputs[1]).value as number | undefined;
    return loan != null && value ? { value: pctUp(loan, value) } : undefined;
  },
  avgMonthlyDeposits(get, ctx) {
    const t = txContext(ctx); if (!t) return undefined;
    const months = (get("incomeDocMonths").value as number | undefined) ?? 12;
    const v = avgMonthlyDeposits(t.txs, t.asOf, months).valueCents;
    return v == null ? undefined : { value: v };
  },
  directDeposit(_get, ctx) { const v = txContext(ctx) && avgMonthlyDirectDeposit(txContext(ctx)!.txs, txContext(ctx)!.asOf).valueCents; return v == null ? undefined : { value: v }; },
  spendByCategory(_get, ctx) { const t = txContext(ctx), v = t && annualSpendByCategory(t.txs, t.asOf).valueCents; return v == null ? undefined : { value: v }; },
  nsfCount(_get, ctx) { const t = txContext(ctx), v = t && nsfCount(t.txs, t.asOf).value; return v == null ? undefined : { value: v }; },
  recurringDebt(_get, ctx) { const t = txContext(ctx), v = t && avgMonthlyRecurringDebt(t.txs, t.asOf).valueCents; return v == null ? undefined : { value: v }; },
  lowBalance(_get, ctx) { const t = txContext(ctx); const v = t && lowBalance(t.txs, t.asOf).valueCents; return v == null ? undefined : { value: v }; },
  ageYears(_get, ctx, inputs) {
    // the first of the inputs that has a year: the scenario's collateral, then the household's asset it names
    const year = inputs.map((p) => resolvePath(ctx, p) as number | undefined).find((y) => y != null);
    const asOf = ctx.asOf ?? (resolvePath(ctx, "scenario.asOf") as string | undefined);
    return year != null && asOf ? { value: Number(asOf.slice(0, 4)) - year } : undefined;
  },
};
