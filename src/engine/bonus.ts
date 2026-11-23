/**
 * Deposit bonus progress: are a bonus's requirements met within its window, judged from the household's
 * transactions (direct deposits, balances) through the same field dictionary as every other rule?
 */
import type { z } from "zod";
import type { DepositProduct } from "../core/depositProduct";
import { evaluateRules } from "./evaluate";
import type { Context } from "./resolve";

export function bonusProgress(product: z.infer<typeof DepositProduct>, bonusKey: string, ctx: Context, openedOn: string, asOf: string) {
  const bonus = product.bonuses.find((b) => b.key === bonusKey);
  if (!bonus) return { status: "unknown_bonus" as const };
  const deadline = new Date(Date.parse(openedOn) + bonus.withinDays * 86400000).toISOString().slice(0, 10);
  const ev = evaluateRules(bonus.requirements, { ...ctx, asOf });
  const met = bonus.requirements.every((r) => ev.messages.some((m) => m.path === `rules[key=${r.key}]` && (m.code === "eligibility.rule_cap" || m.code === "eligibility.rule_ineligible")));
  const unknown = ev.messages.some((m) => m.code === "eligibility.needs_field");
  return {
    status: met ? ("met" as const) : asOf > deadline ? ("expired" as const) : unknown ? ("needs_data" as const) : ("in_progress" as const),
    deadline, amountCents: bonus.amountCents, paidAfterDays: bonus.paidAfterDays, fieldsUsed: ev.fieldsUsed,
  };
}
