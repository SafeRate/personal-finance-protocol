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
import { screenDownPaymentAssistance, assistanceAmountCents, participatingProducts, replacedPrograms, offeredBy } from "../src/engine/downPaymentAssistance";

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

report(!participatingProducts([{ ...fha, meta: { ...fha.meta, status: "withdrawn" } }]).has("example-hfa:dpa-first-home"), "a withdrawn mortgage no longer offers the program (0.84.0)");
report(screen(fp, { purpose: "construction_to_perm" }).decision === "eligible", "building a home with a construction-to-permanent loan counts as buying one, as a mortgage naming a program may be (0.84.0)");

// ---- 0.84.0: a program someone other than its administrator publishes
const tp = programs.thirdParty, own = fp;   // tp is a lender's copy of example-hfa's program; own is example-hfa's record
const tpr = screen(tp);
report(tpr.assistance?.publishedByAdministrator === false && tpr.assistance.administrator?.name === "Example Housing Finance Agency" && tpr.assistance.administrator.checkedAt === "2026-12-18"
  && tpr.messages.some((m) => m.code === "eligibility.third_party_terms" && m.content.includes("Confirm the current terms")) && tpr.decision === "eligible",
  "a copy is labeled: not the administrator's, whose it is, the page and date its terms come from, and a note to confirm terms and funding", JSON.stringify(tpr.assistance));
report(screen(own).assistance?.publishedByAdministrator === true && !screen(own).messages.some((m) => m.code === "eligibility.third_party_terms"), "the administrator's own record carries no such label");
const all = [{ id: tp.id, record: tp }, { id: own.id, record: own }];
report(replacedPrograms(all, () => true).get(tp.id) === own.id, "an approved, domain-verified administrator's own record replaces the copy that names it");
report(replacedPrograms(all, () => false).size === 0, "an administrator that isn't approved and domain-verified replaces nothing");
report(replacedPrograms([{ id: tp.id, record: tp }, { id: own.id, record: { ...own, institutionId: "example-other:institution" } }], () => true).size === 0, "a record from anyone but the named administrator replaces nothing, though it has the id the copy names");
report(replacedPrograms([{ id: tp.id, record: tp }, { id: "example-hfa:dpa-first-home", record: { ...tp, id: "example-hfa:dpa-first-home", institutionId: "example-hfa:institution", administrator: { ...tp.administrator!, institutionId: "example-other:institution", programId: undefined } } }], () => true).size === 0,
  "another copy replaces nothing, even under the administrator's id");
report(replacedPrograms([{ id: tp.id, record: { ...tp, administrator: { ...tp.administrator!, programId: undefined } } }, { id: own.id, record: { ...own, programName: tp.programName } }], () => true).size === 0,
  "a matching name replaces nothing: only the id the copy names does");
// a lender's mortgage naming its own copy counts toward the administrator's record once it replaces the copy
const lenderMortgage = { ...fha, id: "example:fha-lakeside", extension: { ...fha.extension, downPaymentAssistance: [tp.id] } } as typeof fha;
const carried = offeredBy([lenderMortgage, fha], replacedPrograms(all, () => true));
report(JSON.stringify(carried.get(own.id)?.sort()) === JSON.stringify([fha.id, lenderMortgage.id].sort()) && !carried.has(tp.id),
  "a mortgage naming the copy is carried over to the administrator's record when it takes the copy's place; the lender needn't update its mortgage first");

// ---- 0.90.0: the program's minimum score against a band, and against the borrowers' scores in a household
{
  const band = (low: number, high: number) => screen(fp, { creditScore: { range: [low, high], pull: "self_reported" } });
  report(!codes(band(700, 719)).includes("eligibility.score_below_min") && !band(700, 719).messages.some((m) => m.code === "eligibility.needs_field" && m.field === "creditScore")
    && codes(band(600, 619)).includes("eligibility.score_below_min") && band(630, 659).messages.some((m) => m.code === "eligibility.needs_field" && m.field === "creditScore"),
    "a score band clear of the minimum decides; one spanning it asks for the score (0.90.0)");
  const person = (id: string, role: string, scores: number[]) => ({ id, roles: ["borrower"], role, creditScores: scores.map((score, i) => ({ value: { score, model: "classic_fico", bureau: ["equifax", "experian", "transunion"][i], pull: "tri_merge" }, asOf: "2026-11-01", source: { kind: "credit_bureau" } })) });
  const hh = { people: [person("example:pat", "primary", [720, 740, 760]), person("example:sam", "coborrower", [620, 630, 650])] };
  const withHh = screenDownPaymentAssistance(fp, { scenario: Scenario.parse({ ...base, creditScore: undefined }), household: hh, limits: LIMITS } as never);
  report(withHh.messages.some((m) => m.code === "eligibility.score_below_min" && m.content.includes("630")), "with two borrowers, the lower middle score (630) is checked, not the first borrower's (0.90.0)", JSON.stringify(withHh.messages.map((m) => m.content)));
}

// ---- 0.90.0: a credit product's rules can't test age or household size
{
  const r = (field: string) => DownPaymentAssistance.safeParse({ ...fp, rules: [{ key: "x", when: { field, checks: [{ op: "gte", value: 70 }] }, effect: "ineligible" }] });
  report(!r("youngestBorrowerAge").success && !r("householdSize").success && r("creditScore").success, "a program's rules can't test age or household size; its typed qualifiers can (0.90.0)");
}

// ---- 0.90.0: majority-minority tracts may be included, never excluded (redlining)
{
  const mm = { kind: "designation", set: "ffiec_majority_minority_tract", year: 2026 };
  const excl = DownPaymentAssistance.safeParse({ ...fp, geo: { include: fp.geo.include, exclude: [mm] } });
  report(!excl.success && excl.error.issues.some((i) => i.message.includes("redlining")), "a program can't exclude majority-minority tracts (0.90.0)");
  report(DownPaymentAssistance.safeParse({ ...fp, geo: { include: [mm] } }).success, "a special purpose credit program may include them (0.90.0)");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
