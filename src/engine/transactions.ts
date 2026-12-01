/**
 * Facts derived from transactions. Windows are whole calendar months before the as-of date, so a
 * mid-month as-of date never counts a partial month. Every function returns the months it used. A window the
 * transactions don't reach back to (history starting after its first month) gives no value: unknown, not an
 * average diluted by months with no data.
 */
import type { z } from "zod";
import type { Transaction } from "../core/shopper";
import type { CardExtension, SpendCategory } from "../core/financingProduct";
import { MCC_MAP } from "../extensions/mccCategories";

type Tx = z.infer<typeof Transaction>;
type Cat = z.infer<typeof SpendCategory>;

/** The `n` whole months before `asOf`, as "YYYY-MM", oldest first. */
export function monthsBefore(asOf: string, n: number): string[] {
  const [y, m] = asOf.slice(0, 7).split("-").map(Number);
  const out: string[] = [];
  for (let i = n; i >= 1; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}
const inMonths = (t: Tx, months: string[]) => t.status === "posted" && months.includes(t.date.slice(0, 7));
const avg = (total: number, n: number) => Math.round(total / n);
/** Whether the history reaches back to the window's first month (a transaction then or earlier). */
const covers = (txs: Tx[], ms: string[], accountIds?: string[]) =>
  ms.length > 0 && txs.some((t) => t.status === "posted" && (!accountIds || accountIds.includes(t.accountId)) && t.date.slice(0, 7) <= ms[0]);

/** Income-like deposits: credits that aren't transfers between the person's own accounts, refunds, or interest. */
const isIncomeDeposit = (t: Tx) => t.direction === "credit" && t.type === "deposit" && t.counterparty?.kind !== "own_account";
const isDirectDeposit = (t: Tx) => isIncomeDeposit(t) &&
  (t.counterparty?.kind === "employer" || t.counterparty?.kind === "government" || (t.category?.scheme === "fdx" && t.category.code === "DIRECTDEPOSIT"));

/** Average monthly income deposits over `months` whole months (bank-statement income uses 12 or 24). */
export function avgMonthlyDeposits(txs: Tx[], asOf: string, months = 12, accountIds?: string[]) {
  const ms = monthsBefore(asOf, months);
  const total = txs.filter((t) => inMonths(t, ms) && isIncomeDeposit(t) && (!accountIds || accountIds.includes(t.accountId))).reduce((s, t) => s + t.amountCents, 0);
  return { valueCents: covers(txs, ms, accountIds) ? avg(total, months) : undefined, months: ms };
}

/** Average monthly direct deposits (payroll, benefits) over the last 3 whole months. */
export function avgMonthlyDirectDeposit(txs: Tx[], asOf: string, months = 3) {
  const ms = monthsBefore(asOf, months);
  const total = txs.filter((t) => inMonths(t, ms) && isDirectDeposit(t)).reduce((s, t) => s + t.amountCents, 0);
  return { valueCents: covers(txs, ms) ? avg(total, months) : undefined, months: ms };
}

/** Direct deposits (payroll, benefits) posted from `from` to `to`, inclusive dates, into the given accounts if named: a window's total. */
export function directDepositsBetween(txs: Tx[], from: string, to: string, accountIds?: string[]) {
  const hits = txs.filter((t) => t.status === "posted" && isDirectDeposit(t) && t.date.slice(0, 10) >= from && t.date.slice(0, 10) <= to && (!accountIds || accountIds.includes(t.accountId)));
  return { totalCents: hits.reduce((s, t) => s + t.amountCents, 0), count: hits.length };
}

/** Plaid personal finance categories (detailed, then primary) to spend categories. Verify against Plaid's current taxonomy. */
const PLAID_PFC: [RegExp, Cat][] = [
  [/^FOOD_AND_DRINK_GROCERIES$/, "groceries"], [/^FOOD_AND_DRINK_/, "dining"], [/^TRANSPORTATION_GAS$/, "gas"],
  [/^TRANSPORTATION_PUBLIC_TRANSIT$/, "transit"], [/^TRAVEL_FLIGHTS$/, "airfare"], [/^TRAVEL_LODGING$/, "hotels"], [/^TRAVEL_/, "travel_other"],
  [/^ENTERTAINMENT_TV_AND_MOVIES$/, "streaming"], [/^ENTERTAINMENT/, "entertainment"], [/^RENT_AND_UTILITIES_TELEPHONE$/, "phone"],
  [/^RENT_AND_UTILITIES_(GAS_AND_ELECTRICITY|WATER|SEWAGE_AND_WASTE_MANAGEMENT|INTERNET_AND_CABLE)$/, "utilities"],
  [/^HOME_IMPROVEMENT/, "home_improvement"], [/^MEDICAL_PHARMACIES/, "drugstores"], [/^GENERAL_MERCHANDISE_ONLINE_MARKETPLACES$/, "online_retail"],
];

/** The spend category for a purchase: MCC first, then the aggregator's category, else everything_else. */
export function categorize(t: Tx): Cat {
  const mcc = t.merchant?.mcc ?? (t.category?.scheme === "mcc" ? t.category.code : undefined);
  if (mcc) {
    const n = Number(mcc);
    for (const [cat, { mcc: ranges }] of Object.entries(MCC_MAP) as [Cat, { mcc: [number, number][] }][])
      if (ranges.some(([a, b]) => n >= a && n <= b)) return cat;
  }
  if (t.category?.scheme === "plaid_pfc") for (const [re, cat] of PLAID_PFC) if (re.test(t.category.code)) return cat;
  return "everything_else";
}

/** Purchases net of refunds by category, annualized from `months` whole months. */
export function annualSpendByCategory(txs: Tx[], asOf: string, months = 12, accountIds?: string[]) {
  const ms = monthsBefore(asOf, months);
  const by: Partial<Record<Cat, number>> = {};
  for (const t of txs) {
    if (!inMonths(t, ms) || (accountIds && !accountIds.includes(t.accountId))) continue;
    const sign = t.type === "purchase" ? 1 : t.type === "refund" ? -1 : 0;
    if (!sign) continue;
    const c = categorize(t);
    by[c] = (by[c] ?? 0) + sign * t.amountCents;
  }
  for (const k of Object.keys(by) as Cat[]) by[k] = Math.max(0, Math.round((by[k]! * 12) / months));
  return { valueCents: covers(txs, ms, accountIds) ? by : undefined, months: ms };
}

/** Overdraft and NSF fees in the last 12 whole months. */
export function nsfCount(txs: Tx[], asOf: string, months = 12) {
  const ms = monthsBefore(asOf, months);
  const n = txs.filter((t) => inMonths(t, ms) && t.type === "fee" && (t.feeKind === "nsf" || t.feeKind === "overdraft")).length;
  return { value: covers(txs, ms) ? n : undefined, months: ms };
}

/**
 * Average monthly recurring payments to lenders (loans, cards) over the last 3 whole months. Recurring: flagged so by the
 * source, or paid to the same lender in at least two of the months (aggregators report recurrence separately, if at all).
 */
export function avgMonthlyRecurringDebt(txs: Tx[], asOf: string, months = 3) {
  const ms = monthsBefore(asOf, months);
  const payments = txs.filter((t) => inMonths(t, ms) && t.direction === "debit" && t.type === "payment" && t.counterparty?.kind === "financial_institution");
  const lender = (t: Tx) => (t.counterparty?.name ?? t.description).trim().toLowerCase();
  const monthsPaid = new Map<string, Set<string>>();
  for (const t of payments) monthsPaid.set(lender(t), (monthsPaid.get(lender(t)) ?? new Set()).add(t.date.slice(0, 7)));
  const total = payments.filter((t) => t.recurring || monthsPaid.get(lender(t))!.size >= 2).reduce((s, t) => s + t.amountCents, 0);
  return { valueCents: covers(txs, ms) ? avg(total, months) : undefined, months: ms };
}

/** Lowest running balance in the last 3 whole months, when the source reports running balances. */
export function lowBalance(txs: Tx[], asOf: string, months = 3, accountIds?: string[]) {
  const ms = monthsBefore(asOf, months);
  const vals = txs.filter((t) => inMonths(t, ms) && t.runningBalanceCents != null && (!accountIds || accountIds.includes(t.accountId))).map((t) => t.runningBalanceCents!);
  return { valueCents: vals.length ? Math.min(...vals) : undefined, months: ms };
}

/**
 * A card's estimated annual rewards for a spending pattern. Units = dollars × multiplier; value uses the issuer's
 * stated cents per unit (cash back is 1 cent per unit). Caps apply per period; rotating categories earn the base rate.
 */
export function estimateCardRewards(card: z.infer<typeof CardExtension>, annualSpendCents: Partial<Record<Cat, number>>) {
  const r = card.rewards;
  if (!r) return { units: 0, valueCents: 0, byCategory: {} as Record<string, number> };
  const centsPerUnit = r.currency === "cash" ? 1 : Math.max(0, ...r.redemptions.map((x) => x.centsPerUnit ?? 0));
  const periods = { month: 12, quarter: 4, year: 1 } as const;
  const byCategory: Record<string, number> = {};
  let units = 0;
  for (const [cat, cents] of Object.entries(annualSpendCents) as [Cat, number][]) {
    const rule = r.earn.find((e) => e.category === cat && !e.rotating);
    const dollars = cents / 100;
    let u: number;
    if (!rule) u = dollars * r.baseMultiplier;
    else if (rule.cap) {
      const capDollars = (rule.cap.spendCents / 100) * periods[rule.cap.period];
      u = Math.min(dollars, capDollars) * rule.multiplier + Math.max(0, dollars - capDollars) * (rule.afterCapMultiplier ?? r.baseMultiplier);
    } else u = dollars * rule.multiplier;
    byCategory[cat] = Math.round(u * 100) / 100;
    units += u;
  }
  return { units: Math.round(units * 100) / 100, valueCents: Math.round(units * centsPerUnit), byCategory };
}
