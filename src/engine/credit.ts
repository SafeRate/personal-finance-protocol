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

export type RoleCheck = { personId: string; role: string; score: number; minScore: number | null };
export type LoanScore =
  | { kind: "score"; value: number; model?: string; from: string; roleChecks: RoleCheck[]; unstatedRounding?: true }   // an average the product doesn't say how to round
  | { kind: "band"; low: number; high: number; model?: string; from: string }   // a self-reported band: never turned into one number
  | { kind: "missing"; content: string }
  | { kind: "model_not_accepted"; model: string; content: string };

/** A household person's role in the product's terms: the household's borrower is the product's primary. */
const roleOf = (p: Person) => p.roles.includes("borrower") ? "primary" : p.roles.find((r) => ["coborrower", "cosigner", "guarantor"].includes(r));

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
  if (policy.borrowerScore === "lowest") return scores[0];
  if (policy.borrowerScore === "highest") return scores[scores.length - 1];
  return scores[Math.floor((scores.length - 1) / 2)];   // middle: of three the middle one; of two, the lower
}

/**
 * The loan's score. A scenario's stated score is used as given (checked against the accepted models when it names
 * one). Otherwise each borrower's scores come from the household, on the first accepted model every borrower has.
 */
export function loanCreditScore(policy: Policy, ctx: Context): LoanScore {
  const stated = resolvePath(ctx, "scenario.creditScore") as { score?: number; model?: string; range?: [number, number]; unknown?: boolean } | undefined;
  if (stated?.range) {
    if (stated.model && !policy.models.includes(stated.model as never))
      return { kind: "model_not_accepted", model: stated.model, content: `A ${stated.model} score isn't accepted; the product takes ${policy.models.join(", ")}.` };
    return { kind: "band", low: stated.range[0], high: stated.range[1], ...(stated.model ? { model: stated.model } : {}), from: "scenario.creditScore.range (self-reported band)" };
  }
  if (stated?.unknown) return { kind: "missing", content: "The shopper isn't sure of their score: need creditScore." };
  if (stated?.score != null) {
    if (stated.model && !policy.models.includes(stated.model as never))
      return { kind: "model_not_accepted", model: stated.model, content: `A ${stated.model} score isn't accepted; the product takes ${policy.models.join(", ")}.` };
    return { kind: "score", value: stated.score, model: stated.model, from: "scenario.creditScore.score", roleChecks: [] };
  }
  const household = ctx.household as { people?: Person[] } | undefined;   // the whole list: resolvePath would pick its first entry
  // A borrower whose role has its own floor (e.g. a non-QM coborrower at 400) is checked against that floor and
  // left out of the loan's score; the others make up the loan's score. Cosigners and guarantors count only when given a floor.
  const floorFor = (p: Person) => policy.roleMinimums?.find((m) => m.role === roleOf(p));
  const people = (household?.people ?? []).filter((p) => roleOf(p) === "primary" || roleOf(p) === "coborrower" || floorFor(p));
  if (!people.length || people.every((p) => !p.creditScores?.length)) return { kind: "missing", content: "Need creditScore." };
  const floored = people.filter((p) => floorFor(p));
  const scoring = people.length === floored.length ? people : people.filter((p) => !floorFor(p));
  for (const model of policy.models) {
    if (people.some((p) => borrowerScore(p, model, policy) === undefined)) continue;
    const ss = scoring.map((p) => borrowerScore(p, model, policy)!);
    const roleChecks = floored.map((p) => ({ personId: p.id, role: roleOf(p)!, score: borrowerScore(p, model, policy)!, minScore: floorFor(p)!.minScore }));
    let value: number | undefined;
    const method = policy.loanScore.eligibility;
    if (ss.length === 1) value = ss[0];
    else if (method === "lowest") value = Math.min(...ss);
    else if (method === "highest") value = Math.max(...ss);
    else if (method === "average") value = ss.reduce((a, b) => a + b, 0) / ss.length;
    else if (method === "primary_wage_earner" || method === "highest_income") {
      // the score of the borrower with the most monthly income on file; every scoring borrower needs income to compare,
      // and a tie takes the lower of the tied scores
      const incomes = ((ctx.household as { income?: { personId: string; monthlyCents?: { value?: number } }[] } | undefined)?.income ?? []);
      const earned = scoring.map((p) => { const own = incomes.filter((x) => x.personId === p.id); return own.length ? own.reduce((s, x) => s + (x.monthlyCents?.value ?? 0), 0) : undefined; });
      if (earned.every((x) => x !== undefined)) {
        const top = Math.max(...(earned as number[]));
        value = Math.min(...ss.filter((_, i) => earned[i] === top));
      }
    }
    if (value === undefined)
      return { kind: "missing", content: `Need creditScore: the ${method} method needs each borrower's income to choose a score.` };
    const rounding = policy.loanScore.averageRounding, fractional = method === "average" && ss.length > 1 && !Number.isInteger(value);
    if (fractional && rounding && rounding !== "none") value = rounding === "up" ? Math.ceil(value) : rounding === "down" ? Math.floor(value) : Math.round(value);
    return { kind: "score", value, model, roleChecks, ...(fractional && !rounding ? { unstatedRounding: true as const } : {}), from: `household.people[roles~borrower].creditScores (${model}${policy.merge ? `, ${policy.merge}-merge` : ""}, ${policy.borrowerScore} per borrower, ${policy.loanScore.eligibility} across borrowers)` };
  }
  return { kind: "missing", content: `Need creditScore from an accepted model (${policy.models.join(", ")})${policy.bureaus ? ` and bureau (${policy.bureaus.join(", ")})` : ""} for every borrower.` };
}

/** The minimum that applies to a model: its own, or the product's general minimum. */
export function minimumFor(policy: Policy, model: string | undefined): number | null {
  return policy.modelMinimums?.find((m) => m.model === model)?.minScore ?? policy.minScore;
}

/**
 * The minimums a score could face when its model isn't known: the lowest and highest over the accepted models (null
 * lowest when some accepted model has no minimum at all, so no score is below every floor). A score below the lowest
 * fails under every model; at or above the highest it passes under every model; in between, the model decides.
 */
export function minimumRange(policy: Policy, model: string | undefined): { lowest: number | null; highest: number | null } {
  if (model) { const m = minimumFor(policy, model); return { lowest: m, highest: m }; }
  const mins = policy.models.map((m) => minimumFor(policy, m));
  const set = mins.filter((m): m is number => m != null);
  return { lowest: set.length === mins.length && set.length ? Math.min(...set) : null, highest: set.length ? Math.max(...set) : null };
}
