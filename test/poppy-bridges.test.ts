/**
 * Bridges to Poppy's Disclosures, Browser Control and UCP extensions (src/protocol/poppyBridges.ts). Output is checked
 * against Poppy's own JSON Schemas, loaded from the sibling repository when it's there; they aren't copied into this one.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { Quote } from "../src/core/quote";
import { DepositProduct } from "../src/core/depositProduct";
import { MandateClaims } from "../src/protocol/mandates";
import { Envelope } from "../src/protocol/protocol";
import { z } from "zod";
import { poppyDisclosures, poppyDisclosureIssues, messageWithDisclosures, operationWithDisclosures, declaresPoppyExtension, PoppyDisclosuresContent,
  poppyUserStep, poppyUserStepAttributes, poppyController, REQUIRES_HUMAN_REASONS, PERSON_PRESENT_MANDATES, POPPY_USER_STEP_ATTRIBUTE,
  poppyUcpExtension, poppyUcpProfileUrl } from "../src/protocol/poppyBridges";
import { mandateOperation, POPPY_MANDATE_EXTENSION } from "../src/protocol/poppy";
import { ucpProfileIssues } from "../src/protocol/ucp";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const fixture = (f: string, name: string) => load(f).valid.find((v: { name: string }) => v.name === name).record;

// Poppy's schemas, from the sibling repository (Poppy 1.0's kit), when present
const POPPY = process.env.POPPY_REPO ?? join(import.meta.dir, "..", "..", "personal-agent-protocol");   // a checkout beside this one
const SCHEMAS = join(POPPY, "skills", "implement-personal-agent-protocol", "schemas");
const ajv = existsSync(SCHEMAS) ? (() => {
  const a = new Ajv2020({ allErrors: true, strict: false }); addFormats(a);
  // they refer to each other by file name, so all are added
  for (const f of readdirSync(SCHEMAS).filter((x) => x.endsWith(".schema.json"))) a.addSchema(JSON.parse(readFileSync(join(SCHEMAS, f), "utf8")));
  return a;
})() : undefined;
if (!ajv) console.log(`note: Poppy's schemas aren't at ${SCHEMAS} (set POPPY_REPO), so output isn't checked against them here`);
const poppyValid = (schema: string, value: unknown) => {
  if (!ajv) return true;
  const ok = ajv.validate(schema, value);
  if (!ok) console.log(`  ${schema}: ${ajv.errorsText()}`);
  return ok;
};

// ---------------------------------------------------------------- disclosures

const ESTIMATE = "This is an indicative quote for the scenario you described. It isn't a commitment to lend.";
const TILA = "Annual percentage rate: the cost of your credit as a yearly rate, including the interest and the finance charges listed below.";
const TILA_ES = "Tasa de porcentaje anual: el costo de su crédito como tasa anual.";
const PLACEMENT = "This lender paid to be shown here.";
const quote = Quote.parse({ ...fixture("quote.json", "indicative"), disclosures: [
  { code: "indicative_not_binding", text: ESTIMATE, mustPresent: true, contentHash: "sha256:" + "a".repeat(64) },
  { code: "tila", text: TILA, mustPresent: true, contentHash: "sha256:" + "b".repeat(64) },
  { code: "tila", text: TILA_ES, lang: "es-US", mustPresent: true, contentHash: "sha256:" + "c".repeat(64) },
  { code: "paid_placement", text: PLACEMENT },
  { code: "paid_placement", text: PLACEMENT },
] });
const content = poppyDisclosures(quote);
report(content.items.map((i) => i.text).join("|") === [ESTIMATE, TILA, TILA_ES, PLACEMENT].join("|"), "disclosures: each text verbatim, must-present first, an identical text carried once", JSON.stringify(content));
if (ajv) report(!ajv.validate("disclosures-content.schema.json", { items: [{}] }) && !ajv.validate("message.schema.json", { author: { type: "agent" }, extensions: { disclosures: { items: [{ text: "" }] } } }),
  "Poppy's schemas are loaded, and refuse an item without text");
report(poppyValid("disclosures-content.schema.json", content), "disclosures: the content is valid against Poppy's disclosures-content.schema.json");
report(poppyDisclosureIssues(quote, content).length === 0, "disclosures: every must-present disclosure made it into the content");
report(poppyDisclosures(quote, { mustPresentOnly: true }).items.length === 3, "disclosures: only the must-present ones, when asked");
{
  const es = poppyDisclosures(quote, { lang: "es-US" }).items.map((i) => i.text);
  report(es.includes(TILA_ES) && !es.includes(TILA) && es.includes(ESTIMATE), "disclosures: in a language, a code published in it is carried only in it; one that isn't stays in the language it has");
  report(poppyDisclosureIssues(quote, { items: es.map((text) => ({ text })) }, { lang: "es-US" }).length === 0 && poppyDisclosureIssues(quote, { items: es.map((text) => ({ text })) }).length === 1,
    "disclosures: the check follows the same language choice");
}
{
  const dropped = { items: content.items.filter((i) => i.text !== TILA) };
  const summarized = { items: content.items.map((i) => (i.text === TILA ? { text: "APR: the yearly cost of credit." } : i)) };
  report(poppyDisclosureIssues(quote, dropped).some((m) => m.includes("tila")), "disclosures: a must-present disclosure left out is named");
  report(poppyDisclosureIssues(quote, summarized).some((m) => m.includes("word for word")), "disclosures: a summarized one doesn't count");
  report(poppyDisclosureIssues(quote, { items: [{ text: "" }] })[0]?.includes("isn't Poppy disclosures content"), "disclosures: content that isn't Poppy's shape is refused");
}
{
  // a Loan Estimate bound by its hash, with no text: Poppy items are text, so the check names it
  const le = Quote.parse(fixture("quote.json", "providerQuoteWithLoanEstimate"));
  report(poppyDisclosures(le).items.length === 0 && poppyDisclosureIssues(le, poppyDisclosures(le))[0]?.includes("deliver the document itself"),
    "disclosures: a required document with no text isn't carried, and the check says to deliver the document");
}
{
  // a product's disclosures, e.g. a deposit product's: not-federally-insured
  const dp = DepositProduct.parse({ ...fixture("deposit-product.json", "privateCuSavings"), disclosures: [{ code: "not_federally_insured", mustPresent: true, text: "Accounts at this credit union are privately insured, not insured by the federal government." }] });
  report(poppyDisclosureIssues(dp, poppyDisclosures(dp)).length === 0 && poppyDisclosures(dp).items.length === 1, "disclosures: a product's must-present disclosures travel the same way");
  report(poppyDisclosures([{ code: "reg_dd", text: "Rates may change after the account is opened." }]).items.length === 1, "disclosures: a bare list of disclosures works too");
}
{
  const message: { id: string; role: string; author: { type: string }; text: string; extensions?: Record<string, unknown> } = { id: "msg_q1", role: "company", author: { type: "agent" }, text: "Here is the indicative quote you asked for." };
  const declared = messageWithDisclosures(message, content, '"operations";v="3", "disclosures";v="1"');
  report(JSON.stringify((declared.extensions as Record<string, unknown>).disclosures) === JSON.stringify(content) && declared.text === message.text,
    "message: to an agent that declared disclosures v1, they ride in extensions.disclosures");
  report(poppyValid("message.schema.json", declared), "message: the message with disclosures is valid against Poppy's message.schema.json");
  const plain = messageWithDisclosures(message, content, undefined);
  report(!("extensions" in plain) && plain.text.startsWith(message.text) && content.items.every((i) => plain.text.includes(i.text)), "message: to an agent that didn't, the notices go in text");
  report(messageWithDisclosures(message, { items: [] }, true) === message, "message: no disclosures leaves the message as it was");
  let threw = false; try { messageWithDisclosures({ role: "user", text: "hi" }, content, true); } catch { threw = true; }
  report(threw, "message: only Company messages carry disclosures");
  report(declaresPoppyExtension('"disclosures";v="1"', "disclosures", "1") && !declaresPoppyExtension('"disclosures";v="2"', "disclosures", "1") && !declaresPoppyExtension(undefined, "disclosures", "1"),
    "Poppy-Extensions: version 1 of the extension is recognized, and only that");
}
{
  const claims = MandateClaims.parse({ ...fixture("mandate.json", "dataSharingConsent") });
  const op = operationWithDisclosures(mandateOperation({ operationId: "op_ack_1", revision: "r1", claims, expiresAt: "2026-12-01T13:00:00Z" }), content);
  report(JSON.stringify(op.terms.disclosures) === JSON.stringify(content) && !!op.terms[POPPY_MANDATE_EXTENSION], "operation: the disclosures ride in the terms beside the mandate claims");
  report(poppyValid("operation.schema.json", op), "operation: valid against Poppy's operation.schema.json");
  report(poppyValid("message.schema.json", { role: "company", author: { type: "agent" }, text: "Please review.", extensions: { operations: { operation: op }, disclosures: content } }),
    "operation: a conversation message carrying the operation and the disclosures is valid against Poppy's message schema");
}
report(PoppyDisclosuresContent.safeParse({ items: [{ text: "x" }] }).success && !PoppyDisclosuresContent.safeParse({ items: [{}] }).success, "the Zod mirror of Poppy's content schema requires text");

// ---------------------------------------------------------------- browser control

{
  const reasons = (Envelope(z.unknown()).shape.requiresHuman.unwrap().shape.reason.options as string[]);
  report(JSON.stringify([...REQUIRES_HUMAN_REASONS].sort()) === JSON.stringify([...reasons].sort()), "browser control: every requiresHuman reason has a mark", JSON.stringify(reasons));
  const types = MandateClaims.options.map((o) => o.shape.type.value as string);
  report(PERSON_PRESENT_MANDATES.every((t) => types.includes(t)), "browser control: every person-present mandate it marks is a mandate type");
  const all = [...REQUIRES_HUMAN_REASONS, ...PERSON_PRESENT_MANDATES];
  report(all.every((h) => { const s = poppyUserStep(h); return s.attribute === "data-poppy-user-step" && ["interaction", "submission"].includes(s.value) && (s.value !== "submission" || s.on === "form"); }),
    "browser control: every mark is data-poppy-user-step, interaction or submission, and submission only on a form (Browser Control 4)");
  report(poppyUserStep("ssn_entry").value === "interaction" && poppyUserStep("ssn_entry").on === "control", "browser control: SSN entry is the person's own input, on the control");
  report(poppyUserStep("e_signature").value === "interaction" && poppyUserStep("disclosure_acknowledgment").value === "interaction" && poppyUserStep("identity_verification").value === "interaction",
    "browser control: signing, acknowledging disclosures and identity checks are interaction");
  report(poppyUserStep("credit_authorization").value === "submission" && poppyUserStep("lock_acceptance").value === "submission", "browser control: a credit authorization or lock acceptance lets the agent fill in, and leaves submitting to the person");
  report(JSON.stringify(poppyUserStepAttributes("ssn_entry")) === JSON.stringify({ [POPPY_USER_STEP_ATTRIBUTE]: "interaction" }), "browser control: the mark as attributes to spread onto an element");
  let threw = false; try { poppyUserStep("search_products" as never); } catch { threw = true; }
  report(threw, "browser control: an operation that doesn't need the person has no mark");
  report(poppyController("user") === "user" && poppyController("agent") === "agent" && poppyController("admin") === undefined && poppyController(undefined) === undefined, "browser control: the controller value reads as user, agent, or nothing");
}

// ---------------------------------------------------------------- UCP

{
  const manifest = load("protocol-manifest.json").valid[0].record;
  const u = poppyUcpExtension({ ...manifest, ucp: undefined }, "lender.example", "2026-12-01T12:00:00Z");
  report(JSON.stringify(u.extensions) === JSON.stringify({ ucp: [{ version: "1" }] }) && u.profileUrl === "https://lender.example/.well-known/ucp", "ucp: the poppy.json entry is version 1, with the profile at organization.domain's /.well-known/ucp");
  report(ucpProfileIssues(u.profile as never).length === 0, "ucp: the profile to serve there is the one ucpProfile builds, and it's valid");
  report(poppyUcpExtension({ ...manifest, ucp: "https://lender.example/.well-known/ucp" }, "Lender.Example.").profileUrl === poppyUcpProfileUrl("lender.example"), "ucp: a manifest naming the same address is accepted");
  let threw = false; try { poppyUcpExtension({ ...manifest, ucp: "https://lender.example/commerce/ucp.json" }, "lender.example"); } catch { threw = true; }
  report(threw, "ucp: a manifest naming the profile elsewhere is refused, since Poppy agents look only at /.well-known/ucp");
  const doc = { protocol_version: "1.0", organization: { name: "Example Bank", domain: "lender.example" }, web: {}, extensions: { ...u.extensions } };
  report(poppyValid("poppy.schema.json", doc), "ucp: a poppy.json with the entry is valid against Poppy's poppy.schema.json");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
