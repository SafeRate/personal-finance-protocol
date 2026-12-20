/**
 * Down payment assistance (0.83.0): screens a program against a shopper's scenario, as products are screened, and works
 * out how much it would give. A program is for buying a home, in its area, for the occupancies it names, while it's
 * taking reservations; its qualifiers (first-time buyer, veteran, an income limit) are a loan's, checked the same way.
 *
 * The amount is computed only when the figure it's a share of is known, and is never a reason to fail: a program pays
 * what it pays. Homebuyer education, the buyer's own contribution, and which first mortgages it pairs with are
 * reported for the shopper to act on; the scenario has no field for them.
 */
import { msg, type MessageT } from "../core/messages";
import type { FieldId } from "../core/fields";
import type { DownPaymentAssistanceT } from "../core/downPaymentAssistance";
import { dollars } from "../core/primitives";
import { evaluateRules, getField, decide, type Evaluation, type FieldUse } from "./evaluate";
import { checkGeography } from "./geo";
import { enforceCaps } from "./caps";
import { incomeLimitCheck, type CheckKit } from "./productChecks";
import { resolvePath, type Context } from "./resolve";
import { loanCreditScore } from "./credit";
import { CreditPolicy } from "../core/financingProduct";

/**
 * 0.90.0: the score a program's minimum is checked against, when it doesn't say how: each borrower's middle score,
 * and the lowest across borrowers, as on most mortgages; a self-reported band decides only when it's clear of the minimum.
 */
const DPA_CREDIT = CreditPolicy.parse({ models: ["classic_fico", "fico_8", "fico_9", "fico_10", "fico_10t", "vantage_3", "vantage_4"], borrowerScore: "middle", loanScore: { eligibility: "lowest", pricing: "lowest" }, noScoreAllowed: "no", minScore: 300 });   // minScore: the scale's floor; the program's own is checked below

/** What a program would give for a scenario, beside its screening. */
export type AssistanceTerms = {
  /**
   * 0.84.0: whether the program's administrator published this record; when it didn't, who the administrator is, the
   * page its terms come from and when they were checked.
   */
  publishedByAdministrator: boolean;
  administrator?: NonNullable<DownPaymentAssistanceT["administrator"]>;
  form: DownPaymentAssistanceT["form"];
  uses: DownPaymentAssistanceT["uses"];
  /** Absent until the figure it's a share of (purchase price, loan amount, appraised value) is known. */
  amountCents?: number;
  pairsWith: DownPaymentAssistanceT["pairsWith"];
  homebuyerEducationRequired: boolean;
  minBuyerContributionCents?: number;
};

/** The program's amount for a price, a loan amount and an appraised value; undefined when one it needs is missing. */
export function assistanceAmountCents(a: DownPaymentAssistanceT["amount"], f: { purchasePriceCents?: number; loanAmountCents?: number; appraisedValueCents?: number }): number | undefined {
  if (a.flatCents != null) return a.flatCents;
  const base = a.of === "purchase_price" ? f.purchasePriceCents : a.of === "loan_amount" ? f.loanAmountCents
    : f.purchasePriceCents == null || f.appraisedValueCents == null ? undefined : Math.min(f.purchasePriceCents, f.appraisedValueCents);
  if (base == null || a.pct == null) return undefined;
  const v = Math.floor((base * a.pct) / 100);
  return a.maxCents != null ? Math.min(v, a.maxCents) : v;
}

export function screenDownPaymentAssistance(p: DownPaymentAssistanceT, ctx: Context): Evaluation & { assistance?: AssistanceTerms } {
  const cache = new Map<string, FieldUse>(), messages: MessageT[] = [], used: FieldUse[] = [];
  const get = (f: FieldId) => { const u = getField(ctx, f, cache); used.push(u); return u; };
  const need = (u: FieldUse) => { if (!messages.some((m) => m.code === "eligibility.needs_field" && m.field === u.field)) messages.push(msg("eligibility.needs_field", { content: `Need ${u.field}.`, field: u.field, severity: "advisory", type: "warning" })); };
  const block = (code: Parameters<typeof msg>[0], u: FieldUse, content: string) => messages.push(msg(code, { content, field: u.field, path: u.from }));
  const note = (content: string) => messages.push(msg("eligibility.not_checked", { content, type: "warning", severity: "advisory" }));
  const asOf = ctx.asOf ?? (resolvePath(ctx, "scenario.asOf") as string | undefined) ?? new Date().toISOString().slice(0, 10);
  const kit: CheckKit = {
    get, need, block,
    note: (code, content) => messages.push(msg(code, { content, type: "warning", severity: "advisory" })),
    flag: (code, content) => messages.push(msg(code, { content, type: "warning", severity: "advisory" })),
    blockAt: (code, path, content) => messages.push(msg(code, { content, path })),
    estimate: (field, content) => messages.push(msg("eligibility.value_is_estimate", { content, field, type: "warning", severity: "advisory" })),
    limits: ctx.limits ?? [], asOf, ctx,
  };

  // ---- 0.84.0: whose account of the program this is
  const ad = p.administrator;
  if (ad) messages.push(msg("eligibility.third_party_terms", { type: "warning", severity: "advisory",
    content: `${p.institutionId} published these terms from ${ad.name}'s own page (${ad.sourceUrl}), checked ${ad.checkedAt}; this isn't ${ad.name}'s record. Confirm the current terms, and that funds are available, with ${ad.name}.` }));

  // ---- open now: active, in effect, not expired
  if (p.meta.status !== "active") messages.push(msg("eligibility.program_not_open", { content: `The program is ${p.meta.status.replace(/_/g, " ")}: it isn't taking reservations now.` }));
  else if (asOf < p.effectiveDate || (p.expirationDate && asOf > p.expirationDate))
    messages.push(msg("eligibility.program_not_open", { content: `The program runs ${p.effectiveDate} to ${p.expirationDate ?? "no set end"}, not on ${asOf}.` }));

  // ---- buying a home, to live in as the program allows, where it allows
  const purpose = get("purpose");
  if (purpose.value === undefined) need(purpose);
  // buying a home: a purchase, or building one with a construction-to-permanent loan, as a mortgage naming a program may be
  else if (purpose.value !== "purchase" && purpose.value !== "construction_to_perm") block("eligibility.purpose_not_allowed", purpose, `Down payment assistance is for buying a home, not ${String(purpose.value).replace(/_/g, " ")}.`);
  const e = p.eligibility;
  const occ = get("occupancy");
  if (occ.value === undefined) need(occ);
  else if (!e.occupancies.includes(occ.value as never)) block("eligibility.occupancy_not_allowed", occ, `The program is for ${e.occupancies.map((o) => o.replace(/_/g, " ")).join(" or ")} homes, not ${String(occ.value).replace(/_/g, " ")}.`);
  if (e.propertyTypes) {
    const pt = get("propertyType");
    if (pt.value === undefined) need(pt);
    else if (!e.propertyTypes.includes(pt.value as never)) block("eligibility.property_type_not_allowed", pt, `${String(pt.value).replace(/_/g, " ")} isn't a property type the program takes.`);
  }
  const state = get("state");
  if (state.value === undefined) need(state);
  const geo = checkGeography(p.geo, get, ctx);
  if (geo.blocked) block("eligibility.state_not_offered", geo.blocked.use, geo.blocked.content);
  for (const u of geo.needs) need(u);

  // ---- the buyer
  const q = e.qualifiers;
  if (q?.firstTimeBuyer === "required" || q?.firstTimeBuyer === "excluded") {
    const u = get("firstTimeBuyer");
    if (u.value === undefined) need(u);
    else if (u.value !== (q.firstTimeBuyer === "required")) block("eligibility.qualifier_not_met", u, q.firstTimeBuyer === "required" ? "The program is for first-time homebuyers." : "The program excludes first-time homebuyers.");
  }
  if (q?.veteranRequired) {
    const u = get("veteran");
    if (u.value === undefined) need(u); else if (u.value !== true) block("eligibility.qualifier_not_met", u, "The program is for veterans and service members.");
  }
  if (q?.incomeLimit) incomeLimitCheck(q.incomeLimit, kit);
  if (e.minCreditScore != null) {
    const ls = loanCreditScore(DPA_CREDIT, ctx), min = e.minCreditScore;
    if (ls.kind === "score") {
      const u: FieldUse = { field: "creditScore", value: ls.value, from: ls.from ?? "household (each borrower's middle score, the lowest across borrowers)" }; used.push(u);
      if (ls.value < min) block("eligibility.score_below_min", u, `A credit score of ${ls.value} is below the program's ${min} minimum.`);
    } else if (ls.kind === "band") {
      const u: FieldUse = { field: "creditScore", value: { range: [ls.low, ls.high] }, from: ls.from }; used.push(u);
      if (ls.high < min) block("eligibility.score_below_min", u, `A credit score of ${ls.low}–${ls.high} is below the program's ${min} minimum.`);
      else if (ls.low < min) need(u);
    } else need(get("creditScore"));
  }
  if (e.maxDti != null) {
    const u = get("dti");
    if (u.value === undefined) need(u);
    else if ((u.value as number) > e.maxDti) block("eligibility.dti_above_max", u, `Debt-to-income of ${u.value}% is above the program's ${e.maxDti}% maximum.`);
  }

  // ---- the price, and the amount it gives
  const price = get("purchasePriceCents");
  if (e.maxPurchasePriceCents != null) {
    if (price.value === undefined) need(price);
    else if ((price.value as number) > e.maxPurchasePriceCents) block("eligibility.amount_out_of_range", price, `A price of ${dollars(price.value as number)} is above the program's ${dollars(e.maxPurchasePriceCents)} limit.`);
  }
  const loan = p.amount.of === "loan_amount" ? get("loanAmountCents") : undefined;
  const value = p.amount.of === "lesser_of_price_and_value" ? get("appraisedValueCents") : undefined;
  const amountCents = assistanceAmountCents(p.amount, { purchasePriceCents: price.value as number | undefined, loanAmountCents: loan?.value as number | undefined, appraisedValueCents: value?.value as number | undefined });
  if (amountCents === undefined) note(`The amount is ${p.amount.pct}% of the ${p.amount.of!.replace(/_/g, " ")}${p.amount.maxCents != null ? `, up to ${dollars(p.amount.maxCents)}` : ""}; give ${p.amount.of === "loan_amount" ? "loanAmountCents" : p.amount.of === "purchase_price" ? "purchasePriceCents" : "purchasePriceCents and appraisedValueCents"} to work it out.`);
  if (e.homebuyerEducation.required) note(`A homebuyer education course is required before closing${e.homebuyerEducation.note ? `: ${e.homebuyerEducation.note}` : ""}.`);
  if (e.minBuyerContributionCents != null) note(`The buyer puts in at least ${dollars(e.minBuyerContributionCents)} of their own funds.`);
  note(`It pairs with ${p.pairsWith.mortgageTypes.join(", ")} first mortgages${p.pairsWith.programs ? ` (${p.pairsWith.programs.join(", ")})` : ""}${p.pairsWith.lenders === "participating" ? ", from participating lenders" : ""}.`);

  // ---- rules, and the caps they set
  const rules = evaluateRules(p.rules, ctx, cache);
  messages.push(...rules.messages); used.push(...rules.fieldsUsed);
  const capped = enforceCaps(rules, ctx, cache);
  for (const m of capped.messages) if (m.code !== "eligibility.needs_field" || !messages.some((x) => x.code === m.code && x.field === m.field)) messages.push(m);
  used.push(...capped.used);

  const assistance: AssistanceTerms = { publishedByAdministrator: !ad, ...(ad ? { administrator: ad } : {}), form: p.form, uses: p.uses, ...(amountCents !== undefined ? { amountCents } : {}), pairsWith: p.pairsWith,
    homebuyerEducationRequired: e.homebuyerEducation.required, ...(e.minBuyerContributionCents != null ? { minBuyerContributionCents: e.minBuyerContributionCents } : {}) };
  const dedup = [...new Map(used.map((u) => [u.field, u])).values()];
  return { decision: decide(messages), messages, fieldsUsed: dedup, caps: rules.caps, ...(rules.exclusiveCaps ? { exclusiveCaps: rules.exclusiveCaps } : {}), assistance };
}

/** The active financing products that name each down payment assistance program, by program id: who offers it now. */
export function participatingProducts(products: Iterable<{ id: string; meta: { status: string }; extension: { vertical: string; downPaymentAssistance?: string[] } }>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const p of products) {
    if (p.meta.status !== "active") continue;   // 0.84.0: a paused or withdrawn mortgage doesn't offer it
    for (const id of p.extension.vertical === "mortgage" ? p.extension.downPaymentAssistance ?? [] : []) out.set(id, [...(out.get(id) ?? []), p.id]);
  }
  return out;
}

/**
 * 0.84.0: which programs a search shows, when someone other than an administrator published a program the administrator
 * has since published itself. A copy (a record with `administrator`) gives way only to the record administrator.programId
 * names, and only when that record is the administrator's own: published by administrator.institutionId, carrying no
 * `administrator` of its own, from a publisher `trusted` says is approved and domain-verified. A matching name never
 * replaces a copy, nor does another copy. Mortgages naming the replaced copy count toward the record that replaced it.
 * Returns the ids replaced, each with the id that replaced it.
 */
export function replacedPrograms(programs: Iterable<{ id: string; record: DownPaymentAssistanceT }>, trusted: (publisherId: string) => boolean): Map<string, string> {
  const all = [...programs], own = new Map(all.filter((x) => x.record.administrator == null && trusted(x.record.institutionId)).map((x) => [x.id, x.record]));
  const out = new Map<string, string>();
  for (const x of all) {
    const ad = x.record.administrator, theirs = ad?.programId ? own.get(ad.programId) : undefined;
    if (ad?.programId && ad.institutionId && theirs && theirs.institutionId === ad.institutionId) out.set(x.id, ad.programId);
  }
  return out;
}

/** participatingProducts, with mortgages naming a replaced program counted toward the one that replaced it. */
export function offeredBy(products: Parameters<typeof participatingProducts>[0], replaced: Map<string, string>): Map<string, string[]> {
  const raw = participatingProducts(products), out = new Map<string, string[]>();
  for (const [id, ps] of raw) { const to = replaced.get(id) ?? id; out.set(to, [...new Set([...(out.get(to) ?? []), ...ps])]); }
  return out;
}
