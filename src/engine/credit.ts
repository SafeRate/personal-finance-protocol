/**
 * The loan's credit score under a product's credit policy: which models and bureaus count, how one borrower's
 * scores from several bureaus become one, and how several borrowers' scores become the loan's.
 */
import type { z } from "zod";
import type { CreditPolicy } from "../core/financingProduct";
import { resolvePath, type Context } from "./resolve";

type Policy = z.infer<typeof CreditPolicy>;
type ScoreFact = { value: { score: number; model: string; bureau?: string }; asOf: string };
type Person = { id: string; roles: string[]; creditScores?: ScoreFact[] };

export type LoanScore =
  | { kind: "score"; value: number; model?: string; from: string }
  | { kind: "missing"; content: string }
  | { kind: "model_not_accepted"; model: string; content: string };

const BORROWER_ROLES = ["borrower", "coborrower"];

/** One borrower's score from their latest score at each accepted bureau, for one model. */
function borrowerScore(p: Person, model: string, policy: Policy): number | undefined {
  const latest = new Map<string, ScoreFact>();
  for (const f of p.creditScores ?? []) {
    if (f.value.model !== model) continue;
    if (policy.bureaus && !(f.value.bureau && policy.bureaus.includes(f.value.bureau as never))) continue;
    const b = f.value.bureau ?? "_";
    if (!latest.has(b) || f.asOf > latest.get(b)!.asOf) latest.set(b, f);
  }
  const scores = [...latest.values()].map((f) => f.value.score).sort((a, b) => a - b);
  if (!scores.length) return undefined;
  // A single-bureau product with scores from more than one accepted bureau uses the lowest: the policy doesn't say which.
  if (policy.merge === "single" || policy.perBorrower === "lower_of_two" || scores.length === 2) return scores[0];
  return scores[Math.floor((scores.length - 1) / 2)];   // the middle score; of an even count, the lower middle
}

/**
 * The loan's score. A scenario's stated score is used as given (checked against the accepted models when it names
 * one). Otherwise each borrower's scores come from the household, on the first accepted model every borrower has.
 */
export function loanCreditScore(policy: Policy, ctx: Context): LoanScore {
  const stated = resolvePath(ctx, "scenario.creditScore") as { score?: number; model?: string } | undefined;
  if (stated?.score != null) {
    if (stated.model && !policy.models.includes(stated.model as never))
      return { kind: "model_not_accepted", model: stated.model, content: `A ${stated.model} score isn't accepted; the product takes ${policy.models.join(", ")}.` };
    return { kind: "score", value: stated.score, model: stated.model, from: "scenario.creditScore.score" };
  }
  const household = ctx.household as { people?: Person[] } | undefined;   // the whole list: resolvePath would pick its first entry
  const people = (household?.people ?? []).filter((p) => p.roles.some((r) => BORROWER_ROLES.includes(r)));
  if (!people.length || people.every((p) => !p.creditScores?.length)) return { kind: "missing", content: "Need creditScore." };
  for (const model of policy.models) {
    const scores = people.map((p) => borrowerScore(p, model, policy));
    if (scores.some((s) => s === undefined)) continue;
    const ss = scores as number[];
    let value: number | undefined;
    if (ss.length === 1) value = ss[0];
    else if (policy.eligibilityMethod === "lowest") value = Math.min(...ss);
    else if (policy.eligibilityMethod === "highest_of_borrower_or_cosigner") value = Math.max(...ss);
    else if (policy.eligibilityMethod === "average_median") value = ss.reduce((a, b) => a + b, 0) / ss.length;
    if (value === undefined)
      return { kind: "missing", content: `Need creditScore: the ${policy.eligibilityMethod} method needs each borrower's income to choose a score.` };
    return { kind: "score", value, model, from: `household.people[roles~borrower].creditScores (${model}${policy.merge ? `, ${policy.merge}-merge` : ""}, ${policy.eligibilityMethod})` };
  }
  return { kind: "missing", content: `Need creditScore from an accepted model (${policy.models.join(", ")})${policy.bureaus ? ` and bureau (${policy.bureaus.join(", ")})` : ""} for every borrower.` };
}

/** The minimum that applies to a model: its own, or the product's general minimum. */
export function minimumFor(policy: Policy, model: string | undefined): number | null {
  return policy.modelMinimums?.find((m) => m.model === model)?.minScore ?? policy.minScore;
}
