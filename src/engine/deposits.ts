/**
 * Deposits: screens a checking, savings, money market, or CD product against a shopper's scenario, and works out what
 * it would pay: the APY for the amount, the interest over the term (12 months for accounts without one), and what
 * withdrawing early from a CD would cost.
 *
 * Interest is estimated from the APY, which already includes compounding (Truth in Savings defines it over a 365-day
 * year): amount × ((1 + APY)^(months / 12) − 1), with any promotional APY for its months first. Actual interest
 * depends on crediting dates and day counts. A days-of-interest penalty uses the nominal rate behind the APY at the
 * product's compounding, on the whole amount; caps some banks place on a penalty (such as interest earned) aren't modelled.
 */
import type { z } from "zod";
import type { DepositProduct } from "../core/depositProduct";
import { FIELDS, type FieldDef, type FieldId } from "../core/fields";
import { msg, type MessageT } from "../core/messages";
import { evaluateRules, getField, type Evaluation, type FieldUse } from "./evaluate";
import type { Context } from "./resolve";
import { checkGeography } from "./geo";

type Deposit = z.infer<typeof DepositProduct>;

/** What a deposit product pays for a scenario, beside its screening. */
export type DepositTerms = {
  apy: number;                      // for the amount, after any promotion ends
  promo?: { apy: number; months: number };
  minDepositCents: number;          // to open the account
  minBalanceForApyCents?: number;   // to earn the APY
  termMonths?: number;              // CDs
  earningsMonths: number;           // the term, or 12 months for accounts without one
  earningsCents?: number;           // absent below the balance its APY needs: the product doesn't say what it pays there
  earlyWithdrawalPenaltyCents?: number;   // absent when the product states the kind of penalty but not its size   // CDs: withdrawing the whole amount before maturity
};

/** The rate tier covering a balance, if any. */
export function apyFor(p: Deposit, balanceCents: number): number | undefined {
  return p.rate.tiers.find((t) => (t.balanceCents.min == null || balanceCents >= t.balanceCents.min) && (t.balanceCents.max == null || balanceCents <= t.balanceCents.max))?.apy;
}

/** Interest in cents on a balance held for `months`, at the promotional APY for its months and then the tier's APY. */
export function depositEarningsCents(p: Deposit, balanceCents: number, months: number): number | undefined {
  const apy = apyFor(p, balanceCents);
  if (apy === undefined) return undefined;
  if (p.opening.minBalanceForApyCents != null && balanceCents < p.opening.minBalanceForApyCents) return undefined;   // the APY needs more than this
  const promoMonths = Math.min(p.rate.promo?.months ?? 0, months);
  const grown = balanceCents * (1 + (p.rate.promo?.apy ?? 0) / 100) ** (promoMonths / 12) * (1 + apy / 100) ** ((months - promoMonths) / 12);
  return Math.round(grown - balanceCents);
}

/** What withdrawing the whole balance early from a CD costs, in cents. */
export function earlyWithdrawalPenaltyCents(p: Deposit, balanceCents: number): number | undefined {
  const ew = p.cd?.earlyWithdrawal, apy = apyFor(p, balanceCents);
  if (!ew || apy === undefined) return undefined;
  if (ew.kind === "none") return 0;
  if (ew.value == null) return undefined;   // a kind of penalty without its size: unknown, not free
  if (ew.kind === "pct_of_principal") return Math.round(balanceCents * ew.value / 100);
  const n = p.rate.compounding === "daily" ? 365 : 12;
  const nominal = n * ((1 + apy / 100) ** (1 / n) - 1);
  return Math.round(balanceCents * nominal * ew.value / 365);
}

/** Screens a deposit product: account type, term, state, residency, minimum deposit, a rate tier for the amount, and its rules. */
export function screenDepositProduct(p: Deposit, ctx: Context): Evaluation & { deposit?: DepositTerms } {
  const cache = new Map<string, FieldUse>(), messages: MessageT[] = [], used: FieldUse[] = [];
  const get = (f: FieldId) => { const u = getField(ctx, f, cache); used.push(u); return u; };
  const need = (u: FieldUse) => messages.push(msg("eligibility.needs_field", { content: `Need ${u.field}.`, field: u.field, severity: "advisory", type: "warning" }));
  const block = (code: Parameters<typeof msg>[0], u: FieldUse, content: string) => messages.push(msg(code, { content, field: u.field, path: u.from }));
  const dollars = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const type = get("depositAccountType");
  if (type.value === undefined) need(type);
  else if (type.value !== p.accountType) block("eligibility.account_type_not_offered", type, `This is a ${p.accountType} account, not ${type.value}.`);
  if (p.cd) {
    const term = get("termMonths");
    if (term.value === undefined) need(term);
    else if (term.value !== p.cd.termMonths) block("eligibility.term_not_offered", term, `This CD's term is ${p.cd.termMonths} months, not ${term.value}.`);
  }
  const state = get("state");
  if (state.value === undefined) need(state);
  const geo = checkGeography(p.geo, get, ctx);
  if (geo.blocked) block("eligibility.state_not_offered", geo.blocked.use, geo.blocked.content);
  for (const u of geo.needs) need(u);
  const res = get("residency"), all = (FIELDS as Record<string, FieldDef>).residency.values ?? [];
  if (res.value === undefined) { if (all.some((v) => !p.opening.residencies.includes(v as never))) need(res); }
  else if (!p.opening.residencies.includes(res.value as never)) block("eligibility.residency_not_allowed", res, `${res.value} customers can't open it.`);

  const amount = get("balanceCents");
  let deposit: DepositTerms | undefined;
  if (amount.value === undefined) need(amount);
  else {
    const a = amount.value as number, apy = apyFor(p, a);
    if (a < p.opening.minDepositCents) block("eligibility.below_min_deposit", amount, `${dollars(a)} is below the ${dollars(p.opening.minDepositCents)} minimum to open.`);
    else if (apy === undefined) block("eligibility.amount_out_of_range", amount, `No rate tier covers ${dollars(a)}.`);
    if (apy !== undefined) {
      const months = p.cd?.termMonths ?? 12;
      deposit = { apy, ...(p.rate.promo ? { promo: { apy: p.rate.promo.apy, months: p.rate.promo.months } } : {}), minDepositCents: p.opening.minDepositCents,
        ...(p.opening.minBalanceForApyCents != null ? { minBalanceForApyCents: p.opening.minBalanceForApyCents } : {}),
        ...(p.cd ? { termMonths: p.cd.termMonths, earlyWithdrawalPenaltyCents: earlyWithdrawalPenaltyCents(p, a) } : {}),
        earningsMonths: months, ...(() => { const e = depositEarningsCents(p, a, months); return e === undefined ? {} : { earningsCents: e }; })() };
      if (p.opening.minBalanceForApyCents != null && a < p.opening.minBalanceForApyCents)
        messages.push(msg("eligibility.amount_out_of_range", { content: `${dollars(a)} is below the ${dollars(p.opening.minBalanceForApyCents)} balance its ${apy}% APY needs; the product doesn't say what it pays below that.`, field: amount.field, severity: "advisory", type: "warning" }));
    }
  }
  const rules = evaluateRules(p.rules, ctx, cache);
  messages.push(...rules.messages); used.push(...rules.fieldsUsed);
  const decision = messages.some((m) => m.type === "error" && m.severity === "blocking") ? "ineligible"
    : messages.some((m) => m.code === "eligibility.needs_field") ? "needs_info" : "eligible";
  const dedup = [...new Map(used.map((u) => [u.field, u])).values()];
  return { decision, messages, fieldsUsed: dedup, caps: rules.caps, ...(deposit ? { deposit } : {}) };
}
