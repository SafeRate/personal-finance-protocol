/**
 * 0.110.0: searching what can be owned. search_instruments finds Treasury bills, notes, bonds, TIPS and FRNs (and the
 * other instrument kinds) by kind, maturity or CUSIP, each with its latest signed price; search_investment_products
 * finds accounts by wrapper, opening amount, kind and features. Both are filters over published facts, never advice
 * or a ranking: the order is by maturity, or by name.
 */
import { z } from "zod";
import { Cents, IsoDate, RecordId } from "../core/primitives";
import type { Instrument, InstrumentPrice } from "../core/instrument";
import type { InvestmentProduct } from "../extensions/investmentProduct";

export const INSTRUMENT_ASSET_CLASSES = ["treasury", "agency_mbs", "corporate_bond", "agency_bond", "municipal_bond", "brokered_cd", "etf", "mutual_fund", "equity", "digital_asset"] as const;
export const TREASURY_KINDS = ["bill", "note", "bond", "tips", "frn"] as const;

export const InstrumentSearch = z.strictObject({
  assetClass: z.enum(INSTRUMENT_ASSET_CLASSES).optional(),
  /** For Treasuries: bill, note, bond, tips or frn. */
  treasuryKinds: z.array(z.enum(TREASURY_KINDS)).min(1).optional(),
  maturityFrom: IsoDate.optional(),
  maturityTo: IsoDate.optional(),
  cusip: z.string().regex(/^[0-9A-Za-z]{9}$/).optional(),
  publisherId: RecordId.optional(),
  /** Without maturityFrom, instruments that matured before today are left out unless this is true. */
  includeMatured: z.boolean().default(false),
  limit: z.number().int().min(1).max(100).default(25),
});
export type InstrumentSearchT = z.infer<typeof InstrumentSearch>;

type InstrumentT = z.infer<typeof Instrument>;
type InstrumentPriceT = z.infer<typeof InstrumentPrice>;

/** What a search needs to know about an instrument, from the record or, without reading it, from its index metadata. */
export type InstrumentFacts = { assetClass?: string; treasuryKind?: string; maturity?: string; cusip?: string };

export function instrumentFacts(r: InstrumentT): InstrumentFacts {
  const d = r.detail as { assetClass: string; kind?: string; maturityDate?: string };
  return { assetClass: d.assetClass, ...(d.assetClass === "treasury" && d.kind ? { treasuryKind: d.kind } : {}), ...(d.maturityDate ? { maturity: d.maturityDate } : {}),
    ...(r.identifiers.cusip ? { cusip: r.identifiers.cusip.toUpperCase() } : {}) };
}

/** Whether an instrument's facts fit a search. A fact the search asks about and the instrument lacks doesn't fit. */
export function instrumentFits(f: InstrumentFacts, q: InstrumentSearchT, today?: string): boolean {
  if (today && !q.maturityFrom && !q.includeMatured && f.maturity && f.maturity < today) return false;
  if (q.assetClass && f.assetClass !== q.assetClass) return false;
  if (q.treasuryKinds && !(f.assetClass === "treasury" && f.treasuryKind && (q.treasuryKinds as readonly string[]).includes(f.treasuryKind))) return false;
  if ((q.maturityFrom || q.maturityTo) && !f.maturity) return false;
  if (q.maturityFrom && f.maturity! < q.maturityFrom) return false;
  if (q.maturityTo && f.maturity! > q.maturityTo) return false;
  if (q.cusip && f.cusip !== q.cusip.toUpperCase()) return false;
  return true;
}

/** One result: the instrument's facts and its latest signed price from the same publisher, when there is one. */
export function instrumentResult(r: InstrumentT, publisherId: string, price?: InstrumentPriceT) {
  const d = r.detail as { assetClass: string; kind?: string; couponRate?: number; maturityDate?: string };
  return {
    instrumentId: r.id, publisherId, assetClass: d.assetClass, ...(d.kind ? { kind: d.kind } : {}), ...(r.identifiers.cusip ? { cusip: r.identifiers.cusip } : {}),
    ...(d.couponRate !== undefined ? { couponRate: d.couponRate } : {}), ...(d.maturityDate ? { maturityDate: d.maturityDate } : {}),
    ...(price ? { price: { priceId: price.id, asOf: price.asOf, source: price.source, ...(price.buy !== undefined ? { buy: price.buy } : {}), ...(price.sell !== undefined ? { sell: price.sell } : {}),
      ...(price.endOfDay !== undefined ? { endOfDay: price.endOfDay } : {}), ...(price.computed?.yieldToMaturity !== undefined ? { yieldToMaturity: price.computed.yieldToMaturity } : {}) } } : {}),
  };
}

export const INVESTMENT_WRAPPERS = ["taxable", "traditional_ira", "roth_ira", "rollover_ira", "sep_ira", "simple_ira", "hsa", "529"] as const;

export const InvestmentProductSearch = z.strictObject({
  /** The account type wanted: taxable, an IRA, an HSA or a 529. */
  wrapper: z.enum(INVESTMENT_WRAPPERS).optional(),
  /** What the person would open with: products whose minimum opening is more are left out. */
  openingCents: Cents.optional(),
  kind: z.enum(["self_directed", "managed_portfolio", "robo"]).optional(),
  /** Only products whose advisory fee is at most this percent a year (a product stating none counts as 0). */
  maxAdvisoryFeePct: z.number().min(0).max(100).optional(),
  treasuryAuctions: z.boolean().optional(),
  fractionalShares: z.boolean().optional(),
  limit: z.number().int().min(1).max(100).default(25),
});
export type InvestmentProductSearchT = z.infer<typeof InvestmentProductSearch>;
type InvestmentProductT = z.infer<typeof InvestmentProduct>;

/** Whether an investment product fits a search, by its published facts alone. */
export function investmentProductFits(p: InvestmentProductT, q: InvestmentProductSearchT): boolean {
  if (q.wrapper && !p.wrappers.includes(q.wrapper)) return false;
  if (q.openingCents !== undefined && p.minimumOpeningCents > q.openingCents) return false;
  if (q.kind && p.kind !== q.kind) return false;
  if (q.maxAdvisoryFeePct !== undefined && (p.advisoryFeePct ?? 0) > q.maxAdvisoryFeePct) return false;
  if (q.treasuryAuctions !== undefined && p.treasuryAuctions !== q.treasuryAuctions) return false;
  if (q.fractionalShares !== undefined && p.fractionalShares !== q.fractionalShares) return false;
  return true;
}

export function investmentProductResult(p: InvestmentProductT) {
  return { productId: p.id, institutionId: p.institutionId, programName: p.programName, kind: p.kind, wrappers: p.wrappers, minimumOpeningCents: p.minimumOpeningCents,
    ...(p.advisoryFeePct !== undefined ? { advisoryFeePct: p.advisoryFeePct } : {}), sipcMember: p.sipcMember, treasuryAuctions: p.treasuryAuctions, fractionalShares: p.fractionalShares,
    ...(p.custody ? { custody: p.custody.model } : {}) };
}
