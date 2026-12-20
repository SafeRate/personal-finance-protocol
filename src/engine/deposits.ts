/**
 * Deposits: screens a checking, savings, money market, or CD product against a shopper's scenario, and works out what
 * it would pay: the APY for the amount, the interest over the term (12 months for accounts without one), and what
 * withdrawing early from a CD would cost.
 *
 * Interest is estimated from the APY, which already includes compounding (Truth in Savings defines it over a 365-day
 * year): amount × ((1 + APY)^(months / 12) − 1), with any promotional APY for its months first. Actual interest
 * depends on crediting dates and day counts. A days-of-interest penalty uses the nominal rate behind the APY at the
 * product's compounding, on the whole amount; caps some banks place on a penalty (such as interest earned) aren't modeled.
 */
import type { z } from "zod";
import { apyFromRate, rateFromApy, termDaysOf, type DepositProduct } from "../core/depositProduct";
import { FIELDS, type FieldDef, type FieldId } from "../core/fields";
import { msg, type MessageT } from "../core/messages";
import { evaluateRules, getField, type Evaluation, type FieldUse, decide } from "./evaluate";
import type { Context } from "./resolve";
import { checkGeography } from "./geo";
import { currencyMismatch, enforceCaps } from "./caps";
import { dollars } from "../core/primitives";

type Deposit = z.infer<typeof DepositProduct>;

/** What a deposit product pays for a scenario, beside its screening. */
export type DepositTerms = {
  apy: number;                      // for the amount, after any promotion ends
  interestRate?: number;            // the nominal rate behind it, when the product states its rates (blended: the balance-weighted rate)
  tierMethod?: "whole_balance" | "blended";   // stated by the product
  promo?: { apy: number; months: number };
  minDepositCents: number;          // to open the account
  minBalanceForApyCents?: number;   // to earn the APY
  termMonths?: number;              // CDs
  earningsMonths: number;           // the term, or 12 months for accounts without one
  earningsCents?: number;           // absent below the balance its APY needs: the product doesn't say what it pays there
  earlyWithdrawalPenaltyCents?: number;   // absent when the product states the kind of penalty but not its size   // CDs: withdrawing the whole amount before maturity
};

/** The rate tier covering a balance, if any. */
const tierFor = (p: Deposit, balanceCents: number) =>
  p.rate.tiers.find((t) => (t.balanceCents.min == null || balanceCents >= t.balanceCents.min) && (t.balanceCents.max == null || balanceCents <= t.balanceCents.max));

/**
 * The parts of a balance in each band of a blended (Tiering Method B) product, with each band's rate: the first band
 * from $0 to its max, each next one from the previous max to its own. Undefined when the balance is above the last band.
 */
export function blendedPortions(p: Deposit, balanceCents: number): { cents: number; interestRate: number }[] | undefined {
  const out: { cents: number; interestRate: number }[] = [];
  let from = 0;
  for (const t of p.rate.tiers) {
    const to = t.balanceCents.max ?? Infinity;
    if (balanceCents > from) out.push({ cents: Math.min(balanceCents, to) - from, interestRate: t.interestRate ?? 0 });
    if (balanceCents <= to) return out;
    from = to;
  }
  return undefined;
}

/**
 * A year's interest in cents on a balance, under the product's tier method (12 CFR 1030, Appendix A, Part I.D), unrounded.
 * whole_balance: the tier's rate on the whole balance, from its nominal rate when stated, else from its APY. blended:
 * each band's part of the balance at that band's rate, compounded at the product's frequency; interest credited during
 * the year isn't moved into a higher band, as in Appendix A's own examples.
 */
export function annualInterest(p: Deposit, balanceCents: number): number | undefined {
  if (p.rate.tierMethod === "blended")
    return blendedPortions(p, balanceCents)?.reduce((s, b) => s + b.cents * apyFromRate(b.interestRate, p.rate.compounding, termDaysOf(p)) / 100, 0);
  const t = tierFor(p, balanceCents);
  if (!t) return undefined;
  return balanceCents * (t.interestRate != null ? apyFromRate(t.interestRate, p.rate.compounding, termDaysOf(p)) : t.apy) / 100;
}

/**
 * The APY for a balance, percent. whole_balance: its tier's stated APY. blended: Appendix A's formula on the year's
 * interest from each band (Interest / Principal over a 365-day term), rounded to two decimals (12 CFR 1030.3(f)(1)).
 */
export function apyFor(p: Deposit, balanceCents: number): number | undefined {
  if (p.rate.tierMethod !== "blended") return tierFor(p, balanceCents)?.apy;
  if (balanceCents <= 0) return p.rate.tiers[0] && Math.round(apyFromRate(p.rate.tiers[0].interestRate ?? 0, p.rate.compounding, termDaysOf(p)) * 100) / 100;
  const i = annualInterest(p, balanceCents);
  return i === undefined ? undefined : Math.round(i / balanceCents * 1e4) / 100;
}

/**
 * The range of APYs a blended (Tiering Method B) tier discloses, percent, rounded to two decimals: from the APY at the
 * bottom of the band to the APY at its top, or at `assumedMaxCents` for an open-ended top band (Appendix A, Part I.D
 * assumes a maximum balance, such as $100,000, for it).
 */
export function blendedApyRange(p: Deposit, tierIndex: number, assumedMaxCents?: number): { low: number; high: number } | undefined {
  const t = p.rate.tiers[tierIndex];
  if (!t || p.rate.tierMethod !== "blended") return undefined;
  const top = t.balanceCents.max ?? assumedMaxCents;
  if (top == null) return undefined;
  const atBottom = apyFor(p, tierIndex === 0 ? 0 : t.balanceCents.min ?? 0), atTop = apyFor(p, top);
  // 0.90.0: low to high whichever end is which: when a higher band pays less (a step-down), the APY falls through it
  return atBottom === undefined || atTop === undefined ? undefined : { low: Math.min(atBottom, atTop), high: Math.max(atBottom, atTop) };
}

/** Interest in cents on a balance held for `months`, at the promotional APY for its months and then the tier's rate. */
export function depositEarningsCents(p: Deposit, balanceCents: number, months: number): number | undefined {
  const apy = apyFor(p, balanceCents);
  if (apy === undefined) return undefined;
  if (p.opening.minBalanceForApyCents != null && balanceCents < p.opening.minBalanceForApyCents) return undefined;   // the APY needs more than this
  const promoMonths = Math.min(p.rate.promo?.months ?? 0, months);
  const promoGrowth = (1 + (p.rate.promo?.apy ?? 0) / 100) ** (promoMonths / 12), rest = (months - promoMonths) / 12;
  // after a promotion, each band (or the whole balance) grows at its own effective rate; blended bands are the opening balance's
  const parts = p.rate.tierMethod === "blended"
    ? blendedPortions(p, balanceCents)!.map((b) => ({ cents: b.cents, apy: apyFromRate(b.interestRate, p.rate.compounding, termDaysOf(p)) }))
    : [{ cents: balanceCents, apy: annualInterest(p, balanceCents)! / balanceCents * 100 || apy }];
  const grown = parts.reduce((s, b) => s + b.cents * promoGrowth * (1 + b.apy / 100) ** rest, 0);
  return Math.round(grown - balanceCents);
}

/**
 * The nominal annual rate on a balance, percent: the tier's stated interestRate, else the rate whose APY at the
 * product's compounding is the tier's APY. For a blended product, the balance-weighted rate of the bands it spans.
 */
export function nominalRateFor(p: Deposit, balanceCents: number): number | undefined {
  if (p.rate.tierMethod === "blended") {
    const parts = blendedPortions(p, balanceCents);
    if (!parts) return undefined;
    return balanceCents > 0 ? parts.reduce((s, b) => s + b.cents * b.interestRate, 0) / balanceCents : p.rate.tiers[0]?.interestRate;
  }
  const t = tierFor(p, balanceCents);
  if (!t) return undefined;
  if (t.interestRate != null) return t.interestRate;
  return rateFromApy(t.apy, p.rate.compounding, termDaysOf(p));
}

/** What withdrawing the whole balance early from a CD costs, in cents. */
export function earlyWithdrawalPenaltyCents(p: Deposit, balanceCents: number): number | undefined {
  const ew = p.cd?.earlyWithdrawal, apy = apyFor(p, balanceCents);
  if (!ew || apy === undefined) return undefined;
  if (ew.kind === "none") return 0;
  if (ew.value == null) return undefined;   // a kind of penalty without its size: unknown, not free
  if (ew.kind === "pct_of_principal") return Math.round(balanceCents * ew.value / 100);
  return Math.round(balanceCents * nominalRateFor(p, balanceCents)! / 100 * ew.value / 365);
}

/** A fee waiver's condition, against the scenario: met, not met, or unknown until a value it tests is given. Information, not eligibility. */
export type FeeWaiverStatus = { key: string; note?: string; met: boolean | "unknown" };

/**
 * Who an audience is for, from what the scenario says: a business account needs a business (scenario.business), a
 * student account an enrollment, a teen account someone under 18. A senior account's age is the bank's own and isn't in
 * the product, so it's noted rather than decided.
 */
function checkAudience(p: Deposit, get: (f: FieldId) => FieldUse, need: (u: FieldUse, content?: string) => void, block: (code: Parameters<typeof msg>[0], u: FieldUse, content: string) => void, note: (content: string) => void) {
  switch (p.audience) {
    case "business": {
      const u = get("naics");
      if (u.value === undefined) need(u, "This is a business account: need the business (naics).");
      return;
    }
    case "student": {
      const u = get("enrollment");
      if (u.value === undefined) need(u, "This is a student account: need enrollment.");
      else if (u.value === "not_enrolled") block("eligibility.qualifier_not_met", u, "This is a student account; the shopper isn't enrolled.");
      return;
    }
    case "teen": {
      const u = get("youngestBorrowerAge");
      if (u.value === undefined) need(u, "This is a teen account: need youngestBorrowerAge.");
      else if ((u.value as number) >= 18) block("eligibility.qualifier_not_met", u, `This is a teen account; the shopper is ${u.value}.`);
      return;
    }
    case "senior":
      note("This is a senior account: the bank sets the minimum age, which the product doesn't state.");
      return;
    case "consumer": return;
  }
}

/**
 * The qualifiers a deposit product states (the same shape as a loan's): professions, career stage, veteran status, the
 * youngest owner's age and a business's age are screened; membership is noted. Any other qualifier (an income limit,
 * residual income, a VA guaranty) is a loan's and isn't screened here, so it's noted as not checked.
 */
function checkQualifiers(p: Deposit, get: (f: FieldId) => FieldUse, need: (u: FieldUse) => void, block: (code: Parameters<typeof msg>[0], u: FieldUse, content: string) => void, note: (content: string) => void) {
  const q = p.opening.qualifiers;
  if (!q) return;
  const label = (v: unknown) => String(v).replace(/_/g, " ");
  const oneOf = (f: FieldId, allowed: readonly string[] | undefined, what: string) => {
    if (!allowed) return;
    const u = get(f);
    if (u.value === undefined) return need(u);
    if (!allowed.includes(String(u.value))) block("eligibility.qualifier_not_met", u, `${label(u.value)} isn't an eligible ${what} (${allowed.map(label).join(", ")}).`);
  };
  const bound = (f: FieldId, lim: number | null | undefined, dir: "min" | "max", what: string, unit = "") => {
    if (lim == null) return;
    const u = get(f);
    if (u.value === undefined) return need(u);
    if (dir === "min" ? (u.value as number) < lim : (u.value as number) > lim)
      block("eligibility.qualifier_not_met", u, `${what} ${u.value}${unit} is ${dir === "min" ? "below the" : "above the"} ${lim}${unit} ${dir === "min" ? "minimum" : "maximum"}.`);
  };
  oneOf("profession", q.professions, "profession");
  oneOf("careerStage", q.careerStages, "career stage");
  if (q.veteranRequired) {
    const u = get("veteran");
    if (u.value === undefined) need(u); else if (u.value !== true) block("eligibility.qualifier_not_met", u, "The account is for veterans and service members.");
  }
  if (q.firstTimeBuyer === "required" || q.firstTimeBuyer === "excluded") {
    const u = get("firstTimeBuyer");
    if (u.value === undefined) need(u);
    else if (u.value !== (q.firstTimeBuyer === "required")) block("eligibility.qualifier_not_met", u, q.firstTimeBuyer === "required" ? "The account is for first-time homebuyers." : "The account excludes first-time homebuyers.");
  }
  bound("youngestBorrowerAge", q.minBorrowerAge, "min", "The youngest owner's age");
  bound("businessAgeMonths", q.businessAgeMonths?.min, "min", "Business age", " months");
  bound("businessAgeMonths", q.businessAgeMonths?.max, "max", "Business age", " months");
  if (q.membershipRequired) note(`Membership required: ${q.membershipRequired}.`);
  const screened = new Set(["professions", "careerStages", "veteranRequired", "firstTimeBuyer", "minBorrowerAge", "businessAgeMonths", "membershipRequired"]);
  const other = Object.entries(q).filter(([k, v]) => v != null && !screened.has(k)).map(([k]) => k);
  if (other.length) note(`Not checked for a deposit account: ${other.join(", ")}.`);
}

/**
 * Screens a deposit product: currency, account type, term, audience, state, residency, qualifiers, minimum deposit, a
 * rate tier for the amount, its rules and the caps they set. Fee waivers are reported, met or not, as information.
 */
export function screenDepositProduct(p: Deposit, ctx: Context): Evaluation & { deposit?: DepositTerms; feeWaivers?: FeeWaiverStatus[] } {
  const cache = new Map<string, FieldUse>(), messages: MessageT[] = [], used: FieldUse[] = [];
  const get = (f: FieldId) => { const u = getField(ctx, f, cache); used.push(u); return u; };
  const need = (u: FieldUse, content = `Need ${u.field}.`) => { if (!messages.some((m) => m.code === "eligibility.needs_field" && m.field === u.field)) messages.push(msg("eligibility.needs_field", { content, field: u.field, severity: "advisory", type: "warning" })); };
  const block = (code: Parameters<typeof msg>[0], u: FieldUse, content: string) => messages.push(msg(code, { content, field: u.field, path: u.from }));
  const note = (content: string) => messages.push(msg(content.startsWith("Membership") ? "eligibility.membership_required" : "eligibility.not_checked", { content, type: "warning", severity: "advisory" }));
  const money = (c: number) => dollars(c, "always");

  const currency = currencyMismatch(p.currency, ctx);
  if (currency) messages.push(currency);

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
  checkAudience(p, get, need, block, note);
  checkQualifiers(p, get, need, block, note);

  const amount = get("balanceCents");
  let deposit: DepositTerms | undefined;
  if (amount.value === undefined) need(amount);
  else {
    const a = amount.value as number, apy = apyFor(p, a);
    if (a < p.opening.minDepositCents) block("eligibility.below_min_deposit", amount, `${money(a)} is below the ${money(p.opening.minDepositCents)} minimum to open.`);
    else if (apy === undefined) block("eligibility.amount_out_of_range", amount, `No rate tier covers ${money(a)}.`);
    if (apy !== undefined) {
      const months = p.cd?.termMonths ?? 12;
      const stated = p.rate.tierMethod === "blended" || tierFor(p, a)?.interestRate != null;
      const rate = stated ? nominalRateFor(p, a) : undefined;
      deposit = { apy, ...(rate !== undefined ? { interestRate: Math.round(rate * 1e4) / 1e4 } : {}), ...(p.rate.tierMethod ? { tierMethod: p.rate.tierMethod } : {}),
        ...(p.rate.promo ? { promo: { apy: p.rate.promo.apy, months: p.rate.promo.months } } : {}), minDepositCents: p.opening.minDepositCents,
        ...(p.opening.minBalanceForApyCents != null ? { minBalanceForApyCents: p.opening.minBalanceForApyCents } : {}),
        ...(p.cd ? { termMonths: p.cd.termMonths, earlyWithdrawalPenaltyCents: earlyWithdrawalPenaltyCents(p, a) } : {}),
        earningsMonths: months, ...(() => { const e = depositEarningsCents(p, a, months); return e === undefined ? {} : { earningsCents: e }; })() };
      if (p.opening.minBalanceForApyCents != null && a < p.opening.minBalanceForApyCents)
        messages.push(msg("eligibility.amount_out_of_range", { content: `${money(a)} is below the ${money(p.opening.minBalanceForApyCents)} balance its ${apy}% APY needs; the product doesn't say what it pays below that.`, field: amount.field, severity: "advisory", type: "warning" }));
    }
  }
  const rules = evaluateRules(p.rules, ctx, cache);
  messages.push(...rules.messages); used.push(...rules.fieldsUsed);
  // A cap a rule sets is a limit the scenario must be within (a cap on loanAmountCents limits the deposit, scenario.amountCents).
  const capped = enforceCaps(rules, ctx, cache);
  for (const m of capped.messages) if (m.code !== "eligibility.needs_field" || !messages.some((x) => x.code === m.code && x.field === m.field)) messages.push(m);
  used.push(...capped.used);
  // Fee waivers: whether each one's condition holds, for the shopper's information; never part of the decision.
  const feeWaivers = (p.feeWaivers ?? []).map((w): FeeWaiverStatus => {
    const r = evaluateRules([{ ...w, effect: "ineligible" }], ctx, cache);
    const met = r.messages.some((m) => m.code === "eligibility.rule_ineligible") ? true : r.messages.some((m) => m.code === "eligibility.needs_field") ? "unknown" : false;
    return { key: w.key, ...(w.note ? { note: w.note } : {}), met };
  });
  const decision = decide(messages);
  const dedup = [...new Map(used.map((u) => [u.field, u])).values()];
  return { decision, messages, fieldsUsed: dedup, caps: rules.caps, ...(rules.exclusiveCaps ? { exclusiveCaps: rules.exclusiveCaps } : {}),
    ...(deposit ? { deposit } : {}), ...(feeWaivers.length ? { feeWaivers } : {}) };
}
