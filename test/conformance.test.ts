/**
 * Conformance suite. Fixtures in conformance/ are language-neutral JSON; this runner checks the
 * TypeScript reference implementation against them, plus drift guards and JSON Schema quality checks.
 * Exit code 1 on any unexpected result.
 */
import { z } from "zod";
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
const upToDate = (path: string, text: string) => {
  if (process.env.UPDATE_EXAMPLES) { mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true }); writeFileSync(path, text); return true; }
  return existsSync(path) && readFileSync(path, "utf8") === text;
};
import { ROOTS } from "../src/roots";
import { AttributeValue, Attribute, EligibilityRule, CREDIT_EVENTS, FactSource } from "../src/core/primitives";
import { creditEventField } from "../src/engine/productChecks";
import { screenFinancingProduct, evaluateRules, type Evaluation } from "../src/engine/evaluate";
import { FIELDS, FIELD_IDS, SCENARIO_CONTEXT_FIELDS, type FieldDef } from "../src/core/fields";
import { CondoProject } from "../src/core/shopper";
import { Quote } from "../src/core/quote";
import { VariableRate, rateAtReset } from "../src/core/referenceIndex";
import { Institution, License, licenseIssues } from "../src/core/institution";
import { FinancingProduct, type FinancingProductT } from "../src/core/financingProduct";
import { sba504Contribution, sbaFiscalYear, sbaUpfrontFee } from "../src/engine/sba";
import { DepositProduct } from "../src/core/depositProduct";
import { Instrument } from "../src/core/instrument";
import { Household, Scenario } from "../src/core/shopper";
import { Order, orderIssues } from "../src/extensions/action";
import { Rating, RatingMethodology, ratingIssues } from "../src/extensions/rating";
import { InsuranceProduct } from "../src/extensions/insurance";
import { QuestionSet, resolveQuestionnaire, type QuestionSetT } from "../src/extensions/questionSets";
import { GUIDELINES, QUESTION_SETS, REGISTRY_LIMITS } from "../src/registryData";
import { screenInsuranceProduct } from "../src/engine/insurance";
import { deductibleCents } from "../src/core/propertyInsurance";
import { REGISTRY, checkAttributeValue, checkReferences, checkStateUse, planQuestions, NOT_COLLECTED, LENDING_PROHIBITED, type Subject } from "../src/extensions/attributeRegistry";
import { regulatoryIssues } from "../src/rules/usRegulatory";
import { referenceIssues } from "../src/checks/references";
import { financingToSchemaOrg, depositToSchemaOrg, instrumentToSchemaOrg } from "../src/mappings/schemaOrg";
import { jsonSchemas } from "../scripts/build-json-schema";
import { fieldsMarkdown } from "../scripts/build-docs";
import { getField } from "../src/engine/evaluate";
import { SCHEMA_VERSION } from "../src/core/primitives";
import { estimateCardRewards, annualSpendByCategory, avgMonthlyDeposits, nsfCount, avgMonthlyRecurringDebt, lowBalance } from "../src/engine/transactions";
import { ruleIssues } from "../src/engine/ruleCheck";
import { Guideline } from "../src/core/guideline";
import { LimitTable, type LimitTableT } from "../src/core/limits";
import { lookupLimit } from "../src/engine/limits";
import { canonicalHash } from "../src/protocol/mandates";
import { screenDepositProduct } from "../src/engine/deposits";
import { ComparisonTooLarge, compareRules, compareToGuideline, guidelineIssues, overlays } from "../src/engine/guidelines";
import { fromFdxTransaction } from "../src/mappings/fdx";
import { fromPlaidTransaction } from "../src/mappings/plaid";
import { Transaction } from "../src/core/shopper";
import { termChanges } from "../src/engine/termChanges";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => {
  ok ? passes++ : failures++;
  if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`);
};
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));

/** Keys present in the input but missing after parsing: unknown or misspelled fields. */
function droppedKeys(input: unknown, output: unknown, path = ""): string[] {
  if (Array.isArray(input) && Array.isArray(output)) return input.flatMap((x, i) => droppedKeys(x, output[i], `${path}[${i}]`));
  if (input && typeof input === "object" && output && typeof output === "object" && !Array.isArray(input)) {
    return Object.entries(input as Record<string, unknown>).flatMap(([k, v]) =>
      k in (output as Record<string, unknown>) ? droppedKeys(v, (output as Record<string, unknown>)[k], `${path}.${k}`)
        : v === undefined ? [] : [`${path}.${k}`]);
  }
  return [];
}

// 1. Record fixtures: valid ones parse with no dropped keys; invalid ones fail.
const roots = ROOTS as Record<string, { schema: z.ZodType }>;
for (const file of readdirSync("conformance").filter((f) => f.endsWith(".json"))) {
  const name = file.replace(".json", "");
  if (!roots[name]) continue;
  const { valid = [], invalid = [] } = load(file);
  for (const c of valid) {
    const r = roots[name].schema.safeParse(c.record);
    const dropped = r.success ? droppedKeys(c.record, r.data) : [];
    report(r.success && dropped.length === 0, `${name} valid: ${c.name}`,
      !r.success ? r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : dropped.length ? `unknown keys ${dropped.join(", ")}` : "");
  }
  // an invalid fixture may name the issue it fails on, by path (or message): failing for some other reason doesn't count
  for (const c of invalid as { name: string; record: unknown; expectIssue?: string }[]) {
    const r = roots[name].schema.safeParse(c.record);
    const issues = r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    report(!r.success && (!c.expectIssue || issues.some((x) => x.includes(c.expectIssue!))), `${name} invalid: ${c.name}`, c.expectIssue && !r.success ? `wanted ${c.expectIssue}, got ${issues.join("; ")}` : "");
  }
}
// every record type has fixtures, and every fixture file shows at least one record that passes
const noValid = Object.keys(roots).filter((name) => !existsSync(`conformance/${name}.json`) || !(load(`${name}.json`).valid?.length > 0));
report(noValid.length === 0, "fixtures: every record type has a fixture file with at least one valid record", noValid.join(", "));
const fixtureFiles = readdirSync("conformance").filter((f) => f.endsWith(".json")).map((f) => [f, load(f)] as const);
const casesWithoutValid = fixtureFiles.filter(([, fx]) => Array.isArray(fx) ? fx.length === 0 || (fx.some((c) => c.expect === "invalid") && !fx.some((c) => c.expect === "valid"))
  : ("valid" in fx || "invalid" in fx) && !(fx.valid?.length > 0)).map(([f]) => f);
report(casesWithoutValid.length === 0, "fixtures: every conformance file has at least one valid case", casesWithoutValid.join(", "));

/** An invalid case that names the issue it expects (expectIssue) fails on that issue, not on some other. */
const expected = (c: { expect: string; expectIssue?: string }, issues: string[]) =>
  c.expect === "valid" ? issues.length === 0 : issues.length > 0 && (!c.expectIssue || issues.some((x) => x.includes(c.expectIssue!)));

// 2. Orders against their instruments.
for (const c of load("orders.json")) {
  const o = Order.safeParse(c.order);
  const issues = o.success ? orderIssues(o.data, Instrument.parse(c.instrument)) : ["order shape"];
  report(expected(c, issues), `order ${c.expect}: ${c.name}`, `${c.expectIssue ? `wanted ${c.expectIssue}, got ` : ""}${issues.join("; ")}`);
}

// 3. Ratings against an example methodology.
const methods = [RatingMethodology.parse(load("rating-methodology.json").valid[0].record)];
for (const c of load("ratings.json")) {
  const issues = ratingIssues(Rating.parse(c.rating), methods);
  report(expected(c, issues), `rating ${c.expect}: ${c.name}`, `${c.expectIssue ? `wanted ${c.expectIssue}, got ` : ""}${issues.join("; ")}`);
}

// 4. Licenses.
const L = load("licenses.json");
const lic = L.licenses.map((x: unknown) => License.parse(x));
const inst = (id: string) => Institution.parse(L.institutions.find((i: { id: string }) => i.id === id));
const licenseCases: [string, string[], boolean][] = [
  ["broker and loan officer in IL", licenseIssues(inst("example:inst_chicago_broker"), "mortgage_broker", "IL", "2026-11-17", lic, { id: "example:lo_jane", activity: "mortgage_loan_originator" }), true],
  ["broker in WI, license expired", licenseIssues(inst("example:inst_chicago_broker"), "mortgage_broker", "WI", "2026-11-17", lic), false],
  ["broker in IL, unlicensed loan officer", licenseIssues(inst("example:inst_chicago_broker"), "mortgage_broker", "IL", "2026-11-17", lic, { id: "example:lo_unknown", activity: "mortgage_loan_originator" }), false],
  ["national bank anywhere (federal exemption)", licenseIssues(inst("example:inst_first_bank"), "mortgage_lender", "TX", "2026-11-17", lic, { id: "example:lo_bank", activity: "mortgage_loan_originator" }), true],
  ["a depository's loan officer with no NMLS registration (0.90.0)", licenseIssues(inst("example:inst_first_bank"), "mortgage_lender", "TX", "2026-11-17", lic, { id: "example:lo_unregistered", activity: "mortgage_loan_originator" }), false],
  ["agency and agent, auto in IL", licenseIssues(inst("example:inst_lakeside_agency"), "insurance_producer", "IL", "2026-11-17", lic, { id: "example:agent_sam", activity: "insurance_producer", lines: ["property", "casualty"] }, ["property", "casualty"]), true],
  ["agency selling annuities without authority", licenseIssues(inst("example:inst_lakeside_agency"), "insurance_producer", "IL", "2026-11-17", lic, undefined, ["variable_life_annuity"]), false],
];
for (const [label, issues, allowed] of licenseCases) report((issues.length === 0) === allowed, `license: ${label}`, issues.join("; "));

// 5. Regulatory reference rules (opt-in, sourced).
for (const c of load("regulatory.json")) {
  const ids = regulatoryIssues(FinancingProduct.parse(c.record), c.asOf).map((i) => i.ruleId).sort();
  report(JSON.stringify(ids) === JSON.stringify([...c.expectRuleIds].sort()), `regulatory: ${c.name}`, ids.join(", "));
}

// 6. Attribute registry, questionnaires, per-subject planning, state gating (illustrative prohibition in a test copy).
const AV = load("attribute-values.json");
report(checkAttributeValue(REGISTRY, AttributeValue.parse(AV.enumValue)).length > 0, "attribute: invalid enum value rejected");
report(checkAttributeValue(REGISTRY, AttributeValue.parse(AV.fractionalCount)).length > 0, "attribute: a count is a whole number (2.5 claims refused)");
report(checkAttributeValue(REGISTRY, AttributeValue.parse(AV.wholeCount)).length === 0, "attribute: a whole count passes");
report(checkReferences(REGISTRY, "financing", AV.financingRuleOnInsuranceAttr).length > 0, "attribute: insurance attribute in a lending rule rejected");
report(checkReferences(REGISTRY, "insurance", AV.unknownAttrRule).length > 0, "attribute: unknown attribute rejected");
// 0.77.0: special values, the method beside an accuracy figure, and regulated determinations naming their document
const est = (attributeId: string, value: unknown, extra: Record<string, unknown> = {}) => ({ value: { attributeId, value, ...extra }, asOf: "2026-12-16", recordedAt: "2026-12-16T12:00:00Z",
  source: { kind: "third_party_estimate", provider: "example property data" }, verification: { status: "unverified" } });
report(checkAttributeValue(REGISTRY, AttributeValue.parse(est("roof_aspect_deg", "flat"))).length === 0, "attribute: a number attribute takes its special value (a flat roof)");
report(checkAttributeValue(REGISTRY, AttributeValue.parse(est("roof_aspect_deg", "north"))).length > 0, "attribute: a word that isn't a special value is refused");
report(checkAttributeValue(REGISTRY, AttributeValue.parse(est("roof_aspect_deg", -1))).length > 0, "attribute: -1 for 'not computed' is out of range, so a provider leaves the value out");
report(checkAttributeValue(REGISTRY, AttributeValue.parse(est("flood_zone", "OPEN WATER"))).length === 0, "attribute: FEMA's OPEN WATER is a flood zone value of its own");
report(!AttributeValue.safeParse(est("lot_slope_deg", 4, { accuracy: { figure: 0.9, metric: "r2" } })).success, "attribute: an accuracy figure carries its method");
report(AttributeValue.safeParse(est("lot_slope_deg", 4, { accuracy: { figure: 0.9, metric: "r2", method: "cross_validated", scope: "17031" } })).success, "attribute: an accuracy figure with its method and scope is accepted");
report(!AttributeValue.safeParse({ ...est("flood_zone", "AE"), source: { kind: "regulated_determination" } }).success, "attribute: a regulated determination names its document");
report(!FactSource.safeParse({ kind: "regulated_determination", ref: " " }).success && FactSource.safeParse({ kind: "regulated_determination", ref: "doc:sfhd-1" }).success,
  "fact source: every regulated determination, on any fact, names its document");
report(REGISTRY.filter((a) => a.regulatedBy).every((a) => a.caveat), "attribute lint: an attribute a regulated document settles says so in its caveat");
report(REGISTRY.every((a) => !NOT_COLLECTED.test(a.id)), "attribute lint: nothing in the never-collected list");
report(REGISTRY.filter((a) => a.usableIn.includes("financing")).every((a) => !LENDING_PROHIBITED.test(a.id)), "attribute lint: no prohibited lending basis usable in financing");
const ins = load("insurance-product.json").valid;
const hh = Household.parse(load("household.json").valid.find((c: { name: string }) => c.name === "household2").record);
const home = InsuranceProduct.parse(ins.find((c: { name: string }) => c.name === "homeownersWithQuestions").record);
const auto = InsuranceProduct.parse(ins.find((c: { name: string }) => c.name === "illinoisAuto").record);
const subjects: Subject[] = [
  ...hh.people.map((p) => ({ ref: p.id, kind: "person" as const, roles: p.roles, known: new Map(p.attributes.map((v) => [v.value.attributeId, v.value.value] as [string, unknown])) })),
  ...hh.assets.map((a) => ({ ref: a.id, kind: (a.kind === "property" ? "property" : "vehicle") as Subject["kind"], known: new Map(a.attributes.map((v) => [v.value.attributeId, v.value.value] as [string, unknown])) })),
];
// State rules come from state question sets with their sources. "ZZ" is an illustrative state, not a real one's law.
const SETS: QuestionSetT[] = [...QUESTION_SETS, ...load("question-set.json").valid.map((c: { record: unknown }) => QuestionSet.parse(c.record))];
const plan = (st: string) => planQuestions(REGISTRY, [home.questionnaire!, auto.questionnaire!], subjects, st, SETS);
const act = (st: string, ref: string, id: string) => plan(st).find((p) => p.subjectRef === ref && p.attributeId === id)?.action;
report(act("IL", "example:d1", "years_licensed") === "known" && ["prefill", "ask"].includes(act("IL", "example:d2", "years_licensed") ?? ""), "plan: per subject (driver 1 known, driver 2 needed)");
report(act("ZZ", "example:d1", "marital_status") === "not_permitted_in_state", "plan: a question the state's set prohibits is not asked there");
report(act("IL", "example:d1", "marital_status") !== "not_permitted_in_state", "plan: the same question is asked where it's allowed");
report(checkStateUse(SETS, ["ZZ"], [], auto.questionnaire).some((i) => i.message.includes("marital_status") && i.message.includes("needs counsel review")),
  "state gating: a product asking a prohibited question in a state it's offered in is flagged, with the source and review status");

// Question sets: every question is registered and usable in insurance; products resolve per state.
for (const s of SETS) {
  const bad = [...s.items.map((i) => i.attributeId), ...s.adds.map((a) => a.item.attributeId), ...s.removes.map((r) => r.attributeId)]
    .filter((id) => !REGISTRY.some((a) => a.id === id && a.usableIn.includes("insurance")));
  report(bad.length === 0, `question set: ${s.id} asks only registered insurance questions`, bad.join(", "));
}
report(QUESTION_SETS.every((s) => s.items.every((i) => !["sex", "marital_status"].includes(i.attributeId))), "question sets: national sets leave out questions some states prohibit");
const onSet = InsuranceProduct.parse(ins.find((c: { name: string }) => c.name === "homeownersOnSet").record);
const rIL = resolveQuestionnaire(onSet.questionnaire, SETS, "IL");
report(rIL.items.some((i) => i.attributeId === "flood_zone") && !rIL.items.some((i) => i.attributeId === "distance_to_fire_station_mi")
  && rIL.items.some((i) => i.attributeId === "x_prairie:trampoline_on_premises") && rIL.issues.length === 0,
  "questionnaire: the set's questions, less what the product omits, plus its own", JSON.stringify(rIL));
const autoOnSet = InsuranceProduct.parse(ins.find((c: { name: string }) => c.name === "autoOnSet").record);
const rZZ = resolveQuestionnaire(autoOnSet.questionnaire, SETS, "ZZ"), rAutoIL = resolveQuestionnaire(autoOnSet.questionnaire, SETS, "IL");
report(rZZ.items.find((i) => i.attributeId === "anti_theft_device")?.required === true && rAutoIL.items.find((i) => i.attributeId === "anti_theft_device")?.required === false,
  "questionnaire: a state's added question replaces the national version (optional becomes required in ZZ)");
const EV_INS_SCENARIO = load("evaluator.json").insuranceScenario;
// The homeowners state sets (FL, TX, CA): each cites its statute, is awaiting counsel review, and adds its state's questions.
{
  const homeSets = QUESTION_SETS.filter((s) => s.scope === "state" && s.basedOn?.setId === "pfp:homeowners");
  report(["CA", "FL", "TX"].every((st) => homeSets.some((s) => s.state === st)), "question sets: homeowners state sets for FL, TX and CA ship in the registry");
  report(homeSets.every((s) => s.adds.every((a) => a.source.url && a.checkedAt === "2026-12-02" && a.reviewStatus === "needs_counsel_review" && a.reason === "material")),
    "question sets: every homeowners state difference cites its statute with a URL, the date checked, and awaits counsel review");
  const asked = (st: string) => resolveQuestionnaire(onSet.questionnaire, SETS, st).items;
  report(asked("FL").some((i) => i.attributeId === "hurricane_deductible_option" && !i.required) && !asked("IL").some((i) => i.attributeId === "hurricane_deductible_option"),
    "question sets: Florida offers a choice of hurricane deductible (s. 627.701(3)), optional to answer; Illinois doesn't ask it");
  report(asked("TX").some((i) => i.attributeId === "twia_catastrophe_area" && i.required) && asked("TX").some((i) => i.attributeId === "windstorm_certificate_of_compliance" && !!i.when),
    "question sets: Texas asks whether the home is in a windstorm catastrophe area, and then whether it has a certificate of compliance (ch. 2210)");
  report(asked("CA").some((i) => i.attributeId === "earthquake_coverage_offer" && i.required) && resolveQuestionnaire(onSet.questionnaire, SETS, "CA").issues.length === 0,
    "question sets: California asks whether the shopper accepts the earthquake coverage it must offer (s. 10081)");
  // the certificate is asked only for a home in a catastrophe area
  const txProduct = { ...structuredClone(onSet), geo: { include: [{ kind: "state" as const, code: "TX" }] } };
  const txScreen = (inputs: Record<string, unknown>) => screenInsuranceProduct(txProduct, { scenario: Scenario.parse({ ...EV_INS_SCENARIO, geo: { state: "TX", county: "48167" } }), inputs }, SETS);
  const needs = (r: ReturnType<typeof txScreen>) => r.messages.filter((m) => m.code === "eligibility.needs_field").map((m) => String(m.field));
  report(needs(txScreen({ "attr:twia_catastrophe_area": true })).includes("attr:windstorm_certificate_of_compliance") && !needs(txScreen({ "attr:twia_catastrophe_area": false })).includes("attr:windstorm_certificate_of_compliance"),
    "question sets: Texas asks for the certificate of compliance only in a catastrophe area");
}
// Percentage deductibles in whole cents: basis points, rounded half up to the cent, raised to the minimum.
report(deductibleCents({ pctOfDwelling: 2 }, 33333333) === 666667 && deductibleCents({ pctOfDwelling: 2.5 }, 12345679) === 308642
  && deductibleCents({ pctOfDwelling: 1 }, 50) === 1 && deductibleCents({ pctOfDwelling: 2, minCents: 50000 }, 1000000) === 50000
  && deductibleCents({ amountCents: 100000 }) === 100000 && deductibleCents({ pctOfDwelling: 2 }) === undefined,
  "deductibles: a percentage of the dwelling limit comes to whole cents (2% of $333,333.33 is $6,666.67), at least the minimum, and unknown without the limit");
{
  // a percentage whose minimum is above the shopper's maximum fails even without the dwelling limit
  const fl = InsuranceProduct.parse(ins.find((c: { name: string }) => c.name === "floridaPerilDeductibles").record);
  const onlyTwoPct = { ...fl, deductibles: fl.deductibles!.filter((d) => d.key === "hurricane-2pct" || d.peril !== "hurricane") };
  const r = screenInsuranceProduct(onlyTwoPct, { scenario: Scenario.parse({ ...EV_INS_SCENARIO, geo: { state: "FL", county: "12086" }, maxDeductibles: [{ peril: "hurricane", maxCents: 40000 }] }) });
  report(r.decision === "ineligible" && r.messages.some((m) => m.code === "eligibility.coverage_out_of_range" && m.content?.includes("$500")),
    "deductibles: a 2% hurricane deductible with a $500 minimum is above a $400 maximum, whatever the dwelling limit", JSON.stringify(r.messages));
}
{ // 0.90.0: an ex-wind policy has no windstorm deductible to fall back on; the peril isn't covered, and that's said
  const fl = InsuranceProduct.parse(ins.find((c: { name: string }) => c.name === "floridaPerilDeductibles").record);
  const exWind = { ...fl, deductibles: fl.deductibles!.filter((d) => !["hurricane", "named_storm", "wind_hail"].includes(d.peril)), exclusions: [{ code: "windstorm", name: "Windstorm and hail" }] };
  const r = screenInsuranceProduct(exWind, { scenario: Scenario.parse({ ...EV_INS_SCENARIO, geo: { state: "FL", county: "12086" }, maxDeductibles: [{ peril: "hurricane", maxCents: 40000 }] }) });
  report(!r.messages.some((m) => m.code === "eligibility.coverage_out_of_range") && r.messages.some((m) => m.code === "eligibility.not_checked" && m.content.includes("excludes windstorm")),
    "deductibles: an ex-wind policy isn't judged by its all-other-perils deductible for a hurricane; it says windstorm needs separate coverage (0.90.0)", JSON.stringify(r.messages.map((m) => m.content)));
}
report(!rZZ.items.some((i) => i.attributeId === "marital_status") && rZZ.dropped.some((d) => d.attributeId === "marital_status")
  && rAutoIL.items.some((i) => i.attributeId === "marital_status"), "questionnaire: a carrier's own question is dropped where the state prohibits it, and kept elsewhere");
report(resolveQuestionnaire({ ...autoOnSet.questionnaire!, basedOn: { setId: "pfp:auto", version: "2025-01" } }, SETS, "IL").issues.some((i) => i.includes("version")),
  "questionnaire: following an old version of a set is reported");
{ // 0.90.0: a rule on an attribute the state prohibits isn't applied there, even with an answer to hand
  const ruled = InsuranceProduct.parse({ ...ins.find((c: { name: string }) => c.name === "autoOnSet").record,
    rules: [{ key: "single-decline", when: { field: "attr:marital_status", checks: [{ op: "eq", value: "single" }] }, effect: "ineligible" }] });
  const screenIn = (state: string) => screenInsuranceProduct(ruled, { scenario: Scenario.parse({ ...EV_INS_SCENARIO, geo: { state } }), inputs: { "attr:marital_status": "single" } }, SETS);
  const zz = screenIn("ZZ"), il = screenIn("IL");
  report(!zz.messages.some((m) => m.code === "eligibility.rule_ineligible") && zz.messages.some((m) => m.code === "eligibility.not_checked" && m.content.includes("single-decline"))
    && il.messages.some((m) => m.code === "eligibility.rule_ineligible"), "insurance: a rule on marital status isn't applied where the state prohibits it, and is elsewhere (0.90.0)",
    JSON.stringify(zz.messages.map((m) => m.code)));
}

// 7. Field dictionary: every path exists in the published schemas; every field has a source; every scenario field is used.
const schemaFor: Record<string, Record<string, unknown>> = {
  scenario: z.toJSONSchema(Scenario, { io: "input", unrepresentable: "any" }) as Record<string, unknown>,
  household: z.toJSONSchema(Household, { io: "input", unrepresentable: "any" }) as Record<string, unknown>,
  condoProject: z.toJSONSchema(CondoProject, { io: "input", unrepresentable: "any" }) as Record<string, unknown>,
  quote: z.toJSONSchema(Quote, { io: "input", unrepresentable: "any" }) as Record<string, unknown>,
};
const deref = (root: Record<string, unknown>, n: unknown): Record<string, unknown> => {
  const r = (n as Record<string, unknown>)?.$ref as string | undefined;
  if (!r) return n as Record<string, unknown>;
  return r.split("/").slice(1).reduce((o: unknown, k) => (o as Record<string, unknown>)[k], root) as Record<string, unknown>;
};
const hasPath = (root: Record<string, unknown>, node: unknown, segs: string[]): boolean => {
  const n = deref(root, node);
  if (!segs.length) return true;
  for (const alt of ["anyOf", "oneOf", "allOf"]) if (Array.isArray(n?.[alt])) return (n[alt] as unknown[]).some((b) => hasPath(root, b, segs));
  const [head, ...rest] = segs;
  const isArr = head.includes("["), key = head.replace(/\[.*$/, "");
  const child = (n?.properties as Record<string, unknown> | undefined)?.[key];
  if (!child) return false;
  const c = deref(root, child);
  return hasPath(root, isArr ? (c.items ?? c) : c, rest);
};
const allPaths = Object.values(FIELDS as Record<string, FieldDef>).flatMap((d) => [...(d.resolve ?? []), ...(d.inputs ?? []).filter((x) => x.includes("."))]);
const badPaths = allPaths.filter((p) => {
  const [root, ...segs] = p.split(/\.(?![^\[]*\])/);
  return !schemaFor[root] || !hasPath(schemaFor[root], schemaFor[root], segs);
});
report(badPaths.length === 0, "fields: every resolution path exists in the published schemas", badPaths.join(", "));
report(Object.values(FIELDS as Record<string, FieldDef>).every((d) => d.resolve || d.derive || d.provided), "fields: every field resolves, derives, or is provided");
const usedTop = new Set([
  ...allPaths.filter((p) => p.startsWith("scenario.")).map((p) => p.split(".")[1].replace(/\[.*$/, "")),
  ...allPaths.flatMap((p) => [...p.matchAll(/\$scenario\.([A-Za-z]+)/g)].map((m) => m[1])),   // used inside selectors
]);
const unused = Object.keys(schemaFor.scenario.properties as object).filter((k) => !usedTop.has(k) && !SCENARIO_CONTEXT_FIELDS.includes(k));
report(unused.length === 0, "fields: every scenario field feeds a field or is declared context", unused.join(", "));

// 8. Fair lending lint on fields.
const prohibited = /race|color|religion|national|origin|sex|gender|marital|public_?assistance|ethnic|disabilit|familial/i;
report(FIELD_IDS.every((f) => !prohibited.test(f)), "fair lending: no prohibited basis in the field dictionary");

// 9. Rate math.
const arm = VariableRate.parse({ indexId: "sofr_30d_avg", margin: { min: 2.75, max: 2.75 }, firstResetMonths: 60, resetMonths: 6,
  rounding: { increment: 0.125, method: "nearest" },
  limits: { initial: { up: 2 }, periodic: { up: 1 }, ceiling: { basis: "relative_to_initial", value: 5 }, floor: { basis: "margin" } } });
for (const [label, idx, prior, first, want] of [
  ["first reset capped at +2", 6.4, 6.0, true, 8.0], ["later reset capped at +1", 8.0, 8.0, false, 9.0],
  ["lifetime ceiling 6 + 5 = 11", 9.9, 10.5, false, 11.0], ["floor at the margin", 0.01, 3.0, false, 2.75], ["rounded to 1/8", 3.31, 6.0, false, 6.0],
] as [string, number, number, boolean, number][]) report(Math.abs(rateAtReset(arm, idx, 2.75, prior, 6.0, first) - want) < 1e-9, `rate: ${label}`);

// 10. Reference integrity across a bundle.
const fin = load("financing-product.json").valid;
const instFix = load("institution.json").valid;
const heloc = fin.find((c: { name: string }) => c.name === "heloc").record;
const firstBank = instFix.find((c: { name: string }) => c.name === "firstBank").record;
report(referenceIssues([firstBank, heloc]).length === 0, "references: product resolves to its institution");
report(referenceIssues([heloc]).length > 0, "references: missing institution detected");
report(referenceIssues([heloc], ["example"]).length === 0, "references: declared external namespace allowed");
report(referenceIssues([{ id: "example:q-1", basedOnQuoteId: "example:q-missing", documentIds: ["example:doc-missing"], agentId: "agent:muse" }]).length === 2,
  "references: any field ending in Id or Ids is checked (basedOnQuoteId, documentIds), not only a fixed list; an agent's id isn't a record");

// 11. schema.org mapping.
const conf = FinancingProduct.parse(fin.find((c: { name: string }) => c.name === "wholesaleConforming").record);
const cd = DepositProduct.parse(load("deposit-product.json").valid.find((c: { name: string }) => c.name === "bankCd").record);
const mmf = Instrument.parse(load("instrument.json").valid.find((c: { name: string }) => c.name === "treasuryMmf").record);
const btc = Instrument.parse(load("instrument.json").valid.find((c: { name: string }) => c.name === "bitcoin").record);
const ld = { mortgage: financingToSchemaOrg(conf), cd: depositToSchemaOrg(cd), fund: instrumentToSchemaOrg(mmf) };
// the tracked examples are compared, not rewritten: UPDATE_EXAMPLES=1 rewrites them
for (const [k, v] of Object.entries(ld)) report(upToDate(`examples/schema-org/${k}.jsonld`, JSON.stringify(v, null, 2) + "\n"), `examples: examples/schema-org/${k}.jsonld is current (UPDATE_EXAMPLES=1 rewrites it)`);
report(ld.mortgage["@type"] === "MortgageLoan" && ld.cd["@type"] === "DepositAccount" && ld.fund?.["@type"] === "InvestmentFund", "schema.org: types");
report(instrumentToSchemaOrg(btc) === null, "schema.org: unlisted instruments get no markup");

// 12. JSON Schema quality: every top-level field described; every root has $id, title, stability; money fields are integers.
const generated = jsonSchemas(), js = Object.fromEntries(Object.entries(generated).map(([k, v]) => [k, v.schema]));
const staleSchemas = Object.values(generated).filter((g) => !existsSync(`json-schema/${g.path}`) || readFileSync(`json-schema/${g.path}`, "utf8") !== g.text).map((g) => g.path);
report(staleSchemas.length === 0, "json schema: json-schema/ matches the Zod schemas (run bun run build)", staleSchemas.join(", "));
report(readFileSync("FIELDS.md", "utf8") === fieldsMarkdown(), "fields: FIELDS.md matches src/core/fields.ts (run bun run build)");
for (const [name, s] of Object.entries(js)) {
  // every published root's top-level fields, stable or not, and for a union (mandates) every kind's fields
  const branches = ((s.oneOf ?? s.anyOf ?? []) as { properties?: Record<string, Record<string, unknown>> }[]).map((b) => b.properties ?? {});
  const fieldSets = [(s.properties ?? {}) as Record<string, Record<string, unknown>>, ...branches];
  const undocumented = [...new Set(fieldSets.flatMap((props) => Object.keys(props).filter((k) => !props[k].description)))];
  report(!!s.$id && !!s.title && !!s["x-stability"] && undocumented.length === 0, `json schema: ${name} documented`, undocumented.join(", "));
}
const centsNotInt: string[] = [];
const oldMoneyNames = /^(amount|balance|premium|premiumAnnual|minDeposit|creditLimit|marketValue|costBasis|payment|investment|totalLoanCosts|cashToClose|limit|deductible)$/;
const scan = (node: unknown, path: string) => {
  if (Array.isArray(node)) return node.forEach((n, i) => scan(n, `${path}[${i}]`));
  if (!node || typeof node !== "object") return;
  const n = node as Record<string, unknown>;
  for (const [k, v] of Object.entries((n.properties ?? {}) as Record<string, Record<string, unknown>>)) {
    const numeric = ["number", "integer"].includes(String(v.type));
    if (oldMoneyNames.test(k) && numeric && !path.includes("rewards") && !path.includes("signupBonus")) centsNotInt.push(`${path}.${k} (money without Cents)`);
    if (k.endsWith("Cents") && JSON.stringify(v).includes('"type":"number"') && !JSON.stringify(v).includes('"type":"integer"'))
      centsNotInt.push(`${path}.${k} (not integer)`);
  }
  Object.entries(n).forEach(([k, v]) => scan(v, `${path}.${k}`));
};
Object.entries(js).forEach(([name, s]) => scan(s, name));
report(centsNotInt.length === 0, "money: every money field is integer cents", centsNotInt.slice(0, 5).join("; "));

// 13. Evaluator: screening and rule decisions.
type EvalExpect = { decision: string; codes: string[]; needs?: string[]; caps?: Record<string, number> };
const EV = load("evaluator.json");
const LIMITS = load("limit-table.json").valid.map((c: { record: unknown }) => LimitTable.parse(c.record));
const sorted = (xs: string[]) => [...new Set(xs)].sort();
const checkEval = (label: string, r: Evaluation, want: EvalExpect) => {
  const codes = sorted(r.messages.map((m) => m.code));
  const needs = sorted(r.messages.filter((m) => m.code === "eligibility.needs_field").map((m) => String(m.field)));
  const caps = Object.fromEntries(Object.entries(r.caps).sort());
  const ok = r.decision === want.decision && JSON.stringify(codes) === JSON.stringify(sorted(want.codes))
    && (!want.needs || JSON.stringify(needs) === JSON.stringify(sorted(want.needs)))
    && (!want.caps || JSON.stringify(caps) === JSON.stringify(Object.fromEntries(Object.entries(want.caps).sort())));
  report(ok, label, `got ${r.decision} [${codes.join(", ")}] needs [${needs.join(", ")}] caps ${JSON.stringify(caps)}`);
};
for (const c of EV.screening) {
  const raw = { ...EV.baseScenario, ...(c.scenario ?? {}) };
  for (const k of c.omit ?? []) delete raw[k];
  const record = structuredClone(fin.find((f: { name: string }) => f.name === c.product).record);
  for (const [path, v] of Object.entries(c.productSet ?? {})) {
    const keys = path.split("."), last = keys.pop()!;
    keys.reduce((o: Record<string, unknown>, k) => o[k] as Record<string, unknown>, record)[last] = v;
  }
  const product = FinancingProduct.parse(record);
  // borrowers: each borrower's scores by bureau; the household is built from them and the scenario's own score is dropped.
  type FixtureScore = { score: number; model: string; bureau?: string; asOf?: string };
  let household;
  if (c.borrowers) {
    delete raw.creditScore;
    household = Household.parse({ id: "example:hh_eval", income: [], assets: [], accounts: [],
      people: (c.borrowers as FixtureScore[][]).map((scores, i) => ({ id: `example:borrower-${i + 1}`, roles: [i ? "coborrower" : "borrower"], attributes: [],
        creditScores: scores.map((s) => ({ value: { score: s.score, model: s.model, bureau: s.bureau, pull: "hard" }, asOf: s.asOf ?? "2026-11-10",
          recordedAt: "2026-11-10T12:00:00Z", source: { kind: "credit_bureau" }, verification: { status: "verified" } })) })) });
  }
  checkEval(`evaluator screening: ${c.name}`, screenFinancingProduct(product, { scenario: Scenario.parse(raw), household, inputs: c.inputs, limits: LIMITS }), c.expect);
}
// A scenario that states its subject's own value isn't mixed with the household's only property (another home).
{
  const conforming = FinancingProduct.parse(fin.find((f: { name: string }) => f.name === "wholesaleConforming").record);
  const otherHome = { id: "example:hh_other_home", income: [], accounts: [], people: [{ id: "example:p1", roles: ["borrower"], attributes: [] }],
    assets: [{ id: "example:home-now", kind: "property", propertyId: "example:prop-now", address: "Illustrative", fips: "17031", propertyType: "2_4_unit", units: 2, attributes: [],
      valuations: [{ valueCents: 30000000, effectiveDate: "2026-10-01", method: "full_appraisal", formType: "uniform_residential_appraisal_report" }] }] };
  const purchase = Scenario.parse({ ...EV.baseScenario, id: "example:sc_new_home", householdRef: "example:hh_other_home", amountCents: 48000000,
    collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: 60000000 }] });
  const r = screenFinancingProduct(conforming, { scenario: purchase, household: Household.parse(otherHome), limits: LIMITS });
  const use = (f: string) => r.fieldsUsed.find((u) => u.field === f);
  report(use("ltv")?.value === 80 && !String(use("ltvValueBasisCents")?.from).includes("household") && use("units")?.value === 1 && r.decision !== "ineligible",
    "evaluator: a purchase priced in the scenario isn't valued at the household's other home", JSON.stringify({ ltv: use("ltv"), units: use("units"), decision: r.decision }));
  // and with nothing stated about the subject's value, the household's only property is still taken as the subject
  const refi = Scenario.parse({ ...EV.baseScenario, id: "example:sc_refi_home", purpose: "rate_term_refi", householdRef: "example:hh_other_home", amountCents: 21000000,
    collateral: [{ kind: "property", propertyType: "2_4_unit", units: 2 }] });
  const r2 = screenFinancingProduct(conforming, { scenario: refi, household: Household.parse(otherHome), limits: LIMITS });
  report(r2.fieldsUsed.find((u) => u.field === "ltv")?.value === 70, "evaluator: with no value stated for the subject, the household's only property is the subject", JSON.stringify(r2.fieldsUsed.find((u) => u.field === "ltv")));
}
// A housing-history window the field dictionary has no field for (1x30x36): every message and field used names only
// declared fields; the window is counted from the credit history, which is what's asked for when it's missing.
{
  const p36 = FinancingProduct.parse({ ...fin.find((f: { name: string }) => f.name === "wholesaleConforming").record, rules: [],
    borrower: { ...fin.find((f: { name: string }) => f.name === "wholesaleConforming").record.borrower, housingHistoryMaxLates: { days30: 0, months: 36 } } });
  const declared = (r: Evaluation) => r.messages.every((m) => m.field === undefined || m.field in FIELDS) && r.fieldsUsed.every((u) => u.field in FIELDS);
  const none = screenFinancingProduct(p36, { scenario: Scenario.parse(EV.baseScenario), limits: LIMITS });
  report(none.decision === "needs_info" && declared(none), "evaluator: 1x30x36 with no credit history needs it, naming no undeclared field",
    JSON.stringify(none.messages.map((m) => [m.code, m.field])));
  const late = screenFinancingProduct(p36, { scenario: Scenario.parse({ ...EV.baseScenario, creditHistory: { housingLates: [{ daysLate: 30, monthsAgo: 30, type: "rent" }] } }), limits: LIMITS });
  report(late.decision === "ineligible" && late.messages.some((m) => m.code === "eligibility.housing_history_not_met") && declared(late),
    "evaluator: a 30-day late rent payment 30 months ago fails 1x30x36, naming no undeclared field", JSON.stringify(late.messages.map((m) => [m.code, m.field])));
  const clean = screenFinancingProduct(p36, { scenario: Scenario.parse({ ...EV.baseScenario, creditHistory: { housingLates: [{ daysLate: 30, monthsAgo: 40, type: "rent" }] } }), limits: LIMITS });
  report(clean.decision === "eligible", "evaluator: a late payment 40 months ago is outside a 36-month window", JSON.stringify(clean.messages.map((m) => [m.code, m.field])));
}
// Deposit collateral: the pledged account's kind, and the line against its balance (a secured card on a share account).
{
  const card = FinancingProduct.parse(fin.find((f: { name: string }) => f.name === "securedCard").record);
  const sc = (wrapper: string, balanceCents: number, amountCents: number) => screenFinancingProduct(card, { scenario: Scenario.parse({ ...EV.baseScenario, vertical: "card", purpose: undefined,
    amountCents, collateral: [{ kind: "account", role: "additional", wrapper, balanceCents }] }), limits: LIMITS });
  const codes = (r: Evaluation) => r.messages.filter((m) => m.type === "error").map((m) => m.code);
  report(sc("share", 100000, 100000).decision === "eligible", "evaluator: a $1,000 line on a $1,000 share deposit is within 100%", JSON.stringify(sc("share", 100000, 100000).messages.map((m) => m.code)));
  report(codes(sc("cd", 100000, 100000)).includes("eligibility.collateral_not_eligible"), "evaluator: a CD isn't the share account the card secures against");
  report(codes(sc("share", 50000, 100000)).includes("eligibility.ltv_above_max"), "evaluator: a $1,000 line on a $500 deposit is 200%, above 100%");
}

// Deposit screening: decisions, and the APY, minimums, interest, and penalty expected for the amount.
const deps = load("deposit-product.json").valid as { name: string; record: Record<string, unknown> }[];
for (const c of EV.deposits) {
  const raw = { ...EV.depositScenario, ...(c.scenario ?? {}) };
  for (const k of c.omit ?? []) delete raw[k];
  const record = structuredClone(deps.find((x) => x.name === c.product)!.record);
  for (const [path, v] of Object.entries(c.productSet ?? {})) {
    const keys = path.split("."), last = keys.pop()!;
    keys.reduce((o: Record<string, unknown>, k) => o[k] as Record<string, unknown>, record)[last] = v;
  }
  const r = screenDepositProduct(DepositProduct.parse(record), { scenario: Scenario.parse(raw) });
  checkEval(`deposit screening: ${c.name}`, r, c.expect);
  if (c.expect.deposit) {
    const off = Object.entries(c.expect.deposit as Record<string, unknown>).filter(([k, v]) => JSON.stringify((r.deposit as Record<string, unknown> | undefined)?.[k]) !== JSON.stringify(v));
    report(off.length === 0, `deposit terms: ${c.name}`, off.map(([k, v]) => `${k}: got ${JSON.stringify((r.deposit as Record<string, unknown> | undefined)?.[k])}, want ${JSON.stringify(v)}`).join("; "));
  }
}
{
  // what a deposit pays and costs, when the product doesn't say: unknown, not the full APY or a free withdrawal
  const dep = (name: string, patch: (r: Record<string, any>) => void) => { const r = structuredClone(deps.find((x) => x.name === name)!.record) as Record<string, any>; patch(r); return DepositProduct.parse(r); };
  const scen = (over: Record<string, unknown> = {}, omit: string[] = []) => { const raw = { ...EV.depositScenario, ...over }; for (const k of omit) delete raw[k]; return Scenario.parse(raw); };
  const below = screenDepositProduct(dep("sweepSavings", (r) => { r.opening.minDepositCents = 10000; r.opening.minBalanceForApyCents = 2500000; }), { scenario: scen({ vertical: "savings", amountCents: 100000 }, ["termMonths"]) });
  report(below.deposit !== undefined && below.deposit.earningsCents === undefined && below.messages.some((m) => m.content?.includes("balance its")),
    "deposit terms: below the balance its APY needs, earnings aren't computed at that APY", JSON.stringify(below.deposit));
  // a record written for 0.49 may leave the size out (0.50.0 requires it); the engine then reports the penalty as unknown
  const noSize = screenDepositProduct(dep("bankCd", (r) => { delete r.cd.earlyWithdrawal.value; r.schemaVersion = "0.49.19"; }), { scenario: scen() });
  report(noSize.deposit !== undefined && noSize.deposit.earlyWithdrawalPenaltyCents === undefined, "deposit terms: a penalty whose size isn't stated is unknown, not $0", JSON.stringify(noSize.deposit));
}
// Insurance screening: line, state, risk appetite, rules, and the risk questions as asked in the state.
const insFix = load("insurance-product.json").valid as { name: string; record: unknown }[];
const insSets = [...QUESTION_SETS, ...load("question-set.json").valid.map((c: { record: unknown }) => QuestionSet.parse(c.record))];
const setPath = (o: Record<string, unknown>, path: string, v: unknown) => { const ks = path.split("."), last = ks.pop()!; ks.reduce((x: Record<string, unknown>, k) => x[k] as Record<string, unknown>, o)[last] = v; };
for (const c of EV.insurance) {
  const raw = { ...EV.insuranceScenario, ...(c.scenario ?? {}) };
  const rec = structuredClone(insFix.find((x) => x.name === c.product)!.record) as Record<string, unknown>;
  for (const [k, v] of Object.entries(c.productSet ?? {})) setPath(rec, k, v);
  let hhIns;
  if (c.household) {
    const h = structuredClone(load("household.json").valid.find((x: { name: string }) => x.name === c.household).record);
    for (const [k, v] of Object.entries(c.householdSet ?? {})) setPath(h, k, v);
    hhIns = Household.parse(h);
  }
  const r = screenInsuranceProduct(InsuranceProduct.parse(rec), { scenario: Scenario.parse(raw), household: hhIns, inputs: c.inputs }, insSets);
  checkEval(`insurance screening: ${c.name}`, r, c.expect);
  if (c.expect.notPermitted) report(JSON.stringify(r.questions.notPermitted.map((q) => q.attributeId).sort()) === JSON.stringify([...c.expect.notPermitted].sort()),
    `insurance questions: ${c.name}`, JSON.stringify(r.questions));
}
for (const c of EV.rules) checkEval(`evaluator rules: ${c.name}`, evaluateRules(z.array(EligibilityRule).parse(c.rules), { inputs: c.inputs }), c.expect);

// 14. Transactions: derived facts match independently computed expectations.
const households = load("household.json").valid as { name: string; record: { id: string } }[];
const hhById = (id: string) => Household.parse(households.find((h) => h.record.id === id)!.record);
for (const c of load("derived.json")) {
  const ctx = { household: hhById(c.household), asOf: c.asOf, inputs: c.inputs ?? {} };
  for (const [field, want] of Object.entries(c.expect)) {
    const got = getField(ctx, field).value;
    report(JSON.stringify(got) === JSON.stringify(want), `derived: ${c.name}: ${field}`, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
}
const fin12 = load("financing-product.json").valid;
for (const c of load("card-rewards.json")) {
  const card = FinancingProduct.parse(fin12.find((x: { name: string }) => x.name === c.card).record);
  const spend = annualSpendByCategory(hhById(c.household).transactions, c.asOf).valueCents;
  const r = card.extension.vertical === "card" ? estimateCardRewards(card.extension, spend as never) : null;
  report(r?.units === c.expect.units && r?.valueCents === c.expect.valueCents, `card rewards: ${c.name}`, JSON.stringify(r));
}
const bonusChecking = DepositProduct.parse(load("deposit-product.json").valid.find((x: { name: string }) => x.name === "bonusChecking").record);
const bonusEval = evaluateRules(bonusChecking.bonuses[0].requirements.map((r) => ({ ...r, effect: "cap" as const })), { household: hhById("example:hh_w2"), asOf: "2026-11-17" });
report(bonusEval.messages.some((m) => m.code === "eligibility.rule_cap") && bonusEval.fieldsUsed.some((u) => u.field === "directDepositCents" && u.value === 620000),
  "deposit bonus: $1,000 direct deposit requirement met from transactions ($6,200 a month)");
const noDD = evaluateRules(bonusChecking.bonuses[0].requirements.map((r) => ({ ...r, effect: "cap" as const })), { household: hhById("example:hh_card"), asOf: "2026-11-17" });
report(!noDD.messages.some((m) => m.code === "eligibility.rule_cap"), "deposit bonus: card-only household doesn't meet it");
report(ruleIssues([{ when: { field: "spendByCategoryCents", checks: [{ op: "gt", value: 100 }] }, effect: "ineligible" }]).length > 0, "rules: category maps can't be compared in rules");
report(getField({ household: Household.parse({ id: "example:empty", people: [{ id: "example:p0", roles: ["borrower"], attributes: [] }], income: [], assets: [], accounts: [] }), asOf: "2026-11-17" }, "directDepositCents").value === undefined,
  "derived: no transactions → unknown, not zero");

// 15. Mappings from FDX and Plaid produce valid transactions.
const fdx = fromFdxTransaction({ transactionId: "f-1", postedTimestamp: "2026-10-15T12:00:00Z", description: "ACME PAYROLL", debitCreditMemo: "CREDIT",
  status: "POSTED", amount: 3100, transactionType: "DIRECTDEPOSIT", runningBalance: 8423.17 }, "example:acct_chk_a");
const fdxT = fdx && Transaction.safeParse(fdx);
report(!!fdxT?.success && fdxT.data.type === "deposit" && fdxT.data.amountCents === 310000 && fdxT.data.runningBalanceCents === 842317, "fdx: direct deposit maps to a deposit in cents");
report(fromFdxTransaction({ transactionId: "f-2", debitCreditMemo: "MEMO", amount: 0 }, "a") === null, "fdx: memo entries are skipped");
// Every FDX type and direction pair converts to a valid record: a charge or a reversal isn't mislabeled as income or a fee.
for (const [type, dc, want] of [["INTEREST", "DEBIT", "other"], ["FEE", "CREDIT", "adjustment"], ["DEPOSIT", "DEBIT", "adjustment"], ["WITHDRAWAL", "CREDIT", "adjustment"], ["DIVIDEND", "DEBIT", "adjustment"]] as const) {
  const t = Transaction.safeParse(fromFdxTransaction({ transactionId: `f-${type}-${dc}`, postedTimestamp: "2026-10-15T12:00:00Z", description: type, debitCreditMemo: dc, amount: 12.5, transactionType: type }, "example:acct"));
  report(t.success && t.data.type === want, `fdx: ${type} as a ${dc.toLowerCase()} converts to a valid ${want}`, t.success ? t.data.type : t.error.message);
}
const fdxFee = (description: string) => fromFdxTransaction({ transactionId: `f-fee-${description}`, postedTimestamp: "2026-10-15T12:00:00Z", description, debitCreditMemo: "DEBIT", amount: 35, transactionType: "FEE" }, "example:acct")!;
report(fdxFee("OVERDRAFT FEE").feeKind === "overdraft" && fdxFee("NSF RETURNED ITEM").feeKind === "nsf" && fdxFee("WIRE FEE").feeKind === "other", "fdx: a fee's kind comes from its description, so overdraft and NSF fees count");
const checkDeposit = Transaction.parse(fromPlaidTransaction({ transaction_id: "p-chk", account_id: "example:acct", amount: -9000, date: "2026-10-12", name: "CHECK DEPOSIT", pending: false, personal_finance_category: { primary: "TRANSFER_IN", detailed: "TRANSFER_IN_DEPOSIT" } }));
report(checkDeposit.type === "deposit", "plaid: a cash or check deposit is a deposit, not a transfer between the person's accounts");
// Windows the history doesn't cover are unknown; payments to the same lender each month are recurring even when unflagged.
{
  const posted = (id: string, date: string, amountCents: number, type: string, direction: string, extra: object = {}) => Transaction.parse({ id: `example:${id}`, accountId: "example:acct", amountCents, direction, date, type, description: id, source: { kind: "manual" }, ...extra });
  const oneMonth = [posted("pay-1", "2026-10-15", 600000, "deposit", "credit", { counterparty: { kind: "employer", name: "Acme" } })];
  report(avgMonthlyDeposits(oneMonth, "2026-11-17", 12).valueCents === undefined && nsfCount(oneMonth, "2026-11-17").value === undefined,
    "transactions: one month of history gives no 12-month average or count: unknown, not diluted");
  report(avgMonthlyDeposits(oneMonth, "2026-11-17", 0).valueCents === undefined, "transactions: a zero-month window gives no value, not NaN");
  const mortgage = ["2026-08-01", "2026-09-01", "2026-10-01"].map((d, i) => posted(`mtg-${i}`, d, 180000, "payment", "debit", { counterparty: { kind: "financial_institution", name: "Example Servicer" } }));
  const oneOff = posted("payoff", "2026-09-20", 50000, "payment", "debit", { counterparty: { kind: "financial_institution", name: "Example Store Card" } });
  report(avgMonthlyRecurringDebt([...mortgage, oneOff], "2026-11-17").valueCents === 180000, "transactions: the same lender paid each month is recurring; a one-off payment isn't");
}
const plaidCases: [Parameters<typeof fromPlaidTransaction>[0], string, string?][] = [
  [{ transaction_id: "p-1", account_id: "example:acct", amount: 42.5, date: "2026-10-03", name: "Taqueria", pending: false, personal_finance_category: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_RESTAURANT" } }, "purchase"],
  [{ transaction_id: "p-2", account_id: "example:acct", amount: -3100, date: "2026-10-15", name: "ACME PAYROLL", pending: false, personal_finance_category: { primary: "INCOME", detailed: "INCOME_WAGES" } }, "deposit", "employer"],
  [{ transaction_id: "p-3", account_id: "example:acct", amount: 35, date: "2026-10-20", name: "OVERDRAFT FEE", pending: false, personal_finance_category: { primary: "BANK_FEES", detailed: "BANK_FEES_OVERDRAFT_FEES" } }, "fee"],
];
for (const [p, type, cp] of plaidCases) {
  const t = Transaction.safeParse(fromPlaidTransaction(p));
  report(t.success && t.data.type === type && (!cp || t.data.counterparty?.kind === cp) && t.data.amountCents === Math.round(Math.abs(p.amount) * 100),
    `plaid: ${p.name} → ${type}`, t.success ? "" : t.error.message);
}

// 16. Identity and references (0.8)
const twoHomes = hhById("example:hh_two_homes");
const scen = (extra: object) => Scenario.parse({ id: "example:sc-hh", asOf: "2026-11-17", family: "financing", geo: { state: "IL" }, householdRef: twoHomes.id, ...extra });
report(getField({ household: twoHomes, scenario: scen({}) }, "appraisedValueCents").value === undefined,
  "subject: two properties and no subject named → appraised value unknown, never a guess");
const pick = getField({ household: twoHomes, scenario: scen({ subjectAssetId: "example:rental-b" }) }, "appraisedValueCents");
report(pick.value === 61000000 && pick.from.includes("$scenario.subjectAssetId"), "subject: subjectAssetId picks the rental's appraisal", pick.from);
const scTwo = Scenario.parse(load("scenario.json").valid.find((c: { name: string }) => c.name === "subjectAndExistingProperty").record);
report(getField({ scenario: scTwo }, "purchasePriceCents").value === 50000000 && getField({ scenario: scTwo }, "propertyType").value === "sfr",
  "subject: scenario's subject property is used, the existing rental ignored");
const w2 = hhById("example:hh_w2");
const looseTx = { ...w2.transactions[0], id: "example:tx-loose" };
const bankRec = load("institution.json").valid.find((c: { name: string }) => c.name === "firstBank").record;
report(referenceIssues([bankRec, w2, looseTx]).length === 0, "references: a standalone transaction resolves to an account inside a household", referenceIssues([bankRec, w2, looseTx]).join("; "));
report(referenceIssues([bankRec, { ...looseTx, accountId: "example:acct_gone" }]).some((x) => x.includes("accountId")), "references: a transaction on a missing account is caught");
report(referenceIssues([{ ...w2, transactions: [], accounts: [{ ...w2.accounts[0], holderIds: ["example:ghost"] }] }]).some((x) => x.includes("holderIds")),
  "references: id lists (account holders) are checked too");

// 17. Keyed terms: explanations and changes survive reordering.
const helocRec = load("financing-product.json").valid.find((c: { name: string }) => c.name === "heloc").record;
const reordered = { ...helocRec, rules: [...helocRec.rules].reverse(), fees: [...(helocRec.fees ?? [])].reverse() };
report(termChanges(helocRec, reordered).length === 0, "keys: reordering rules and fees is not a change");
const edited = { ...helocRec, rules: helocRec.rules.map((r: { key: string; caps?: object }, i: number) => (i === 0 ? { ...r, note: "tightened" } : r)) };
const ch = termChanges(helocRec, edited);
report(ch.length === 1 && ch[0].change === "changed" && ch[0].fieldPath === `rules[key=${helocRec.rules[0].key}]`, "keys: an edited rule is one change, by key", JSON.stringify(ch.map((c) => c.fieldPath)));
const added = termChanges(helocRec, { ...helocRec, rules: [...helocRec.rules, { ...helocRec.rules[0], key: "new-rule" }] });
report(added.length === 1 && added[0].change === "added", "keys: a new rule is one addition");

// 18. Guidelines: every term's path exists in a financing product; comparisons match the expected relations.
const productSchema = z.toJSONSchema(FinancingProduct, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
const guidelines = load("guideline.json").valid as { name: string; record: unknown }[];
for (const gc of guidelines) {
  const g = Guideline.parse(gc.record);
  const missing = g.terms.filter((t) => !hasPath(productSchema, productSchema, t.path.split(/\.(?![^\[]*\])/))).map((t) => t.path);
  report(missing.length === 0, `guideline paths: ${gc.name}: every term is at a path in a financing product`, missing.join(", "));
}
for (const c of load("guideline-comparison.json")) {
  const product = FinancingProduct.parse(fin.find((f: { name: string }) => f.name === c.product).record);
  // A guideline by fixture name, or one of the protocol's own by id.
  const g = c.guideline.startsWith("pfp:") ? GUIDELINES.find((x) => x.id === c.guideline)! : Guideline.parse(guidelines.find((x) => x.name === c.guideline)!.record);
  const got = Object.fromEntries(compareToGuideline(product, g).filter((d) => d.key in c.expect).map((d) => [d.key, d.relation]));
  const issues = guidelineIssues(product, g);
  report(Object.keys(got).length === Object.keys(c.expect).length && Object.entries(c.expect).every(([k, v]) => got[k] === v)
    && JSON.stringify(issues) === JSON.stringify(c.issues), `guideline comparison: ${c.name}`, `got ${JSON.stringify(got)} issues ${JSON.stringify(issues)}`);
}
const ov = overlays(FinancingProduct.parse(fin.find((f: { name: string }) => f.name === "conventionalWithOverlay").record), Guideline.parse(guidelines[0].record));
report(ov.some((d) => d.key === "min-score" && d.product === 620 && d.guideline === null), "guideline overlays: a 620 floor on a guideline with no minimum is an overlay");

// The protocol's own guidelines: every term at a product path, cited to a document, section and URL, and checked.
for (const g of GUIDELINES) {
  const missing = g.terms.filter((t) => !hasPath(productSchema, productSchema, t.path.split(/\.(?![^\[]*\])/))).map((t) => t.path);
  report(missing.length === 0, `registry guideline ${g.id}: every term is at a path in a financing product`, missing.join(", "));
  report(g.id.startsWith("pfp:") && g.terms.every((t) => t.source.url && t.checkedAt), `registry guideline ${g.id}: every term has its source URL and the date it was checked`);
}
const fannie = GUIDELINES.find((g) => g.id === "pfp:fannie-mae-conventional-du")!;
const rel = (name: string) => Object.fromEntries(compareToGuideline(FinancingProduct.parse(fin.find((f: { name: string }) => f.name === name).record), fannie).map((d) => [d.key, d.relation]));
const overlayRel = rel("conventionalWithOverlay"), jumboRel = rel("jumbo");
report(overlayRel["min-score"] === "stricter" && overlayRel["max-dti"] === "stricter" && overlayRel["score-models"] === "same" && overlayRel["max-amount"] === "same",
  "Fannie Mae DU guideline: a 580 floor and a 43% DTI are overlays; the score models and the county limit match", JSON.stringify(overlayRel));
report(jumboRel["min-amount"] === "stricter" && jumboRel["max-amount"] === "different",
  "Fannie Mae DU guideline: a jumbo starts above the county limit and has its own fixed maximum", JSON.stringify(jumboRel));

// The DU matrix as rules: each cell's LTV limit, as the Eligibility Matrix (2026-08-05) states it.
const duCell = (o: Record<string, unknown>) => {
  const e = evaluateRules(fannie.rules as never, { inputs: { occupancy: "primary", purpose: "purchase", units: 1, rateType: "fixed", firstTimeBuyer: true, loanLimitClass: "conforming", ...o } });
  return e.decision === "ineligible" ? "ineligible" : Math.min(97, e.caps.maxLtv ?? 97);
};
for (const [cell, want] of [
  [{}, 97], [{ rateType: "arm" }, 95], [{ firstTimeBuyer: false }, 95], [{ purpose: "rate_term_refi", firstTimeBuyer: false }, 97],
  [{ units: 2 }, 95], [{ units: 4 }, 95], [{ purpose: "cash_out_refi" }, 80], [{ purpose: "cash_out_refi", units: 3 }, 75],
  [{ occupancy: "second_home" }, 90], [{ occupancy: "second_home", purpose: "cash_out_refi" }, 75], [{ occupancy: "second_home", units: 2 }, "ineligible"],
  [{ occupancy: "investment" }, 85], [{ occupancy: "investment", units: 2 }, 75], [{ occupancy: "investment", purpose: "rate_term_refi" }, 75],
  [{ occupancy: "investment", purpose: "cash_out_refi" }, 75], [{ occupancy: "investment", purpose: "cash_out_refi", units: 4 }, 70],
  [{ loanLimitClass: "high_balance" }, 95], [{ loanLimitClass: "high_balance", units: 2 }, 85], [{ loanLimitClass: "high_balance", units: 3 }, 75],
  [{ loanLimitClass: "jumbo" }, "ineligible"],
] as [Record<string, unknown>, number | string][]) report(duCell(cell) === want, `Fannie Mae DU matrix: ${JSON.stringify(cell)} → ${want}`, String(duCell(cell)));

// Exclusive caps: the matrix's "less than 85%" for high-balance two-unit loans stops a loan at exactly 85%.
const hb2 = evaluateRules(fannie.rules as never, { inputs: { occupancy: "primary", purpose: "purchase", units: 2, rateType: "fixed", firstTimeBuyer: true, loanLimitClass: "high_balance" } });
report(hb2.caps.maxLtv === 85 && !!hb2.exclusiveCaps?.includes("maxLtv"), "exclusive caps: high-balance two units is capped below 85%, not at it", JSON.stringify(hb2));
const tight = evaluateRules([{ key: "a", when: { field: "units", checks: [{ op: "eq", value: 2 }] }, effect: "cap", caps: { maxLtv: 85 } },
  { key: "b", when: { field: "units", checks: [{ op: "eq", value: 2 }] }, effect: "cap", caps: { maxLtv: { value: 85, exclusive: true } } },
  { key: "c", when: { field: "units", checks: [{ op: "eq", value: 2 }] }, effect: "cap", caps: { maxLtv: 90 } }], { inputs: { units: 2 } });
report(tight.caps.maxLtv === 85 && tight.exclusiveCaps?.includes("maxLtv") === true, "exclusive caps: at the same number, the exclusive limit is the tighter one");
const at85 = screenFinancingProduct(FinancingProduct.parse({ ...fin.find((f: { name: string }) => f.name === "wholesaleConforming").record,
  rules: [{ key: "lt85", when: { field: "units", checks: [{ op: "gte", value: 1 }] }, effect: "cap", caps: { maxLtv: { value: 85, exclusive: true } } }] }),
  { scenario: Scenario.parse({ ...EV.baseScenario, amountCents: 34000000 }), limits: REGISTRY_LIMITS });
report(at85.messages.some((m) => m.code === "eligibility.cap_exceeded"), "exclusive caps: screening refuses an LTV of exactly 85% under a less-than-85% cap", JSON.stringify(at85.messages.map((m) => m.content)));

// Comparing cell by cell: a product that follows the matrix differs only where it doesn't lend; an overlay shows in its cells.
const withMatrix = (extra: unknown[] = []) => FinancingProduct.parse({ ...fin.find((f: { name: string }) => f.name === "conventionalWithOverlay").record,
  rules: [...fannie.rules!.map(({ source: _s, checkedAt: _c, ...r }) => r), ...extra] });
const follows = compareRules(withMatrix(), fannie);
report(follows.cellsCompared > 0 && follows.differences.every((d) => d.differences.every((x) => x.cap === "offered" && x.relation === "stricter") && d.cell.rateType === "arm"),
  "compare rules: a fixed-rate product with the DU matrix differs only in the ARM cells it doesn't offer", JSON.stringify(follows.differences.slice(0, 2)));
const overlay = compareRules(withMatrix([{ key: "two-to-four-overlay", when: { join: "and", conditions: [{ field: "occupancy", checks: [{ op: "eq", value: "primary" }] }, { field: "units", checks: [{ op: "gte", value: 2 }] }] }, effect: "cap", caps: { maxLtv: 85 } }]), fannie);
const ltvDiffs = overlay.differences.filter((d) => d.differences.some((x) => x.cap === "maxLtv"));
report(ltvDiffs.length > 0 && ltvDiffs.every((d) => d.cell.occupancy === "primary" && (d.cell.units as number) >= 2 && d.cell.purpose !== "cash_out_refi"
  && d.differences.every((x) => x.relation === "stricter" && x.product === 85 && x.guideline === 95)),
  "compare rules: an 85% overlay on two to four units shows only in the cells where the guideline allows 95%", JSON.stringify(ltvDiffs.slice(0, 2)));
report(!overlay.differences.some((d) => d.cell.loanLimitClass === "jumbo"), "compare rules: a product capped at the county limit isn't compared in jumbo cells");
// The example product that follows Fannie Mae's DU guideline: its overlays, and nothing else, show.
const demo = compareRules(FinancingProduct.parse(fin.find((f: { name: string }) => f.name === "conventionalWithOverlay").record), fannie);
const ltvRegions = demo.regions.filter((r) => r.differences.some((x) => x.cap === "maxLtv"));
report(ltvRegions.length === 1 && ltvRegions[0].summary.includes("units 2 to 4") && ltvRegions[0].summary.includes("maxLtv 85 (product) vs 95 (guideline), stricter")
  && demo.regions.filter((r) => !ltvRegions.includes(r)).every((r) => JSON.stringify(r.where.rateType) === '["arm"]'),
  "compare rules: the example DU product differs from the guideline only by its 85% overlay on two to four units, and the ARMs it doesn't offer", demo.regions.map((r) => r.summary).join(" | "));
{
  // a rule on a field with no fixed values (purpose, a state) is compared for the values it names and for every other
  const gRec = guidelines.find((x: { name: string }) => x.name === "illustrativeConventional")!.record as { terms: unknown[] } & Record<string, unknown>, src = { source: { document: "Example guide", section: "1" }, checkedAt: "2026-11-01" };
  const capRule = (key: string, field: string, value: string, caps: Record<string, number>) => ({ key, when: { field, checks: [{ op: "eq", value }] }, effect: "cap", caps });
  const withRules = (rules: unknown[]) => FinancingProduct.parse({ ...fin.find((f: { name: string }) => f.name === "conventionalWithOverlay").record, rules });
  const a = compareRules(withRules([capRule("cash-out-80", "purpose", "cash_out_refi", { maxLtv: 80 })]), Guideline.parse(gRec));
  report(a.regions.length === 1 && JSON.stringify(a.regions[0].where) === '{"purpose":["cash_out_refi"]}' && a.regions[0].summary.includes("maxLtv 80 (product) vs 97"),
    "compare rules: a cap on cash-out refinances is reported for cash-out only, not as every case", a.regions.map((r) => r.summary).join(" | "));
  const gC = Guideline.parse({ ...gRec, rules: [{ ...capRule("investment-75", "occupancy", "investment", { maxLtv: 75 }), ...src }] });
  const c = compareRules(withRules([capRule("cash-out-80", "purpose", "cash_out_refi", { maxLtv: 80 }), capRule("investment-85", "occupancy", "investment", { maxLtv: 85 })]), gC);
  report(c.regions.some((r) => r.summary.includes("anything but cash_out_refi") && r.summary.includes("occupancy investment") && r.summary.includes("maxLtv 85 (product) vs 75")),
    "compare rules: an investment purchase is compared at the product's 85%, not the cash-out cap", c.regions.map((r) => r.summary).join(" | "));
  const gD = Guideline.parse({ ...gRec, terms: [...gRec.terms, { key: "rate-types", path: "terms.rate.type", value: ["fixed"], direction: "subset", ...src }] });
  report(compareToGuideline(withRules([]), gD).find((d) => d.key === "rate-types")?.relation === "same", "guideline comparison: a fixed-rate product against a guideline allowing only fixed is the same, not stricter");
}
// "Ineligible above 95% unless a first-time buyer" is the guideline's "capped at 95% unless a first-time buyer".
const asIneligible = { key: "ftb", when: { join: "and", conditions: [{ field: "purpose", checks: [{ op: "eq", value: "purchase" }] }, { field: "ltv", checks: [{ op: "gt", value: 95 }] }, { field: "firstTimeBuyer", checks: [{ op: "eq", value: false }] }] }, effect: "ineligible" };
const ftbOnly = { ...fannie, rules: fannie.rules!.filter((r) => r.key === "over-95-first-time-buyer") };
report(compareRules(FinancingProduct.parse({ ...fin.find((f: { name: string }) => f.name === "conventionalWithOverlay").record, rules: [asIneligible] }), ftbOnly).differences.length === 0,
  "compare rules: an ineligible rule bounded by LTV compares as the cap it amounts to");

// FHA (HUD Handbook 4000.1): LTV by score and transaction, and the example FHA product's overlays.
const fha = GUIDELINES.find((g) => g.id === "pfp:fha-203b")!;
const fhaCell = (o: Record<string, unknown>) => { const e = evaluateRules(fha.rules as never, { inputs: o }); return Math.min(e.caps.maxLtv ?? 97.75, 97.75); };
report(fhaCell({ purpose: "purchase", creditScore: 620 }) === 96.5 && fhaCell({ purpose: "purchase", creditScore: 579 }) === 90 && fhaCell({ purpose: "rate_term_refi", creditScore: 700 }) === 97.75
  && fhaCell({ purpose: "cash_out_refi", creditScore: 700 }) === 80 && fha.terms.find((t) => t.key === "min-score")!.value === 500,
  "FHA guideline: 96.5% purchases, 90% below a 580 score, 97.75% rate and term, 80% cash-out, nothing below 500");
const fhaDemo = compareRules(FinancingProduct.parse(fin.find((f: { name: string }) => f.name === "fhaPurchase").record), fha);
report(fhaDemo.regions.length === 3 && fhaDemo.regions.some((r) => r.summary === "creditScore 500 to 639: the product doesn't lend here")
  && fhaDemo.regions.some((r) => r.summary === "underwritingMethod automated; creditScore 640 and up: maxDti 43 (product) vs no limit (guideline), stricter")
  && fhaDemo.regions.some((r) => r.summary === "underwritingMethod manual; creditScore 640 and up: maxDti 43 (product) vs 50 (guideline), stricter"),
  "compare rules: the example FHA product's 640 floor and 43% DTI are its only overlays, read as score ranges", fhaDemo.regions.map((r) => r.summary).join(" | "));
// FHA's purchase and refinance limits that depend on the transaction, and its manual-only ratios.
const fhaEv = (o: Record<string, unknown>) => evaluateRules(fha.rules as never, { inputs: { purpose: "purchase", creditScore: 700, underwritingMethod: "automated", occupiedMonths: 24, identityOfInterest: false, nonOccupantBorrower: false, nonOccupantFamily: false, units: 1, ...o } });
report(fhaEv({ identityOfInterest: true }).caps.maxLtv === 85 && fhaEv({ nonOccupantBorrower: true }).caps.maxLtv === 75 && fhaEv({ nonOccupantBorrower: true, nonOccupantFamily: true }).caps.maxLtv === 96.5
  && fhaEv({ nonOccupantBorrower: true, nonOccupantFamily: true, units: 2 }).caps.maxLtv === 75 && fhaEv({ purpose: "rate_term_refi", occupiedMonths: 6 }).caps.maxLtv === 85,
  "FHA guideline: identity-of-interest 85%, a non-family non-occupying borrower 75% (96.5% when family, 75% on two to four units), a refinance occupied under 12 months 85%");
report(fhaEv({}).caps.maxDti === undefined && fhaEv({ underwritingMethod: "manual" }).caps.maxDti === 50 && fhaEv({ underwritingMethod: "manual", creditScore: 560 }).caps.maxDti === 43 && fhaEv({ creditScore: 560 }).caps.maxDti === undefined,
  "FHA guideline: no DTI limit for a TOTAL accept; 50% manually underwritten, 43% below 580");
// FHA streamline refinances: only an existing FHA loan, any occupancy, no score floor, LTV, or county limit.
const streamline = GUIDELINES.find((g) => g.id === "pfp:fha-streamline")!;
report(evaluateRules(streamline.rules as never, { inputs: { firstLienType: "fha" } }).decision === "eligible" && evaluateRules(streamline.rules as never, { inputs: { firstLienType: "conventional_fixed" } }).decision === "ineligible"
  && ["min-score", "max-ltv", "max-amount"].every((k) => streamline.terms.find((t) => t.key === k)!.value === null),
  "FHA streamline guideline: refinances an existing FHA loan only, with no score floor, LTV limit, or county limit");

// VA (Pamphlet 26-7): no score floor or dollar limit, 100% LTV, residual income; the IRRRL refinances an existing VA loan.
const vaG = GUIDELINES.find((g) => g.id === "pfp:va")!, irrrl = GUIDELINES.find((g) => g.id === "pfp:va-irrrl")!;
report(vaG.terms.find((t) => t.key === "min-score")!.value === null && vaG.terms.find((t) => t.key === "max-amount")!.value === null && vaG.terms.find((t) => t.key === "max-ltv")!.value === 100
  && evaluateRules(vaG.rules as never, { inputs: { purpose: "cash_out_refi", firstLienType: "free_and_clear", vaAvailableGuarantyCents: 10000000, monthsSinceBankruptcyCh7: 1200 } }).decision === "ineligible"
  && evaluateRules(vaG.rules as never, { inputs: { purpose: "purchase", firstLienType: "free_and_clear", vaAvailableGuarantyCents: 10000000, monthsSinceBankruptcyCh7: 1200 } }).decision === "eligible",
  "VA guideline: no score floor or dollar limit, 100% LTV, and no refinance of a property without a lien");
report(evaluateRules(irrrl.rules as never, { inputs: { firstLienType: "va" } }).decision === "eligible" && evaluateRules(irrrl.rules as never, { inputs: { firstLienType: "fha" } }).decision === "ineligible",
  "VA IRRRL guideline: refinances an existing VA loan only");
const vaOverlays = overlays(FinancingProduct.parse(fin.find((f: { name: string }) => f.name === "vaPurchase").record), vaG);
report(vaOverlays.length === 2 && vaOverlays.some((d) => d.key === "min-score" && d.product === 620) && vaOverlays.some((d) => d.key === "max-dti" && d.product === 60),
  "VA guideline: the example VA product's overlays are a 620 floor and a 60% DTI cap", JSON.stringify(vaOverlays));

// VA guaranty from entitlement (Chapter 3, Topic 4), on the chapter's examples: $55,000 in use, a $650,000 one-unit limit.
const cll650 = { id: "example:cll-650", schemaVersion: SCHEMA_VERSION, limit: "county_conforming", keyedBy: "county_units", publisher: "FHFA", effectiveFrom: "2026-01-01",
  source: { document: "Illustrative: the one-unit limit in VA's example" }, checkedAt: "2026-11-28", amountsCents: { "99001-1": 65000000 } } as never;
const guaranty = (amountCents: number, used: number) => getField({ scenario: { asOf: "2026-11-28", amountCents, geo: { state: "XX", county: "99001" }, borrower: { vaEntitlementUsedCents: used } }, limits: [cll650] } as never, "vaAvailableGuarantyCents").value;
report(guaranty(50000000, 5500000) === 10750000 && guaranty(10000000, 5500000) === 0 && guaranty(40000000, 5500000) === 10000000,
  "VA entitlement: $650,000 × 25% − $55,000 = $107,500 on a $500,000 loan; nothing at or below $144,000 (the chapter's examples); never more than 25% of the loan ($100,000 at $400,000)");
report(guaranty(4000000, 0) === 2000000 && guaranty(5000000, 0) === 2250000 && guaranty(10000000, 0) === 3600000 && guaranty(12000000, 0) === 3600000 && guaranty(40000000, 0) === 10000000,
  "VA entitlement: full entitlement follows Table 3 (50%, $22,500, 40% to $36,000, then 25% of the loan)");

// USDA (HB-1-3555): no score floor or DTI limit for a GUS accept; manual 41%, 44% with a waiver at 680+; rural areas only.
const usda = GUIDELINES.find((g) => g.id === "pfp:usda-guaranteed")!;
const usdaEv = (o: Record<string, unknown>) => evaluateRules(usda.rules as never, { inputs: { usdaEligibleArea: true, usdaIncomeEligible: true, underwritingMethod: "automated", creditScore: 700, ...o } });
report(usdaEv({}).caps.maxDti === undefined && usdaEv({ underwritingMethod: "manual" }).caps.maxDti === 44 && usdaEv({ underwritingMethod: "manual", creditScore: 660 }).caps.maxDti === 41
  && usdaEv({ usdaEligibleArea: false }).decision === "ineligible" && usdaEv({ usdaIncomeEligible: false }).decision === "ineligible"
  && usda.terms.find((t) => t.key === "min-score")!.value === null && usda.terms.find((t) => t.key === "max-ltv")!.value === 100,
  "USDA guideline: no score floor or DTI limit for a GUS accept, 44% manual with a waiver (41% below 680), eligible rural areas only");

// SBA (13 CFR parts 120 and 121): the example 7(a) product states the guideline's terms exactly, tier selectors included;
// the example CDC finances four of the 504 goals, its one overlay.
for (const [name, gid, overlay] of [["sba7aTiered", "pfp:sba-7a", ""], ["sba504Cdc", "pfp:sba-504", "goals"]]) {
  const d = compareToGuideline(FinancingProduct.parse(fin.find((f: { name: string }) => f.name === name).record), GUIDELINES.find((g) => g.id === gid)!);
  report(d.length > 0 && d.every((x) => x.relation === (x.key === overlay ? "stricter" : "same")), `SBA guideline ${gid}: the example product ${name} matches every term${overlay ? ` but its ${overlay}` : ""}`, JSON.stringify(d.filter((x) => x.relation !== "same")));
}
{
  const tiered = FinancingProduct.parse(fin.find((f: { name: string }) => f.name === "sba7aTiered").record).extension as Extract<FinancingProductT["extension"], { vertical: "sba" }>;
  // Figures computed by hand: guaranteed portion = amount × tier; fee = guaranteed × the line's percentage.
  const fee = (loanAmountCents: number, termMonths: number, approvedOn = "2026-12-02", e = tiered) => sbaUpfrontFee(e, { loanAmountCents, termMonths, approvedOn });
  const f1 = fee(10000000, 120), f2 = fee(10000000, 12), f3 = fee(120000000, 300), f4 = fee(120000000, 300, "2027-10-01");
  report("feeCents" in f1 && f1.guaranteedCents === 8500000 && f1.feeCents === 170000 && "feeCents" in f2 && f2.feeCents === 21250 && "feeCents" in f3 && f3.guaranteedCents === 90000000 && f3.feeCents === 3375000,
    "SBA fee: $100,000 at 85% is $85,000 guaranteed, 2% = $1,700 (0.25% = $212.50 at 12 months); $1,200,000 at 75% is $900,000, 3.75% = $33,750", JSON.stringify([f1, f2, f3]));
  report("unknown" in f4 && sbaFiscalYear("2026-09-30") === 2026 && sbaFiscalYear("2026-10-01") === 2027, "SBA fee: a schedule prices only loans approved in its own fiscal year (October 1 starts the next)", JSON.stringify(f4));
  const above = { ...tiered, guarantyFees: { ...tiered.guarantyFees!, upfront: [{ pctOfGuaranteed: 3.5, above: { guaranteedCents: 100000000, pctOfGuaranteed: 3.75 } }] } };
  const f5 = fee(200000000, 300, "2026-12-02", above);
  report("feeCents" in f5 && f5.feeCents === 5375000, "SBA fee: $1,500,000 guaranteed at 3.5% to $1,000,000 and 3.75% above is $35,000 + $18,750 = $53,750", JSON.stringify(f5));
  const cdc = (FinancingProduct.parse(fin.find((f: { name: string }) => f.name === "sba504Cdc").record).extension as typeof tiered).sba504!;
  report([[false, false], [true, false], [false, true], [true, true]].map(([newBusiness, specialPurpose]) => sba504Contribution(cdc, { newBusiness, specialPurpose })).join() === "10,15,15,20",
    "SBA 504: 10% contribution, 15% for a new business or a special-purpose building, 20% for both");
}

// Credit history: housing lates and credit events as field-dictionary counts and waiting periods.
const hist = (creditHistory: unknown) => (f: string) => getField({ scenario: { asOf: "2026-11-28", creditHistory } } as never, f).value;
const h1 = hist({ housingLates: [{ daysLate: 60, monthsAgo: 5, type: "mortgage" }, { daysLate: 30, monthsAgo: 18, type: "rent" }, { daysLate: 120, monthsAgo: 30, type: "mortgage" }],
  events: [{ type: "bankruptcy_ch7", monthsAgo: 70 }, { type: "bankruptcy_ch13", monthsAgo: 30 }, { type: "loan_modification", monthsAgo: 10 }] });
report(h1("mortgageLates30In12") === 1 && h1("mortgageLates60In12") === 1 && h1("housingLates30In24") === 2 && h1("mortgageLates30In24") === 1 && h1("mortgageLates90In24") === 0 && h1("mortgageLates120In12") === 0,
  "credit history: a 60-day late counts as a 30-day too; rent counts for housing, not mortgage; windows are by months ago");
report(h1("monthsSinceBankruptcy") === 30 && h1("monthsSinceBankruptcyCh7") === 70 && h1("bankruptciesIn84") === 2 && h1("monthsSinceCreditEvent") === 30 && h1("creditEventCount") === 3 && h1("monthsSinceForeclosure") === 1200,
  "credit history: waiting periods by event type and class (a modification isn't a major event), counts, and 1200 months when none is reported");
report(hist({ housingLates: [], events: [] })("mortgageLates30In12") === 0 && hist(undefined)("mortgageLates30In12") === undefined, "credit history: an empty list is zero; no history is unknown");
const fhaCredit = (o: Record<string, unknown>) => evaluateRules(fha.rules as never, { inputs: { purpose: "purchase", creditScore: 700, underwritingMethod: "automated", occupiedMonths: 24, identityOfInterest: false, nonOccupantBorrower: false, nonOccupantFamily: false, units: 1,
  monthsSinceBankruptcyCh7: 1200, monthsSinceForeclosure: 1200, monthsSinceDeedInLieu: 1200, monthsSinceShortSale: 1200, mortgageLates30In12: 0, mortgageLates60In12: 0, mortgageLates120In12: 0, ...o } }).decision;
report(fhaCredit({}) === "eligible" && fhaCredit({ monthsSinceBankruptcyCh7: 20 }) === "ineligible" && fhaCredit({ monthsSinceForeclosure: 30 }) === "ineligible" && fhaCredit({ monthsSinceShortSale: 40 }) === "eligible"
  && fhaCredit({ mortgageLates30In12: 3 }) === "ineligible" && fhaCredit({ mortgageLates30In12: 3, underwritingMethod: "manual" }) === "eligible" && fhaCredit({ mortgageLates30In12: 2, mortgageLates60In12: 1 }) === "ineligible",
  "FHA guideline: two years after Chapter 7, three after foreclosure or short sale, and TOTAL's mortgage-late downgrade (automated only)");

// A lender's own residual income table (gross income less debt), tested at or above a DTI; interest-only only where offered.
const tableRes = (dti: number, householdSize: number, grossResidualIncomeCents: number) => screenFinancingProduct(FinancingProduct.parse({ ...fin.find((f: { name: string }) => f.name === "wholesaleConforming").record,
  borrower: { ...fin.find((f: { name: string }) => f.name === "wholesaleConforming").record.borrower, dti: { max: 50 },
    qualifiers: { residualIncome: { ref: "table", byHouseholdSizeCents: [150000, 250000], perAdditionalPersonCents: 15000, atOrAboveDti: 45 } } } }),
  { scenario: Scenario.parse({ ...EV.baseScenario, dti, householdSize, grossResidualIncomeCents }), limits: REGISTRY_LIMITS }).messages.some((m) => m.code === "eligibility.qualifier_not_met");
report(!tableRes(44, 2, 100) && tableRes(45, 2, 249999) && !tableRes(45, 2, 250000) && tableRes(46, 4, 279999) && !tableRes(46, 4, 280000),
  "lender residual table: not tested below 45% DTI; $2,500 for two; $2,800 for four ($2,500 + 2 × $150)");
const ioOn = (product: string) => screenFinancingProduct(FinancingProduct.parse(fin.find((f: { name: string }) => f.name === product).record),
  { scenario: Scenario.parse({ ...EV.baseScenario, interestOnly: true }), limits: REGISTRY_LIMITS }).messages.some((m) => m.code === "eligibility.interest_only_not_offered");
report(ioOn("wholesaleConforming") && !ioOn("dscrInvestor"), "interest-only: refused by a product without an interest-only option");
// The comparison applies adjustments to whatever limit is in force.
const adjG = { ...fannie, id: "example:adj", rules: [{ key: "dm", when: { field: "decliningMarket", checks: [{ op: "eq", value: true }] }, effect: "adjust", adjust: { maxLtv: -5 }, source: { document: "x", section: "y" }, checkedAt: "2026-11-28" }] } as never;
const adjCmp = compareRules(FinancingProduct.parse({ ...fin.find((f: { name: string }) => f.name === "conventionalWithOverlay").record, rules: [] }), adjG);
report(adjCmp.regions.some((r) => r.summary === "decliningMarket true: maxLtv 97 (product) vs 92 (guideline), looser"), "compare rules: an adjustment moves the guideline's limit (97% less 5)", adjCmp.regions.map((r) => r.summary).join(" | "));

let refused: unknown;
try { compareRules(withMatrix(), fannie, { maxWork: 1000 }); } catch (e) { refused = e; }
report(refused instanceof ComparisonTooLarge && (refused as ComparisonTooLarge).work > 1000, "compare rules: a comparison past the work limit is refused before it runs");
{ // 0.90.0: one rule with conditions over ten fields: 3^10 combinations, each checking ten conditions, is refused
  const fields = ["dti", "creditScore", "reservesMonths", "financedProperties", "ltv", "occupiedMonths", "cltv", "termMonths", "incomeDocMonths", "newAccounts24mo"];
  const wide = FinancingProduct.parse({ ...fin.find((f: { name: string }) => f.name === "conventionalWithOverlay").record,
    rules: [{ key: "wide", when: { join: "and", conditions: fields.map((f, i) => ({ field: f, checks: [{ op: "gte", value: 10 + i }] })) }, effect: "cap", caps: { maxDti: 40 } }] });
  let big: unknown;
  try { compareRules(wide, fannie); } catch (e) { big = e; }
  report(big instanceof ComparisonTooLarge, "compare rules: a single rule with many conditions is weighed by its conditions, and a comparison too large to build is refused (0.90.0)", String(big));
}
report(overlay.regions.length > 0 && overlay.regions.length < overlay.differences.length && overlay.regions.reduce((n, r) => n + r.cells, 0) === overlay.differences.reduce((n, d) => n + d.differences.length, 0),
  "compare rules: regions group the differing cells, and account for every one", overlay.regions.map((r) => r.summary).join(" | "));
const r85 = overlay.regions.find((r) => r.differences.some((x) => x.cap === "maxLtv"));
report(!!r85 && JSON.stringify(r85.where.occupancy) === '["primary"]' && JSON.stringify(r85.where.units) === "[2,3,4]" && JSON.stringify(r85.where.rateType) === "[\"fixed\"]" && r85.summary.includes("maxLtv 85 (product) vs 95 (guideline), stricter"),
  "compare rules: the overlay's region reads as primary, two to four units", r85?.summary);
const flat = compareRules(FinancingProduct.parse({ ...fin.find((f: { name: string }) => f.name === "conventionalWithOverlay").record, rules: [] }), fannie);
report(flat.differences.some((d) => d.cell.occupancy === "second_home" && d.cell.units === 2 && d.differences[0].cap === "offered" && d.differences[0].relation === "looser"),
  "compare rules: a product with no matrix is looser where the guideline doesn't lend (second homes with two units)");

// Income for income limits: stated in the scenario, or the borrowers' monthly income in the household × 12.
const incomeHh = { people: [{ id: "example:p1", roles: ["borrower"] }, { id: "example:p2", roles: ["coborrower"] }, { id: "example:p3", roles: ["account_holder"] }],
  income: [{ personId: "example:p1", monthlyCents: { value: 500000 } }, { personId: "example:p2", monthlyCents: { value: 250000 } }, { personId: "example:p3", monthlyCents: { value: 900000 } }] };
report(getField({ household: incomeHh }, "annualIncomeCents").value === (500000 + 250000) * 12, "income: the borrowers' monthly income × 12, without other household members");

// 19. The registry: published limit tables, complete and consistent, and an index that matches the files.
const byYear = (id: string) => REGISTRY_LIMITS.find((t) => t.id === id)!;
const counties = (t: LimitTableT) => new Set(Object.keys(t.amountsCents ?? {}).map((k) => k.split("-")[0]));
for (const t of REGISTRY_LIMITS.filter((x) => x.keyedBy === "county_units" && x.nationalCents == null)) {
  const keys = Object.keys(t.amountsCents ?? {}), cs = counties(t);
  report(keys.length === cs.size * 4 && [...cs].every((c) => [1, 2, 3, 4].every((u) => (t.amountsCents ?? {})[`${c}-${u}`] > 0)), `registry limits: ${t.id} has all four unit counts for every county`, `${cs.size} counties`);
  report([...cs].every((c) => { const a = t.amountsCents!; return a[`${c}-1`] < a[`${c}-2`] && a[`${c}-2`] < a[`${c}-3`] && a[`${c}-3`] < a[`${c}-4`]; }), `registry limits: ${t.id} rises with each unit`);
  report(!!t.source.url && !!t.checkedAt, `registry limits: ${t.id} cites its source and when it was checked`);
}
const fhfa26 = byYear("pfp:fhfa-conforming-2026"), fhfa27 = byYear("pfp:fhfa-conforming-2027"), fha26 = byYear("pfp:hud-fha-forward-2026");
report(JSON.stringify([...counties(fhfa26)].sort()) === JSON.stringify([...counties(fha26)].sort()) && counties(fhfa27).size === counties(fhfa26).size,
  "registry limits: FHFA and HUD cover the same counties");
const cook = (asOf: string, amountCents: number) => screenFinancingProduct(FinancingProduct.parse(fin.find((f: { name: string }) => f.name === "wholesaleConforming").record),
  { scenario: Scenario.parse({ ...EV.baseScenario, asOf, amountCents, collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: Math.ceil(amountCents / 0.8), appraisedValueCents: Math.ceil(amountCents / 0.8) }] }), limits: REGISTRY_LIMITS });
const cook26 = fhfa26.amountsCents!["17031-1"], cook27 = fhfa27.amountsCents!["17031-1"];
report(cook("2026-11-25", cook26).decision === "eligible" && cook("2026-11-25", cook26 + 100).messages.some((m) => m.code === "eligibility.amount_out_of_range"),
  "registry limits: Cook County in 2026, at the FHFA limit and $1 over");
report(cook27 > cook26 && cook("2027-01-15", cook26 + 100).decision === "eligible", "registry limits: in 2027 the 2027 table applies");
const index = JSON.parse(readFileSync("registry/index.json", "utf8")).records as { file: string; hash: string; kind: string }[];
// 0.78.0: the project's shared institutions parse, sit in its own namespace, and are in the index
for (const r of index.filter((x) => x.kind === "institution")) {
  const p = Institution.safeParse(JSON.parse(readFileSync(`registry/${r.file}`, "utf8")));
  report(p.success && p.data.id.startsWith("pfp:"), `registry institution: ${r.file} is a valid institution in pfp:`, p.success ? "" : p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
}
report(index.some((x) => x.kind === "institution" && x.file === "institutions/us-treasury.json"), "registry: the U.S. Treasury is a shared issuer, pfp:inst_us_treasury");
const stale = index.filter((r) => {
  const rec = JSON.parse(readFileSync(`registry/${r.file}`, "utf8"));
  return canonicalHash(r.kind === "attributes" ? { id: "pfp:attributes", count: rec.length, attributes: rec } : rec) !== r.hash;
});
// Where a loan falls: conforming, high balance, or jumbo, from the published baseline and county limit.
const cls = (county: string, amountCents: number, units = 1) => getField({ scenario: Scenario.parse({ ...EV.baseScenario, asOf: "2026-11-27", amountCents,
  geo: { state: county === "06037" ? "CA" : county === "02013" ? "AK" : "IL", county }, collateral: [{ kind: "property", propertyType: "sfr", units }] }), limits: REGISTRY_LIMITS }, "loanLimitClass").value;
const base26 = byYear("pfp:fhfa-baseline-2026");
report(cls("06037", base26.amountsCents!["06037-1"]) === "conforming" && cls("06037", base26.amountsCents!["06037-1"] + 100) === "high_balance"
  && cls("06037", fhfa26.amountsCents!["06037-1"]) === "high_balance" && cls("06037", fhfa26.amountsCents!["06037-1"] + 100) === "jumbo",
  "loan limit class: in Los Angeles County, $1 over the baseline is high balance, and $1 over the county limit is jumbo");
report(cls("17031", fhfa26.amountsCents!["17031-1"] + 100) === "jumbo" && base26.amountsCents!["17031-1"] === fhfa26.amountsCents!["17031-1"],
  "loan limit class: where the county limit is the baseline (Cook County), there's no high-balance band");
report(base26.amountsCents!["02013-1"] === Math.round(base26.amountsCents!["17031-1"] * 1.5 / 100) * 100, "baseline: Alaska's statutory baseline is 150% of the national one");
report([...counties(base26)].every((c) => [1, 2, 3, 4].every((u) => base26.amountsCents![`${c}-${u}`] <= fhfa26.amountsCents![`${c}-${u}`])), "baseline: never above the county's limit");
// FHA and conforming limits are set separately: a county can be higher under either. Each product uses its own program's table.
const fhaAbove = [...counties(fha26)].filter((c) => fha26.amountsCents![`${c}-1`] > fhfa26.amountsCents![`${c}-1`]);
report(fhaAbove.length > 0 && [...counties(fha26)].some((c) => fha26.amountsCents![`${c}-1`] < fhfa26.amountsCents![`${c}-1`]),
  "program limits: some counties are higher under FHA, others under the conforming limit", `${fhaAbove.length} counties higher under FHA`);
const pitkin = "08097", between = Math.round((fhfa26.amountsCents![`${pitkin}-1`] + fha26.amountsCents![`${pitkin}-1`]) / 2 / 100) * 100;
const amountIn = (product: string, amountCents: number) => !screenFinancingProduct(FinancingProduct.parse(fin.find((f: { name: string }) => f.name === product).record),
  { scenario: Scenario.parse({ ...EV.baseScenario, asOf: "2026-11-27", amountCents, geo: { state: "CO", county: pitkin },
    collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: amountCents * 2, appraisedValueCents: amountCents * 2 }] }), limits: REGISTRY_LIMITS })
  .messages.some((m) => m.code === "eligibility.amount_out_of_range");
report(fhaAbove.includes(pitkin) && amountIn("fhaPurchase", between) && !amountIn("wholesaleConforming", between),
  "program limits: in Pitkin County, CO, an amount between the two limits fits the FHA product and not the conforming one");
// Area median income by tract, whose AMI the product names. These tables aren't published (their redistribution terms
// aren't cleared), so they exist only where someone has built them from research/raw/; without them, these checks skip.
if (!REGISTRY_LIMITS.some((t) => t.id === "pfp:fannie-ami-2026")) console.log("skip registry AMI checks: the restricted AMI tables aren't built here (bun run scripts/build-limit-tables.ts)");
else {
  for (const id of ["pfp:fannie-ami-2026", "pfp:freddie-ami-2026", "pfp:fhfa-ami-2026"]) {
    const t = byYear(id), keys = Object.keys(t.amountsCents ?? {});
    report(keys.length > 80000 && keys.every((k) => /^\d{11}$/.test(k)) && Object.values(t.amountsCents!).every((v) => v > 0), `registry AMI: ${id} has an AMI for every tract it lists`, `${keys.length} tracts`);
  }
  const fannieAmi = byYear("pfp:fannie-ami-2026"), cookTract = Object.keys(fannieAmi.amountsCents!).find((k) => k.startsWith("17031"))!;
  const homeReady = (publisher: string, annualIncomeCents: number, asOf = "2026-07-01") => screenFinancingProduct(FinancingProduct.parse({ ...fin.find((f: { name: string }) => f.name === "affordableConventional").record,
    borrower: { ...fin.find((f: { name: string }) => f.name === "affordableConventional").record.borrower, qualifiers: { incomeLimit: { ref: "area_median_income", basis: "census_tract", pctOfAmi: { max: 80 }, publisher } } } }),
    { scenario: Scenario.parse({ ...EV.baseScenario, asOf, annualIncomeCents, geo: { state: "IL", county: "17031", tract: cookTract } }), limits: REGISTRY_LIMITS });
  const eighty = Math.floor(fannieAmi.amountsCents![cookTract] * 0.8);
  report(homeReady("Fannie Mae", eighty).decision === "eligible" && homeReady("Fannie Mae", eighty + 100).messages.some((m) => m.code === "eligibility.qualifier_not_met"),
    `registry AMI: HomeReady in Cook County tract ${cookTract}, at 80% of Fannie Mae's AMI and $1 over`);
  report(homeReady("Freddie Mac", eighty).decision === "eligible", "registry AMI: the same tract under Freddie Mac's table (Home Possible)");
  report(homeReady("Fannie Mae", eighty, "2026-06-01").messages.some((m) => m.code === "eligibility.limit_unknown"), "registry AMI: before June 13, 2026, the 2026 figures don't apply yet");
}
// HUD's FY2026 income limits: by HUD area (a county, or a New England town) and household size.
const hudAmi = byYear("pfp:hud-ami-2026"), hudLow = byYear("pfp:hud-il-low-2026");
report(!!hudAmi && !!hudLow && Object.keys(hudAmi.amountsCents!).length > 4000 && Object.keys(hudLow.amountsCents!).length === Object.keys(hudAmi.amountsCents!).length * 8,
  "registry HUD: area median income for every HUD area, and limits for 1 to 8 people in each");
const capped = Object.keys(hudAmi?.amountsCents ?? {}).filter((a) => Math.abs(hudLow.amountsCents![`${a}-4`] - hudAmi.amountsCents![a] * 0.8) > 5000).length;
report(capped > 100, "registry HUD: the low-income limit isn't simply 80% of the median (HUD adjusts and caps it), which is why programs point to the published limit", `${capped} areas differ by more than $50`);
const hudLowProduct = (annualIncomeCents: number, householdSize: number, geo: Record<string, string>) => screenFinancingProduct(FinancingProduct.parse(fin.find((f: { name: string }) => f.name === "hudLowIncome").record),
  { scenario: Scenario.parse({ ...EV.baseScenario, asOf: "2026-11-27", annualIncomeCents, householdSize, geo }), limits: REGISTRY_LIMITS });
const autauga = hudLow?.amountsCents?.["0100199999-4"] ?? 0;
report(autauga > 0 && hudLowProduct(autauga, 4, { state: "AL", county: "01001" }).decision !== "ineligible"
  && hudLowProduct(autauga + 100, 4, { state: "AL", county: "01001" }).messages.some((m) => m.code === "eligibility.qualifier_not_met"),
  "registry HUD: a low-income program in Autauga County, AL, at HUD's 4-person limit and $1 over");
const town = Object.keys(hudAmi?.amountsCents ?? {}).find((a) => a.startsWith("25") && !a.endsWith("99999"))!;
const townLimit = hudLow?.amountsCents?.[`${town}-3`] ?? 0;
report(!!town && hudLowProduct(townLimit, 3, { state: "MA", county: town.slice(0, 5), countySubdivision: town.slice(5) }).messages.every((m) => m.code !== "eligibility.qualifier_not_met")
  && hudLowProduct(townLimit, 3, { state: "MA", county: town.slice(0, 5) }).messages.some((m) => m.code === "eligibility.limit_unknown" && m.content.includes("countySubdivision")),
  `registry HUD: a Massachusetts town (${town}) by its county subdivision; the county alone isn't enough there`);
// FFIEC's 2026 census file: the estimated MSA/MD median family income by tract, published (unlike Fannie's and Freddie's).
const ffiec = byYear("pfp:ffiec-ami-2026");
report(!!ffiec && Object.keys(ffiec.amountsCents!).length === 85529 && Object.keys(ffiec.amountsCents!).every((k) => /^\d{11}$/.test(k) && !k.endsWith("999999")),
  "registry FFIEC: the 85,529 tracts its release notes give, without the small-county roll-ups");
const cookFfiecTract = Object.keys(ffiec?.amountsCents ?? {}).find((k) => k.startsWith("17031"))!;
const ffiecProduct = (annualIncomeCents: number) => screenFinancingProduct(FinancingProduct.parse({ ...fin.find((f: { name: string }) => f.name === "affordableConventional").record,
  borrower: { ...fin.find((f: { name: string }) => f.name === "affordableConventional").record.borrower, qualifiers: { incomeLimit: { ref: "area_median_income", basis: "census_tract", pctOfAmi: { max: 80 }, publisher: "FFIEC" } } } }),
  { scenario: Scenario.parse({ ...EV.baseScenario, asOf: "2026-11-27", annualIncomeCents, geo: { state: "IL", county: "17031", tract: cookFfiecTract } }), limits: REGISTRY_LIMITS });
const ffiec80 = Math.floor((ffiec?.amountsCents?.[cookFfiecTract] ?? 0) * 0.8);
report(ffiec80 > 0 && !ffiecProduct(ffiec80).messages.some((m) => m.code === "eligibility.qualifier_not_met") && ffiecProduct(ffiec80 + 100).messages.some((m) => m.code === "eligibility.qualifier_not_met"),
  `registry FFIEC: 80% of FFIEC's median in Cook County tract ${cookFfiecTract}, and $1 over`);
// VA's residual income (Pamphlet 26-7, Chapter 4, Topic 9.e), on the chapter's own worked examples.
const vaRes = (state: string, householdSize: number, amountCents: number, residualIncomeCents: number) => screenFinancingProduct(FinancingProduct.parse(fin.find((f: { name: string }) => f.name === "vaPurchase").record),
  { scenario: Scenario.parse({ ...EV.baseScenario, asOf: "2026-11-28", geo: { state }, amountCents, householdSize, residualIncomeCents, borrower: { veteran: true, vaEntitlementUsedCents: 0, vaResidualReduction: false },
    collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: amountCents, appraisedValueCents: amountCents }] }), limits: REGISTRY_LIMITS })
  .messages.some((m) => m.code === "eligibility.qualifier_not_met");
report(!vaRes("AZ", 3, 40000000, 99000) && vaRes("AZ", 3, 40000000, 98900), "registry VA: a family of 3 in Arizona at $400,000 needs $990 a month (the chapter's example)");
report(!vaRes("GA", 8, 15000000, 119900) && vaRes("GA", 8, 15000000, 119800), "registry VA: a family of 8 in Georgia at $150,000 needs $1,199, counting seven (the chapter's example)");
// Fixes from the v0.14.0..v0.21.0 review.
const ws = fin.find((f: { name: string }) => f.name === "wholesaleConforming").record;
const wsWith = (patch: Record<string, unknown>) => FinancingProduct.parse({ ...ws, ...patch });
report([...CREDIT_EVENTS, "bankruptcy", "major"].every((e) => creditEventField(e) in FIELDS), "credit events: every event a product can name a waiting period for has a field");
const ch11 = screenFinancingProduct(wsWith({ borrower: { ...ws.borrower, creditEvents: [{ event: "bankruptcy_ch11", minMonthsSince: 48 }] } }),
  { scenario: Scenario.parse({ ...EV.baseScenario, creditHistory: { housingLates: [], events: [{ type: "bankruptcy_ch11", monthsAgo: 30 }] } }), limits: REGISTRY_LIMITS });
report(ch11.messages.some((m) => m.code === "eligibility.credit_event_too_recent"), "credit events: a Chapter 11 waiting period screens");
report(!!hudAmi && lookupLimit(REGISTRY_LIMITS, "area_median_income", "2026-06-01", "17031", undefined, { keyedBy: "area", publisher: "HUD", subdivision: "14000" })?.valueCents
  === lookupLimit(REGISTRY_LIMITS, "area_median_income", "2026-06-01", "17031", undefined, { keyedBy: "area", publisher: "HUD" })?.valueCents,
  "registry HUD: outside New England, a county subdivision falls back to the whole county");
const irrrlG = GUIDELINES.find((g) => g.id === "pfp:va-irrrl")!;
const openIrrrl = compareRules(FinancingProduct.parse({ ...fin.find((f: { name: string }) => f.name === "vaPurchase").record, extension: { ...fin.find((f: { name: string }) => f.name === "vaPurchase").record.extension, purposes: ["streamline_refi"] }, rules: [] }), irrrlG);
report(openIrrrl.differences.some((d) => d.cell.firstLienType === "(other)" && d.differences.some((x) => x.cap === "offered" && x.relation === "looser")),
  "compare rules: a product that refinances a lien the guideline excludes (a non-VA first lien as an IRRRL) shows as looser", JSON.stringify(openIrrrl.regions.map((r) => r.summary)));
const adjAt = (ltvPct: number) => screenFinancingProduct(wsWith({ collateral: [{ ...ws.collateral[0], ltv: { max: 90 } }], rules: [
  { key: "wide", when: { field: "units", checks: [{ op: "gte", value: 1 }] }, effect: "cap", caps: { maxLtv: { value: 97, exclusive: true } } },
  { key: "declining", when: { field: "decliningMarket", checks: [{ op: "eq", value: true }] }, effect: "adjust", adjust: { maxLtv: -5 } }] }),
  { scenario: Scenario.parse({ ...EV.baseScenario, amountCents: 40000000 * ltvPct / 100, collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: 40000000, appraisedValueCents: 40000000, decliningMarket: true }] }), limits: REGISTRY_LIMITS });
report(!adjAt(85).messages.some((m) => m.code === "eligibility.cap_exceeded") && adjAt(85.5).messages.some((m) => m.code === "eligibility.cap_exceeded"),
  "adjust rules: moved from the product's inclusive 90%, the limit is 85% inclusive, not the looser rule's exclusive cap");
const vaAsk = screenFinancingProduct(FinancingProduct.parse(fin.find((f: { name: string }) => f.name === "vaPurchase").record),
  { scenario: Scenario.parse({ ...EV.baseScenario, geo: { state: "IL" }, amountCents: 40000000, borrower: { veteran: true, vaEntitlementUsedCents: 2000000, vaResidualReduction: false } }), limits: REGISTRY_LIMITS });
report(!vaAsk.messages.some((m) => m.field === "vaAvailableGuarantyCents" && m.code === "eligibility.needs_field") && vaAsk.messages.some((m) => m.code === "eligibility.needs_field" && m.field === "countyFips"),
  "VA guaranty: with partial entitlement and no county, screening asks for the county, not the guaranty");
{ // 0.90.0: times are compared as instants: a string comparison puts "…00.500Z" before "…00Z", though it's later
  const { instant } = await import("../src/core/primitives");
  const later = "2026-12-01T00:00:00.500Z", earlier = "2026-12-01T00:00:00Z";
  report(later < earlier && instant(later) > instant(earlier), "times: an instant with fractional seconds compares as later, as it is, not as its string sorts (0.90.0)");
}
{ // 0.90.0: a state-chartered insured bank's loan officers are federally registered too, under insured_depository
  const fb = L.institutions.find((i: { id: string }) => i.id === "example:inst_first_bank");
  const stateBank = { ...fb, id: "example:inst_state_bank", charter: { type: "state_nonmember_bank", charteringAuthority: "OH Division of Financial Institutions", primaryFederalRegulator: "fdic" },
    exemptions: fb.exemptions.map((e: object) => ({ ...e, reason: "insured_depository" })) };
  const asFederal = Institution.safeParse({ ...stateBank, exemptions: fb.exemptions });
  const uninsured = Institution.safeParse({ ...stateBank, depositInsurance: { ...fb.depositInsurance, status: "terminated" } });
  report(Institution.safeParse(stateBank).success && !asFederal.success && !uninsured.success
    && licenseIssues(Institution.parse(stateBank), "mortgage_lender", "TX", "2026-11-17", lic, { id: "example:lo_bank", activity: "mortgage_loan_originator" }).length === 0,
    "license: a state-chartered FDIC-insured bank uses insured_depository, needing active insurance; its registered loan officer needs no state license (0.90.0)");
}
{ // 0.90.0: a new first lien's CLTV counts the financing behind it: a $15,000 assistance second on a $350,000 purchase at 96.5% LTV
  const at = (over: object) => getField({ scenario: { asOf: "2026-12-20", purpose: "purchase", amountCents: 33775000, collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: 35000000, appraisedValueCents: 35000000 }], ...over } } as never, "cltv").value;
  report(at({}) === 96.5 && at({ subordinateFinancingCents: 1500000 }) === 100.786, "CLTV: a first lien counts an assistance second or piggyback behind it; with none it equals the LTV (0.90.0)", `${at({})} ${at({ subordinateFinancingCents: 1500000 })}`);
}
{ // 0.90.0: the guaranty plus the down payment covers 25% of the lesser of price and value, not of the loan
  const vaP = FinancingProduct.parse(fin.find((f: { name: string }) => f.name === "vaPurchase").record);
  const minPct = vaP.borrower.qualifiers!.vaGuarantyCoverage!.minPct, price = 60000000;
  const sc = (amountCents: number) => Scenario.parse({ ...EV.baseScenario, geo: { state: "IL", county: "17031" }, amountCents, borrower: { veteran: true, vaEntitlementUsedCents: 12000000, vaResidualReduction: false },
    collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: price, appraisedValueCents: price }] });
  // $120,000 of entitlement in use, so the guaranty is set by what's left of it, not by 25% of the loan
  const g = getField({ scenario: sc(57000000), limits: REGISTRY_LIMITS } as never, "vaAvailableGuarantyCents").value as number;
  const downNew = Math.ceil(price * minPct / 100) - g, downOld = Math.ceil((Math.ceil(price * minPct / 100) - g) / (1 + minPct / 100));
  const short = (down: number) => screenFinancingProduct(vaP, { scenario: sc(price - down), limits: REGISTRY_LIMITS }).messages.some((m) => m.code === "eligibility.qualifier_not_met" && m.content.includes("lesser of price and value"));
  report(g > 0 && g === getField({ scenario: sc(55000000), limits: REGISTRY_LIMITS } as never, "vaAvailableGuarantyCents").value && downOld < downNew && short(Math.floor((downOld + downNew) / 2)) && !short(downNew),
    "VA guaranty: with partial entitlement the down payment covers its share of the lesser of price and value, not of the loan (0.90.0)", `guaranty ${g}, down needed ${downNew}, the loan-based formula's ${downOld}`);
}
const usdaOne = compareRules(FinancingProduct.parse({ ...ws, collateral: [{ ...ws.collateral[0], units: { min: 1, max: 1 } }], rules: [
  { key: "u", when: { field: "units", checks: [{ op: "gte", value: 1 }] }, effect: "cap", caps: { maxLtv: 100 } }] }), usda);
report(!usdaOne.differences.some((d) => (d.cell.units as number) > 1), "compare rules: a guideline's own unit limit (USDA, one unit) is read, so 2 to 4 units aren't a product overlay");
const lates36 = screenFinancingProduct(wsWith({ borrower: { ...ws.borrower, housingHistoryMaxLates: { days30: 0, months: 36 } } }),
  { scenario: Scenario.parse({ ...EV.baseScenario, creditHistory: { housingLates: [] } }), limits: REGISTRY_LIMITS });
report(!lates36.messages.some((m) => m.code === "eligibility.needs_field" && /housing|creditHistory/.test(`${m.field} ${m.content}`)),
  "housing history: a 36-month window (no field of its own) is counted from the credit history", JSON.stringify(lates36.messages.map((m) => m.content)));
const noIpc = compareRules(FinancingProduct.parse({ ...fin.find((f: { name: string }) => f.name === "conventionalWithOverlay").record,
  collateral: [{ ...fin.find((f: { name: string }) => f.name === "conventionalWithOverlay").record.collateral[0], maxConcessionPct: undefined }],
  rules: fin.find((f: { name: string }) => f.name === "conventionalWithOverlay").record.rules.filter((r: { key: string }) => !r.key.startsWith("concessions-")) }), fannie);
report(noIpc.regions.some((r) => r.summary.includes("maxConcessionPct no limit (product) vs 3 (guideline), looser")),
  "compare rules: a product with no concession limit is looser than Fannie Mae's 3% above 90% LTV", noIpc.regions.map((r) => r.summary).join(" | "));
const usdaIpc = evaluateRules(usda.rules as never, { inputs: { sellerConcessionPct: 7 } });
report(usdaIpc.decision === "ineligible", "USDA: seller concessions above 6% of the price aren't eligible");
const hecm = byYear("pfp:hud-hecm-2026");
const hecm27 = byYear("pfp:hud-hecm-2027");   // FHA INFO 2026-29: $1,283,100 for 2027
report(!!hecm && hecm.nationalCents === lookupLimit(REGISTRY_LIMITS, "hecm_national_limit", "2026-06-01")?.valueCents
  && lookupLimit(REGISTRY_LIMITS, "hecm_national_limit", "2027-02-01")?.valueCents === (hecm27 ? 128310000 : undefined),
  "registry limits: the 2026 HECM maximum claim amount applies through 2026, and 2027's after");
// 0.99.0: USDA's guaranteed loan income limit (HB-1-3555 Appendix 5, PN 657), by HUD area and household size
if (REGISTRY_LIMITS.some((t) => t.id === "pfp:usda-guaranteed-income-2026")) {
  const usda = (county: string, size: number, subdivision?: string) => lookupLimit(REGISTRY_LIMITS, "usda_guaranteed_income", "2026-09-01", county, undefined, { keyedBy: "area_household", householdSize: size, subdivision })?.valueCents;
  report(usda("48201", 4) === 12280000 && usda("48201", 5) === 16210000, "USDA income limits: Harris County, TX is at the floor, $122,800 for 1 to 4 people and $162,100 for 5 to 8");
  report(usda("15003", 3) === 17710000, "USDA income limits: Urban Honolulu is $177,100 for 1 to 4 people");
  report(usda("36119", 1) === 18270000 && usda("36119", 1) !== usda("36005", 1), "USDA income limits: Westchester County, a statutory exception area, has its own limit");
  report(usda("02020", 4) === undefined && usda("48201", 4, undefined) !== undefined && lookupLimit(REGISTRY_LIMITS, "usda_guaranteed_income", "2026-07-12", "48201", undefined, { keyedBy: "area_household", householdSize: 4 }) === undefined,
    "USDA income limits: Alaska is left out (road and off-road limits), and the table starts July 13, 2026");
}
report(stale.length === 0 && index.length === 1 + QUESTION_SETS.length + GUIDELINES.length + index.filter((r) => r.kind === "institution").length, "registry index: every record kept in the repository listed, hashes current (run bun run build)", stale.map((r) => r.file).join(", "));

// the evaluator's smaller checks
{
  const issues = ruleIssues([{ key: "ne-list", when: { field: "occupancy", checks: [{ op: "ne", value: ["investment"] }] }, effect: "ineligible" },
    { key: "back", when: { field: "creditScore", checks: [{ op: "between", value: [700, 600] }] }, effect: "ineligible" }]);
  report(issues.some((x) => x.includes("ne takes one value")) && issues.some((x) => x.includes("low to high")), "rule checks: ne with a list, and between [700, 600], are flagged", issues.join(" | "));
  const purchase = Scenario.parse({ ...EV.baseScenario, purpose: "purchase", collateral: [{ kind: "property", propertyType: "sfr", units: 1, appraisedValueCents: 60000000 }] });
  report(getField({ scenario: purchase }, "ltvValueBasisCents").value === undefined, "derivations: a purchase with an appraisal and no price has no value basis until the price is known");
  const conf = FinancingProduct.parse({ ...fin.find((c: { name: string }) => c.name === "wholesaleConforming").record, geo: { include: [{ kind: "county", fips: "17031" }] } });
  report(JSON.stringify(financingToSchemaOrg(conf).areaServed).includes("17031"), "schema.org: a product offered in one county isn't marked as offered nowhere", JSON.stringify(financingToSchemaOrg(conf).areaServed));
  const hh2 = Household.parse(load("household.json").valid.find((c: { record: { id: string } }) => c.record.id === "example:hh_2").record);
  const refi = { scenario: { id: "example:sc-car", asOf: "2026-11-17", family: "financing", vertical: "auto", purpose: "rate_term_refi", geo: { state: "IL" }, householdRef: "example:hh_2", subjectAssetId: "example:car2" }, household: hh2 };
  const v = (f: string) => getField(refi as never, f).value;
  report(v("vehicleAgeYears") === 8 && v("vehicleMileage") === 88000 && v("vehicleValueCents") === 1120000, "fields: a vehicle's age, mileage and value come from the household's asset the scenario names",
    JSON.stringify({ age: v("vehicleAgeYears"), mileage: v("vehicleMileage"), value: v("vehicleValueCents") }));
}

// the schemas' smaller fixes (0.50.0)
{
  const { Application } = await import("../src/core/shopper");
  const { ConditionGroup, Questionnaire } = await import("../src/core/primitives");
  const { Attribution } = await import("../src/core/attribution");
  const apps = load("application.json").valid as { name: string; record: Record<string, any> }[];
  const denied = apps.find((c) => c.name === "deniedApplication")!.record;
  const approvedEvents = [...denied.events.slice(0, 2), { status: "approved", at: "2026-11-18T15:00:00Z", by: "provider" }, { status: "clear_to_close", at: "2026-11-25T15:00:00Z", by: "provider" }];
  const ctc = { ...denied, status: "clear_to_close", events: approvedEvents, outcome: { decision: "approved", reasons: [], decidedAt: "2026-11-18T15:00:00Z" } };
  report(Application.safeParse(ctc).success, "applications: an approved loan goes on to clear to close", Application.safeParse(ctc).error?.issues.map((i) => i.message).join("; ") ?? "");
  const opened = apps.find((c) => c.name === "accountOpened")!.record;
  const deniedOpening = { ...opened, status: "denied", events: [...opened.events.slice(0, -1), { ...opened.events.at(-1), status: "denied" }],
    outcome: { decision: "denied", reasons: [{ code: "other", text: "Couldn't verify identity" }], usedConsumerReport: false, decidedAt: opened.events.at(-1).at } };
  report(Application.safeParse(deniedOpening).success, "applications: an account-opening denial that used no consumer report needs no adverse action notice",
    Application.safeParse(deniedOpening).error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") ?? "");
  const quotes = load("quote.json").valid as { name: string; record: Record<string, any> }[];
  const ind = quotes.find((c) => c.name === "indicative")!.record;
  const cuAuto = { ...ind, provider: { ...ind.provider, kindAtQuote: "credit_union", nmlsId: undefined } };
  report(Quote.safeParse(cuAuto).success, "quotes: a credit union's non-mortgage quote needs no NMLS id", Quote.safeParse(cuAuto).error?.issues.map((i) => i.message).join("; ") ?? "");
  const broker = quotes.find((c) => c.name === "providerQuote")!.record;
  report(!Quote.safeParse({ ...broker, provider: { ...broker.provider, nmlsId: undefined } }).success, "quotes: a mortgage broker's quote still needs its NMLS id");
  report(Questionnaire.safeParse({ omit: [], items: [{ attributeId: "roof_age_years", required: true }] }).success, "questionnaires: an empty omit list is no omission");
  let deep: unknown = { field: "dti", checks: [{ op: "lte", value: 45 }] };
  for (let i = 0; i < 3000; i++) deep = { join: "and", conditions: [deep] };
  let threw = false, r: { success: boolean } = { success: true };
  try { r = ConditionGroup.safeParse(deep); } catch { threw = true; }
  report(!threw && !r.success, "rules: 3,000 nested condition groups are refused, not a crash");
  const att = load("attribution.json").valid[0].record as Record<string, any>;
  const t = att.firstTouchAt as string, later = t.replace("Z", ".500Z");
  report(Attribution.safeParse({ ...att, firstTouchAt: t, touches: att.touches.map((x: object) => ({ ...x, at: later })) }).success,
    "timestamps: compared as instants, so a touch half a second after the first touch isn't before it");
}
{
  // question planning: every operator, dictionary fields, real dates, and the right state's prohibitions
  const { Attribute: AttrSchema, Questionnaire: Q } = await import("../src/core/primitives");
  const num = REGISTRY.find((a) => a.type === "number" && a.subject === "property")!, other = REGISTRY.find((a) => a.subject === "property" && a.id !== num.id)!;
  const home = (known: [string, unknown][]): Subject[] => [{ ref: "example:home", kind: "property", known: new Map(known) }];
  const asked = (when: object, known: [string, unknown][]) => planQuestions(REGISTRY, [Q.parse({ items: [{ attributeId: other.id, required: true, when }] })], home(known), "IL", SETS).some((x) => x.attributeId === other.id);
  report(!asked({ field: `attr:${num.id}`, checks: [{ op: "gt", value: 50 }] }, [[num.id, 5]]) && asked({ field: `attr:${num.id}`, checks: [{ op: "gt", value: 50 }] }, [[num.id, 60]])
    && !asked({ field: `attr:${num.id}`, checks: [{ op: "in", value: [1, 2] }] }, [[num.id, 5]]), "questions: a condition's operator is applied (gt, in), not just whether the value is known");
  report(asked({ field: "occupancy", checks: [{ op: "eq", value: "primary" }] }, [["occupancy", "primary"]]), "questions: a condition on a dictionary field reads that field");
  const dateAttr = AttrSchema.parse({ id: "roof_replaced_on", label: "Roof replaced", subject: "property", type: "date", preferredSources: ["self_reported"], sensitivity: "public", usableIn: ["insurance"], status: "registered", version: 1 });
  const dated = (v: string) => checkAttributeValue([dateAttr], AttributeValue.parse({ value: { attributeId: dateAttr.id, value: v }, asOf: "2026-11-17", recordedAt: "2026-11-17T12:00:00Z", source: { kind: "self_reported" }, verification: { status: "unverified" } })).length === 0;
  report(dated("2026-11-17") && !dated("2026-02-30") && !dated("12") && !dated("foo 1"), "questions: a date attribute takes a real calendar date");
  const ho = load("insurance-product.json").valid.find((c: { name: string }) => c.name === "homeownersOnSet").record.questionnaire;
  const withMarital = resolveQuestionnaire(Q.parse({ ...ho, items: [...ho.items, { attributeId: "marital_status", required: true }] }), SETS, "ZZ");
  report(withMarital.items.some((i) => i.attributeId === "marital_status"), "questions: another line's state prohibition (auto's) doesn't apply to a homeowners product");
}

// 0.50.0's new rules, each applying only to records written for 0.50.0 or later: refused at 0.50.0, accepted as written for 0.49
{
  const { FinancingProduct: FP } = await import("../src/core/financingProduct");
  const { DepositProduct: DP } = await import("../src/core/depositProduct");
  const { Application: App, Household: HH, CondoProject: CP } = await import("../src/core/shopper");
  const { Institution: Inst } = await import("../src/core/institution");
  const { Document: Doc } = await import("../src/core/primitives");
  const rec = (file: string, name: string) => structuredClone((load(file).valid as { name: string; record: Record<string, any> }[]).find((c) => c.name === name)!.record);
  const cases: [string, z.ZodType, Record<string, any>, (r: Record<string, any>) => void, string][] = [
    ["references are record ids", Quote, rec("quote.json", "providerQuote"), (r) => { r.productId = "First Bank"; }, "productId"],
    ["a CD penalty says how much", DP, rec("deposit-product.json", "bankCd"), (r) => { delete r.cd.earlyWithdrawal.value; }, "cd.earlyWithdrawal.value"],
    ["rate tiers don't overlap", DP, rec("deposit-product.json", "bankCd"), (r) => { r.rate.tiers = [{ balanceCents: { min: 0, max: 5000000 }, apy: 4 }, { balanceCents: { min: 1000000, max: null }, apy: 4.2 }]; }, "rate.tiers.1"],
    ["the headline is the detail's APR", Quote, rec("quote.json", "providerQuote"), (r) => { r.headline = { ...r.headline, value: 1.0 }; }, "headline.value"],
    ["one floor per borrower role", FP, rec("financing-product.json", "wholesaleConforming"), (r) => { r.borrower.credit.roleMinimums = [{ role: "primary", minScore: 620 }, { role: "primary", minScore: 640 }]; }, "roleMinimums"],
    ["conditions keyed uniquely", App, rec("application.json", "deniedApplication"), (r) => { const c = { key: "paystubs", stage: "prior_to_approval", kind: "document", document: { kind: "pay_stub" }, reason: "Income", requestedOf: "borrower", status: "open", history: [{ status: "open", at: "2026-11-17T15:00:00Z", by: "underwriter" }] }; r.conditions = [c, c]; }, "conditions"],
    ["a product expires after it takes effect", FP, rec("financing-product.json", "wholesaleConforming"), (r) => { r.expirationDate = "2020-01-01"; }, "expirationDate"],
    ["limits aren't negative", FP, rec("financing-product.json", "wholesaleConforming"), (r) => { r.borrower.credit.minScore = -620; }, "minScore"],
    ["a warrantable project has no reasons", CP, rec("condo-project.json", "condoProject"), (r) => { r.warrantable = true; r.nonWarrantableReasons = ["litigation"]; }, "nonWarrantableReasons"],
    ["a sha256 is hex", Doc, rec("document.json", load("document.json").valid[0].name), (r) => { r.sha256 = "z".repeat(64); }, "sha256"],
    ["an NMLS id is digits", Inst, rec("institution.json", load("institution.json").valid[0].name), (r) => { r.identifiers = [...(r.identifiers ?? []), { scheme: "nmls", value: "NMLS-12" }]; }, "identifiers"],
  ];
  for (const [label, schema, base, mutate, path] of cases) {
    const now = structuredClone(base); now.schemaVersion = "0.50.0"; mutate(now);
    const before = structuredClone(now); before.schemaVersion = "0.49.19";
    const r = schema.safeParse(now), b = schema.safeParse(before);
    const issues = r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    report(!r.success && issues.some((x) => x.includes(path)) && b.success, `0.50.0: ${label}, for records written for 0.50.0 (not for 0.49)`,
      `${issues.join("; ").slice(0, 200)}${b.success ? "" : " | 0.49 record refused: " + b.error.issues.map((i) => i.message).join("; ").slice(0, 150)}`);
  }
}

// 0.51.0's rule, held from 0.91.0 whatever version a scenario names or omits: its open strings are codes or short
// labels, not free text that could carry a name, an address or an account number. A scenario was never allowed to
// carry identity, so one that leaves out schemaVersion (as an MCP caller's usually does) is held to it too.
{
  const { Scenario: Sc } = await import("../src/core/shopper");
  const base = structuredClone((load("scenario.json").valid as { record: Record<string, any> }[])[0].record);
  const cases: [string, (r: Record<string, any>) => void, string][] = [
    ["purpose is a code", (r) => { r.purpose = "Pat Example, 1 Example St"; }, "purpose"],
    ["vertical is a code", (r) => { r.vertical = "Mortgage for Pat"; }, "vertical"],
    ["income documentation is a code", (r) => { r.incomeDocType = "pay stubs from Example Corp"; }, "incomeDocType"],
    ["a first lien's type is a code", (r) => { r.firstLien = { type: "loan with Example Bank, acct 1234", balanceCents: 10000000 }; }, "firstLien.type"],
    ["a NAICS code is digits", (r) => { r.business = { naics: "Pat's Bakery", ageMonths: 36, annualRevenueCents: 50000000 }; }, "business.naics"],
    ["householdRef is a record id", (r) => { r.householdRef = "the Example household"; }, "householdRef"],
    ["a property type is a code", (r) => { r.collateral = [{ kind: "property", propertyType: "Pat Example's condo at 1 Example St" }]; }, "collateral.0.propertyType"],
    ["an account wrapper is a code", (r) => { r.collateral = [{ kind: "account", wrapper: "acct 000123456789", balanceCents: 100 }]; }, "collateral.0.wrapper"],
    ["business asset types are codes", (r) => { r.collateral = [{ kind: "business_assets", types: ["Pat's Bakery inventory"], valueCents: 100 }]; }, "collateral.0.types.0"],
    ["a vehicle's model is a short label", (r) => { r.collateral = [{ kind: "vehicle", year: 2024, make: "Example", model: "Sedan, owner pat@example.com", mileage: 1, vehicleType: "car", titleStatus: "clean", valueCents: 100 }]; }, "collateral.0.model"],
    ["a vehicle's make has no long digit run", (r) => { r.collateral = [{ kind: "vehicle", year: 2024, make: "Example 5550100", model: "Sedan", mileage: 1, vehicleType: "car", titleStatus: "clean", valueCents: 100 }]; }, "collateral.0.make"],
    ["a scenario id carries no data", (r) => { r.id = "example:pat-1980-04-12"; }, "id"],
    ["a scenario id is bounded", (r) => { r.id = `example:${"a".repeat(130)}`; }, "id"],
    ["coverages carry nothing extra", (r) => { r.coverages = [{ kind: "dwelling", insuredName: "Pat Example" }]; }, "coverages.0"],
    ["creditHistory carries nothing extra", (r) => { r.creditHistory = { events: [], creditor: "Example Bank" }; }, "creditHistory"],
    ["business carries nothing extra", (r) => { r.business = { naics: "311811", ageMonths: 36, annualRevenueCents: 50000000, legalName: "Pat's Bakery LLC" }; }, "business"],
    ["student carries nothing extra", (r) => { r.student = { degreeLevel: "law", school: "Example University" }; }, "student"],
    ["a credit score carries nothing extra", (r) => { r.creditScore = { score: 742, pull: "soft", ssn: "000-00-0000" }; }, "creditScore"],
    ["condo carries nothing extra", (r) => { r.collateral = [{ kind: "property", propertyType: "condo", condo: { reasons: [], hoaName: "Example Towers" } }]; }, "collateral.0.condo"],
  ];
  for (const [label, mutate, path] of cases) for (const version of ["0.91.0", "0.51.0", "0.50.2", undefined]) {
    const now = structuredClone(base); if (version) now.schemaVersion = version; else delete now.schemaVersion; mutate(now);
    const r = Sc.safeParse(now);
    const issues = r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    report(!r.success && issues.some((x) => x.startsWith(path)), `scenario: ${label}, written for ${version ?? "no version"}`, issues.join("; ").slice(0, 200));
  }
  const codes = structuredClone(base); delete codes.schemaVersion;
  codes.collateral = [{ kind: "property", propertyType: "2_unit" }, { kind: "account", role: "additional", wrapper: "401k", balanceCents: 100 },
    { kind: "vehicle", role: "existing", year: 2024, make: "Example", model: "Bowrider 21", mileage: 1, vehicleType: "car", titleStatus: "clean", valueCents: 100 }];
  report(Sc.safeParse(codes).success, "scenario: codes that start with a digit and short make and model labels are accepted", JSON.stringify(Sc.safeParse(codes).error?.issues ?? []).slice(0, 200));
  const ok = structuredClone(base); ok.schemaVersion = "0.51.0"; ok.business = { naics: "311811", ageMonths: 36, annualRevenueCents: 50000000 };
  report(Sc.safeParse(ok).success, "0.51.0: a scenario with code-shaped strings and a NAICS code is accepted", JSON.stringify(Sc.safeParse(ok).error?.issues ?? []).slice(0, 200));
}

// 0.58 audit: transactions, FDX and Plaid mappings, and schema.org markup.
{
  const posted = (id: string, accountId: string, date: string, bal: number, extra: object = {}) => Transaction.parse({ id: `example:${id}`, accountId, amountCents: 1000, direction: "debit",
    date, type: "purchase", description: id, runningBalanceCents: bal, source: { kind: "manual" }, ...extra });
  report(lowBalance([posted("lb-1", "example:chk", "2026-10-20", 5000)], "2026-11-17").valueCents === undefined,
    "low balance: one day of data in a 3-month window gives no value, like the other derivations");
  const two = [posted("lb-0", "example:chk", "2026-07-30", 20000), posted("lb-s0", "example:sav", "2026-07-30", 5000000),
    posted("lb-2", "example:chk", "2026-09-10", 10000), posted("lb-3", "example:chk", "2026-09-10", 9000), posted("lb-4", "example:sav", "2026-10-05", 4990000)];
  report(lowBalance(two, "2026-11-17").valueCents === 9000 + 4990000 && lowBalance(two, "2026-11-17", 3, ["example:chk"]).valueCents === 9000,
    "low balance: accounts are combined day by day, not mixed: $90 in checking beside $49,900 in savings is $49,990; checking alone is $90",
    `${lowBalance(two, "2026-11-17").valueCents}, ${lowBalance(two, "2026-11-17", 3, ["example:chk"]).valueCents}`);
  const card = { rewards: { currency: "points", baseMultiplier: 1, redemptions: [{ kind: "travel", centsPerUnit: 1 }],
    earn: [{ key: "hotel-portal", category: "hotels", multiplier: 10, channel: "issuer_portal" }, { key: "dining-pick", category: "dining", multiplier: 3, choice: true },
      { key: "groceries", category: "groceries", multiplier: 2 }] } };
  const r = estimateCardRewards(card as never, { hotels: 100000, dining: 100000, groceries: 100000 });
  report(r.byCategory.hotels === 1000 && r.byCategory.dining === 1000 && r.byCategory.groceries === 2000,
    "card rewards: a portal-only or chosen-category rule doesn't pay on general spend; an unconditional one does", JSON.stringify(r.byCategory));

  const fdxPay = fromFdxTransaction({ transactionId: "f-mtg", postedTimestamp: "2026-10-01T12:00:00Z", description: "EXAMPLE MORTGAGE SERVICING ACH", payee: "Example Mortgage Servicing", debitCreditMemo: "DEBIT", amount: 1800, transactionType: "PAYMENT" }, "example:acct");
  report(Transaction.safeParse(fdxPay).success && fdxPay?.counterparty?.kind === "financial_institution", "fdx: a payment to a mortgage servicer is to a financial institution, so recurring debt counts it", JSON.stringify(fdxPay?.counterparty));
  const fdxSsa = fromFdxTransaction({ transactionId: "f-ssa", postedTimestamp: "2026-10-03T12:00:00Z", description: "SSA TREAS 310 XXSOC SEC", debitCreditMemo: "CREDIT", amount: 1450, transactionType: "DEPOSIT" }, "example:acct");
  report(fdxSsa?.counterparty?.kind === "government", "fdx: a Social Security deposit is from the government");
  const fdxJpy = fromFdxTransaction({ transactionId: "f-jpy", postedTimestamp: "2026-10-03T12:00:00Z", description: "STORE", debitCreditMemo: "DEBIT", amount: 1500, runningBalance: 250000 }, "example:acct", "fdx", "JPY");
  const fdxKwd = fromFdxTransaction({ transactionId: "f-kwd", postedTimestamp: "2026-10-03T12:00:00Z", description: "STORE", debitCreditMemo: "DEBIT", amount: 1.234 }, "example:acct", "fdx", "KWD");
  report(fdxJpy?.amountCents === 1500 && fdxJpy.currency === "JPY" && fdxJpy.runningBalanceCents === 250000 && fdxKwd?.amountCents === 1234,
    "fdx: amounts are in the account currency's minor units (yen have none, dinars three places)", `${fdxJpy?.amountCents} ${fdxKwd?.amountCents}`);
  report(fromFdxTransaction({ transactionId: "f-0", postedTimestamp: "2026-10-03T12:00:00Z", debitCreditMemo: "DEBIT", amount: 0 }, "example:acct") === null
    && fromFdxTransaction({ transactionId: "f-nodate", debitCreditMemo: "DEBIT", amount: 5 }, "example:acct") === null,
    "fdx: a zero amount or an entry with no timestamp is skipped, not emitted as an invalid record");
  report(fromFdxTransaction({ transactionId: "f-cat", postedTimestamp: "2026-10-03T12:00:00Z", debitCreditMemo: "DEBIT", amount: 5, category: "Groceries" }, "example:acct")?.category?.code === "Groceries",
    "fdx: the FDX category is kept when there's no transaction type");

  const plaid = (extra: object) => fromPlaidTransaction({ transaction_id: "p-x", account_id: "example:acct", amount: 60, date: "2026-10-03", name: "X", pending: false, ...extra } as never);
  report(plaid({ personal_finance_category: { primary: "TRANSFER_OUT", detailed: "TRANSFER_OUT_WITHDRAWAL" } })?.type === "withdrawal", "plaid: TRANSFER_OUT_WITHDRAWAL is a withdrawal, not a transfer");
  const ui = plaid({ amount: -450, name: "STATE UI BENEFIT", personal_finance_category: { primary: "INCOME", detailed: "INCOME_UNEMPLOYMENT" }, counterparties: [{ name: "State Workforce Agency", type: "income_source" }] });
  report(ui?.counterparty?.kind === "government", "plaid: unemployment benefits are from the government");
  report(plaid({ counterparties: [{ name: "Example Pay App", type: "payment_app" }], personal_finance_category: { primary: "GENERAL_MERCHANDISE", detailed: "GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE" } })?.counterparty?.kind === "other",
    "plaid: a payment app isn't a merchant");
  report(plaid({ amount: 1500, iso_currency_code: "JPY" })?.amountCents === 1500 && plaid({ amount: 0 }) === null, "plaid: amounts in the currency's minor units; a zero amount is skipped");

  const at = (geo: object) => financingToSchemaOrg({ ...conf, geo } as never).areaServed as { name: string }[] | undefined;
  const allButIl = at({ exclude: [{ kind: "state", code: "IL" }] });
  report(!!allButIl && allButIl.length === 50 && !allButIl.some((a) => a.name === "US-IL") && allButIl.some((a) => a.name === "US-IN"),
    "schema.org: nationwide less Illinois is the 50 other states and DC, never Illinois", JSON.stringify(allButIl?.length));
  report(JSON.stringify(at({ include: [{ kind: "state", code: "IL" }, { kind: "state", code: "IN" }], exclude: [{ kind: "subdivision", code: "US-IN" }] })) === JSON.stringify([{ "@type": "State", name: "US-IL" }]),
    "schema.org: an excluded state is dropped from the included ones");
  report(at({ include: [{ kind: "state", code: "IL" }], exclude: [{ kind: "county", fips: "17031" }] }) === undefined, "schema.org: an exclusion schema.org can't write leaves areaServed out rather than advertising it");
  const fine = JSON.stringify(at({ include: [{ kind: "zip", code: "60601" }, { kind: "census_tract", geoid: "17031010100", vintage: 2020 }, { kind: "designation", set: "usda_rural" }] }));
  report(fine.includes("60601") && fine.includes("17031010100") && fine.includes("usda_rural"), "schema.org: a ZIP's code, a tract's GEOID and a designation's set are named", fine);
  const yen = financingToSchemaOrg({ ...conf, currency: "JPY", fees: [{ key: "orig", type: "origination", amountCents: 50000, paidBy: "borrower", waivable: false, recurring: "once" }] } as never);
  report(yen.feesAndCommissionsSpecification === "origination: 50000 JPY" && !String(yen.feesAndCommissionsSpecification).includes("$"), "schema.org: fees in the product's currency and its minor units", String(yen.feesAndCommissionsSpecification));
  const hecm = financingToSchemaOrg(FinancingProduct.parse(fin.find((c: { name: string }) => c.name === "hecm").record));
  const hei = financingToSchemaOrg(FinancingProduct.parse(fin.find((c: { name: string }) => c.name === "hei").record));
  report(!!hecm.amount && !!hei.amount && !!hei.loanTerm, "schema.org: a reverse mortgage's and a home equity investment's amounts, and the investment's term, are marked up", JSON.stringify([hecm.amount, hei.amount, hei.loanTerm]));
  const promoCd = depositToSchemaOrg({ ...cd, rate: { ...cd.rate, promo: { apy: 5.1, months: 6, newMoneyOnly: true } }, fees: [{ key: "close", type: "early_closure", amountCents: 2500, paidBy: "holder", waivable: false, recurring: "once" }] } as never);
  const rates = promoCd.interestRate as { value: number; valueReference?: { minValue?: number }; description?: string }[];
  report(rates.some((x) => x.value === 4.35 && x.valueReference?.minValue === 100000) && rates.some((x) => x.value === 5.1 && x.description?.includes("6 months"))
    && String(promoCd.feesAndCommissionsSpecification).includes("25.00 USD"),
    "schema.org: a deposit's top APY carries the balance it needs; the promotional APY and the fees' amounts are shown", JSON.stringify(promoCd.interestRate));
  const bond = instrumentToSchemaOrg({ ...mmf, currency: "EUR", identifiers: { isin: "XS0000000009", cusip: "000000AA9" } } as never)!;
  const ids = JSON.stringify(bond.identifier);
  report(ids.includes("XS0000000009") && ids.includes("000000AA9") && (bond.amount as { currency: string }).currency === "EUR", "schema.org: an instrument's ISIN, CUSIP and currency are marked up", ids);

}

// 0.61.0's new rules, each applying only to records written for 0.61.0 or later: refused at 0.61.0, accepted as written for 0.58
{
  const { FinancingProduct: FP } = await import("../src/core/financingProduct");
  const { DepositProduct: DP } = await import("../src/core/depositProduct");
  const { Application: App } = await import("../src/core/shopper");
  const rec = (file: string, name: string) => structuredClone((load(file).valid as { name: string; record: Record<string, any> }[]).find((c) => c.name === name)!.record);
  const rule = (field: string, op: string, value: unknown) => ({ key: "typo-test", when: { field, checks: [{ op, value }] }, effect: "ineligible" });
  const cases: [string, z.ZodType, Record<string, any>, (r: Record<string, any>) => void, string][] = [
    ["a lock expires after it's taken, not at the same instant", Quote, rec("quote.json", "providerQuote"), (r) => { r.commitment.expiresAt = r.commitment.lockedAt; }, "commitment.expiresAt"],
    ["a consent expires after it's given, not at the same instant", App, rec("application.json", "deniedApplication"), (r) => { r.consent.expiresAt = r.consent.grantedAt; }, "consent.expiresAt"],
    ["an instrument matures after its dated date, not on it", Instrument, rec("instrument.json", "tips"), (r) => { r.detail.maturityDate = r.detail.datedDate; }, "detail.maturityDate"],
    ["a quote's servicer is a record id", Quote, rec("quote.json", "providerQuote"), (r) => { r.servicerId = "Example Servicing"; }, "servicerId"],
    ["Section A-C fees in cents don't exceed total loan costs", Quote, rec("quote.json", "providerQuote"), (r) => { r.fees.push({ type: "title_insurance", amountCents: 500000, leSection: "C" }); }, "detail.totalLoanCostsCents"],
    ["a rule's propertyType is a listed value", FP, rec("financing-product.json", "wholesaleConforming"), (r) => { r.rules.push(rule("propertyType", "eq", "condominium")); }, "propertyType"],
    ["a rule's propertyStatus is a listed value", FP, rec("financing-product.json", "wholesaleConforming"), (r) => { r.rules.push(rule("propertyStatus", "eq", "brand_new")); }, "propertyStatus"],
    ["a rule's condoReasons are listed values", FP, rec("financing-product.json", "wholesaleConforming"), (r) => { r.rules.push(rule("condoReasons", "in", ["litigaton"])); }, "condoReasons"],
    ["a rule's condoLitigationType is a listed value", FP, rec("financing-product.json", "wholesaleConforming"), (r) => { r.rules.push(rule("condoLitigationType", "eq", "structural")); }, "condoLitigationType"],
    ["a deposit product's rule uses listed values too", DP, rec("deposit-product.json", "bankCd"), (r) => { r.rules = [...(r.rules ?? []), rule("propertyType", "eq", "condominium")]; }, "propertyType"],
  ];
  for (const [label, schema, base, mutate, path] of cases) {
    const now = structuredClone(base); now.schemaVersion = "0.61.0"; mutate(now);
    const before = structuredClone(now); before.schemaVersion = "0.58.0";
    const r = schema.safeParse(now), b = schema.safeParse(before);
    const issues = r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    report(!r.success && issues.some((x) => x.includes(path)) && b.success, `0.61.0: ${label}, for records written for 0.61.0 (not for 0.58)`,
      `${issues.join("; ").slice(0, 200)}${b.success ? "" : " | 0.58 record refused: " + b.error.issues.map((i) => i.message).join("; ").slice(0, 150)}`);
  }
  // equality stays allowed where the two ends are inclusive dates: a one-day period, a product good for one day
  const { Document: Doc } = await import("../src/core/primitives");
  const doc = rec("document.json", load("document.json").valid[0].name); doc.schemaVersion = "0.61.0"; doc.periodOrDate = { from: "2026-11-01", to: "2026-11-01" };
  const fp = rec("financing-product.json", "wholesaleConforming"); fp.schemaVersion = "0.61.0"; fp.expirationDate = fp.effectiveDate;
  report(Doc.safeParse(doc).success && FP.safeParse(fp).success, "0.61.0: a one-day period and a product that expires the day it takes effect are accepted (inclusive dates may be equal)",
    JSON.stringify([Doc.safeParse(doc).error?.issues, FP.safeParse(fp).error?.issues]).slice(0, 200));
  // the right values pass at 0.61.0, in a rule and for every listed value
  const good = rec("financing-product.json", "wholesaleConforming"); good.schemaVersion = "0.61.0";
  good.rules.push(rule("propertyType", "in", [...(FIELDS.propertyType.values ?? [])]), { ...rule("condoReasons", "in", ["litigation"]), key: "typo-test-2" }, { ...rule("propertyStatus", "eq", "proposed"), key: "typo-test-3" }, { ...rule("condoLitigationType", "eq", "structural_safety"), key: "typo-test-4" });
  report(FP.safeParse(good).success, "0.61.0: rules naming listed property types, statuses, condo reasons and litigation types are accepted", JSON.stringify(FP.safeParse(good).error?.issues ?? []).slice(0, 200));
  // ruleIssues with no version (a direct call) applies the newest rules; with an earlier version, the plain-string check
  report(ruleIssues([rule("propertyType", "eq", "condominium")]).length === 1 && ruleIssues([rule("propertyType", "eq", "condominium")], "rules", true, "0.58.0").length === 0
    && ruleIssues([rule("propertyType", "eq", 3)], "rules", true, "0.58.0").length === 1,
    "0.61.0: ruleIssues enforces a field's values from its valuesSince; an earlier record keeps the string check (a number is still refused)");
  // the field dictionary's values are the schemas' own enums
  const { NonWarrantableReason } = await import("../src/core/financingProduct");
  report(JSON.stringify(FIELDS.condoReasons.values) === JSON.stringify(NonWarrantableReason.options), "fields: condoReasons takes the schema's non-warrantable reasons");
  // a backwards buydown step is named for what it is (it was already refused: no payment period runs backwards)
  const { buydownIssues } = await import("../src/core/quote");
  const bq = rec("quote.json", "customBuydownStated");
  bq.detail.buydown.steps = [{ fromMonth: 1, toMonth: 12, rate: bq.detail.buydown.steps[0].rate }, { fromMonth: 13, toMonth: 6, rate: bq.detail.buydown.steps.at(-1).rate }];
  const bIssues = buydownIssues(bq as never);
  report(bIssues.some((m) => m.includes("ends no earlier than it starts: months 13–6")), "buydown: a step that ends before it starts is reported as such", bIssues.join("; "));
}

{ // PROTOCOL.md keeps up with the code: every capability in section 1's table, every mandate type in section 6's
  const { CAPABILITIES } = await import("../src/protocol/protocol");
  const { MandateClaims } = await import("../src/protocol/mandates");
  const doc = readFileSync("PROTOCOL.md", "utf8"), section = (from: string, to: string) => doc.slice(doc.indexOf(from), doc.indexOf(to));
  const rows = (text: string) => new Set([...text.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]));
  const caps = rows(section("## 1. Discovery", "## 2. Operations")), mandates = rows(section("## 6. Mandates", "## 7. Human handoff"));
  const missingCaps = Object.keys(CAPABILITIES).filter((c) => !caps.has(c));
  const types = (MandateClaims as unknown as { def: { innerType?: { options: { shape: { type: { value: string } } }[] }; options?: { shape: { type: { value: string } } }[] } }).def;
  const missingMandates = (types.innerType?.options ?? types.options ?? []).map((o) => o.shape.type.value).filter((t) => !mandates.has(t));
  report(missingCaps.length === 0, "docs: PROTOCOL.md section 1 lists every capability", missingCaps.join(", "));
  report((types.innerType?.options ?? types.options ?? []).length > 10 && missingMandates.length === 0, "docs: PROTOCOL.md section 6 lists every mandate type", missingMandates.join(", "));
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
