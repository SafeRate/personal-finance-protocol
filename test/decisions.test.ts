/**
 * The owner's decisions of 2026-12-01 and the audit's follow-ups: an omitted schemaVersion is judged by the earliest
 * rules; a product's credit merge is read from the pull; a confirmed "no credit score"; a fee's stated TRID tolerance;
 * one currency rule for every screener; seller-paid fees and total loan costs; advisory deposit notes.
 */
import { readFileSync } from "node:fs";
import { loanCreditScore } from "../src/engine/credit";
import { screenFinancingProduct } from "../src/engine/evaluate";
import { screenDepositProduct } from "../src/engine/deposits";
import { feeTolerance } from "../src/engine/variance";
import { FinancingProduct } from "../src/core/financingProduct";
import { DepositProduct } from "../src/core/depositProduct";
import { Quote } from "../src/core/quote";
import { Scenario } from "../src/core/shopper";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const fixture = (f: string, name: string) => structuredClone((load(f).valid as { name: string; record: Record<string, any> }[]).find((x) => x.name === name)!.record);

// ---- an omitted schemaVersion: the earliest rules, never the reader's version
{
  const q = fixture("quote.json", "providerQuote");
  const withServicer = (v?: string) => { const r = structuredClone(q); r.servicerId = "Example Servicing"; if (v) r.schemaVersion = v; else delete r.schemaVersion; return Quote.safeParse(r); };
  report(withServicer(undefined).success && !withServicer("0.61.0").success, "schemaVersion: a record that leaves it out is judged by the earliest rules, not stamped with the reader's version");
  const parsed = withServicer(undefined);
  report(parsed.success && parsed.data.schemaVersion === undefined, "schemaVersion: never filled in, so a signed record's claims stay as written");
  // the rule checker too: a product with no version isn't held to the field values 0.59.0 added
  const fp = fixture("financing-product.json", "wholesaleConforming"); delete fp.schemaVersion;
  fp.rules = [...(fp.rules ?? []), { key: "r1", when: { field: "propertyType", checks: [{ op: "eq", value: "condominium" }] }, effect: "ineligible" }];
  const at060 = { ...structuredClone(fp), schemaVersion: "0.61.0" };
  report(FinancingProduct.safeParse(fp).success && !FinancingProduct.safeParse(at060).success, "schemaVersion: a product rule with an unknown value is accepted with no version, refused when written for 0.61.0");
}

// ---- schemaVersion from 0.49.0 through 1.x, and the rules a version adds still apply after 1.0
{
  const { SchemaVersion, SchemaVersionTag, writtenFor, SINCE_0_61 } = await import("../src/core/primitives");
  const ok = (v: string) => SchemaVersion.safeParse(v).success && SchemaVersionTag.safeParse(v).success;
  const accepted = ["0.49.0", "0.61.1", "0.99.12", "0.100.0", "1.0.0", "1.2.3", "1.10.0"], refused = ["0.48.9", "0.9.0", "0.4.0", "2.0.0", "1.0", "01.0.0", "1.01.0", "1.0.0-rc.1", "v1.0.0", "1.0.0.0"];
  report(accepted.every(ok) && !refused.some(ok), "schemaVersion: 0.49.0 and later, and 1.x.y, are accepted; earlier versions, 2.x, prereleases and malformed ones aren't",
    JSON.stringify({ refusedButValid: accepted.filter((v) => !ok(v)), acceptedButInvalid: refused.filter(ok) }));
  report(writtenFor("1.0.0", SINCE_0_61) && writtenFor("1.0.0", "1.0.0") && !writtenFor("0.99.0", "1.0.0") && writtenFor("0.61.10", "0.61.9") && !writtenFor("0.61.9", "0.61.10"),
    "writtenFor: 1.0.0 is later than every 0.x, and versions compare by number, not text");
  const q = fixture("quote.json", "providerQuote"); q.servicerId = "Example Servicing"; q.schemaVersion = "1.0.0";
  report(!Quote.safeParse(q).success, "schemaVersion: a record written for 1.0.0 is held to the rules 0.x added");
}

// ---- the credit merge, read from the pull
{
  const policy = { models: ["fico_8"], borrowerScore: "middle", merge: "tri", loanScore: { eligibility: "lowest", pricing: "lowest" }, minScore: 620 } as never;
  const f = (score: number, bureau: string, pull: string) => ({ value: { score, model: "fico_8", bureau, pull }, asOf: "2026-11-01" });
  const pat = { id: "example:pat", roles: ["borrower"], creditScores: [f(700, "equifax", "tri_merge"), f(720, "experian", "tri_merge"), f(740, "transunion", "tri_merge"), f(780, "equifax", "soft")] };
  const v = loanCreditScore(policy, { household: { people: [pat] } } as never);
  report(v.kind === "score" && v.value === 720, "merge: on a tri-merge product, a tri-merge report's median is used, not a newer soft pull's score", JSON.stringify(v));
  const self = { id: "example:pat", roles: ["borrower"], creditScores: [f(745, "equifax", "self_reported")] };
  const s = loanCreditScore(policy, { household: { people: [self] } } as never);
  report(s.kind === "score" && s.value === 745, "merge: with no merged report yet, a shopper's own figure still screens the product");
}

// ---- no credit score, confirmed
{
  const policy = (noScoreAllowed: string) => ({ models: ["fico_8"], borrowerScore: "middle", loanScore: { eligibility: "lowest", pricing: "lowest" }, minScore: 620, noScoreAllowed }) as never;
  const f = (score: number) => ({ value: { score, model: "fico_8", bureau: "equifax", pull: "tri_merge" }, asOf: "2026-11-01" });
  const pat = { id: "example:pat", roles: ["borrower"], creditScores: [f(700)] };
  const sam = { id: "example:sam", roles: ["coborrower"], noCreditScore: { value: true, asOf: "2026-11-01", source: { kind: "self_reported" } } };
  const unknownSam = { id: "example:sam", roles: ["coborrower"] };
  const none = loanCreditScore(policy("no"), { household: { people: [pat, sam] } } as never);
  report(none.kind === "no_score" && none.allowed === "no", "no score: a coborrower with none, on a product that needs one, is a no-score loan", JSON.stringify(none));
  const allowed = loanCreditScore(policy("nontraditional_credit"), { household: { people: [pat, sam] } } as never);
  report(allowed.kind === "score" && allowed.value === 700, "no score: where the product allows it, the loan's score comes from the borrowers who have one");
  report(loanCreditScore(policy("no"), { household: { people: [pat, unknownSam] } } as never).kind === "missing", "no score: a person simply not scored yet is unknown, not no-score");
  report(loanCreditScore(policy("nontraditional_credit"), { scenario: { creditScore: { none: true } } } as never).kind === "no_score", "no score: a scenario can say so directly");
  const product = FinancingProduct.parse(fixture("financing-product.json", "wholesaleConforming"));
  const sc = Scenario.parse({ ...fixture("scenario.json", "scenario"), creditScore: { none: true } });
  const ev = screenFinancingProduct(product, { scenario: sc });
  report(ev.messages.some((m) => m.code === "eligibility.no_score_not_accepted" || m.code === "eligibility.no_score_conditions"), "no score: the screen says what the product does with it", JSON.stringify(ev.messages.map((m) => m.code)));
}

// ---- a fee's stated TRID tolerance wins over the section's guess
report(feeTolerance({ type: "title_search", leSection: "C", amountCents: 1, tridTolerance: "unlimited" } as never) === "unlimited"
  && feeTolerance({ type: "title_search", leSection: "C", amountCents: 1 } as never) === "ten_percent", "tolerance: a fee's stated tridTolerance wins; without it, section C is 10%");

// ---- one currency rule: an omitted currency is USD on either side
{
  const cad = FinancingProduct.parse({ ...fixture("financing-product.json", "wholesaleConforming"), currency: "CAD" });
  const sc = fixture("scenario.json", "scenario"); delete sc.currency;
  report(screenFinancingProduct(cad, { scenario: sc as never }).messages.some((m) => m.code === "eligibility.currency_mismatch"), "currency: a CAD product isn't screened against a scenario that leaves its currency out (USD)");
}

// ---- seller-paid fees don't count toward the borrower's total loan costs
{
  const q = fixture("quote.json", "providerQuote");
  if (q.detail?.family === "financing" && q.detail.totalLoanCostsCents != null) {
    q.schemaVersion = "0.61.0";
    q.fees = [...(q.fees ?? []), { type: "owner_title", amountCents: q.detail.totalLoanCostsCents + 100000, leSection: "C", paidBy: "seller" }];
    report(Quote.safeParse(q).success, "quote: a seller-paid Section C fee isn't counted toward the borrower's total loan costs");
  } else report(true, "quote: (fixture has no total loan costs; checked elsewhere)");
}

// ---- deposit notes the screener doesn't check use a neutral code
{
  const r = structuredClone(fixture("deposit-product.json", "sweepSavings")); r.audience = "senior";
  const ev = screenDepositProduct(DepositProduct.parse(r), { scenario: Scenario.parse({ ...load("evaluator.json").depositScenario, vertical: "savings", termMonths: undefined }) });
  report(ev.messages.some((m) => m.code === "eligibility.not_checked") && !ev.messages.some((m) => m.code === "eligibility.qualifier_not_met"),
    "deposits: a term the screener can't check is noted as not checked, not as a qualifier not met", JSON.stringify(ev.messages.map((m) => m.code)));
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
