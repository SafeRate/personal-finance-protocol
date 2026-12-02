/**
 * The loan's credit score from several borrowers: each borrower's score from their bureaus, then the loan's by the
 * product's method, including the methods that choose by income. And an ARM's rate at a reset.
 */
import { loanCreditScore } from "../src/engine/credit";
import { rateAtReset } from "../src/core/referenceIndex";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

const scores = (...s: number[]) => s.map((score, i) => ({ value: { score, model: "fico_8", bureau: ["equifax", "experian", "transunion"][i] }, asOf: "2026-11-01" }));
const pat = { id: "example:pat", roles: ["borrower"], creditScores: scores(700, 720, 740) };
const sam = { id: "example:sam", roles: ["coborrower"], creditScores: scores(640, 660, 680) };
const policy = (eligibility: string) => ({ models: ["fico_8"], borrowerScore: "middle", loanScore: { eligibility, pricing: "lowest" }, minScore: 620 }) as never;
const income = (patCents: number, samCents?: number) => [{ personId: "example:pat", monthlyCents: { value: patCents } }, ...(samCents !== undefined ? [{ personId: "example:sam", monthlyCents: { value: samCents } }] : [])];
const loan = (method: string, inc?: unknown[]) => loanCreditScore(policy(method), { household: { people: [pat, sam], ...(inc ? { income: inc } : {}) } } as never);
const value = (r: ReturnType<typeof loanCreditScore>) => (r.kind === "score" ? r.value : r.kind);

report(value(loan("lowest")) === 660 && value(loan("highest")) === 720 && value(loan("average")) === 690, "methods: lowest, highest and average of the borrowers' middle scores");
report(value(loan("highest_income", income(500000, 900000))) === 660, "highest income: the score of the borrower who earns the most (Sam)");
report(value(loan("primary_wage_earner", income(900000, 500000))) === 720, "primary wage earner: the score of the borrower who earns the most (Pat)");
report(value(loan("highest_income", income(700000, 700000))) === 660, "highest income: a tie takes the lower of the tied scores");
report(value(loan("highest_income", income(900000))) === "missing", "highest income: a borrower with no income on file means it can't choose");
report(value(loan("highest_income")) === "missing", "highest income: no incomes at all, it needs them");

// ---- ARM resets
{
  const arm = (over: object = {}) => ({ indexId: "sofr_30d", margin: { min: 2.75, max: 2.75 }, rounding: { increment: 0.125, method: "up" }, ...over }) as never;
  // 5.03 + 3 is 8.030000000000001 in floating point: rounded up to the hundredth it must stay 8.03, not become 8.04
  report(rateAtReset(arm({ rounding: { increment: 0.01, method: "up" } }), 5.03, 3, null, 6, true) === 8.03, "reset: an exact multiple of the increment isn't rounded up a whole step by floating-point error");
  report(rateAtReset(arm(), 4.38, 2.75, null, 6, true) === 7.25, "reset: index + margin rounds up to the next eighth");
  // a periodic cap of 1 from 6.0, and an index that lands at 7.06: rounding first gives 7.125, capped to 7.0; capping first gives 7.0, rounded up to 7.0
  const capped = { limits: { periodic: { up: 1, down: 1 } } };
  report(rateAtReset(arm(capped), 4.31, 2.75, 6, 6, false) === 7, "reset: by default, rounding then the per-adjustment cap");
  const note = arm({ ...capped, rounding: { increment: 0.125, method: "up" }, applyOrder: ["margin", "per_adjustment_limit", "rounding"] });
  report(rateAtReset(note, 4.2, 2.75, 6, 6, false) === 7, "reset: a note's applyOrder is followed: capped at 7, then rounded");
  report(rateAtReset(arm({ limits: { periodic: { up: 0.9, down: 0.9 } }, applyOrder: ["per_adjustment_limit", "rounding"] }), 5, 2.75, 6, 6, false) === 7,
    "reset: capping first at 6.9, then rounding up to 7, as the note says, rather than rounding to 7.75 and capping at 6.9");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
