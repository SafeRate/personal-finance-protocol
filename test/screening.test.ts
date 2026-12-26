/**
 * Screening outside financing: where a product is offered (CBSAs and designations as well as states and counties),
 * deposit products (caps, audience, qualifiers, fee waivers, currency), insurance products (the line's people, rules
 * about the home and a person together, caps, coverage limits set by reference, the line asked for, currency), and
 * guideline comparison for a vertical other than mortgage. Every product and guideline here is fictional.
 */
import { readFileSync } from "node:fs";
import { checkGeography } from "../src/engine/geo";
import { evaluateCondition, getField, priceAdjustmentsFor } from "../src/engine/evaluate";
import { screenDepositProduct } from "../src/engine/deposits";
import { screenInsuranceProduct } from "../src/engine/insurance";
import { compareRules } from "../src/engine/guidelines";
import { questionConditionHolds } from "../src/extensions/attributeRegistry";
import { DepositProduct } from "../src/core/depositProduct";
import { InsuranceProduct } from "../src/extensions/insurance";
import { FinancingProduct } from "../src/core/financingProduct";
import { Guideline } from "../src/core/guideline";
import { Household, Scenario } from "../src/core/shopper";
import { ConditionGroup, GeoEligibility, PriceAdjustment, type CheckOp, type ConditionT } from "../src/core/primitives";
import { LimitTable } from "../src/core/limits";
import type { Context } from "../src/engine/resolve";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const EV = load("evaluator.json");
const codes = (r: { messages: { code: string }[] }) => r.messages.map((m) => m.code);
const needs = (r: { messages: { code: string; field?: string }[] }) => r.messages.filter((m) => m.code === "eligibility.needs_field").map((m) => String(m.field));
const show = (r: { decision: string; messages: { code: string; field?: string; content: string }[] }) => `${r.decision} ${JSON.stringify(r.messages.map((m) => `${m.code}${m.field ? `(${m.field})` : ""}`))}`;

// ---------------------------------------------------------------- geography
{
  const geo = (g: unknown, scenario: Record<string, unknown>, inputs: Record<string, unknown> = {}) => {
    const ctx: Context = { scenario: Scenario.parse({ id: "example:sc-geo", asOf: "2026-11-30", family: "financing", ...scenario }), inputs };
    return checkGeography(GeoEligibility.parse(g), (f) => getField(ctx, f), ctx);
  };
  const tx = { geo: { state: "TX" } };
  const mixed = { include: [{ kind: "state", code: "CA" }, { kind: "designation", set: "usda_rural" }] };
  const m = geo(mixed, tx);
  report(!m.blocked && m.needs.some((u) => u.field === "designation:usda_rural"), "geo: outside the included state, a designation that might match is asked for, not a block", JSON.stringify(m));
  const rural = geo(mixed, tx, { "designation:usda_rural": true });
  report(!rural.blocked && rural.needs.length === 0, "geo: a rural TX borrower matches the designation the include list offers", JSON.stringify(rural));
  const notRural = geo(mixed, tx, { "designation:usda_rural": false });
  report(!!notRural.blocked, "geo: neither the state nor the designation matches: not offered", JSON.stringify(notRural));
  const ca = geo(mixed, { geo: { state: "CA" } });
  report(!ca.blocked && ca.needs.length === 0, "geo: the included state matches, so the designation doesn't matter", JSON.stringify(ca));

  const cbsa = geo({ include: [{ kind: "cbsa", code: "99901" }] }, { geo: { state: "IL" } });
  report(!cbsa.blocked && cbsa.needs.some((u) => u.field === "cbsa"), "geo: a product offered only in a CBSA asks for the CBSA", JSON.stringify(cbsa));
  report(geo({ include: [{ kind: "cbsa", code: "99901" }] }, { geo: { state: "IL" } }, { cbsa: "99901" }).needs.length === 0, "geo: in the CBSA: offered");
  report(!!geo({ include: [{ kind: "cbsa", code: "99901" }] }, { geo: { state: "IL" } }, { cbsa: "99902" }).blocked, "geo: in another CBSA: not offered");

  const fema = { include: [{ kind: "state", code: "IL" }], exclude: [{ kind: "designation", set: "fema_disaster_area" }] };
  const unknownFema = geo(fema, { geo: { state: "IL" } });
  report(!unknownFema.blocked && unknownFema.needs.some((u) => u.field === "designation:fema_disaster_area"), "geo: an excluded designation not yet looked up is asked for, not assumed not to match", JSON.stringify(unknownFema));
  report(!!geo(fema, { geo: { state: "IL" } }, { "designation:fema_disaster_area": true }).blocked, "geo: in an excluded disaster area: not offered");
  report(geo(fema, { geo: { state: "IL" } }, { "designation:fema_disaster_area": false }).needs.length === 0, "geo: outside the excluded disaster area: offered");
  const footprint = geo({ include: [{ kind: "designation", set: "lender_assessment_area", ref: "example-footprint" }] }, { geo: { state: "IL" } });
  report(footprint.needs.some((u) => u.field === "designation:lender_assessment_area:example-footprint"), "geo: a designation with a ref is asked for by set and ref", JSON.stringify(footprint));
}

// ---------------------------------------------------------------- deposits
{
  const deps = load("deposit-product.json").valid as { name: string; record: Record<string, any> }[];
  const dep = (patch: (r: Record<string, any>) => void, name = "sweepSavings") => { const r = structuredClone(deps.find((x) => x.name === name)!.record); patch(r); return DepositProduct.parse(r); };
  const scen = (over: Record<string, unknown> = {}) => { const raw: Record<string, unknown> = { ...EV.depositScenario, vertical: "savings", ...over }; delete raw.termMonths; return { scenario: Scenario.parse(raw) }; };
  const base = screenDepositProduct(dep(() => {}), scen());
  report(base.decision === "eligible", "deposits: the savings product is eligible for $10,000", show(base));

  const capRule = { key: "deposit-cap", when: { field: "depositAccountType", checks: [{ op: "eq", value: "savings" }] }, effect: "cap", caps: { maxLoanAmountCents: 500000 } };
  const capped = screenDepositProduct(dep((r) => { r.rules = [capRule]; }), scen());
  report(capped.decision === "ineligible" && codes(capped).includes("eligibility.cap_exceeded"), "deposits: a rule's cap the deposit exceeds rules it out", show(capped));
  const under = screenDepositProduct(dep((r) => { r.rules = [capRule]; }), scen({ amountCents: 400000 }));
  report(under.decision === "eligible" && under.caps.maxLoanAmountCents === 500000, "deposits: within the cap: eligible, with the cap reported", show(under));

  const cad = screenDepositProduct(dep((r) => { r.currency = "CAD"; }), scen());
  report(cad.decision === "ineligible" && codes(cad).includes("eligibility.currency_mismatch"), "deposits: a product in another currency is ruled out", show(cad));

  const student = dep((r) => { r.audience = "student"; });
  report(needs(screenDepositProduct(student, scen())).includes("enrollment"), "deposits: a student account asks for enrollment");
  const notEnrolled = screenDepositProduct(student, scen({ student: { enrollment: "not_enrolled" } }));
  report(notEnrolled.decision === "ineligible" && codes(notEnrolled).includes("eligibility.qualifier_not_met"), "deposits: a student account for someone not enrolled is ruled out", show(notEnrolled));
  report(screenDepositProduct(student, scen({ student: { enrollment: "full_time" } })).decision === "eligible", "deposits: a full-time student can open a student account");
  const teen = screenDepositProduct(dep((r) => { r.audience = "teen"; }), scen({ borrower: { youngestAge: 30 } }));
  report(teen.decision === "ineligible", "deposits: a teen account for a 30-year-old is ruled out", show(teen));
  report(needs(screenDepositProduct(dep((r) => { r.audience = "business"; }), scen())).includes("naics"), "deposits: a business account asks about the business");

  const vets = dep((r) => { r.opening.qualifiers = { veteranRequired: true }; });
  report(needs(screenDepositProduct(vets, scen())).includes("veteran"), "deposits: a veterans' account asks whether the shopper is a veteran");
  const civilian = screenDepositProduct(vets, scen({ borrower: { veteran: false } }));
  report(civilian.decision === "ineligible" && codes(civilian).includes("eligibility.qualifier_not_met"), "deposits: a veterans' account for a civilian is ruled out", show(civilian));
  report(screenDepositProduct(vets, scen({ borrower: { veteran: true } })).decision === "eligible", "deposits: a veteran can open it");

  const waiver = { key: "balance-waiver", when: { field: "balanceCents", checks: [{ op: "gte", value: 150000 }] }, note: "monthly fee waived at a $1,500 balance" };
  const waived = screenDepositProduct(dep((r) => { r.feeWaivers = [waiver]; }), scen());
  report(waived.decision === "eligible" && waived.feeWaivers?.[0]?.met === true, "deposits: a fee waiver whose condition holds is reported as met, and isn't a reason to rule the product out", show(waived) + JSON.stringify(waived.feeWaivers));
  const small = screenDepositProduct(dep((r) => { r.feeWaivers = [waiver]; }), scen({ amountCents: 50000 }));
  report(small.decision === "eligible" && small.feeWaivers?.[0]?.met === false, "deposits: a fee waiver whose condition doesn't hold is reported as not met", JSON.stringify(small.feeWaivers));
}

// ---------------------------------------------------------------- insurance
{
  const fix = load("insurance-product.json").valid as { name: string; record: Record<string, any> }[];
  const ho = (patch: (r: Record<string, any>) => void = () => {}) => { const r = structuredClone(fix.find((x) => x.name === "homeowners")!.record); delete r.risk; patch(r); return InsuranceProduct.parse(r); };
  const fact = (attributeId: string, value: unknown) => ({ value: { attributeId, value }, asOf: "2026-11-15", recordedAt: "2026-11-17T12:00:00Z", source: { kind: "self_reported" }, verification: { status: "unverified" } });
  const household = (person: [string, unknown][], home: [string, unknown][] = []) => Household.parse({ id: "example:hh-ins", income: [], accounts: [],
    people: [{ id: "example:owner", roles: ["insured"], attributes: person.map(([a, v]) => fact(a, v)) }],
    assets: [{ id: "example:home", kind: "property", propertyId: "example:prop-home", address: "Illustrative", fips: "17031", propertyType: "sfr", attributes: home.map(([a, v]) => fact(a, v)),
      valuations: [{ valueCents: 42000000, effectiveDate: "2026-09-01", method: "full_appraisal" }] }] });
  const scen = (over: Record<string, unknown> = {}) => Scenario.parse({ ...EV.insuranceScenario, ...over });
  report(screenInsuranceProduct(ho(), { scenario: scen() }).decision === "eligible", "insurance: the homeowners policy is eligible with nothing more asked");

  // (a) the people a homeowners rule is about are the insured, not drivers
  const violations = { key: "violations", when: { field: "attr:violations_3y", checks: [{ op: "gt", value: 3 }] }, effect: "ineligible" };
  const insuredRule = screenInsuranceProduct(ho((r) => { r.rules = [violations]; }), { scenario: scen(), household: household([["violations_3y", 5]]) });
  report(insuredRule.decision === "ineligible" && insuredRule.messages.some((m) => m.code === "eligibility.rule_ineligible" && m.content.includes("example:owner")),
    "insurance: a homeowners rule about a person runs for the insured (no driver role)", show(insuredRule));
  const insuredQuestion = screenInsuranceProduct(ho((r) => { r.questionnaire = { items: [{ attributeId: "violations_3y", required: true }] }; }), { scenario: scen(), household: household([]) });
  report(needs(insuredQuestion).includes("attr:violations_3y@example:owner"), "insurance: a homeowners person question is asked of the insured", show(insuredQuestion));

  // (b) a rule about the home and a person together uses both subjects' answers
  const mixed = { key: "old-roof-and-violations", when: { join: "and", conditions: [{ field: "attr:roof_age_years", checks: [{ op: "gt", value: 15 }] }, { field: "attr:violations_3y", checks: [{ op: "gt", value: 3 }] }] }, effect: "ineligible" };
  const both = screenInsuranceProduct(ho((r) => { r.rules = [mixed]; }), { scenario: scen(), household: household([["violations_3y", 5]], [["roof_age_years", 18]]) });
  report(both.decision === "ineligible" && codes(both).includes("eligibility.rule_ineligible"), "insurance: a rule about the home and a person is decided from both subjects' answers", show(both));
  const newRoof = screenInsuranceProduct(ho((r) => { r.rules = [mixed]; }), { scenario: scen(), household: household([["violations_3y", 5]], [["roof_age_years", 5]]) });
  report(newRoof.decision === "eligible", "insurance: the same rule passes when the home's answer doesn't match", show(newRoof));
  const noPerson = screenInsuranceProduct(ho((r) => { r.rules = [mixed]; }), { scenario: scen(), household: household([], [["roof_age_years", 18]]) });
  report(needs(noPerson).includes("attr:violations_3y@example:owner"), "insurance: the missing answer is asked of the subject it's about", show(noPerson));

  // (c) caps the rules set are enforced
  const capRule = { key: "amount-cap", when: { field: "state", checks: [{ op: "eq", value: "IL" }] }, effect: "cap", caps: { maxLoanAmountCents: 10000000 } };
  const over = screenInsuranceProduct(ho((r) => { r.rules = [capRule]; }), { scenario: scen({ amountCents: 20000000 }) });
  report(over.decision === "ineligible" && codes(over).includes("eligibility.cap_exceeded"), "insurance: a rule's cap the scenario exceeds rules it out", show(over));
  report(needs(screenInsuranceProduct(ho((r) => { r.rules = [capRule]; }), { scenario: scen() })).includes("loanAmountCents"), "insurance: a capped value that's missing is asked for, not passed");

  // (d) coverage limits set by reference
  const dwelling = (limitCents: number) => [{ kind: "dwelling", limitCents }];
  report(needs(screenInsuranceProduct(ho(), { scenario: scen({ coverages: dwelling(40000000) }) })).includes("replacementCostCents"), "insurance: a dwelling limit set by replacement cost asks for the replacement cost");
  // replacement cost is a floor: a dollar short is out of range, more is fine
  const rc = screenInsuranceProduct(ho(), { scenario: scen({ coverages: dwelling(39999900) }), inputs: { replacementCostCents: 40000000 } });
  report(rc.decision === "ineligible" && codes(rc).includes("eligibility.coverage_out_of_range"), "insurance: a dwelling limit below the replacement cost is out of range", show(rc));
  report(screenInsuranceProduct(ho(), { scenario: scen({ coverages: dwelling(40000100) }), inputs: { replacementCostCents: 40000000 } }).decision === "eligible", "insurance: a dwelling limit a little above the replacement cost is fine");
  report(screenInsuranceProduct(ho(), { scenario: scen({ coverages: dwelling(35000000) }), inputs: { replacementCostCents: 35000000 } }).decision === "eligible", "insurance: a dwelling limit at the replacement cost is in range");
  // a share of the dwelling limit is a ceiling
  const highPp = screenInsuranceProduct(ho(), { scenario: scen({ coverages: [...dwelling(40000000), { kind: "personal_property", limitCents: 30000000 }] }), inputs: { replacementCostCents: 40000000 } });
  report(highPp.decision === "ineligible" && codes(highPp).includes("eligibility.coverage_out_of_range"), "insurance: personal property above 50% of the dwelling limit is out of range", show(highPp));
  report(screenInsuranceProduct(ho(), { scenario: scen({ coverages: [...dwelling(40000000), { kind: "personal_property", limitCents: 10000000 }] }), inputs: { replacementCostCents: 40000000 } }).decision === "eligible",
    "insurance: personal property below 50% of the dwelling limit is fine");
  report(needs(screenInsuranceProduct(ho(), { scenario: scen({ coverages: [{ kind: "personal_property", limitCents: 20000000 }] }) })).includes("coverage:dwelling"), "insurance: a share of the dwelling limit with no dwelling limit asks for it");
  const loanCov = ho((r) => { r.coverages.push({ key: "loan-payoff", kind: "loan_payoff", limitCents: { ref: "loan_amount" } }); });
  report(needs(screenInsuranceProduct(loanCov, { scenario: scen({ coverages: [{ kind: "loan_payoff", limitCents: 20000000 }] }) })).includes("loanAmountCents"), "insurance: a limit set by the loan amount asks for the loan amount");
  report(screenInsuranceProduct(loanCov, { scenario: scen({ amountCents: 25000000, coverages: [{ kind: "loan_payoff", limitCents: 20000000 }] }) }).decision === "ineligible", "insurance: a limit other than the loan amount is out of range");

  // (e) the line wanted
  const { vertical: _, ...noVertical } = EV.insuranceScenario;
  report(needs(screenInsuranceProduct(ho(), { scenario: Scenario.parse(noVertical) })).includes("vertical"), "insurance: a scenario that doesn't say which line it wants is asked");

  // (f) one condition evaluator: an unknown value isn't the value, so ne and not_in hold
  report(questionConditionHolds({ field: "attr:roof_material", checks: [{ op: "ne", value: "metal" }] }, () => undefined)
    && questionConditionHolds({ field: "attr:roof_material", checks: [{ op: "not_in", value: ["metal"] }] }, () => null)
    && !questionConditionHolds({ field: "attr:roof_material", checks: [{ op: "eq", value: "metal" }] }, () => undefined), "questions: ne and not_in hold on an unknown value; eq doesn't");
  const unlessMetal = ho((r) => { r.questionnaire = { items: [{ attributeId: "roof_material", required: true }, { attributeId: "roof_impact_rating", required: true, when: { field: "attr:roof_material", checks: [{ op: "ne", value: "metal" }] } }] }; });
  const asked = screenInsuranceProduct(unlessMetal, { scenario: scen() });
  report(needs(asked).includes("attr:roof_impact_rating"), "insurance: a question asked unless the roof is metal is asked until the roof is known, as planQuestions asks it", show(asked));
  report(!needs(screenInsuranceProduct(unlessMetal, { scenario: scen(), inputs: { "attr:roof_material": "metal" } })).includes("attr:roof_impact_rating"), "insurance: and not asked of a metal roof");

  // (g) currency
  const cad = screenInsuranceProduct(ho((r) => { r.currency = "CAD"; }), { scenario: scen() });
  report(cad.decision === "ineligible" && codes(cad).includes("eligibility.currency_mismatch"), "insurance: a policy in another currency is ruled out", show(cad));
}

// ---------------------------------------------------------------- guideline comparison outside mortgage
{
  const fin = load("financing-product.json").valid as { name: string; record: Record<string, any> }[];
  const auto = (ltvMax: number, rules: unknown[]) => { const r = structuredClone(fin.find((x) => x.name === "cuAuto")!.record); r.collateral[0].ltv = { max: ltvMax }; r.rules = rules; delete r.basedOn; return FinancingProduct.parse(r); };
  const src = { source: { document: "Example Auto Lending Guide", section: "1.1" }, checkedAt: "2026-11-30" };
  const guide = (terms: unknown[], rules: unknown[]) => Guideline.parse({ id: "example:auto-guide", schemaVersion: "0.61.1", version: "1", title: "Example auto guide", vertical: "auto",
    maintainer: "Example Maintainer", effectiveDate: "2026-11-01", terms, rules });
  const lowScore = (cap: number) => ({ key: "low-score", when: { field: "creditScore", checks: [{ op: "lt", value: 600 }] }, effect: "cap", caps: { maxLtv: cap } });
  const g = guide([{ key: "ltv", path: "collateral[kind=vehicle].ltv.max", value: 120, direction: "max", ...src }], [{ ...lowScore(100), ...src }]);
  const cmp = compareRules(auto(110, [lowScore(100)]), g);
  report(cmp.regions.some((r) => r.differences.some((d) => d.cap === "maxLtv" && d.product === 110 && d.guideline === 120 && d.relation === "stricter")),
    "guidelines: an auto product's vehicle LTV limit is compared with an auto guideline's", JSON.stringify(cmp.regions.map((r) => r.summary)));
  const floor = (min: number) => ({ key: "score-floor", when: { field: "creditScore", checks: [{ op: "lt", value: min }] }, effect: "ineligible" });
  const floors = compareRules(auto(125, [floor(550)]), guide([{ key: "ltv", path: "collateral[kind=vehicle].ltv.max", value: 125, direction: "max", ...src }], [{ ...floor(500), ...src }]));
  report(floors.differences.length > 0 && floors.differences.every((d) => !("units" in d.cell)) && floors.regions.every((r) => !r.summary.includes("units")),
    "guidelines: an auto comparison has no mortgage unit dimension", JSON.stringify(floors.regions.map((r) => r.summary)));
  const vehicleLtvRule = compareRules(auto(125, [{ key: "ltv-110", when: { field: "vehicleLtv", checks: [{ op: "gt", value: 110 }] }, effect: "ineligible" }]),
    guide([{ key: "ltv", path: "collateral[kind=vehicle].ltv.max", value: 125, direction: "max", ...src }], [{ ...lowScore(125), ...src }]));
  report(vehicleLtvRule.regions.some((r) => r.differences.some((d) => d.cap === "maxLtv" && d.product === 110 && d.relation === "stricter")),
    "guidelines: \"ineligible above 110% vehicle LTV\" compares as a 110% LTV cap", JSON.stringify(vehicleLtvRule.regions.map((r) => r.summary)));
}
{
  // a cash-out cap has no term in a product, so a guideline term at a made-up path isn't read as one
  const fin = load("financing-product.json").valid as { name: string; record: Record<string, any> }[];
  const fannie = Guideline.parse(JSON.parse(readFileSync("registry/guidelines/fannie-mae-du.json", "utf8")));
  const withTerm = Guideline.parse({ ...fannie, terms: [...fannie.terms, { key: "cash-out-cents", path: "terms.maxCashOutCents", value: 30000000, direction: "max", source: { document: "Example", section: "1" }, checkedAt: "2026-11-30" }] });
  const rule = { key: "cash-out-cap", when: { field: "purpose", checks: [{ op: "eq", value: "cash_out_refi" }] }, effect: "cap", caps: { maxCashOutCents: 50000000 } };
  const p = FinancingProduct.parse({ ...fin.find((x) => x.name === "conventionalWithOverlay")!.record, rules: [rule] });
  const cmp = compareRules(p, withTerm);
  report(!cmp.differences.some((d) => d.differences.some((x) => x.cap === "maxCashOutCents" && x.guideline === 30000000)), "guidelines: maxCashOutCents isn't read from a product path that doesn't exist", JSON.stringify(cmp.regions.map((r) => r.summary)).slice(0, 300));
}

// ---------------------------------------------------------------- 0.100.0: evaluateCondition, and the fields pricing rules test
{
  const ami = (publisher: string, cents: number) => LimitTable.parse({ id: `pfp:example-${publisher.toLowerCase().replace(/ /g, "-")}-ami`, schemaVersion: "0.100.0", limit: "area_median_income", keyedBy: "census_tract", publisher,
    effectiveFrom: "2026-01-01", source: { document: "Example table", section: "1" }, checkedAt: "2026-12-25", amountsCents: { "17031010100": cents } });
  const limits = [ami("Fannie Mae", 10000000), ami("Freddie Mac", 12500000)];
  const scenario = Scenario.parse({ ...EV.baseScenario, asOf: "2026-12-25", annualIncomeCents: 8000001, geo: { state: "IL", county: "17031", tract: "17031010100" },
    borrower: { firstTimeBuyer: true, vaFirstUse: false, vaFundingFeeExempt: true } });
  const ctx: Context = { scenario, limits };
  const fannie = getField(ctx, "incomePctOfAmiFannieMae"), freddie = getField(ctx, "incomePctOfAmiFreddieMac");
  report(fannie.value === 80.001 && freddie.value === 64.001, "incomePctOfAmi: each field divides by its own publisher's tract AMI, rounded up", `${fannie.value} ${freddie.value}`);
  report(getField({ scenario, limits: [limits[1]] }, "incomePctOfAmiFannieMae").value === undefined, "incomePctOfAmi: no Fannie Mae table means unknown, never another publisher's AMI");
  report(getField({ scenario, limits: [], inputs: { incomePctOfAmiFannieMae: 75 } }, "incomePctOfAmiFannieMae").value === 75, "incomePctOfAmi: a caller's computed value is used when there's no table");
  report(getField(ctx, "vaFirstUse").value === false && getField(ctx, "vaFundingFeeExempt").value === true, "vaFirstUse and vaFundingFeeExempt read from scenario.borrower");

  // selfEmployed: stated, or derived from the borrowers' income
  const household = Household.parse(JSON.parse(readFileSync("conformance/household.json", "utf8")).valid[0].record);
  const borrowerId = household.people.find((p) => p.roles.some((r) => r === "borrower"))!.id;
  const withKind = (kind: "wage" | "self_employment") => ({ ...household, income: [{ personId: borrowerId, kind, monthlyCents: household.income[0].monthlyCents }] });
  report(getField({ household: withKind("self_employment") } as Context, "selfEmployed").value === true, "selfEmployed: derived from a borrower's self-employment income");
  report(getField({ household: withKind("wage") } as Context, "selfEmployed").value === false, "selfEmployed: false when the borrowers' income is all wages");
  report(getField({ scenario: Scenario.parse({ ...EV.baseScenario, borrower: { selfEmployed: true } }) }, "selfEmployed").value === true, "selfEmployed: stated in the scenario");

  // evaluateCondition: one condition, a group, an unknown, and one cache across a table
  const waiver: ConditionT = { field: "incomePctOfAmiFannieMae", checks: [{ op: "lte", value: 100 }] };
  const group = ConditionGroup.parse({ join: "and", conditions: [waiver, { field: "firstTimeBuyer", checks: [{ op: "eq", value: true }] }] });
  const cache = new Map();
  const a = evaluateCondition(waiver, ctx, cache), b = evaluateCondition(group, ctx, cache);
  report(a.result === true && b.result === true && b.fieldsUsed.map((u) => u.field).join() === "incomePctOfAmiFannieMae,firstTimeBuyer", "evaluateCondition: a condition and a group, with the fields used", JSON.stringify(b));
  report(cache.has("incomePctOfAmiFannieMae") && cache.get("incomePctOfAmiFannieMae") === a.fieldsUsed[0], "evaluateCondition: a shared cache resolves each field once");
  const op: CheckOp = "gt";
  report(evaluateCondition({ field: "selfEmployed", checks: [{ op: "eq", value: true }] }, ctx).result === "unknown"
    && evaluateCondition({ join: "or", conditions: [{ field: "selfEmployed", checks: [{ op: "eq", value: true }] }, { field: "annualIncomeCents", checks: [{ op, value: 1 }] }] }, ctx).result === true,
    "evaluateCondition: a missing value is unknown, and an or-group with a true branch is true");

  // priceAdjustmentsFor: what applies, what a waiver takes off, and what's unknown
  const product = FinancingProduct.parse((load("financing-product.json").valid as { name: string; record: unknown }[]).find((x) => x.name === "conventionalPriceAdjustments")!.record);
  const condo = (firstTimeBuyer: boolean) => ({ scenario: Scenario.parse({ ...EV.baseScenario, asOf: "2026-12-25", purpose: "purchase", amountCents: 32000000, creditScore: { score: 690, pull: "soft" },
    annualIncomeCents: 9000000, geo: { state: "IL", county: "17031", tract: "17031010100" }, borrower: { firstTimeBuyer, selfEmployed: false },
    collateral: [{ kind: "property", propertyType: "condo", purchasePriceCents: 40000000, appraisedValueCents: 40000000 }] }), limits } as Context);
  const plain = priceAdjustmentsFor(product.priceAdjustments, condo(false));
  report(plain.pointsDelta === 2 && plain.rateDelta === 0 && plain.applied.map((a) => a.key).join() === "condo-ltv-75,score-680-699-ltv-80" && plain.unknown.length === 0,
    "priceAdjustmentsFor: matching agency adjustments add up, in the borrower's direction", JSON.stringify(plain));
  const waived = priceAdjustmentsFor(product.priceAdjustments, condo(true));
  report(waived.pointsDelta === 0 && waived.applied.filter((a) => a.waived).every((a) => a.waivedBy === "first-time-buyer-waiver") && waived.applied.filter((a) => a.waived).length === 2,
    "priceAdjustmentsFor: an agency waiver takes off the agency adjustments, and says so", JSON.stringify(waived.applied));
  report(waived.applied.every((a) => PriceAdjustment.safeParse(a).success), "priceAdjustmentsFor: what it lists is a valid quote price adjustment");
  const noIncome = priceAdjustmentsFor(product.priceAdjustments, { ...condo(true), scenario: { ...(condo(true).scenario as object), annualIncomeCents: undefined } } as Context);
  report(noIncome.unknown.some((u) => u.key === "first-time-buyer-waiver" && u.needs.includes("annualIncomeCents")) && noIncome.pointsDelta === 2,
    "priceAdjustmentsFor: an undecided waiver is unknown, with the field to ask for, and takes nothing off", JSON.stringify(noIncome.unknown));
}

// ---------------------------------------------------------------- 0.101.0: what an anonymous scenario can carry
{
  const sc = Scenario.parse((load("scenario.json").valid as { name: string; record: unknown }[]).find((x) => x.name === "refinanceWithLienAndAttributes")!.record);
  const ctx: Context = { scenario: sc };
  const roof = evaluateCondition({ field: "attr:roof_age_years", checks: [{ op: "lte", value: 15 }] }, ctx);
  report(roof.result === true && roof.fieldsUsed[0].from === "scenario.attributes[attributeId=roof_age_years]", "scenario attributes: a rule reads attr:<id> from the scenario", JSON.stringify(roof));
  report(evaluateCondition({ field: "attr:roof_age_years", checks: [{ op: "lte", value: 15 }] }, { scenario: sc, inputs: { "attr:roof_age_years": 20 } }).result === false, "scenario attributes: a caller's input still wins");
  report(getField(ctx, "firstLienRate").value === 7.125 && getField(ctx, "firstLienRemainingTermMonths").value === 330 && getField(ctx, "lockDays").value === 45, "firstLien rate and term, and lockDays, resolve from the scenario");
  const byCbsa = checkGeography(GeoEligibility.parse({ include: [{ kind: "cbsa", code: "16980" }] }), (f) => getField(ctx, f), ctx);
  const elsewhere = checkGeography(GeoEligibility.parse({ include: [{ kind: "cbsa", code: "31080" }] }), (f) => getField(ctx, f), ctx);
  report(!byCbsa.blocked && byCbsa.needs.length === 0, "geography: a scenario's CBSA decides a CBSA-offered product", JSON.stringify(byCbsa));
  report(!!elsewhere.blocked && elsewhere.needs.length === 0, "geography: another CBSA is refused, not asked for", JSON.stringify(elsewhere));
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
