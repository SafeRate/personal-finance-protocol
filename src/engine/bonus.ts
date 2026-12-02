/**
 * Deposit bonus progress: are a bonus's requirements met within its window, judged from the household's
 * transactions (direct deposits, balances) through the same field dictionary as every other rule?
 */
import type { z } from "zod";
import type { DepositProduct } from "../core/depositProduct";
import { evaluateRules } from "./evaluate";
import type { Context } from "./resolve";
import { directDepositsBetween } from "./transactions";

/**
 * A bonus's progress, judged only on what happened in its window: from the day the account opened to the deadline, or
 * to `asOf` if that's sooner. A direct-deposit requirement counts the deposits in the window (into `accountIds` when
 * given), not a monthly average of paychecks from before the account existed; one met only after the deadline is expired.
 */
export function bonusProgress(product: z.infer<typeof DepositProduct>, bonusKey: string, ctx: Context, openedOn: string, asOf: string, accountIds?: string[]) {
  const bonus = product.bonuses.find((b) => b.key === bonusKey);
  if (!bonus) return { status: "unknown_bonus" as const };
  const deadline = new Date(Date.parse(openedOn) + bonus.withinDays * 86400000).toISOString().slice(0, 10);
  const to = asOf.slice(0, 10) < deadline ? asOf.slice(0, 10) : deadline;
  const txs = ((ctx.household as { transactions?: Parameters<typeof directDepositsBetween>[0] } | undefined)?.transactions) ?? [];
  const from = openedOn.slice(0, 10);
  const window = directDepositsBetween(txs, from, to, accountIds);
  // the rules see the window's transactions (into the account, when given), not the household's whole history, so
  // every requirement drawn from transactions is judged on what happened in the window, not only direct deposits
  const windowTxs = txs.filter((t) => t.date.slice(0, 10) >= from && t.date.slice(0, 10) <= to && (!accountIds || accountIds.includes(t.accountId)));
  const inWindow: Context = { ...ctx, asOf, household: ctx.household ? { ...(ctx.household as object), transactions: windowTxs } : undefined,
    inputs: { ...ctx.inputs, ...(txs.length ? { directDepositCents: window.totalCents } : {}) } };
  // each requirement is a condition: evaluated as a rule that reports when it holds, whatever effect an older record names
  const ev = evaluateRules(bonus.requirements.map((r) => ({ ...r, effect: "cap" as const })), inWindow);
  // A requirement is a rule whose condition is what has to happen; it's met when that condition holds, whatever effect
  // the rule names (a triggered rule reports eligibility.rule_ineligible or eligibility.rule_cap, which covers adjust).
  const fired = (key: string) => ev.messages.some((m) => m.path === `rules[key=${key}]` && (m.code === "eligibility.rule_cap" || m.code === "eligibility.rule_ineligible"));
  const met = bonus.requirements.every((r) => fired(r.key));
  const unknown = ev.messages.some((m) => m.code === "eligibility.needs_field");
  return {
    status: met ? ("met" as const) : asOf.slice(0, 10) > deadline ? ("expired" as const) : unknown ? ("needs_data" as const) : ("in_progress" as const),
    deadline, window: { from: openedOn.slice(0, 10), to }, amountCents: bonus.amountCents, paidAfterDays: bonus.paidAfterDays, fieldsUsed: ev.fieldsUsed,
    // terms this function doesn't judge, returned so the caller can show them beside the status: whether the shopper is
    // a new customer, and how long the account must stay open (and so until when) for the bonus to be kept
    notChecked: {
      newCustomersOnly: bonus.newCustomersOnly,
      ...(bonus.mustRemainOpenDays != null ? { mustRemainOpenDays: bonus.mustRemainOpenDays,
        mustRemainOpenUntil: new Date(Date.parse(openedOn) + bonus.mustRemainOpenDays * 86400000).toISOString().slice(0, 10) } : {}),
    },
  };
}
