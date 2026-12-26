/**
 * Actions: every state-changing request a shopper or an agent makes. Read-only tools are not actions.
 * The publisher records and routes; the provider (broker, lender, carrier, bank) executes.
 */
import { z } from "zod";
import { Cents, Condition, ConditionGroup, Fee, IsoDate, IsoDateTime, SchemaVersion, RecordId } from "../core/primitives";
import type { Instrument } from "../core/instrument";
import { Attribution } from "../core/attribution";

export const Order = z.object({
  kind: z.literal("order"),
  instrumentId: z.string(),
  accountId: z.string(),                     // the brokerage Account
  side: z.enum(["buy", "sell"]),
  venue: z.enum(["secondary", "auction_noncompetitive", "auction_competitive", "new_issue", "fund_company"]),
  /** par_cents and notional_cents are integer cents; shares and units may be fractional. */
  quantity: z.object({ kind: z.enum(["par_cents", "shares", "units", "notional_cents"]), value: z.number().positive() }),
  type: z.enum(["market", "limit", "stop", "stop_limit", "nav"]),
  limit: z.object({ price: z.number().positive().optional(), priceBasis: z.enum(["per_unit", "pct_of_par"]).optional(),
                    yield: z.number().optional() }).optional(),
  stopPrice: z.number().positive().optional(),
  timeInForce: z.enum(["day", "gtc", "ioc", "fok"]),
  session: z.enum(["regular", "extended", "continuous"]).default("regular"),   // continuous: 24/7 markets
  planId: z.string().optional(),             // e.g. the Treasury ladder this order belongs to
  fills: z.array(z.object({
    quantity: z.number().positive(),
    price: z.number().positive(),            // per unit, or percent of par for fixed income; a quote, not an amount
    yield: z.number().optional(),
    accruedInterestCents: Cents.optional(), at: IsoDateTime, settlementDate: IsoDate,
  })).default([]),
  fees: z.array(Fee).default([]),
  confirmationDocumentId: z.string().optional(),
});

const ApplicationDelivery = z.object({ kind: z.literal("deliver_application"), applicationId: z.string() });
const LockRequest = z.object({ kind: z.literal("request_lock"), quoteId: z.string(), lockDays: z.number().int().positive() });
const BindRequest = z.object({ kind: z.literal("request_bind"), quoteId: z.string(), effectiveDate: IsoDate });
const AccountOpening = z.object({ kind: z.literal("open_account"), productId: z.string(), initialDepositCents: Cents.optional(), fundingAccountId: z.string().optional() });
const Transfer = z.object({ kind: z.literal("transfer"), fromAccountId: z.string(), toAccountId: z.string(), amountCents: Cents.positive() });
const Cancel = z.object({ kind: z.literal("cancel"), targetActionId: z.string() });
export const StandingInstruction = z.object({
  kind: z.literal("standing_instruction"),
  instruction: z.enum(["auto_roll", "ladder_rebalance", "recurring_buy"]),
  instrumentId: z.string().optional(), accountId: z.string(),
  amountCents: Cents.positive().optional(), frequency: z.enum(["each_maturity", "monthly", "quarterly"]).optional(),
  rule: z.union([Condition, ConditionGroup]).optional(),
  until: IsoDate.optional(),
});

export const ActionPayload = z.discriminatedUnion("kind", [
  Order, ApplicationDelivery, LockRequest, BindRequest, AccountOpening, Transfer, Cancel, StandingInstruction,
]);

export const ActionStatus = z.enum([
  "draft", "awaiting_confirmation", "submitted", "accepted", "partially_complete", "complete", "rejected", "cancelled", "expired",
]);

export const Action = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  idempotencyKey: z.string().min(8),         // retries with the same key never execute twice
  actor: z.object({ type: z.enum(["shopper", "personal_agent", "publisher_agent"]), agentId: z.string().optional() }),
  onBehalfOf: z.string(),                    // household id
  providerId: z.string(),                    // who executes
  authorization: z.object({
    scope: z.string(),
    grantedAt: IsoDateTime,
    confirmedBy: z.enum(["shopper_tap", "mfa", "standing_consent"]),
    expiresAt: IsoDateTime.optional(),
  }),
  status: ActionStatus,
  payload: ActionPayload,
  providerRef: z.string().optional(),
  attribution: Attribution.optional(),
  events: z.array(z.object({ status: ActionStatus, at: IsoDateTime, detail: z.string().optional() })).min(1),
}).superRefine((a, ctx) => {
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (a.events.length && a.events[a.events.length - 1].status !== a.status) issue(["status"], "status equals the latest event");   // an empty list is already refused by its .min(1)
  if (a.actor.type !== "shopper" && !a.actor.agentId) issue(["actor", "agentId"], "agents identify themselves");
  const standing = a.payload.kind === "standing_instruction";
  if (a.authorization.confirmedBy === "standing_consent" && !standing && a.payload.kind !== "order")
    issue(["authorization", "confirmedBy"], "standing consent covers standing instructions and the orders they generate");
  if (a.payload.kind === "order" && a.authorization.confirmedBy === "standing_consent" && !a.payload.planId)
    issue(["authorization", "confirmedBy"], "an order without a per-order confirmation must come from a standing instruction's plan");
  if (standing && !a.authorization.expiresAt) issue(["authorization", "expiresAt"], "standing consent expires");
  if (["submitted", "accepted", "partially_complete", "complete"].includes(a.status) && !a.providerRef)
    issue(["providerRef"], "submitted actions carry the provider's reference");
  if (a.payload.kind === "order" && a.status === "complete" && a.payload.fills.length === 0) issue(["payload", "fills"], "completed orders have fills");
});
export type Action = z.infer<typeof Action>;

/** Cross-record checks an Order needs from its Instrument (shape alone can't tell). */
export function orderIssues(o: z.infer<typeof Order>, i: z.infer<typeof Instrument>): string[] {
  const out: string[] = [];
  const ac = i.detail.assetClass;
  const fixedIncome = ["treasury", "corporate_bond", "agency_bond", "municipal_bond", "brokered_cd", "agency_mbs"].includes(ac);
  const exchangeTraded = ["equity", "etf"].includes(ac);
  if (o.venue.startsWith("auction")) {
    if (ac !== "treasury") out.push("auctions are for Treasuries");
    if (o.side !== "buy") out.push("auction orders are buys");
    if (o.venue === "auction_noncompetitive" && (o.type !== "market" || o.limit)) out.push("noncompetitive bids take the auction yield: no limit");
    if (o.venue === "auction_competitive" && o.limit?.yield == null) out.push("competitive bids state a yield");
  }
  if (["par_cents", "notional_cents"].includes(o.quantity.kind) && !Number.isInteger(o.quantity.value)) out.push("cent quantities are integers");
  if (o.quantity.kind === "par_cents" && !fixedIncome) out.push("par quantities are for fixed income");
  if (fixedIncome && o.quantity.kind !== "par_cents") out.push("fixed income trades by par amount");
  if (o.quantity.kind === "units" && ac !== "digital_asset") out.push("unit quantities are for digital assets");
  if (o.quantity.kind === "shares" && !(exchangeTraded || ac === "mutual_fund")) out.push("share quantities are for equities and funds");
  if (o.quantity.kind === "notional_cents" && !(exchangeTraded || ac === "mutual_fund" || ac === "digital_asset")) out.push("dollar amounts are for equities, funds, and digital assets");
  const d = i.detail as { minDenominationCents?: number; denominationIncrementCents?: number };
  if (o.quantity.kind === "par_cents" && d.minDenominationCents != null) {
    if (o.quantity.value < d.minDenominationCents) out.push(`below the minimum denomination of ${d.minDenominationCents} cents`);
    if (d.denominationIncrementCents && o.quantity.value % d.denominationIncrementCents !== 0)
      out.push(`par must be a multiple of ${d.denominationIncrementCents} cents`);
  }
  if (ac === "mutual_fund" && (o.type !== "nav" || o.venue !== "fund_company")) out.push("mutual funds trade at the day's NAV through the fund company");
  if (o.type === "nav" && ac !== "mutual_fund") out.push("NAV orders are for mutual funds");
  if (["stop", "stop_limit"].includes(o.type) && !(exchangeTraded || ac === "digital_asset")) out.push("stop orders are for equities, ETFs, and digital assets");
  if (["stop", "stop_limit"].includes(o.type) && o.stopPrice == null) out.push("stop orders need a stop price");
  if (["limit", "stop_limit"].includes(o.type) && o.limit?.price == null && o.limit?.yield == null) out.push("limit orders need a limit price or yield");
  if (fixedIncome && o.limit?.price != null && o.limit.priceBasis !== "pct_of_par") out.push("bond limit prices are a percent of par");
  if (o.session === "continuous" && ac !== "digital_asset") out.push("continuous sessions are for digital assets");
  if (o.session === "extended" && !exchangeTraded) out.push("extended hours are for exchange-traded securities");
  if (o.venue === "new_issue" && !["brokered_cd", "corporate_bond", "municipal_bond", "agency_bond"].includes(ac)) out.push("new-issue orders are for bonds and brokered CDs");
  return out;
}

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type Order = z.infer<typeof Order>;
export type StandingInstruction = z.infer<typeof StandingInstruction>;
export type ActionPayload = z.infer<typeof ActionPayload>;
export type ActionStatus = z.infer<typeof ActionStatus>;
export type ActionInput = z.input<typeof Action>;
