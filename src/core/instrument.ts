/** Instrument: something a person can own. Reference data, not a recommendation. Stable (core). */
import { writtenFor, SINCE_0_50, SINCE_0_59, IsoDateTime, referenceShapeIssues, ordered, digestsNameAlgorithm } from "./primitives";
import { z } from "zod";
import {
  Cents, IsoDate, RecordMeta,
  TaxTreatment, Country, Currency, RecordId, SchemaVersion } from "./primitives";


// ---------------------------------------------------------------- instruments

/**
 * One auction of a Treasury security (0.77.0), under the names TreasuryDirect's Marketable Securities API gives them
 * (/TA_WS/securities/, read 2026-12-17), with amounts in cents as everywhere in the protocol. Rates and yields are
 * percents. A security's first auction has reopening false; each later one of the same CUSIP is a reopening.
 */
export const TreasuryAuction = z.object({
  announcementDate: IsoDate.optional(),                 // optional from 0.80.0: TreasuryDirect has recorded it only since October 2026
  competitiveAuctionCloseDate: IsoDate,                 // the auction date (formerly auctionDate)
  issueDate: IsoDate,
  reopening: z.boolean(),
  offeringAmountCents: Cents.positive().optional(),
  highYield: z.number().optional(),                     // notes, bonds and TIPS
  highRate: z.number().optional(),                      // bills: the discount rate
  investmentRate: z.number().optional(),                // bills: the bond-equivalent rate
  highDiscountMargin: z.number().optional(),            // FRNs
  /** The price per 100 of face at the high yield or rate. TreasuryDirect's pricePerAmount is the 100, not a price. */
  highPrice: z.number().positive().optional(),
  grandTotalParRecognizedCents: Cents.optional(),       // tendered (formerly totalTendered)
  grandTotalParAwardedCents: Cents.optional(),          // accepted (formerly totalAccepted)
  bidToCoverRatio: z.number().nonnegative().optional(),
  indexRatioOnIssueDate: z.number().positive().optional(),   // TIPS
  referenceCpiOnIssueDate: z.number().positive().optional(), // TIPS
});

const TreasuryDetail = z.object({
  assetClass: z.literal("treasury"),
  kind: z.enum(["bill", "note", "bond", "tips", "frn"]),
  couponRate: z.number().optional(), datedDate: IsoDate, maturityDate: IsoDate,
  minDenominationCents: Cents.positive().default(10000), denominationIncrementCents: Cents.positive().default(10000),   // $100
  firstInterestDate: IsoDate.optional(), paymentFrequency: z.enum(["none", "quarterly", "semiannual"]),
  /** actual_360 (0.80.0) is for FRNs: interest accrues daily at the index rate plus the spread, divided by 360 (31 CFR 356
   * App. B, I.C.3, GovInfo 2025 edition, unchanged by FR Doc. 2026-21069; read 2026-12-18). */
  dayCount: z.enum(["actual_360_discount", "actual_actual", "actual_360"]),
  tips: z.object({ indexId: z.literal("cpi_u_nsa"), refCpiDatedDate: z.number() }).optional(),
  frn: z.object({ indexId: z.literal("ust_13w_high_rate"), spread: z.number() }).optional(),
  auctions: z.array(TreasuryAuction).optional(),        // 0.77.0, oldest first
});
const MbsDetail = z.object({
  assetClass: z.literal("agency_mbs"),
  agency: z.enum(["fnma", "fhlmc", "gnma", "umbs"]), poolOrTba: z.enum(["pool", "tba"]), poolNumber: z.string().optional(),
  couponRate: z.number(), wac: z.number().optional(), wamMonths: z.number().optional(), walaMonths: z.number().optional(),
  factor: z.number().optional(),
  collateral: z.object({ avgFico: z.number(), avgLtv: z.number(), topStates: z.array(z.string()) }).partial().optional(),
});
/** Corporate, agency, and municipal bonds. Prices are a percent of par; trades settle with accrued interest. */
const BondDetail = z.object({
  assetClass: z.enum(["corporate_bond", "agency_bond", "municipal_bond"]),
  couponRate: z.number(), couponType: z.enum(["fixed", "floating", "zero"]).default("fixed"),
  maturityDate: IsoDate, paymentFrequency: z.enum(["none", "monthly", "quarterly", "semiannual", "annual"]),
  dayCount: z.enum(["30_360", "actual_actual", "actual_360"]),
  seniority: z.enum(["senior_secured", "senior_unsecured", "subordinated", "general_obligation", "revenue"]).optional(),
  callSchedule: z.array(z.object({ date: IsoDate, price: z.number() })).optional(),
  minDenominationCents: Cents.positive(), denominationIncrementCents: Cents.positive(),
  reportingVenue: z.enum(["trace", "emma"]).optional(),   // FINRA TRACE; MSRB EMMA for munis
});
const BrokeredCdDetail = z.object({
  assetClass: z.literal("brokered_cd"),
  issuingBankId: z.string(), couponRate: z.number(), maturityDate: IsoDate, callable: z.boolean(), fdicInsured: z.literal(true),
  market: z.enum(["new_issue", "secondary"]), minDenominationCents: Cents.positive().default(100000), denominationIncrementCents: Cents.positive().default(100000),
});
const FundDetail = z.object({
  assetClass: z.enum(["etf", "mutual_fund"]),
  shareClass: z.string().optional(), expenseRatio: z.number(),
  loads: z.object({ frontPct: z.number().optional(), deferredPct: z.number().optional() }).optional(),
  twelveB1Fee: z.number().optional(), minimumInvestmentCents: Cents.optional(), indexTracked: z.string().optional(),
  holdingsSource: z.enum(["n_port", "issuer"]).optional(),
  moneyMarket: z.object({
    category: z.enum(["government", "treasury", "prime", "tax_exempt"]),
    nav: z.enum(["stable", "floating"]), liquidityFees: z.boolean(), usGovernmentPct: z.number().optional(),
  }).optional(),
});
const EquityDetail = z.object({ assetClass: z.literal("equity"), exchangeMic: z.string(), sic: z.string().optional(), edgarCik: z.string().optional() });
const DigitalAssetDetail = z.object({
  assetClass: z.literal("digital_asset"),
  kind: z.enum(["native_coin", "stablecoin", "token"]), network: z.string(), contractAddress: z.string().optional(), issuerId: z.string().optional(),
});

export const Instrument = z.object({
  id: RecordId, schemaVersion: SchemaVersion, meta: RecordMeta,
  currency: Currency.default("USD"),          // denomination
  issuerCountry: Country.optional(),
  identifiers: z.object({ figi: z.string().optional(), cusip: z.string().length(9).optional(), isin: z.string().length(12).optional(),
                          ticker: z.string().optional(), mic: z.string().optional() }),
  issuerId: z.string(),
  cfi: z.string().length(6).optional(),
  taxTreatment: TaxTreatment,
  /** Facts about the instrument plus a publisher's listing flag. The schema takes no position: which instruments a publisher lists is its own policy, kept outside the schema (README, "Representing is not endorsing"). */
  listing: z.object({
    listed: z.boolean(), leveraged: z.boolean().default(false), inverse: z.boolean().default(false),
    underlyingExposure: z.enum(["digital_asset"]).optional(),
  }),
  detail: z.union([TreasuryDetail, MbsDetail, BondDetail, BrokeredCdDetail, FundDetail, EquityDetail, DigitalAssetDetail]),
}).superRefine((i, ctx) => {
  digestsNameAlgorithm(i, ["meta.sources[].hash"], ctx);   // 0.61.0: a digest names its algorithm
  // 0.50.0: reference fields hold record ids (records written for an earlier version keep its rules)
  if (writtenFor(i.schemaVersion, SINCE_0_50)) referenceShapeIssues(i, ["issuerId", "detail.issuingBankId"], (path, message) => ctx.addIssue({ code: "custom", path, message }));
  if (writtenFor(i.schemaVersion, SINCE_0_50)) {   // 0.50.0: an instrument matures after it's dated
    const d = (i as { detail?: { datedDate?: string; maturityDate?: string } }).detail;
    // 0.59.0: strictly after (an earlier record keeps the 0.50.0 rule, which let the two be equal)
    if (d && !ordered(d.datedDate, d.maturityDate, writtenFor(i.schemaVersion, SINCE_0_59))) ctx.addIssue({ code: "custom", path: ["detail", "maturityDate"], message: "an instrument matures after its dated date" });
  }
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (!i.identifiers.figi && !i.identifiers.cusip && !i.identifiers.isin && i.detail.assetClass !== "digital_asset")
    issue(["identifiers"], "securities need a FIGI, CUSIP, or ISIN");
  const d = i.detail;
  if (d.assetClass === "treasury") {
    if ((d.kind === "tips") !== (d.tips != null)) issue(["detail", "tips"], "TIPS, and only TIPS, carry CPI terms");
    if ((d.kind === "frn") !== (d.frn != null)) issue(["detail", "frn"], "FRNs, and only FRNs, carry index terms");
    if (d.kind === "bill" && d.dayCount !== "actual_360_discount") issue(["detail", "dayCount"], "bills use actual/360 discount");
    if (d.dayCount === "actual_360" && d.kind !== "frn") issue(["detail", "dayCount"], "only an FRN accrues actual/360");
    if (i.taxTreatment.state !== "exempt") issue(["taxTreatment", "state"], "Treasury interest is exempt from state income tax");
    // 0.77.0's auction rules apply whatever schemaVersion a record states: no earlier version had the field
    d.auctions?.forEach((a, n) => {
      const at = (f: string) => ["detail", "auctions", String(n), f];
      if (!((a.announcementDate == null || a.announcementDate <= a.competitiveAuctionCloseDate) && a.competitiveAuctionCloseDate <= a.issueDate))
        issue(at("issueDate"), "an auction is announced, then held, then issued");
      if (a.reopening !== (n > 0)) issue(at("reopening"), "a security's first auction isn't a reopening, and every later one is");
      if (n > 0 && a.issueDate < d.auctions![n - 1].issueDate) issue(at("issueDate"), "auctions are listed oldest first");
      if (a.grandTotalParAwardedCents != null && a.grandTotalParRecognizedCents != null && a.grandTotalParAwardedCents > a.grandTotalParRecognizedCents)
        issue(at("grandTotalParAwardedCents"), "more can't be awarded than was tendered");
      if (d.kind === "bill" && a.highYield != null) issue(at("highYield"), "a bill auction gives a high rate and an investment rate, not a high yield");
      if (d.kind !== "bill" && (a.highRate != null || a.investmentRate != null)) issue(at("highRate"), "only a bill auction gives a high rate and an investment rate");
      if (d.kind !== "frn" && a.highDiscountMargin != null) issue(at("highDiscountMargin"), "only an FRN auction gives a discount margin");
      if (d.kind !== "tips" && (a.indexRatioOnIssueDate != null || a.referenceCpiOnIssueDate != null)) issue(at("indexRatioOnIssueDate"), "only a TIPS auction gives an index ratio and reference CPI");
    });
  }
});
export type Instrument = z.infer<typeof Instrument>;

/**
 * A security's end-of-day prices on one day (0.77.0), as a source published them: for a Treasury, TreasuryDirect's
 * daily "Prices for Treasury Marketable Securities" (FedInvest), whose buy is the offer and sell the bid, named from
 * the customer's side (the agency investing buys at the offer and sells at the bid; 0.90.0 corrects an earlier note that
 * said the dealer's), and endOfDay a third price. Prices are clean (no accrued interest), per 100 of face. A side the
 * source didn't quote is left out, never 0 and never inferred from the other side. Figures the publisher computed from
 * them (a yield, accrued interest) sit in `computed`, with the method and the settlement date they assume.
 */
export const InstrumentPrice = z.object({
  id: RecordId, schemaVersion: SchemaVersion,
  instrumentId: RecordId,
  cusip: z.string().length(9).optional(),
  asOf: IsoDate,                                        // the day the prices are for
  source: z.enum(["fedinvest"]),
  /** When the publisher got the prices from the source (optional from 0.78.0, for a publisher that can't attest it). */
  retrievedAt: IsoDateTime.optional(),
  buy: z.number().positive().optional(),                // the offer
  sell: z.number().positive().optional(),               // the bid
  endOfDay: z.number().positive().optional(),
  /** For TIPS: the index ratio for the settlement date. The prices are real; what a buyer pays is the price times this ratio. */
  indexRatio: z.number().positive().optional(),
  computed: z.object({
    settlementDate: IsoDate,
    method: z.string().min(1),                          // e.g. "street-convention YTM (coupons), 31 CFR 356 App. B (bills)"
    fromPrice: z.enum(["buy", "sell", "endOfDay"]),     // which published price the figures start from
    /**
     * The basis the figures are on (0.78.0). For TIPS, real: the yield is the real yield, and duration, convexity and
     * accrued interest are per 100 of unindexed face, so a holder's money figures multiply by the index ratio.
     */
    basis: z.enum(["real", "nominal"]).optional(),
    yieldToMaturity: z.number().optional(),             // percent; left out where the method doesn't apply, such as an FRN
    accruedInterest: z.number().nonnegative().optional(),   // per 100 of face; for TIPS real, before the index ratio
    dirtyPrice: z.number().positive().optional(),       // per 100 of face: the clean price plus accrued interest; for TIPS real, before the index ratio
    modifiedDuration: z.number().optional(),
    convexity: z.number().optional(),
  }).optional(),
}).superRefine((p, ctx) => {
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (p.buy == null && p.sell == null && p.endOfDay == null) issue(["endOfDay"], "a price record gives at least one price; a day with none isn't published yet");
  if (p.retrievedAt && p.retrievedAt.slice(0, 10) < p.asOf) issue(["retrievedAt"], "prices are retrieved on or after the day they're for");
  // 0.78.0: figures computed for an indexed security say they're real, whatever schemaVersion is stated (the field is new)
  if (p.indexRatio != null && p.computed && p.computed.basis !== "real") issue(["computed", "basis"], "computed figures for an inflation-indexed security are real, and say so");
  if (p.computed) {
    if (p.computed.basis === "real" && p.indexRatio == null && (p.computed.modifiedDuration != null || p.computed.convexity != null)) issue(["indexRatio"], "real risk figures come with the index ratio that turns them into money");
    if (p.computed.settlementDate < p.asOf) issue(["computed", "settlementDate"], "settlement is on or after the price date");
    if (p[p.computed.fromPrice] == null) issue(["computed", "fromPrice"], "computed figures start from a price the record gives");
    const base = p[p.computed.fromPrice];
    if (base != null && p.computed.dirtyPrice != null && p.computed.accruedInterest != null
        && Math.abs(base + p.computed.accruedInterest - p.computed.dirtyPrice) > 1e-6)
      issue(["computed", "dirtyPrice"], "the dirty price is the clean price plus accrued interest");
  }
});
export type InstrumentPrice = z.infer<typeof InstrumentPrice>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type TreasuryAuction = z.infer<typeof TreasuryAuction>;
export type InstrumentInput = z.input<typeof Instrument>;
export type InstrumentPriceInput = z.input<typeof InstrumentPrice>;

/**
 * 0.114.0: a named benchmark that resolves to one instrument at a time, such as "the 10-year Treasury", which is a
 * different CUSIP after each new auction. Its id is the alias people watch (e.g. "us-treasury:on-the-run:10y"); the
 * publisher that prices the instruments publishes it, says in `rule` how it resolves, and lists every instrument it
 * has resolved to, oldest first, each from the day it took over until the day the next did (the roll). Reference
 * data: it names what a benchmark is, never a level to watch for or what to do.
 */
export const InstrumentBenchmark = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  /** What people call it, e.g. "10-year Treasury note (on the run)". */
  name: z.string().min(1).max(120),
  /** How it resolves, in the publisher's words, e.g. "the most recently auctioned 10-year note, from its issue date". */
  rule: z.string().min(1).max(500),
  /** Every instrument it has resolved to, oldest first: each from the day it took over; `until` is the day the next took over. */
  members: z.array(z.object({ instrumentId: RecordId, from: IsoDate, until: IsoDate.optional() })).min(1),
}).superRefine((b, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  b.members.forEach((m, i) => {
    const last = i === b.members.length - 1;
    if (m.until != null && m.until <= m.from) issue(["members", i, "until"], "a member hands over after the day it took over");
    if (!last && m.until == null) issue(["members", i, "until"], "every member but the latest says when the next took over");
    if (!last && m.until != null && b.members[i + 1].from !== m.until) issue(["members", i + 1, "from"], "each member takes over the day the one before it hands over");
  });
});
export type InstrumentBenchmark = z.infer<typeof InstrumentBenchmark>;
export type InstrumentBenchmarkInput = z.input<typeof InstrumentBenchmark>;

/** 0.114.0: the instrument a benchmark resolved to on a day, or undefined when none did. */
export const benchmarkMemberOn = (b: Pick<InstrumentBenchmark, "members">, day: string): string | undefined =>
  b.members.find((m) => m.from <= day && (m.until == null || day < m.until))?.instrumentId;

/**
 * 0.114.0: an instrument's official end-of-day figure from a price record: `price` is the end-of-day price, `yield`
 * the yield to maturity the publisher computed from that end-of-day price. Undefined when the record doesn't give it:
 * a yield computed from the bid or offer isn't the official end-of-day figure.
 */
export function endOfDayFigure(p: Pick<InstrumentPrice, "endOfDay" | "computed">, measure: "yield" | "price"): number | undefined {
  if (measure === "price") return p.endOfDay;
  return p.computed?.fromPrice === "endOfDay" ? p.computed.yieldToMaturity : undefined;
}
