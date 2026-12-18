/**
 * Down payment assistance (0.83.0): a program screened against a scenario as products are, the amount it gives, its
 * funding status, and the lenders whose mortgages name it. Programs are the fictional ones in
 * conformance/down-payment-assistance.json; income limits use the AMI tables in conformance/limit-table.json.
 */
import { readFileSync } from "node:fs";
import { DownPaymentAssistance, type DownPaymentAssistanceT } from "../src/core/downPaymentAssistance";
import { FinancingProduct } from "../src/core/financingProduct";
import { LimitTable } from "../src/core/limits";
import { Scenario } from "../src/core/shopper";
import { screenDownPaymentAssistance, assistanceAmountCents, participatingProducts } from "../src/engine/downPaymentAssistance";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));

const programs = Object.fromEntries(load("down-payment-assistance.json").valid.map((c: { name: string; record: unknown }) => [c.name, DownPaymentAssistance.parse(c.record)])) as Record<string, DownPaymentAssistanceT>;
const LIMITS = load("limit-table.json").valid.map((c: { record: unknown }) => LimitTable.parse(c.record));
// a first-time buyer in Cook County, IL: $350,000 price, $337,750 FHA loan, $90,000 income
const base = { id: "example:sc_dpa", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL", county: "17031" }, occupancy: "primary",
  creditScore: { score: 700, pull: "soft" }, dti: 38, residency: "us_citizen", termMonths: 360, amountCents: 33775000, borrower: { firstTimeBuyer: true }, annualIncomeCents: 9000000,
  collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: 35000000, appraisedValueCents: 34000000 }] };
const screen = (p: DownPaymentAssistanceT, over: Record<string, unknown> = {}) => screenDownPaymentAssistance(p, { scenario: Scenario.parse({ ...base, ...over }), limits: LIMITS });
const codes = (r: { messages: { code: string }[] }) => r.messages.map((m) => m.code);
const fp = programs.forgivableSecond;

const ok = screen(fp);
report(ok.decision === "eligible" && ok.assistance?.amountCents === 1351000, "a first-time buyer under the income limit qualifies; 4% of a $337,750 loan is $13,510", `${ok.decision} ${ok.assistance?.amountCents} ${JSON.stringify(ok.messages.filter((m) => m.code !== "eligibility.not_checked"))}`);
report(screen(fp, { amountCents: 40000000, collateral: [{ ...base.collateral[0], purchasePriceCents: 42000000 }] }).assistance?.amountCents === 1500000, "the amount stops at the program's cap ($15,000)");
report(ok.messages.some((m) => m.code === "eligibility.not_checked" && m.content.includes("homebuyer education")) && ok.assistance?.homebuyerEducationRequired === true, "homebuyer education is reported for the buyer to act on");
report(codes(screen(fp, { borrower: { firstTimeBuyer: false } })).includes("eligibility.qualifier_not_met"), "a buyer who has owned a home isn't a first-time buyer");
const over = screen(fp, { annualIncomeCents: 12500000 });
report(over.decision === "ineligible" && over.messages.some((m) => m.code === "eligibility.qualifier_not_met" && m.content.includes("120%")), "income above 120% of the area median is refused, by the same check a loan's income limit uses", over.messages.map((m) => m.content).join(" | "));
report(screen(fp, { purpose: "rate_term_refi" }).messages.some((m) => m.code === "eligibility.purpose_not_allowed"), "assistance is for buying, not refinancing");
report(codes(screen(fp, { occupancy: "investment" })).includes("eligibility.occupancy_not_allowed"), "a primary-residence program refuses an investment property");
report(codes(screen(fp, { geo: { state: "WI", county: "55025" } })).includes("eligibility.state_not_offered"), "outside its state it doesn't apply");
report(codes(screen(fp, { creditScore: { score: 620, pull: "soft" } })).includes("eligibility.score_below_min"), "below its minimum score");
report(codes(screen(fp, { dti: 48 })).includes("eligibility.dti_above_max"), "above its maximum DTI");
report(codes(screen(fp, { collateral: [{ ...base.collateral[0], purchasePriceCents: 46000000 }] })).includes("eligibility.amount_out_of_range"), "above its maximum purchase price");
report(codes(screen(fp, { collateral: [{ ...base.collateral[0], propertyType: "two_to_four_unit" }] })).includes("eligibility.property_type_not_allowed"), "a property type it doesn't take");
const missing = screen(fp, { borrower: {} });
report(missing.decision === "needs_info" && missing.messages.some((m) => m.code === "eligibility.needs_field" && m.field === "firstTimeBuyer"), "it asks whether the buyer is a first-time buyer rather than guessing");
const paused = screen({ ...fp, meta: { ...fp.meta, status: "paused" } });
report(paused.decision === "ineligible" && codes(paused).includes("eligibility.program_not_open"), "a program whose funds are spent (paused) isn't offered");
report(codes(screen(fp, { asOf: "2027-07-01" })).includes("eligibility.program_not_open"), "nor one past its expiration date");

// the four forms
report(screen(programs.grant).assistance?.amountCents === 750000, "a grant's flat amount");
report(screen(programs.deferredSecond).assistance?.amountCents === 1050000, "a deferred second: 3% of a $350,000 price is $10,500");
report(screen(programs.repayableSecond).assistance?.amountCents === 1700000, "a repayable second on the lesser of price and value: 5% of $340,000 is $17,000");
report(assistanceAmountCents(fp.amount, {}) === undefined && screen(fp, { amountCents: undefined }).decision !== "ineligible", "without the figure it's a share of, the amount isn't worked out, and that's never a reason to fail");

// who offers it: the mortgages that name it
const fha = FinancingProduct.parse(load("financing-product.json").valid.find((c: { name: string }) => c.name === "fhaWithAssistance").record);
const offers = participatingProducts([fha]);
report(JSON.stringify(offers.get("example-hfa:dpa-first-home")) === JSON.stringify([fha.id]) && !offers.has("example-nonprofit:dpa-repayable"), "a program's participating lenders are the mortgages that name it");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
