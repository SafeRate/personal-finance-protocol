/**
 * The published JSON Schemas (json-schema/), checked with an independent validator (Ajv, JSON Schema 2020-12), not the
 * Zod schemas they're generated from: every valid fixture passes them, and the cross-field rules they carry reject the
 * fixtures those rules exist for. Rules JSON Schema can't express are left to the reference validator (README).
 */
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { readFileSync, readdirSync } from "node:fs";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
const schemas = new Map<string, ReturnType<typeof ajv.compile>>();
for (const dir of ["core", "extensions"]) for (const f of readdirSync(`json-schema/${dir}`))
  schemas.set(f.replace(".schema.json", ""), ajv.compile(JSON.parse(readFileSync(`json-schema/${dir}/${f}`, "utf8"))));
report(schemas.size > 60, "every published schema compiles in an independent validator", `${schemas.size} schemas`);

let rejected = 0, invalidTotal = 0;
for (const [name, validate] of schemas) {
  let fx: { valid?: { name: string; record: unknown }[]; invalid?: { name: string; record: unknown }[] };
  try { fx = JSON.parse(readFileSync(`conformance/${name}.json`, "utf8")); } catch { continue; }
  if (!Array.isArray(fx.valid)) continue;
  for (const c of fx.valid) report(validate(c.record) === true, `${name} valid under the published JSON Schema: ${c.name}`, ajv.errorsText(validate.errors).slice(0, 200));
  for (const c of fx.invalid ?? []) { invalidTotal++; if (!validate(c.record)) rejected++; }
}
// the share of invalid fixtures the structural layer alone catches: it only grows as rules are added (131 of 312 at 0.50.0)
report(rejected >= 131, "the published schemas reject at least as many invalid fixtures as at 0.50.0", `${rejected}/${invalidTotal}`);

// the cross-field rules they carry
const deposit = JSON.parse(readFileSync("conformance/deposit-product.json", "utf8")).valid.find((c: { name: string }) => c.name === "bankCd").record;
report(!schemas.get("deposit-product")!({ ...deposit, cd: undefined }), "cross-field: a CD without its cd terms is refused by the JSON Schema too");
const quote = JSON.parse(readFileSync("conformance/quote.json", "utf8")).valid.find((c: { name: string }) => c.name === "providerQuote").record;
report(!schemas.get("quote")!({ ...quote, headline: { ...quote.headline, basis: "apy" } }), "cross-field: a financing quote's headline is an APR or note rate");
const app = JSON.parse(readFileSync("conformance/application.json", "utf8")).valid.find((c: { name: string }) => c.name === "deniedApplication").record;
report(!schemas.get("application")!({ ...app, deliveredAt: undefined }), "cross-field: an application past delivery records when it was delivered");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
