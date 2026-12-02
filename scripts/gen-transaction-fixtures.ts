/**
 * Generates the transaction fixtures and their expected derived values: conformance/household.json (three
 * households), derived.json, transaction.json, and card-rewards.json. It imports nothing from src/, so the
 * expected values are computed independently of the engine they check.
 *
 *   bun run scripts/gen-transaction-fixtures.ts     (from the repository root)
 */
import { readFileSync, writeFileSync } from "node:fs";

type Json = Record<string, any>;
const ASOF = "2026-11-17";

/** The n whole calendar months before the as-of date's month, oldest first, as "YYYY-MM". */
function monthsBefore(asof: string, n: number): string[] {
  const y = Number(asof.slice(0, 4)), m = Number(asof.slice(5, 7));
  const out: string[] = [];
  for (let i = n; i > 0; i--) {
    const mm = m - 1 - i;
    const yy = y + Math.floor(mm / 12);
    out.push(`${yy}-${String((((mm % 12) + 12) % 12) + 1).padStart(2, "0")}`);
  }
  return out;
}
const ALL = monthsBefore(ASOF, 24);

let seq = 0;
function tx(acct: string, amt: number, d: string, type: string, direction: string, desc: string, extra: Json = {}): Json {
  seq += 1;
  return { id: `example:tx-${seq}`, accountId: acct, amountCents: amt, direction, date: d, type, description: desc, source: { kind: "manual" }, ...extra };
}
const person = (pid: string) => ({ id: pid, roles: ["borrower"], attributes: [] });
const acct = (aid: string, family: string, wrapper: string, hid: string) => ({
  id: aid, holderIds: [hid], institutionId: "example:inst_first_bank", family, wrapper,
  balanceCents: { value: 500000, asOf: "2026-11-01", recordedAt: "2026-11-01T00:00:00Z", source: { kind: "linked_account" },
    verification: { status: "verified", verifiedAt: "2026-11-01T00:00:00Z" } },
  sync: { source: "plaid", lastSyncedAt: "2026-11-16T00:00:00Z" },
});

// A: W-2 earner, with a running balance on posted checking transactions.
const A: Json[] = []; const CHK = "example:acct_chk_a"; let bal = 500000;
function post(t: Json) {
  if (t.accountId === CHK && (t.status ?? "posted") === "posted") {
    bal += t.direction === "credit" ? t.amountCents : -t.amountCents;
    t.runningBalanceCents = bal;
  }
  A.push(t);
}
const payroll = { counterparty: { kind: "employer", name: "Acme Corp" }, recurring: { frequency: "semimonthly", groupId: "payroll" } };
for (const ym of ALL) {
  post(tx(CHK, 310000, `${ym}-01`, "deposit", "credit", "ACME CORP PAYROLL", structuredClone(payroll)));
  post(tx(CHK, 240000, `${ym}-03`, "payment", "debit", "RENT", { counterparty: { kind: "person", name: "Landlord" }, recurring: { frequency: "monthly", groupId: "rent" } }));
  post(tx(CHK, 45000, `${ym}-05`, "payment", "debit", "AUTO LOAN PAYMENT", { counterparty: { kind: "financial_institution", name: "Example Auto Finance" }, recurring: { frequency: "monthly", groupId: "auto" } }));
  post(tx(CHK, 50000, `${ym}-10`, "transfer", "credit", "TRANSFER FROM SAVINGS", { counterparty: { kind: "own_account" } }));
  post(tx(CHK, 310000, `${ym}-15`, "deposit", "credit", "ACME CORP PAYROLL", structuredClone(payroll)));
  post(tx(CHK, 150000, `${ym}-20`, "payment", "debit", "CARD PAYMENT", { counterparty: { kind: "financial_institution", name: "Example Card" }, recurring: { frequency: "monthly", groupId: "card" } }));
  post(tx(CHK, 180000, `${ym}-25`, "withdrawal", "debit", "ATM WITHDRAWAL"));
  post(tx(CHK, 200, `${ym}-28`, "interest", "credit", "INTEREST PAID"));
}
post(tx(CHK, 3500, "2026-03-12", "fee", "debit", "NSF FEE", { feeKind: "nsf" }));
post(tx(CHK, 3500, "2025-06-12", "fee", "debit", "OVERDRAFT FEE", { feeKind: "overdraft" }));
post(tx(CHK, 9999, "2026-11-02", "purchase", "debit", "PENDING COFFEE", { status: "pending" }));
const hhA = { id: "example:hh_w2", people: [person("example:pa")], income: [], assets: [], accounts: [acct(CHK, "deposit", "checking", "example:pa")], transactions: A };

// B: self-employed, business checking, growing revenue.
const B: Json[] = []; const BIZ = "example:acct_biz_b";
ALL.forEach((ym, i) => {
  B.push(tx(BIZ, 800000 + (i % 6) * 100000 + i * 20000, `${ym}-07`, "deposit", "credit", "CLIENT PAYMENT", { counterparty: { kind: "other", name: `Client ${i % 4}` } }));
  B.push(tx(BIZ, 150000 + (i % 3) * 25000, `${ym}-21`, "deposit", "credit", "CLIENT PAYMENT", { counterparty: { kind: "other", name: "Client X" } }));
  B.push(tx(BIZ, 300000, `${ym}-25`, "transfer", "debit", "OWNER DRAW", { counterparty: { kind: "own_account" } }));
});
B.push(tx(BIZ, 20000, "2026-04-09", "refund", "credit", "VENDOR REFUND"));
const hhB = { id: "example:hh_self", people: [person("example:pb")], income: [], assets: [], accounts: [acct(BIZ, "deposit", "checking", "example:pb")], transactions: B };

// C: card spender.
const C: Json[] = []; const CARD = "example:acct_card_c";
ALL.forEach((ym, i) => {
  C.push(tx(CARD, 60000, `${ym}-04`, "purchase", "debit", "GROCER", { merchant: { name: "Grocer", mcc: "5411" } }));
  C.push(tx(CARD, 40000, `${ym}-09`, "purchase", "debit", "BISTRO", { merchant: { name: "Bistro", mcc: "5812" } }));
  C.push(tx(CARD, 15000, `${ym}-12`, "purchase", "debit", "FUEL", { merchant: { name: "Fuel", mcc: "5541" } }));
  C.push(tx(CARD, 50000, `${ym}-18`, "purchase", "debit", "GENERAL STORE", { merchant: { name: "General", mcc: "5999" } }));
  C.push(tx(CARD, 10000, `${ym}-22`, "purchase", "debit", "TAQUERIA", { category: { scheme: "plaid_pfc", code: "FOOD_AND_DRINK_RESTAURANT" }, source: { kind: "plaid" } }));
  if (i % 2 === 0) C.push(tx(CARD, 30000, `${ym}-26`, "purchase", "debit", "AIRLINE", { merchant: { name: "Air", mcc: "4511" } }));
});
C.push(tx(CARD, 5000, "2026-05-10", "refund", "credit", "BISTRO REFUND", { merchant: { name: "Bistro", mcc: "5812" } }));
const hhC = { id: "example:hh_card", people: [person("example:pc")], income: [], assets: [], accounts: [acct(CARD, "financing", "card", "example:pc")], transactions: C };

// ---- Independent expected values.
const inMonths = (t: Json, ms: string[]) => (t.status ?? "posted") === "posted" && ms.includes(t.date.slice(0, 7));
const avg = (total: number, n: number) => Math.floor(total / n + 0.5);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
/** A window is covered when some posted transaction falls in or before its first month; otherwise the fact is unknown (null). */
const covered = (txs: Json[], ms: string[]) => ms.length > 0 && txs.some((t) => (t.status ?? "posted") === "posted" && t.date.slice(0, 7) <= ms[0]);
function deposits(txs: Json[], n: number) {
  const ms = monthsBefore(ASOF, n);
  if (!covered(txs, ms)) return null;
  return avg(sum(txs.filter((t) => inMonths(t, ms) && t.direction === "credit" && t.type === "deposit" && t.counterparty?.kind !== "own_account").map((t) => t.amountCents)), n);
}
function direct(txs: Json[]) {
  const ms = monthsBefore(ASOF, 3);
  if (!covered(txs, ms)) return null;
  return avg(sum(txs.filter((t) => inMonths(t, ms) && t.type === "deposit" && t.direction === "credit" && ["employer", "government"].includes(t.counterparty?.kind)).map((t) => t.amountCents)), 3);
}
function nsf(txs: Json[]) {
  const ms = monthsBefore(ASOF, 12);
  if (!covered(txs, ms)) return null;
  return txs.filter((t) => inMonths(t, ms) && t.type === "fee" && ["nsf", "overdraft"].includes(t.feeKind)).length;
}
function debt(txs: Json[]) {
  const ms = monthsBefore(ASOF, 3);
  if (!covered(txs, ms)) return null;
  // recurring: flagged, or paid to the same lender (by name) in two or more of the three months
  const pays = txs.filter((t) => inMonths(t, ms) && t.direction === "debit" && t.type === "payment" && t.counterparty?.kind === "financial_institution");
  const name = (t: Json) => String(t.counterparty?.name ?? t.description).trim().toLowerCase();
  const months = (n: string) => new Set(pays.filter((t) => name(t) === n).map((t) => t.date.slice(0, 7))).size;
  return avg(sum(pays.filter((t) => t.recurring || months(name(t)) >= 2).map((t) => t.amountCents)), 3);
}
function low(txs: Json[]) {
  const ms = monthsBefore(ASOF, 3);
  const v = txs.filter((t) => inMonths(t, ms) && "runningBalanceCents" in t).map((t) => t.runningBalanceCents as number);
  return v.length ? Math.min(...v) : null;
}
const CAT: Record<string, string> = { "5411": "groceries", "5812": "dining", "5541": "gas", "4511": "airfare" };
function spend(txs: Json[]): Record<string, number> | null {
  const ms = monthsBefore(ASOF, 12); const by: Record<string, number> = {};
  if (!covered(txs, ms)) return null;
  for (const t of txs) {
    if (!inMonths(t, ms)) continue;
    const s = t.type === "purchase" ? 1 : t.type === "refund" ? -1 : 0;
    if (!s) continue;
    const mcc: string | undefined = t.merchant?.mcc;
    const c = mcc ? (CAT[mcc] ?? "everything_else") : (t.category?.code ?? "").startsWith("FOOD_AND_DRINK_") ? "dining" : "everything_else";
    by[c] = (by[c] ?? 0) + s * t.amountCents;
  }
  return Object.fromEntries(Object.entries(by).map(([k, v]) => [k, Math.max(0, v)]));
}
const derived = [
  { name: "W-2 earner", household: "example:hh_w2", asOf: ASOF, expect: { directDepositCents: direct(A), avgMonthlyDepositsCents: deposits(A, 12), nsfCount12mo: nsf(A), recurringDebtPaymentsCents: debt(A), balanceLowCents: low(A) } },
  { name: "Self-employed, 12 months of statements", household: "example:hh_self", asOf: ASOF, inputs: { incomeDocMonths: 12 }, expect: { avgMonthlyDepositsCents: deposits(B, 12), directDepositCents: 0, nsfCount12mo: 0 } },
  { name: "Self-employed, 24 months of statements", household: "example:hh_self", asOf: ASOF, inputs: { incomeDocMonths: 24 }, expect: { avgMonthlyDepositsCents: deposits(B, 24) } },
  { name: "Card spender", household: "example:hh_card", asOf: ASOF, expect: { spendByCategoryCents: spend(C) } },
];

// ---- Write the fixtures. The three households replace their earlier versions in place, or are appended.
const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const h = read("conformance/household.json");
for (const [name, record] of [["w2Earner", hhA], ["selfEmployedBankStatements", hhB], ["cardSpender", hhC]] as const) {
  const i = h.valid.findIndex((c: Json) => c.name === name);
  if (i >= 0) h.valid[i] = { name, record }; else h.valid.push({ name, record });
}
writeFileSync("conformance/household.json", JSON.stringify(h, null, 1));
writeFileSync("conformance/derived.json", JSON.stringify(derived, null, 2));

const good = [A[0], A[3], A.filter((t) => t.type === "fee")[0], C[0], C[4], C[C.length - 1]];
const trade = { id: "example:tx-trade", accountId: "example:acct_brokerage", amountCents: 2468750, direction: "debit", date: "2026-11-03", type: "trade",
  description: "BUY 25,000 UST", instrument: { instrumentId: "example:ust-tips", quantity: 25000, price: 98.75 }, source: { kind: "fdx" } };
const { instrument: _omit, ...t3 } = { ...trade, id: "example:b3" };
const bad = [
  { name: "deposit as a debit", expectIssue: "deposit is a credit", record: { ...A[0], id: "example:b1", direction: "debit" } },
  { name: "fee kind on a purchase", expectIssue: "feeKind is for fees", record: { ...C[0], id: "example:b2", feeKind: "nsf" } },
  { name: "trade without its instrument", expectIssue: "trades name their instrument", record: t3 },
  { name: "negative amount", expectIssue: "amountCents", record: { ...C[0], id: "example:b4", amountCents: -60000 } },
  { name: "three-digit MCC", expectIssue: "merchant.mcc", record: { ...C[0], id: "example:b5", merchant: { mcc: "541" } } },
];
writeFileSync("conformance/transaction.json", JSON.stringify({ valid: [...good.map((t, i) => ({ name: `tx${i}`, record: t })), { name: "trade", record: trade }], invalid: bad }, null, 2));
for (const d of derived) console.log(d.name, JSON.stringify(d.expect));

// ---- Card rewards for the card spender, computed independently from the rewardsCard fixture.
const fin = read("conformance/financing-product.json");
const card = fin.valid.find((c: Json) => c.name === "rewardsCard").record.extension.rewards;
const per: Record<string, number> = { month: 12, quarter: 4, year: 1 };
let units = 0;
for (const [cat, cents] of Object.entries(spend(C) ?? {})) {
  const rule = card.earn.find((e: Json) => e.category === cat && !e.rotating);
  const dollars = cents / 100;
  if (!rule) units += dollars * card.baseMultiplier;
  else if (rule.cap) {
    const capDollars = (rule.cap.spendCents / 100) * per[rule.cap.period];
    units += Math.min(dollars, capDollars) * rule.multiplier + Math.max(0, dollars - capDollars) * (rule.afterCapMultiplier ?? card.baseMultiplier);
  } else units += dollars * rule.multiplier;
}
const centsPerUnit = card.currency === "cash" ? 1 : Math.max(...card.redemptions.map((r: Json) => r.centsPerUnit ?? 0), 0);
const rewards = [{ name: "Card spender on rewardsCard", household: "example:hh_card", asOf: ASOF, card: "rewardsCard",
  expect: { units: Math.round(units * 100) / 100, valueCents: Math.floor(units * centsPerUnit + 0.5) } }];
// Units are a decimal quantity; write a whole number as 48450.0 so the file reads the same as before the port.
writeFileSync("conformance/card-rewards.json", JSON.stringify(rewards, null, 2).replace(/("units": )(-?\d+)(,?)$/m, "$1$2.0$3"));
console.log(JSON.stringify(rewards));
