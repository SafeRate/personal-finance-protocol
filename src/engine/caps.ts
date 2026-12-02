/**
 * Enforces the caps a product's rules set, for deposit and insurance screening: each cap limits a dictionary field, and
 * a scenario past it is ineligible; a capped value that's missing is asked for, never passed. (Financing screening does
 * the same in evaluate.ts, with the LTV that fits the collateral and the adjustments rules make.)
 * maxConcessionPct never rules a loan out (concessions above it come off the price), so it isn't enforced here.
 */
import { FIELDS, type FieldDef } from "../core/fields";
import { msg, type MessageT } from "../core/messages";
import { dollars } from "../core/primitives";
import { getField, type Evaluation, type FieldUse } from "./evaluate";
import type { Context } from "./resolve";

/** The field each cap limits. */
export const CAP_FIELD: Record<string, string> = { maxLtv: "ltv", maxCltv: "cltv", maxDti: "dti", maxLoanAmountCents: "loanAmountCents",
  minCreditScore: "creditScore", minReservesMonths: "reservesMonths", maxCashOutCents: "cashOutCents" };

const isBand = (v: unknown): v is { range: [number, number] } => !!v && typeof v === "object" && Array.isArray((v as { range?: unknown }).range);
const fmt = (field: string, v: unknown) => {
  const t = (FIELDS as Record<string, FieldDef>)[field]?.type;
  if (isBand(v)) return `${v.range[0]}–${v.range[1]} (a band)`;
  return t === "cents" && typeof v === "number" ? dollars(v) : t === "pct" && typeof v === "number" ? `${v}%` : String(v);
};

/**
 * Checks the scenario against each cap in a rules evaluation. Returns the messages (cap_exceeded, or needs_field for a
 * value that's missing or a band across the cap) and the fields it looked at.
 */
export function enforceCaps(rules: Pick<Evaluation, "caps" | "exclusiveCaps">, ctx: Context, cache: Map<string, FieldUse>): { messages: MessageT[]; used: FieldUse[] } {
  const messages: MessageT[] = [], used: FieldUse[] = [];
  const need = (field: string, content = `Need ${field}.`) => messages.push(msg("eligibility.needs_field", { content, field, severity: "advisory", type: "warning" }));
  for (const [cap, limit] of Object.entries(rules.caps)) {
    const field = CAP_FIELD[cap];
    if (!field) continue;
    const u = getField(ctx, field, cache); used.push(u);
    const strict = rules.exclusiveCaps?.includes(cap);
    const fails = (v: number) => cap.startsWith("min") ? (strict ? v <= limit : v < limit) : (strict ? v >= limit : v > limit);
    if (u.value === undefined) { need(field); continue; }
    if (isBand(u.value)) {
      const [lo, hi] = u.value.range;
      if (fails(lo) && fails(hi)) messages.push(msg("eligibility.cap_exceeded", { content: `${field} ${fmt(field, u.value)} is outside a rule's cap of ${fmt(field, limit)}.`, field, path: u.from }));
      else if (fails(lo) || fails(hi)) need(field, `${field} ${fmt(field, u.value)} spans a rule's cap of ${fmt(field, limit)}: need the value.`);
      continue;
    }
    if (typeof u.value === "number" && fails(u.value))
      messages.push(msg("eligibility.cap_exceeded", { content: `${field} ${fmt(field, u.value)} ${strict ? `isn't ${cap.startsWith("min") ? "above" : "below"}` : "exceeds"} a rule's cap of ${fmt(field, limit)}.`, field, path: u.from }));
  }
  return { messages, used };
}

/** A currency mismatch between a product and the scenario (both default to USD): amounts can't be compared. */
export function currencyMismatch(productCurrency: string | undefined, ctx: Context): MessageT | undefined {
  if (!ctx.scenario) return undefined;
  const sc = (ctx.scenario as { currency?: string }).currency ?? "USD", pc = productCurrency ?? "USD";
  return sc === pc ? undefined : msg("eligibility.currency_mismatch", { content: `The product is in ${pc}; the scenario is in ${sc}.`, field: "currency", path: "scenario.currency" });
}
