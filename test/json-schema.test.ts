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

// ---- addresses: a schema's $id names the minor version, since a patch release never changes a schema
{
  const { SCHEMA_VERSION, SCHEMA_MINOR, minorOf, sameMinor } = await import("../src/core/primitives");
  const { SCHEMA_BASE } = await import("../src/descriptions");
  const ids = ["core", "extensions"].flatMap((d) => readdirSync(`json-schema/${d}`).map((f) => [f, (JSON.parse(readFileSync(`json-schema/${d}/${f}`, "utf8")) as { $id: string }).$id]));
  const wrong = ids.filter(([f, id]) => id !== `https://personalfinanceprotocol.org/schema/v${SCHEMA_MINOR}/${f}`);
  report(SCHEMA_MINOR === SCHEMA_VERSION.split(".").slice(0, 2).join(".") && SCHEMA_BASE.endsWith(`/schema/v${SCHEMA_MINOR}`) && !wrong.length,
    "addresses: every schema's $id is /schema/v<major>.<minor>/<file>, not the full version", JSON.stringify(wrong.slice(0, 3)));
  report(minorOf("0.61.1") === "0.61" && minorOf("1.0.0") === "1.0" && sameMinor("0.61.0", "0.61.7") && !sameMinor("0.61.0", "0.62.0") && !sameMinor("0.6.1", "0.61.0"),
    "addresses: minorOf and sameMinor compare major.minor, not a prefix");
  report(readFileSync("FIELDS.md", "utf8").startsWith(`# Field dictionary (v${SCHEMA_MINOR})\n`), "addresses: FIELDS.md names the minor, so a patch release doesn't rewrite it");
  report(readFileSync("README.md", "utf8").includes(`**Status: draft v${SCHEMA_MINOR}**`) && readFileSync("PROTOCOL.md", "utf8").includes(`schema \`${SCHEMA_MINOR}\`.**`),
    "addresses: README.md's and PROTOCOL.md's status lines name this minor (a minor release updates them; a patch doesn't)");

  // the site serves every full version it served before, and each minor at its latest release, this one from the working tree
  const { schemaPlan, semverCompare } = await import("../scripts/schema-paths");
  const files = (base: string) => ({ "quote.schema.json": JSON.stringify({ $id: `https://personalfinanceprotocol.org/schema/${base}/quote.schema.json` }) });
  const tags = [
    { version: "0.48.2", files: files("v0.48.2") },
    { version: "0.60.1", files: files("v0.60.1") }, { version: "0.60.0", files: files("v0.60.0") },
    { version: "0.61.0", files: files("v0.61.0") }, { version: "0.61.1", files: files("v0.61.1") },
    { version: "0.61.3", files: files("v0.61") }, { version: "0.61.2", files: files("v0.61") },   // after the change, in no particular order
  ];
  const plan = schemaPlan(tags, { version: "0.61.4", files: files("v0.61") });
  const want: Record<string, string> = { "/schema/v0.60.0": "0.60.0", "/schema/v0.60.1": "0.60.1", "/schema/v0.61.0": "0.61.0", "/schema/v0.61.1": "0.61.1",
    "/schema/v0.61.2": "0.61.2", "/schema/v0.61.3": "0.61.3", "/schema/v0.61.4": "0.61.4", "/schema/v0.61": "0.61.4" };
  report(JSON.stringify([...plan].sort()) === JSON.stringify(Object.entries(want).sort()),
    "site: full-version paths from 0.49.0 keep working, and /schema/v0.61/ is served from the working tree", JSON.stringify([...plan]));
  const later = schemaPlan([{ version: "0.61.2", files: files("v0.61") }, { version: "0.61.3", files: files("v0.61") }], { version: "0.62.0", files: files("v0.62") });
  report(later.get("/schema/v0.61") === "0.61.3" && later.get("/schema/v0.62") === "0.62.0", "site: an earlier minor's address is served from its latest release", JSON.stringify([...later]));
  report(semverCompare("0.61.10", "0.61.9") > 0 && semverCompare("1.0.0", "0.99.99") > 0 && semverCompare("0.61.1", "0.61.1") === 0, "site: versions compare numerically");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
