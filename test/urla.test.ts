/**
 * A US mortgage application, natively (0.111.0): conformance/household.json's urlaHousehold and
 * conformance/application.json's urlaMortgageApplication carry every URLA section; the sensitive blocks stay out of
 * the scenario and household; and no eligibility or pricing rule can read what fair lending keeps out of a decision.
 */
import { readFileSync } from "node:fs";
import { FIELDS } from "../src/core/fields";
import { Application, Household, Scenario } from "../src/core/shopper";
import { itinShapeOk, ssnShapeOk, PostalAddress, GovernmentMonitoringAnswers } from "../src/core/mortgageApplication";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

const valid = (file: string, name: string) => (JSON.parse(readFileSync(`conformance/${file}.json`, "utf8")) as { valid: { name: string; record: Record<string, unknown> }[] }).valid.find((x) => x.name === name)!.record;
const hh = valid("household", "urlaHousehold"), app = valid("application", "urlaMortgageApplication");

// ---- every section has a home
const h = Household.safeParse(hh), a = Application.safeParse(app);
report(h.success, "urla: a household with residences, employment, income by type, other assets, obligations and real estate owned is valid", h.error?.issues.map((i) => i.message).join("; "));
report(a.success, "urla: an application with identities, HMDA answers and a mortgage block is valid", a.error?.issues.map((i) => i.message).join("; "));
if (h.success) {
  const people = h.data.people;
  report(!!people[0].residences?.some((r) => r.kind === "former") && !!people[0].residences?.some((r) => r.kind === "mailing"), "urla 1a: current, former and mailing addresses");
  report(!!people[0].alternateNames?.length && !!people[0].languagePreferences?.length && !!people[0].militaryService?.served, "urla 1a, 7: alternate names, language preference and military service");
  report(h.data.employment?.length === 3 && h.data.employment.some((e) => !e.current) && h.data.employment.some((e) => e.selfEmployed), "urla 1b to 1d: current, former and self-employment");
  report(h.data.income.some((i) => i.subtype === "va_compensation") && h.data.income.some((i) => i.subtype === "overtime"), "urla 1e: income by the form's types");
  report(h.data.assets.some((x) => x.kind === "other_asset") && h.data.accounts.some((x) => !x.institutionId && !x.sync), "urla 2a, 2b: an other asset, and an account typed in with no registry institution or link");
  report(h.data.accounts.some((x) => x.paidOffAtClosing) && h.data.accounts.some((x) => x.monthsRemaining === 8) && !!h.data.obligations?.length, "urla 2c, 2d: liabilities with payments, months left and payoff, and other obligations");
  report(h.data.assets.some((x) => x.kind === "property" && x.status === "retained" && !x.fips), "urla 3: real estate owned, with no FIPS code");
}
if (a.success) {
  const m = a.data.mortgage!;
  report(!!m.borrowers[0].declarations && Object.keys(m.borrowers[0].declarations).length >= 15, "urla 5a, 5b: the declarations, with follow-ups");
  report(!!m.property?.association && !!m.otherNewMortgages?.length && !!m.gifts?.length, "urla 4a, 4b, 4d: the subject property, another new mortgage, a gift");
  report(a.data.governmentMonitoring?.applicants?.length === 2 && a.data.identities?.length === 2, "urla 8: each applicant's answers; taxpayer ids and dates of birth");
}

// ---- shapes
report(ssnShapeOk("123456789") && !["000123456", "666123456", "912345678", "123006789", "123450000", "12345678"].some(ssnShapeOk), "ssn: shape checks follow SSA's never-issued numbers");
report(itinShapeOk("912701234") && itinShapeOk("999941234") && !["912401234", "912661234", "912931234", "812701234"].some(itinShapeOk), "itin: begins with 9, fourth and fifth digits in the IRS ranges");
report(PostalAddress.safeParse({ line1: "1 Example Rd", city: "Toronto", region: "ON", postalCode: "M5V 2T6", country: "CA" }).success, "address: a foreign address uses region and its own postal code");
report(!PostalAddress.safeParse({ line1: "1 Example Rd", city: "Springfield", postalCode: "62701" }).success, "address: a US address needs a state");
report(GovernmentMonitoringAnswers.safeParse({ personId: "example:p", ethnicity: { values: ["not_provided"] }, race: { values: ["white"] }, sex: { values: ["female", "male"] }, collection: "face_to_face",
  observed: { ethnicity: true, race: false, sex: false } }).success, "hmda: observation recorded for a face-to-face application; both sexes may be selected");

// ---- 0.111.1: exported from the package, and an owner-occupied two-to-four unit property can carry rent
const pkg = await import("../src/index"), schemasEntry = await import("../src/schemas");
const names = ["MortgageApplication", "MortgageBorrower", "Declarations", "SubjectProperty", "RefinanceDetails", "GiftOrGrant", "OtherNewMortgage", "PostalAddress", "ApplicantIdentity", "GovernmentMonitoringAnswers", "HMDA_RACES", "ssnShapeOk", "itinShapeOk"];
const missing = names.filter((k) => !(k in pkg) || !(k in schemasEntry));
report(!missing.length, "package: the mortgage application's schemas are exported from the main and schemas entries", missing.join(", "));
const duplex = structuredClone(hh) as { assets: Record<string, unknown>[] };
Object.assign(duplex.assets[2], { intendedOccupancy: "primary", netMonthlyRentalIncomeCents: 90000 });
report(Household.safeParse(duplex).success, "urla 3: an owner-occupied two-to-four unit home carries rental income");

// ---- the sensitive blocks never reach a scenario or a household
const scenarioKeys = Object.keys((Scenario as unknown as { shape?: Record<string, unknown> }).shape ?? (Scenario as unknown as { _def: { schema: { shape: Record<string, unknown> } } })._def.schema?.shape ?? {});
report(scenarioKeys.length > 0 && !["identities", "governmentMonitoring", "mortgage", "residences", "employment"].some((k) => scenarioKeys.includes(k)), "privacy: a scenario has no identity, HMDA, mortgage, residence or employment field");
const asText = JSON.stringify(Household.parse(hh));
report(!/taxpayerId|dateOfBirth|ethnicity|maritalStatus/.test(asText), "privacy: a household carries no taxpayer id, date of birth, demographics or marital status");

// ---- fair lending: nothing a rule can read
const dictionary = JSON.stringify(FIELDS);
const firewalled = ["maritalStatus", "unmarriedAddendum", "dependents", "yearsOfSchool", "languagePreferences", "alternateNames", "governmentMonitoring", "ethnicity", "race", "sex", "dateOfBirth", "taxpayerId", "identities"];
const leaked = firewalled.filter((k) => Object.keys(FIELDS).includes(k) || new RegExp(`\\.${k}\\b`).test(dictionary));
report(!leaked.length, "fair lending: no field-dictionary entry or resolve path reads marital status, dependents, age, language, prior names or demographics", leaked.join(", "));

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
