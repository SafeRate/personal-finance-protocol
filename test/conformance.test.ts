/**
 * Conformance suite. Fixtures in conformance/ are language-neutral JSON; this runner checks the
 * TypeScript reference implementation against them, plus drift guards and JSON Schema quality checks.
 * Exit code 1 on any unexpected result.
 */
import { z } from "zod";
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { ROOTS } from "../src/roots";
import { AttributeValue, Attribute, EligibilityRule } from "../src/core/primitives";
import { screenFinancingProduct, evaluateRules, type Evaluation } from "../src/engine/evaluate";
import { FIELDS, FIELD_IDS, SCENARIO_CONTEXT_FIELDS, type FieldDef } from "../src/core/fields";
import { CondoProject } from "../src/core/shopper";
import { Quote } from "../src/core/quote";
import { VariableRate, rateAtReset } from "../src/core/referenceIndex";
import { Institution, License, licenseIssues } from "../src/core/institution";
import { FinancingProduct } from "../src/core/financingProduct";
import { DepositProduct } from "../src/core/depositProduct";
import { Instrument } from "../src/core/instrument";
import { Household, Scenario } from "../src/core/shopper";
import { Order, orderIssues } from "../src/extensions/action";
import { Rating, RatingMethodology, ratingIssues } from "../src/extensions/rating";
import { InsuranceProduct } from "../src/extensions/insurance";
import { REGISTRY, checkAttributeValue, checkReferences, checkStateUse, planQuestions, NOT_COLLECTED, LENDING_PROHIBITED, type Subject } from "../src/extensions/attributeRegistry";
import { regulatoryIssues } from "../src/rules/usRegulatory";
import { referenceIssues } from "../src/checks/references";
import { financingToSchemaOrg, depositToSchemaOrg, instrumentToSchemaOrg } from "../src/mappings/schemaOrg";
import { buildJsonSchemas } from "../scripts/build-json-schema";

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
  for (const c of invalid) report(!roots[name].schema.safeParse(c.record).success, `${name} invalid: ${c.name}`);
}

// 2. Orders against their instruments.
for (const c of load("orders.json")) {
  const o = Order.safeParse(c.order);
  const issues = o.success ? orderIssues(o.data, Instrument.parse(c.instrument)) : ["order shape"];
  report((issues.length === 0) === (c.expect === "valid"), `order ${c.expect}: ${c.name}`, issues.join("; "));
}

// 3. Ratings against an example methodology.
const methods = [RatingMethodology.parse(load("rating-methodology.json").valid[0].record)];
for (const c of load("ratings.json")) {
  const issues = ratingIssues(Rating.parse(c.rating), methods);
  report((issues.length === 0) === (c.expect === "valid"), `rating ${c.expect}: ${c.name}`, issues.join("; "));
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
report(checkReferences(REGISTRY, "financing", AV.financingRuleOnInsuranceAttr).length > 0, "attribute: insurance attribute in a lending rule rejected");
report(checkReferences(REGISTRY, "insurance", AV.unknownAttrRule).length > 0, "attribute: unknown attribute rejected");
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
const testRegistry = REGISTRY.map((a) => (a.id === "marital_status" ? { ...a, jurisdictions: { prohibitedIn: ["MI"], source: "test fixture", asOf: "2026-11-17" } } : a));
const plan = (st: string) => planQuestions(testRegistry, [home.questionnaire!, auto.questionnaire!], subjects, st);
const act = (st: string, ref: string, id: string) => plan(st).find((p) => p.subjectRef === ref && p.attributeId === id)?.action;
report(act("IL", "example:d1", "years_licensed") === "known" && ["prefill", "ask"].includes(act("IL", "example:d2", "years_licensed") ?? ""), "plan: per subject (driver 1 known, driver 2 needed)");
report(act("MI", "example:d1", "marital_status") === "not_permitted_in_state", "plan: restricted attribute skipped where prohibited");
report(checkStateUse(testRegistry, ["MI"], [], auto.questionnaire).length > 0, "state gating: product asking a prohibited attribute rejected");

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
const usedTop = new Set(allPaths.filter((p) => p.startsWith("scenario.")).map((p) => p.split(".")[1].replace(/\[.*$/, "")));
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

// 11. schema.org mapping.
mkdirSync("examples/schema-org", { recursive: true });
const conf = FinancingProduct.parse(fin.find((c: { name: string }) => c.name === "wholesaleConforming").record);
const cd = DepositProduct.parse(load("deposit-product.json").valid.find((c: { name: string }) => c.name === "bankCd").record);
const mmf = Instrument.parse(load("instrument.json").valid.find((c: { name: string }) => c.name === "treasuryMmf").record);
const btc = Instrument.parse(load("instrument.json").valid.find((c: { name: string }) => c.name === "bitcoin").record);
const ld = { mortgage: financingToSchemaOrg(conf), cd: depositToSchemaOrg(cd), fund: instrumentToSchemaOrg(mmf) };
for (const [k, v] of Object.entries(ld)) writeFileSync(`examples/schema-org/${k}.jsonld`, JSON.stringify(v, null, 2) + "\n");
report(ld.mortgage["@type"] === "MortgageLoan" && ld.cd["@type"] === "DepositAccount" && ld.fund?.["@type"] === "InvestmentFund", "schema.org: types");
report(instrumentToSchemaOrg(btc) === null, "schema.org: unlisted instruments get no markup");

// 12. JSON Schema quality: every core top-level field described; every root has $id, title, stability; money fields are integers.
const js = buildJsonSchemas();
for (const [name, s] of Object.entries(js)) {
  const props = (s.properties ?? {}) as Record<string, Record<string, unknown>>;
  const undocumented = ROOTS[name].stability === "stable" ? Object.keys(props).filter((k) => !props[k].description) : [];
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
  checkEval(`evaluator screening: ${c.name}`, screenFinancingProduct(product, { scenario: Scenario.parse(raw), inputs: c.inputs }), c.expect);
}
for (const c of EV.rules) checkEval(`evaluator rules: ${c.name}`, evaluateRules(z.array(EligibilityRule).parse(c.rules), { inputs: c.inputs }), c.expect);

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
