/**
 * One Quote envelope for every family. Publishers produce estimates; only providers
 * (lenders, carriers, banks, issuers) produce quotes and commitments.
 * Instruments have no quotes: prices are Observations.
 */
import { writtenFor, SINCE_0_50, SINCE_0_59, referenceShapeIssues, ordered } from "./primitives";
import { z } from "zod";
import { Cents, Currency, Disclosure, Fee, Headline, IsoDateTime, LanguageTag, PaymentPeriod, SchemaVersion, RecordId, TermKey } from "./primitives";

export const Lock = z.object({
  kind: z.literal("lock"),
  status: z.enum(["floating", "locked", "extended", "float_down", "expired", "cancelled", "closed"]),
  lockedAt: IsoDateTime.optional(),
  lockDays: z.number().int().positive().optional(),
  expiresAt: IsoDateTime.optional(),
  extensions: z.array(z.object({ days: z.number().int(), costPct: z.number(), at: IsoDateTime })).default([]),
  floatDownExercisedAt: IsoDateTime.optional(),
}).refine((l) => l.status === "floating" || (l.lockedAt && l.lockDays && l.expiresAt), {
  message: "a lock that isn't floating needs lockedAt, lockDays, and expiresAt",
});

export const Bind = z.object({
  kind: z.literal("bind"),
  status: z.enum(["quoted", "bound", "declined", "expired"]),
  boundAt: IsoDateTime.optional(),
  effectiveAt: IsoDateTime.optional(),
  policyNumber: z.string().optional(),
});

export const RateGuarantee = z.object({
  kind: z.literal("rate_guarantee"),
  rate: z.number(),
  guaranteedUntil: IsoDateTime,              // e.g. while annuity premium or CD funds transfer
});

export const Commitment = z.discriminatedUnion("kind", [Lock, Bind, RateGuarantee]);

export const FinancingQuoteDetail = z.object({
  family: z.literal("financing"),
  loanOfficerNmls: z.string().optional(),
  rateSheetRef: z.string().optional(),
  noteRate: z.number(),
  discountPoints: z.number().default(0),
  /** Lender credit in points, like discountPoints: percent of the loan amount (0.5 = 0.5%), not cents (engine/options.ts nets the two). */
  lenderCredit: z.number().default(0),
  apr: z.number().optional(),                // required on provider quotes (validator)
  aprMethod: z.literal("reg_z_actuarial").optional(),
  /**
   * A temporary buydown. noteRate stays the permanent rate (and the rate the borrower qualifies at); steps say the
   * reduced rate for each stretch of months. Standard schedules imply their steps; custom ones state them.
   * Buydown quotes carry a payment schedule that matches the steps, and the subsidy funds the payment differences.
   */
  buydown: z.object({
    schedule: z.enum(["3-2-1", "2-1", "1-1", "1-0", "custom"]),
    steps: z.array(z.object({ fromMonth: z.number().int().min(1), toMonth: z.number().int().min(1), rate: z.number() })).optional(),
    fundedBy: z.enum(["seller", "builder", "lender", "borrower"]),
    subsidyCents: Cents,
  }).optional(),
  interestOnlyMonths: z.number().int().optional(),
  totalLoanCostsCents: Cents.optional(),
  cashToCloseCents: Cents.optional(),
});

/** The steps a standard schedule implies: 2-1 on 6.25% is 4.25% for months 1–12, then 5.25% for 13–24. */
export function buydownSteps(schedule: string, noteRate: number): { fromMonth: number; toMonth: number; rate: number }[] {
  const cuts: Record<string, number[]> = { "3-2-1": [3, 2, 1], "2-1": [2, 1], "1-1": [1, 1], "1-0": [1] };
  return (cuts[schedule] ?? []).map((c, i) => ({ fromMonth: i * 12 + 1, toMonth: (i + 1) * 12, rate: Math.round((noteRate - c) * 1000) / 1000 }));
}

/** Problems with a buydown quote's steps, payment schedule, subsidy, and headline; [] when consistent. */
export function buydownIssues(q: { detail: { family: string; noteRate?: number; buydown?: { schedule: string; steps?: { fromMonth: number; toMonth: number; rate: number }[]; fundedBy: string; subsidyCents: number } };
  paymentSchedule?: { fromMonth: number; toMonth: number; rate: number; paymentCents: number; breakdown?: { principalAndInterestCents: number } }[]; headline: { value: number; basis: string } }): string[] {
  const d = q.detail, b = d.buydown;
  if (d.family !== "financing" || !b || d.noteRate == null) return [];
  const out: string[] = [];
  const implied = buydownSteps(b.schedule, d.noteRate);
  const steps = b.steps ?? implied;
  if (b.schedule === "custom" && !b.steps?.length) out.push("a custom buydown states its steps");
  if (b.schedule !== "custom" && b.steps && JSON.stringify(b.steps) !== JSON.stringify(implied))
    out.push(`a ${b.schedule} buydown on ${d.noteRate}% steps through ${implied.map((s) => `${s.rate}%`).join(", ")}`);
  steps.forEach((s, i) => {
    // (a backwards step never matched a payment period, whose toMonth is at least its fromMonth, so this rejects nothing new)
    if (s.toMonth < s.fromMonth) out.push(`a buydown step ends no earlier than it starts: months ${s.fromMonth}–${s.toMonth}`);
    if (s.fromMonth !== (i === 0 ? 1 : steps[i - 1].toMonth + 1)) out.push("buydown steps run back to back from month 1");
    if (s.rate >= d.noteRate!) out.push("each buydown step is below the note rate");
  });
  const ps = q.paymentSchedule;
  if (!ps?.length) return [...out, "a buydown quote carries a payment schedule showing each step"];
  const pi = (p: { paymentCents: number; breakdown?: { principalAndInterestCents: number } }) => p.breakdown?.principalAndInterestCents ?? p.paymentCents;
  for (const s of steps) if (!ps.some((p) => p.fromMonth === s.fromMonth && p.toMonth === s.toMonth && Math.abs(p.rate - s.rate) < 1e-9))
    out.push(`the payment schedule shows months ${s.fromMonth}–${s.toMonth} at ${s.rate}%`);
  const after = ps.find((p) => p.fromMonth === (steps.at(-1)?.toMonth ?? 0) + 1);
  if (!after || Math.abs(after.rate - d.noteRate) > 1e-9) out.push(`after the buydown, the payment schedule returns to the ${d.noteRate}% note rate`);
  else {
    const funded = steps.reduce((t, s) => { const p = ps.find((x) => x.fromMonth === s.fromMonth); return p ? t + (pi(after) - pi(p)) * (s.toMonth - s.fromMonth + 1) : t; }, 0);
    if (Math.abs(funded - b.subsidyCents) > Math.max(5000, funded * 0.01)) out.push(`the subsidy funds the payment differences: about $${(funded / 100).toFixed(2)}, not $${(b.subsidyCents / 100).toFixed(2)}`);
  }
  if (q.headline.basis === "note_rate" && Math.abs(q.headline.value - d.noteRate) > 1e-9) out.push("the headline note rate is the permanent rate, not a buydown step");
  return out;
}

export const InsuranceQuoteDetail = z.object({
  family: z.literal("insurance"),
  premiumAnnualCents: Cents,
  policyFeesCents: Cents.default(0),
  coverages: z.array(z.object({ key: TermKey.optional(), kind: z.string(), limitCents: Cents, deductibleCents: Cents.optional() })).default([]),   // key: the product coverage it prices  // policy-level; per-subject in lines
  endorsements: z.array(z.string()).default([]),
  discountsApplied: z.array(z.string()).default([]),
});

export const DepositQuoteDetail = z.object({
  family: z.literal("deposit"),
  apy: z.number(),
  termMonths: z.number().int().optional(),
  minDepositCents: Cents,                 // to open the account
  minBalanceCents: Cents.optional(),      // to earn the APY or avoid fees
});

export const AnnuityQuoteDetail = z.object({
  family: z.literal("annuity"),
  guaranteedRate: z.number().optional(),     // MYGA
  guaranteeYears: z.number().int().optional(),
  payoutAnnualPer100kCents: Cents.optional(),   // SPIA, DIA: annual payout per $100,000 of premium
  premiumCents: Cents,
});

export const EquityShareQuoteDetail = z.object({
  family: z.literal("equity_share"),
  investmentCents: Cents,
  sharePct: z.number(),
  startingValueCents: Cents,                 // after risk adjustment
  termMonths: z.number().int(),
});

/** Who is quoting, as what, through which channel. Kind is snapshotted: institutions merge and convert charters. */
export const Provider = z.object({
  institutionId: z.string(),
  kindAtQuote: z.enum([
    "bank", "credit_union", "independent_mortgage_bank", "mortgage_broker", "nonbank_lender",
    "insurer", "captive_agency", "independent_agency", "broker_dealer", "government",
    "insurance_broker", "managing_general_agent", "wholesale_broker", "agency_network",
  ]),
  role: z.enum(["lender", "broker", "carrier", "agent", "issuer"]),
  /** For insurance: whose side the producer is on. An agent represents the carrier; a broker, the buyer. */
  represents: z.enum(["carrier", "buyer"]).optional(),
  /** How a producer who represents the buyer is paid, disclosed to the buyer (some states require it). */
  compensation: z.object({ basis: z.enum(["commission", "fee", "commission_and_fee"]), feeCents: z.number().int().nonnegative().optional(), note: z.string().optional() }).optional(),
  channel: z.enum(["retail", "wholesale_broker", "correspondent", "direct"]),
  affiliated: z.boolean(),                 // the provider is affiliated with the publisher
  nmlsId: z.string().optional(),           // lenders and brokers
  npn: z.string().optional(),              // insurance agents
});

export const Quote = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  currency: Currency.default("USD"),         // every money field in the quote
  lang: LanguageTag.default("en-US"),        // language the quote and its disclosures are presented in
  /**
   * estimate: a publisher's calculation. indicative: a provider's real but non-binding pricing for a scenario,
   * in answer to a quote request; never lockable. provider_quote: a provider's quote after an application.
   */
  kind: z.enum(["estimate", "indicative", "provider_quote"]),
  /** The product priced. An estimate may instead rest on a market basis (no lender's product), with productId absent. */
  productId: z.string().optional(),
  productVersion: z.number().int().optional(),
  /** For an estimate of the market rather than of any lender's product: the program and where the figures come from. */
  basis: z.object({ kind: z.literal("market"), program: z.string().min(1), source: z.enum(["wholesale_rate_sheets", "published_indexes", "survey", "other"]), note: z.string().optional() }).optional(),
  provider: Provider,
  lenderOfRecordId: z.string().optional(), // the creditor when a broker quotes
  carrierId: z.string().optional(),        // the insurer when an agency quotes
  servicerId: z.string().optional(),       // when known at quote time
  scenarioId: z.string(),
  applicationId: z.string().optional(),      // provider quotes follow an application delivery
  basedOnQuoteId: z.string().optional(),     // the earlier quote this one follows (e.g. the indicative quote behind a Loan Estimate)
  /**
   * One of several options for the same scenario. The label is the provider's own words ("Seller-paid 1/0 buydown");
   * the optional strategy is a standard tag agents use to line options up across providers.
   */
  option: z.object({
    label: z.string().min(1).max(80),
    strategy: z.enum(["lowest_rate", "par", "no_points", "lender_credit", "buydown", "lowest_payment", "lowest_cash_to_close", "other"]).optional(),
  }).optional(),
  varianceReasons: z.array(z.enum(["scenario_changed", "market_moved", "appraisal_value", "credit_different", "lock_expired",
    "program_changed", "fees_corrected", "other"])).optional(),   // why it differs from the quote it's based on
  /** The Loan Estimate behind a provider quote: the document is authoritative; the quote's fields make it comparable. */
  loanEstimate: z.object({
    documentId: z.string(),
    issuedAt: IsoDateTime,
    deliveredAt: IsoDateTime.optional(),
    /** How it was delivered. Electronically only to people who gave E-SIGN consent first, named here by their consents. */
    delivery: z.enum(["electronic", "mail", "in_person"]).optional(),
    esignConsentIds: z.array(z.string().min(1)).min(1).optional(),
    intentToProceedAt: IsoDateTime.optional(),   // recorded from the person's signed intent-to-proceed mandate
  }).refine((le) => le.delivery !== "electronic" || le.esignConsentIds, { path: ["esignConsentIds"], message: "an electronically delivered Loan Estimate names the E-SIGN consents it went under" }).optional(),
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,                    // price validity, not the lock
  status: z.enum(["active", "expired", "superseded", "accepted", "declined"]),
  headline: Headline,
  fees: z.array(Fee).default([]),
  paymentSchedule: z.array(PaymentPeriod).optional(),
  disclosures: z.array(Disclosure).default([]),
  documents: z.array(z.object({
    kind: z.enum(["loan_estimate", "policy_quote", "illustration", "offer_letter"]),
    ref: z.string(),
    issuedAt: IsoDateTime,
  })).optional(),
  commitment: Commitment.optional(),
  /** One line per insured or pledged subject: each car, driver, dwelling, or collateral asset. */
  lines: z.array(z.object({
    subjectRef: z.string(),                // asset id, or person id for drivers
    role: z.enum(["insured_vehicle", "dwelling", "driver", "insured_vessel", "collateral"]),
    coverages: z.array(z.object({ key: TermKey.optional(), kind: z.string(), limitCents: Cents, deductibleCents: Cents.optional() })).default([]),   // key: the product coverage it prices
    premiumCents: Cents.optional(),
  })).optional(),
  discounts: z.array(z.object({ kind: z.string(), amountCents: Cents.nonnegative() })).default([]),
  bundleId: z.string().optional(),         // links quotes sold together, e.g. home + auto
  detail: z.discriminatedUnion("family", [
    FinancingQuoteDetail, InsuranceQuoteDetail, DepositQuoteDetail, AnnuityQuoteDetail, EquityShareQuoteDetail,
  ]),
}).superRefine((q, ctx) => {
  if (writtenFor(q.schemaVersion, SINCE_0_50)) {   // 0.50.0: NMLS ids are digits; a fee's percentage is 0 to 100
    for (const [path, v] of [[["provider", "nmlsId"], q.provider.nmlsId], [["detail", "loanOfficerNmls"], (q.detail as { loanOfficerNmls?: string }).loanOfficerNmls]] as [string[], string | undefined][])
      if (v !== undefined && !/^\d{1,12}$/.test(v)) ctx.addIssue({ code: "custom", path, message: "an NMLS id is digits" });
    q.fees.forEach((f, n) => { if (typeof f.pct === "number" && !(f.pct >= 0 && f.pct <= 100)) ctx.addIssue({ code: "custom", path: ["fees", n, "pct"], message: "a percentage is from 0 to 100" }); });
  }
  // 0.50.0: reference fields hold record ids (records written for an earlier version keep its rules)
  if (writtenFor(q.schemaVersion, SINCE_0_50)) referenceShapeIssues(q, ["applicationId", "basedOnQuoteId", "bundleId", "carrierId", "lenderOfRecordId", "productId", "provider.institutionId", "scenarioId"], (path, message) => ctx.addIssue({ code: "custom", path, message }));
  // 0.59.0: the servicer is a record id too
  if (writtenFor(q.schemaVersion, SINCE_0_59)) referenceShapeIssues(q, ["servicerId"], (path, message) => ctx.addIssue({ code: "custom", path, message }));
  if (writtenFor(q.schemaVersion, SINCE_0_50)) {   // 0.50.0: a lock doesn't expire before it's taken; 0.59.0: it expires after
    const c = q.commitment as { kind?: string; lockedAt?: string; expiresAt?: string } | undefined;
    if (c?.kind === "lock" && !ordered(c.lockedAt, c.expiresAt, writtenFor(q.schemaVersion, SINCE_0_59))) ctx.addIssue({ code: "custom", path: ["commitment", "expiresAt"], message: "a lock expires after it's taken" });
  }
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  for (const m of buydownIssues(q as never)) issue(["detail", "buydown"], m);
  if (q.kind !== "estimate" && (!q.productId || q.productVersion == null)) issue(["productId"], "indicative and provider quotes name the product and its version");
  if (q.kind !== "estimate" && q.basis) issue(["basis"], "only an estimate can rest on a market basis");
  if (q.kind === "estimate" && !q.productId && !q.basis) issue(["productId"], "an estimate names a product or a market basis");
  if (q.kind === "estimate" && q.productId && q.basis) issue(["basis"], "an estimate is of a product or of the market, not both");
  if (q.kind === "estimate") {
    if (q.commitment) issue(["commitment"], "estimates carry no commitment");
    if (q.documents?.some((d) => d.kind === "loan_estimate")) issue(["documents"], "a Loan Estimate is a provider document");
    if (!q.disclosures.some((d) => d.code === "estimate_not_quote")) issue(["disclosures"], "estimates must say they are not quotes");
  }
  if (q.kind === "indicative") {
    if (q.commitment) issue(["commitment"], "indicative quotes carry no commitment; lock after an application");
    if (q.documents?.some((d) => d.kind === "loan_estimate")) issue(["documents"], "a Loan Estimate follows an application");
    if (!q.disclosures.some((d) => d.code === "indicative_not_binding")) issue(["disclosures"], "indicative quotes must say they are not binding");
  }
  if (q.loanEstimate) {
    if (q.kind !== "provider_quote" || !q.applicationId) issue(["loanEstimate"], "a Loan Estimate belongs to a provider quote on an application");
    const doc = q.documents?.find((d) => d.ref === q.loanEstimate!.documentId);
    if (!doc || doc.kind !== "loan_estimate") issue(["loanEstimate", "documentId"], "the Loan Estimate is one of the quote's documents");
    if (!q.disclosures.some((d) => d.mustPresent && d.documentId === q.loanEstimate!.documentId && d.contentHash))
      issue(["disclosures"], "the Loan Estimate is a must-present disclosure bound to its hash");
  }
  if (q.varianceReasons?.length && !q.basedOnQuoteId) issue(["varianceReasons"], "variance reasons explain a difference from basedOnQuoteId");
  if (q.kind === "provider_quote" && !q.applicationId && q.detail.family === "financing")
    issue(["applicationId"], "financing provider quotes follow an application delivery");
  if (q.kind === "provider_quote" && q.detail.family === "financing" && q.detail.apr == null)
    issue(["detail", "apr"], "financing provider quotes state an APR");
  if (q.commitment?.kind === "lock" && q.detail.family !== "financing") issue(["commitment"], "locks are for financing");
  if (q.commitment?.kind === "bind" && q.detail.family !== "insurance") issue(["commitment"], "binds are for insurance");
  if (q.detail.family === "financing" && !["apr", "note_rate"].includes(q.headline.basis)) issue(["headline", "basis"], "financing headlines are APR or note rate");
  if (q.detail.family === "deposit" && q.headline.basis !== "apy") issue(["headline", "basis"], "deposit headlines are APY");
  if (q.detail.family === "insurance" && q.headline.basis !== "annual_premium") issue(["headline", "basis"], "insurance headlines are annual premium");
  const pr = q.provider;
  if (pr.role === "broker" && q.detail.family === "financing" && !q.lenderOfRecordId)
    issue(["lenderOfRecordId"], "broker quotes name the lender of record");
  if (pr.role === "agent" && q.detail.family === "insurance" && !q.carrierId)
    issue(["carrierId"], "agency quotes name the carrier");
  if (pr.affiliated && !q.disclosures.some((d) => d.code === "affiliated_lender"))
    issue(["disclosures"], "affiliated providers carry the affiliated disclosure");
  // NMLS identifies mortgage lenders and brokers (the SAFE Act covers residential mortgage lending): a mortgage company
  // (an independent mortgage bank or broker) always, and anyone else on a quote carrying a Loan Estimate. A bank's or
  // credit union's auto or personal loan has none to give, and a quote doesn't say its vertical, so those aren't required.
  const mortgage = ["independent_mortgage_bank", "mortgage_broker"].includes(pr.kindAtQuote) || !!q.loanEstimate;
  if (["lender", "broker"].includes(pr.role) && q.detail.family === "financing" && mortgage && !pr.nmlsId)
    issue(["provider", "nmlsId"], "mortgage lenders and brokers are identified by NMLS ID");
  if (pr.represents === "buyer" && !pr.compensation) issue(["provider", "compensation"], "a producer representing the buyer discloses how it's paid");
  if (pr.kindAtQuote === "insurance_broker" && pr.represents === "carrier") issue(["provider", "represents"], "an insurance broker represents the buyer; an agent represents the carrier");
  if (pr.kindAtQuote === "mortgage_broker" && pr.role !== "broker")
    issue(["provider", "role"], "a mortgage broker quotes in the broker role");
  const priced = q.lines?.filter((l) => l.premiumCents != null) ?? [];
  if (q.detail.family === "insurance" && priced.length) {
    const total = priced.reduce((t, l) => t + l.premiumCents!, 0) + q.detail.policyFeesCents - q.discounts.reduce((t, d) => t + d.amountCents, 0);
    if (total !== q.detail.premiumAnnualCents) issue(["lines"], `line premiums + fees - discounts (${total}) must equal premiumAnnualCents`);
  }
  if (q.detail.family === "insurance" && (q.headline.unit !== "cents" || q.headline.value !== q.detail.premiumAnnualCents))
    issue(["headline"], "insurance headline is premiumAnnualCents, in cents");
  if (writtenFor(q.schemaVersion, SINCE_0_50)) {   // 0.50.0: the headline is the detail's own figure (earlier records keep their rules)
    const h = q.headline, pct = (x: number) => h.unit === "bps" ? x * 100 : x;   // the detail's rates are percentages
    const d = q.detail as { family: string; apr?: number; noteRate?: number; apy?: number };
    const want = d.family === "financing" ? (h.basis === "apr" ? d.apr : h.basis === "note_rate" ? d.noteRate : undefined) : d.family === "deposit" && h.basis === "apy" ? d.apy : undefined;
    if (d.family !== "insurance" && h.unit === "cents") issue(["headline", "unit"], "a rate's headline is in pct or bps, not cents");
    else if (want !== undefined && Math.abs(h.value - pct(want)) > 1e-9) issue(["headline", "value"], `the headline ${h.basis} is the detail's: ${want}%`);
    for (const [path, v] of [[["headline", "value"], d.family === "insurance" ? 0 : h.value], [["detail", "noteRate"], d.noteRate], [["detail", "apr"], d.apr], [["detail", "apy"], d.apy]] as [(string | number)[], number | undefined][])
      if (typeof v === "number" && v < 0) issue(path as string[], "a rate isn't negative");
  }
  // 0.59.0: total loan costs are Loan Estimate Sections A + B + C, so the fees listed there in cents can't add up to more.
  // A quote may list only some of its fees, and a percentage fee has no amount here, so this is a ceiling, not a sum.
  if (writtenFor(q.schemaVersion, SINCE_0_59) && q.detail.family === "financing" && q.detail.totalLoanCostsCents != null) {
    // the borrower's own: a seller- or lender-paid title fee in Section C isn't part of what the borrower is charged
    const listed = q.fees.filter((f) => f.leSection && ["A", "B", "C"].includes(f.leSection) && f.recurring === "once" && (f.paidBy ?? "borrower") === "borrower").reduce((t, f) => t + (f.amountCents ?? 0), 0);
    if (listed > q.detail.totalLoanCostsCents)
      issue(["detail", "totalLoanCostsCents"], `total loan costs (Sections A + B + C) are at least the fees listed there: ${listed} cents, not ${q.detail.totalLoanCostsCents}`);
  }
  if (q.discounts.some((d) => d.kind === "multi_policy") && !q.bundleId) issue(["bundleId"], "multi-policy discounts reference their bundle");
  if (Date.parse(q.expiresAt) <= Date.parse(q.createdAt)) issue(["expiresAt"], "a quote expires after it is created");
});

export type QuoteInput = z.input<typeof Quote>;
