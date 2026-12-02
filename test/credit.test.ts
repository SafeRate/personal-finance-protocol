/**
 * The loan's credit score from several borrowers: each borrower's score from their bureaus, then the loan's by the
 * product's method, including the methods that choose by income. And an ARM's rate at a reset.
 */
import { loanCreditScore } from "../src/engine/credit";
import { rateAtReset } from "../src/core/referenceIndex";
import { readFileSync } from "node:fs";
import { FinancingProduct } from "../src/core/financingProduct";
import { Scenario } from "../src/core/shopper";
import { screenFinancingProduct } from "../src/engine/evaluate";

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

// ---- the pricing score, beside the eligibility score: the methods can differ
{
  const both = (eligibility: string, pricing: string, inc?: unknown[]) => loanCreditScore({ models: ["fico_8"], borrowerScore: "middle", loanScore: { eligibility, pricing }, minScore: 620 } as never,
    { household: { people: [pat, sam], ...(inc ? { income: inc } : {}) } } as never);
  const r = both("lowest", "average");
  report(r.kind === "score" && r.value === 660 && "value" in r.pricing && r.pricing.value === 690, "pricing: eligibility on the lowest (660), pricing on the average (690)", JSON.stringify(r));
  const h = both("lowest", "highest_income");
  report(h.kind === "score" && h.value === 660 && "missing" in h.pricing, "pricing: a pricing method that needs incomes not on file says so, without blocking the eligibility score", JSON.stringify(h));
  const i = both("lowest", "highest_income", income(900000, 500000));
  report(i.kind === "score" && "value" in i.pricing && i.pricing.value === 720, "pricing: with incomes, the top earner's score prices the loan", JSON.stringify(i));
  const avg = loanCreditScore({ models: ["fico_8"], borrowerScore: "middle", loanScore: { eligibility: "lowest", pricing: "average", averageRounding: "up" }, minScore: 620 } as never,
    { household: { people: [pat, { ...sam, creditScores: scores(641, 661, 681) }] } } as never);
  report(avg.kind === "score" && "value" in avg.pricing && avg.pricing.value === 691, "pricing: an average is rounded as the product says (690.5 up to 691)", JSON.stringify(avg));
  const stated = loanCreditScore(policy("lowest"), { scenario: { creditScore: { score: 700 } } } as never);
  report(stated.kind === "score" && "value" in stated.pricing && stated.pricing.value === 700, "pricing: a stated score is the pricing score too");
}

// ---- noScoreAllowed: with no score, a product that takes borrowers without one says so
{
  const noScore = (noScoreAllowed: string) => loanCreditScore({ models: ["fico_8"], borrowerScore: "middle", loanScore: { eligibility: "lowest", pricing: "lowest" }, minScore: 620, noScoreAllowed } as never,
    { household: { people: [{ id: "example:pat", roles: ["borrower"] }] } } as never);
  const alt = noScore("nontraditional_credit");
  report(alt.kind === "missing" && alt.noScoreAllowed === "nontraditional_credit" && alt.content.includes("nontraditional credit"), "noScoreAllowed: no score, and the product takes nontraditional credit", JSON.stringify(alt));
  const no = noScore("no");
  report(no.kind === "missing" && no.noScoreAllowed === undefined, "noScoreAllowed: 'no' adds nothing");
}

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

// ---- FICO SBSS: a business score on its own 0 to 300 scale, with its own minimum (an illustrative 155) beside a consumer 650
{
  const fx = (f: string, n: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8")).valid.find((c: { name: string }) => c.name === n).record;
  const sba = FinancingProduct.parse(fx("financing-product.json", "sba7aSbss"));
  const base = fx("scenario.json", "sbssScore");
  const screen = (creditScore: object) => { const s = Scenario.safeParse({ ...base, creditScore }); return s.success ? screenFinancingProduct(sba, { scenario: s.data }) : undefined; };
  const below = (e: ReturnType<typeof screen>) => !!e?.messages.some((m) => m.code === "eligibility.score_below_min");
  const askedScore = (e: ReturnType<typeof screen>) => !!e?.messages.some((m) => m.code === "eligibility.needs_field" && m.field === "creditScore");
  const at162 = screen({ score: 162, pull: "soft", model: "fico_sbss" });
  report(!!at162 && !below(at162) && !askedScore(at162), "SBSS: a 162 SBSS score is recorded and meets the product's SBSS minimum of 155", JSON.stringify(at162?.messages.map((m) => m.code)));
  const at150 = screen({ score: 150, pull: "soft", model: "fico_sbss" });
  report(below(at150) && at150!.decision === "ineligible" && at150!.messages.some((m) => m.code === "eligibility.score_below_min" && /155 minimum for fico_sbss/.test(m.content)),
    "SBSS: 150 is below the SBSS minimum of 155, judged against SBSS's own floor, not the consumer 650", JSON.stringify(at150?.messages.find((m) => m.code === "eligibility.score_below_min")));
  const consumer = screen({ score: 640, pull: "soft", model: "classic_fico" });
  report(below(consumer), "SBSS: a consumer score still faces the consumer minimum of 650");
  const band = screen({ range: [150, 170], pull: "self_reported", model: "fico_sbss" });
  report(!below(band) && askedScore(band), "SBSS: a self-reported SBSS band spanning 155 asks for the score");
  const unknownModel = screen({ score: 400, pull: "self_reported" });
  report(!below(unknownModel) && askedScore(unknownModel), "SBSS: 400 with no model meets the SBSS floor but not the consumer one: the model decides, so it's asked for");
  report(screen({ score: 320, pull: "soft", model: "fico_sbss" }) === undefined && screen({ range: [250, 320], pull: "self_reported", model: "fico_sbss" }) === undefined,
    "SBSS: a score or band above 300 isn't an SBSS score");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
