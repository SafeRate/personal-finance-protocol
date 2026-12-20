/**
 * Mortgage quote terms (amounts and financed fees, ARM terms, mortgage insurance and its end, ratios, broker
 * compensation, subordinate liens), the quote rules that encode law, a HELOC's conversion fee, and deposit tiers and
 * their APYs. Every expected figure is derived here from its formula, never typed from a result.
 */
import { readFileSync } from "node:fs";
import { Quote, hpaMonths } from "../src/core/quote";
import { DepositProduct, apyFromRate } from "../src/core/depositProduct";
import { FinancingProduct, conversionFee } from "../src/core/financingProduct";
import { Scenario } from "../src/core/shopper";
import { quoteRegulatoryIssues } from "../src/rules/usRegulatory";
import { annualInterest, apyFor, blendedApyRange, blendedPortions, depositEarningsCents, earlyWithdrawalPenaltyCents, nominalRateFor, screenDepositProduct } from "../src/engine/deposits";
import { monthlyPrincipalAndInterestCents } from "../src/engine/options";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const find = (f: string, n: string) => structuredClone(load(f).valid.find((c: { name: string }) => c.name === n).record);
const near = (a: number | undefined, b: number, tol = 1e-9) => a !== undefined && Math.abs(a - b) <= tol;
const r2 = (x: number) => Math.round(x * 100) / 100;
const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) => (r.error?.issues ?? []).map((i) => `${i.path.join(".")}: ${i.message}`);

// ---------------------------------------------------------------- deposits: Regulation DD's APY

{
  // APY = 100 [(1 + Interest/Principal)^(365/365) − 1], a year's interest per dollar being (1 + r/n)^n − 1
  report(near(apyFromRate(12, "monthly"), 100 * (1.01 ** 12 - 1)), "APY: 12% compounded monthly is 100 × (1.01^12 − 1)");
  report(near(apyFromRate(6, "semiannual"), 100 * (1.03 ** 2 - 1)) && r2(apyFromRate(6, "semiannual")) === 6.09, "APY: 6% compounded semiannually is 100 × (1.03^2 − 1) = 6.09%");
  report(near(apyFromRate(4, "quarterly"), 100 * (1.01 ** 4 - 1)), "APY: 4% compounded quarterly is 100 × (1.01^4 − 1)");
  report(near(apyFromRate(5, "annual"), 5), "APY: compounded annually, the APY is the rate");
  report(near(apyFromRate(5.25, "daily"), 100 * ((1 + 0.0525 / 365) ** 365 - 1)), "APY: daily compounding uses Regulation DD's 365-day year");
  // Appendix A, Part I.D's tier example (5.25% to $2,500, 5.50% to $15,000, 5.75% above, compounded daily): Method A's APYs are 5.39, 5.65 and 5.92
  report([5.25, 5.5, 5.75].map((r) => r2(apyFromRate(r, "daily"))).join() === "5.39,5.65,5.92", "APY: Appendix A's whole-balance tier APYs (5.39%, 5.65%, 5.92%)");
}

{
  const blended = DepositProduct.parse(find("deposit-product.json", "blendedTiers"));
  const whole = DepositProduct.parse({ ...find("deposit-product.json", "blendedTiers"), rate: { ...find("deposit-product.json", "blendedTiers").rate, tierMethod: "whole_balance" } });
  const a = [5.25, 5.5, 5.75].map((r) => (1 + r / 100 / 365) ** 365 - 1);   // a year's interest per dollar in each band
  // $15,000 blended: $2,500 at 5.25% and $12,500 at 5.50%
  const i15 = 250000 * a[0] + 1250000 * a[1];
  report(near(annualInterest(blended, 1500000), i15, 1e-6), "blended: a year's interest on $15,000 is $2,500 at the first band's rate plus $12,500 at the second's");
  report(apyFor(blended, 1500000) === r2(100 * i15 / 1500000) && apyFor(blended, 1500000) === 5.61, "blended: the APY at $15,000 is Interest / Principal, 5.61% as in Appendix A");
  const i100k = 250000 * a[0] + 1250000 * a[1] + 8500000 * a[2], i1m = 250000 * a[0] + 1250000 * a[1] + 98500000 * a[2];
  report(apyFor(blended, 10000000) === r2(100 * i100k / 10000000) && apyFor(blended, 10000000) === 5.87, "blended: at $100,000, 5.87% as in Appendix A");
  report(apyFor(blended, 100000000) === r2(100 * i1m / 100000000) && apyFor(blended, 100000000) === 5.91, "blended: at $1,000,000, 5.91% as in Appendix A");
  report(JSON.stringify(blendedApyRange(blended, 1)) === JSON.stringify({ low: 5.39, high: 5.61 }), "blended: the second tier discloses 5.39% to 5.61%, as in Appendix A", JSON.stringify(blendedApyRange(blended, 1)));
  report(JSON.stringify(blendedApyRange(blended, 2, 10000000)) === JSON.stringify({ low: 5.61, high: 5.87 }), "blended: the open top tier, at an assumed $100,000 maximum, discloses 5.61% to 5.87%");
  report(blendedApyRange(blended, 2) === undefined, "blended: an open top tier's range needs an assumed maximum");
  { // 0.90.0: a step-down account (5% on the first $10,000, 0.5% above): the second band's range still runs low to high
    const raw = find("deposit-product.json", "blendedTiers");
    raw.rate.tiers = [{ ...raw.rate.tiers[0], balanceCents: { min: 0, max: 1000000 }, interestRate: 5, apy: Math.round(apyFromRate(5, "daily") * 100) / 100 },
      { ...raw.rate.tiers[1], balanceCents: { min: 1000001 }, interestRate: 0.5, apy: Math.round(apyFromRate(0.5, "daily") * 100) / 100 }];
    const step = DepositProduct.parse(raw), rg = blendedApyRange(step, 1, 10000000)!;
    report(rg.low < rg.high && rg.high === apyFor(step, 1000001) && rg.low === apyFor(step, 10000000), "blended: when a higher band pays less, the range still runs low to high (0.90.0)", JSON.stringify(rg));
  }
  { // 0.90.0: simple interest at maturity; Appendix A's APY depends on the term
    const cd = find("deposit-product.json", "bankCd");
    const simple = (months: number, apy: number) => DepositProduct.safeParse({ ...cd, rate: { ...cd.rate, compounding: "simple", crediting: "at_maturity", tiers: cd.rate.tiers.map((t: object) => ({ ...t, interestRate: 5, apy })) }, cd: { ...cd.cd, termMonths: months } });
    report(Math.round(apyFromRate(5, "simple", 183) * 100) / 100 === 5.06 && Math.round(apyFromRate(5, "simple", 548) * 100) / 100 === 4.94, "simple interest: a 5% CD is a 5.06% APY over 6 months and 4.94% over 18 (Appendix A) (0.90.0)");
    report(simple(6, 5.06).success && simple(18, 4.94).success && !simple(6, 5).success, "simple interest: a CD states the APY its term gives, not its rate (0.90.0)", JSON.stringify(simple(6, 5).error?.issues?.[0]?.message));
    report(!DepositProduct.safeParse({ ...cd, rate: { ...cd.rate, compounding: "simple" }, cd: undefined }).success, "simple interest: only for a CD paying at maturity (0.90.0)");
  }
  report(JSON.stringify(blendedPortions(blended, 800000)) === JSON.stringify([{ cents: 250000, interestRate: 5.25 }, { cents: 550000, interestRate: 5.5 }]), "blended: $8,000 is $2,500 in the first band and $5,500 in the second");
  // whole balance: $8,000 earns the second tier's rate on all of it; blended, less
  report(apyFor(whole, 800000) === 5.65 && near(annualInterest(whole, 800000), 800000 * a[1], 1e-6), "whole balance: $8,000 earns 5.50% on all $8,000 (5.65% APY)");
  report(apyFor(blended, 800000) === r2(100 * (250000 * a[0] + 550000 * a[1]) / 800000) && apyFor(blended, 800000)! < 5.65, "blended: $8,000 earns less than the whole-balance APY");
  report(depositEarningsCents(blended, 1500000, 12) === Math.round(i15), "blended: twelve months' earnings on $15,000 are the year's interest", `${depositEarningsCents(blended, 1500000, 12)} vs ${Math.round(i15)}`);
  report(depositEarningsCents(blended, 1500000, 24) === Math.round(250000 * ((1 + a[0]) ** 2 - 1) + 1250000 * ((1 + a[1]) ** 2 - 1)), "blended: over two years each band compounds at its own rate");
  report(near(nominalRateFor(blended, 1500000), (250000 * 5.25 + 1250000 * 5.5) / 1500000), "blended: the nominal rate on $15,000 is the balance-weighted rate");
  // the screen reports the rate beside the APY
  const scenario = Scenario.parse({ ...load("evaluator.json").depositScenario, vertical: "savings", amountCents: 1500000, termMonths: undefined });
  const ev = screenDepositProduct(blended, { scenario });
  report(ev.deposit?.apy === 5.61 && ev.deposit?.tierMethod === "blended" && near(ev.deposit?.interestRate, Math.round((250000 * 5.25 + 1250000 * 5.5) / 1500000 * 1e4) / 1e4),
    "screen: a blended account's terms carry the APY, the tier method and the nominal rate", JSON.stringify(ev.deposit));
}

{
  const q = DepositProduct.parse(find("deposit-product.json", "quarterlyWholeBalance"));
  // $10,000 at 4% compounded quarterly: 10,000 × (1.01^4 − 1) = $406.04
  report(Math.round(annualInterest(q, 1000000)!) === Math.round(1000000 * (1.01 ** 4 - 1)) && Math.round(annualInterest(q, 1000000)!) === 40604, "quarterly: a year on $10,000 at 4% earns $406.04");
  report(depositEarningsCents(q, 1000000, 12) === 40604, "quarterly: twelve months' earnings use the stated rate, not the rounded APY");
  report(apyFor(q, 1000000) === 4.06 && apyFor(q, 500000) === 3.55, "quarterly: each tier's APY applies to its whole balance");
  // a CD's days-of-interest penalty uses the stated nominal rate: 90 days on $10,000 at 4% is 10,000 × 0.04 × 90 / 365
  const cd = DepositProduct.parse({ ...find("deposit-product.json", "bankCd"), rate: { ...find("deposit-product.json", "bankCd").rate, compounding: "quarterly",
    tiers: [{ balanceCents: { min: 0 }, apy: r2(apyFromRate(4, "quarterly")), interestRate: 4 }] }, cd: { ...find("deposit-product.json", "bankCd").cd, earlyWithdrawal: { kind: "days_of_interest", value: 90 } } });
  report(earlyWithdrawalPenaltyCents(cd, 1000000) === Math.round(1000000 * 0.04 * 90 / 365), "CD penalty: days of interest at the stated nominal rate");
}

{
  // the schema: a stated rate gives its APY within 0.05 (12 CFR 1030.3(f)(2)); Regulation DD's rounding is to 0.01
  const base = find("deposit-product.json", "quarterlyWholeBalance");
  const at = (apy: number) => { const r = structuredClone(base); r.rate.tiers[1].apy = apy; return DepositProduct.safeParse(r); };
  const exact = apyFromRate(4, "quarterly");
  report(at(r2(exact + 0.04)).success && !at(r2(exact + 0.06)).success, "schema: an APY within 0.05 of its rate's is accepted; further off is refused", issues(at(r2(exact + 0.06))).join("; "));
  const old = structuredClone(find("deposit-product.json", "sweepSavings"));
  report(DepositProduct.safeParse(old).success && old.rate.tierMethod === undefined, "schema: a product without tierMethod or rates is unchanged (whole balance, from its APYs)");
}

// ---------------------------------------------------------------- mortgage quotes

{
  // HPA months: the payment after which the scheduled balance first reaches 80% (and 78%) of original value
  const loan = 38000000, value = 40000000, rate = 6.5, term = 360, r = rate / 100 / 12;
  const pmt = loan * r / (1 - (1 + r) ** -term);
  const bal = (m: number) => loan * (1 + r) ** m - pmt * (((1 + r) ** m - 1) / r);
  const first = (pct: number) => { let m = 1; while (bal(m) > value * pct / 100) m++; return m; };
  const m = hpaMonths(loan, rate, term, value);
  report(m.requestMonth === first(80) && m.automaticMonth === first(78) && m.midpointMonth === 180, "HPA: request, automatic and midpoint months follow the initial amortization schedule", JSON.stringify(m));
  report(bal(m.requestMonth) <= value * 0.8 && bal(m.requestMonth - 1) > value * 0.8, "HPA: the request month is the first at or below 80%");
  // the payment the schedule rests on is the package's own
  report(Math.round(pmt) === monthlyPrincipalAndInterestCents(loan, rate, term), "HPA: the schedule's payment matches monthlyPrincipalAndInterestCents");
}

{ // 0.90.0: a quote states the loan's own ATR/QM status; a first lien 1.5 points or more over APOR isn't in the safe harbor
  const base = find("quote.json", "conventionalPmiHpa"), apr = 7;
  const at = (aporPct: number, lienPosition?: string) => { const q = structuredClone(base); q.detail.apr = apr; q.detail.atrQm = { status: "qm_safe_harbor", aporPct, ...(lienPosition ? { lienPosition } : {}) }; const r = Quote.safeParse(q); return r.success ? [] : r.error.issues.filter((i) => i.path.includes("atrQm")).map((i) => i.message); };
  report(at(apr - 1.4).length === 0 && at(apr - 1.5).some((m) => m.includes("safe harbor")) && at(apr - 1.5, "second").length === 0,
    "ATR/QM: a first lien priced 1.5 points over APOR is out of the safe harbor; a second lien has until 3.5 (0.90.0)", JSON.stringify([apr, at(apr - 1.5)]));
}

{ // 0.90.0: the HPA's midpoint is a backstop; a private policy outside the Act; a single premium
  const base = find("quote.json", "conventionalPmiHpa");
  const miIssues = (q: unknown) => { const r = Quote.safeParse(q); return r.success ? [] : r.error.issues.filter((i) => i.path.includes("mortgageInsurance")).map((i) => i.message); };
  // a 97% loan at 10%: the scheduled 78% month falls after the midpoint, and the insurance ends at the midpoint
  const loan = base.detail.loanAmountCents, value = Math.round(loan / 0.97), hi = hpaMonths(loan, 10, 360, value);
  const high = structuredClone(base); high.detail.noteRate = 10;
  high.detail.mortgageInsurance.termination = { ...high.detail.mortgageInsurance.termination, originalValueCents: value, ...hi };
  report(hi.automaticMonth > hi.midpointMonth && miIssues(high).length === 0, "HPA: on a high-rate 97% loan the 78% month falls after the midpoint, and that's valid; the midpoint ends it (0.90.0)", `${JSON.stringify(hi)} ${miIssues(high).join("; ")}`);
  const forLife = structuredClone(base); forLife.detail.mortgageInsurance.termination = { rule: "life_of_loan" };
  report(miIssues(forLife).length === 0, "HPA: private MI on a home the Act doesn't cover (2-4 units, second home, investment) may state the lender's own end (0.90.0)", miIssues(forLife).join("; "));
  const single = structuredClone(base); single.detail.mortgageInsurance = { program: "private", paidBy: "borrower", premium: "single", upfrontPct: 2 };
  const noEnd = structuredClone(base); delete noEnd.detail.mortgageInsurance.termination;
  report(!miIssues(single).some((m) => m.includes("says when it ends")) && miIssues(noEnd).some((m) => m.includes("says when it ends")),
    "MI: a single premium, paid once, needs no termination; a monthly one still does (0.90.0)", miIssues(single).join("; "));
}

{
  const fha = find("quote.json", "fhaFinancedUpfrontMip");
  report(fha.detail.loanAmountCents === fha.detail.baseLoanAmountCents + Math.round(fha.detail.baseLoanAmountCents * 1.75 / 100), "FHA fixture: the loan amount is the base loan plus 1.75% upfront MIP");
  // part of the fee paid in cash: only the financed part is in the loan amount
  const part = structuredClone(fha); part.detail.financedFee.financedCents = 250000; part.detail.loanAmountCents = part.detail.baseLoanAmountCents + 250000;
  report(Quote.safeParse(part).success, "amounts: a fee partly paid in cash adds only its financed part to the loan", issues(Quote.safeParse(part)).join("; "));
  const over = structuredClone(fha); over.detail.financedFee.financedCents = over.detail.financedFee.amountCents + 1; over.detail.loanAmountCents += 1;
  report(issues(Quote.safeParse(over)).some((i) => i.includes("no more of the fee is financed than the fee itself")), "amounts: no more of the fee is financed than the fee");
  // a VA quote: funding fee financed, no mortgage insurance
  const va = structuredClone(fha); va.detail.financedFee = { kind: "va_funding_fee", pct: 2.15, amountCents: Math.round(va.detail.baseLoanAmountCents * 2.15 / 100) };
  va.detail.loanAmountCents = va.detail.baseLoanAmountCents + va.detail.financedFee.amountCents; delete va.detail.mortgageInsurance;
  report(Quote.safeParse(va).success, "amounts: a VA funding fee financed on its base loan", issues(Quote.safeParse(va)).join("; "));
  // lender-paid private MI needs no termination; FHA's MIP can't be lender-paid
  const lpmi = find("quote.json", "conventionalPmiHpa"); lpmi.detail.mortgageInsurance = { program: "private", paidBy: "lender", premium: "single" };
  report(Quote.safeParse(lpmi).success, "MI: lender-paid private MI states no termination");
  const fhaLp = structuredClone(fha); fhaLp.detail.mortgageInsurance.paidBy = "lender";
  report(issues(Quote.safeParse(fhaLp)).some((i) => i.includes("only private mortgage insurance is lender-paid")), "MI: FHA's annual MIP isn't lender-paid");
  const longer = structuredClone(fha); longer.detail.termMonths = 120; longer.detail.mortgageInsurance.termination = { rule: "fixed_years", years: 11 };
  report(issues(Quote.safeParse(longer)).some((i) => i.includes("doesn't outlast the loan term")), "MI: a premium's years fit in the loan term");
  // an ARM's absolute ceiling below the note rate
  const arm = find("quote.json", "armSevenSix"); arm.detail.arm.limits.ceiling = { basis: "absolute", value: 6 };
  report(issues(Quote.safeParse(arm)).some((i) => i.includes("the lifetime cap is no lower than the note rate")), "ARM: the lifetime cap is no lower than the note rate");
  // CLTV with the HELOC that stays
  const refi = find("quote.json", "brokerRefiKeepsHeloc"); refi.detail.cltv = refi.detail.ltv - 1;
  report(issues(Quote.safeParse(refi)).some((i) => i.includes("combined LTV is no less than LTV")), "ratios: CLTV is no less than LTV");
  const line = find("quote.json", "brokerRefiKeepsHeloc"); line.detail.subordinateLiens[0].balanceCents = line.detail.subordinateLiens[0].creditLimitCents + 1;
  report(issues(Quote.safeParse(line)).some((i) => i.includes("within its credit limit")), "liens: a line's balance is within its limit");
  // every new field is optional: a quote written before 0.63.0 is unchanged
  report(Quote.safeParse(find("quote.json", "providerQuote")).success, "a financing quote without the new terms is still valid");
}

// ---------------------------------------------------------------- the quote rules that encode law

{
  const ids = (q: unknown, asOf = "2026-12-02") => quoteRegulatoryIssues(Quote.parse(q), asOf).map((i) => i.ruleId);
  for (const n of ["fhaFinancedUpfrontMip", "armSevenSix", "conventionalPmiHpa", "brokerRefiKeepsHeloc"])
    report(ids(find("quote.json", n)).length === 0, `quote rules: ${n} conflicts with none`, ids(find("quote.json", n)).join());
  const pmi = find("quote.json", "conventionalPmiHpa");
  pmi.detail.mortgageInsurance.termination = { rule: "hpa", requestAtLtv: 75, automaticAtLtv: 72, originalValueCents: 40000000 };
  report(ids(pmi).includes("us.hpa.pmi_termination"), "HPA: cancellation only at 75% is later than the Act allows");
  const fha = find("quote.json", "fhaFinancedUpfrontMip");
  fha.detail.mortgageInsurance.termination = { rule: "fixed_years", years: 11 };
  report(ids(fha).includes("us.fha.annual_mip_duration"), "FHA: above 90% LTV, the annual MIP runs for the term, not 11 years");
  fha.detail.ltv = 90; fha.detail.baseLoanAmountCents = 30000000;
  report(!ids(fha).includes("us.fha.annual_mip_duration"), "FHA: at 90% LTV, 11 years");
  fha.detail.mortgageInsurance.termination = { rule: "life_of_loan" };
  report(ids(fha).includes("us.fha.annual_mip_duration"), "FHA: at 90% LTV, not for the life of a 30-year loan");
  report(!ids(fha, "2013-06-02").includes("us.fha.annual_mip_duration"), "FHA: the rule applies from 2013-06-03");
  const dual = find("quote.json", "brokerRefiKeepsHeloc");
  dual.fees = [{ type: "broker_compensation", amountCents: 350000, leSection: "A" }];
  report(ids(dual).includes("us.regz.no_dual_compensation"), "Regulation Z: a lender-paid broker charging the borrower compensation");
  dual.detail.brokerCompensation = { type: "borrower_paid", amountCents: 350000 };
  report(!ids(dual).includes("us.regz.no_dual_compensation"), "Regulation Z: a borrower-paid broker's fee is the borrower's compensation");
}

// ---------------------------------------------------------------- a HELOC's conversion fee

{
  const heloc = find("financing-product.json", "heloc");   // written for an earlier version, with fee 0
  const conv = () => heloc.extension.homeEquity.fixedRateConversion;
  report(conv().fee === 0 && FinancingProduct.safeParse(heloc).success, "conversion fee: fee 0 on a record written before 0.63.0 is accepted");
  report(JSON.stringify(conversionFee(conv())) === JSON.stringify({ feeCents: 0 }), "conversion fee: fee 0 reads as feeCents 0");
  report(JSON.stringify(conversionFee({ fee: 50 })) === JSON.stringify({ unsettledFee: 50 }), "conversion fee: any other unitless fee isn't given a unit");
  report(JSON.stringify(conversionFee({ feePct: 0.25 })) === JSON.stringify({ feePct: 0.25 }), "conversion fee: feePct reads as stated");
  report(JSON.stringify(conversionFee({ feePercent: 0.25 })) === JSON.stringify({ feePct: 0.25 }), "conversion fee: feePercent, its 0.63.x name, reads as feePct");
  const at = (v: string | undefined) => { const r = structuredClone(heloc); if (v === undefined) delete r.schemaVersion; else r.schemaVersion = v; return FinancingProduct.safeParse(r); };
  report(at("0.62.0").success && at(undefined).success, "conversion fee: fee accepted as written for 0.62.0, or with no version");
  report(issues(at("0.63.0")).some((i) => i.includes("fee is deprecated from 0.63.0")), "conversion fee: fee refused on a record written for 0.63.0", issues(at("0.63.0")).join("; "));
  const both = structuredClone(heloc); both.extension.homeEquity.fixedRateConversion.feeCents = 0;
  report(issues(FinancingProduct.safeParse(both)).some((i) => i.includes("state feeCents or feePct alone")), "conversion fee: fee beside feeCents is refused at any version");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
