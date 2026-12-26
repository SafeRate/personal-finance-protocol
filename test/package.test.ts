/**
 * The package as a consumer gets it: the main entry bundles for a Worker or a browser without touching the disk, and
 * generated data matches its source.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { ATTRIBUTES_DATA } from "../src/extensions/attributes.data";
import type { z } from "zod";
import { ROOTS, Quote, Scenario, type FinancingProduct, type FinancingProductT, type protocol } from "../src";

// 0.92.3: every root record's schema has a type of the same name, so one import gives both (typechecked, not run)
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
const sameNameTypes: [Same<Quote, z.infer<typeof Quote>>, Same<Scenario, z.infer<typeof Scenario>>, Same<FinancingProduct, FinancingProductT>, Same<protocol.QuoteRequest, z.infer<typeof protocol.QuoteRequest>>] = [true, true, true, true];
void sameNameTypes;

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

report(JSON.stringify(ATTRIBUTES_DATA) === JSON.stringify(JSON.parse(readFileSync("registry/attributes.json", "utf8"))),
  "attributes: the compiled registry matches registry/attributes.json (run bun run build after changing it)");

// bundle the main entry as a Worker would, Node built-ins left external, and look for any use of the file system
const out = await Bun.build({ entrypoints: ["src/index.ts"], target: "browser", conditions: ["workerd"], external: ["node:*"], minify: false });
const code = out.success ? await out.outputs[0].text() : "";
const fsUse = ["node:fs", "node:path", "readFileSync", "readdirSync", "__dirname"].filter((x) => code.includes(x));
report(out.success && fsUse.length === 0, "package: the main entry bundles for a Worker without reading the disk", out.success ? fsUse.join(", ") : out.logs.map(String).join("; "));
report(!code.includes("REGISTRY_LIMITS"), "package: the main entry doesn't carry the limit tables (they're personal-finance-protocol/registry-data)");
const simulator = ["ReferenceRouter", "ReferenceProvider"].filter((x) => code.includes(x));
report(out.success && simulator.length === 0, "package: the main entry doesn't carry the reference simulator (it's personal-finance-protocol/reference)", simulator.join(", "));

// the reference entry is its own, declared in package.json's exports in the same condition order as the others, and it bundles
const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { exports: Record<string, Record<string, string> | string> };
const conditions = (e: string) => Object.keys(pkg.exports[e] as object).join(",");
// 0.90.2: the Node-only entries (reference, registry-data) have the main entry's conditions less workerd, so a Worker doesn't resolve them
const nodeOnly = conditions(".").split(",").filter((c) => c !== "workerd").join(",");
// 0.94.0: registry-data has no ES module (it reads the registry's files beside it through __dirname), so no import condition
report(typeof pkg.exports["./reference"] === "object" && conditions("./reference") === nodeOnly && conditions("./registry-data") === nodeOnly.split(",").filter((c) => c !== "import").join(",") && (pkg.exports["./reference"] as Record<string, string>).source === "./src/reference.ts",
  "package: personal-finance-protocol/reference and registry-data are exports, with the main entry's conditions in the same order, less workerd (0.90.2), and registry-data less import (0.94.0)", JSON.stringify(pkg.exports["./reference"]));
// 0.92.0: the verifier is its own entry, Node-only like reference (it uses node:crypto), and carries the registry's checks
report(conditions("./verify") === nodeOnly && (pkg.exports["./verify"] as Record<string, string>).source === "./src/verify.ts", "package: personal-finance-protocol/verify is an export with the Node-only conditions (0.92.0)", JSON.stringify(pkg.exports["./verify"]));
// 0.92.2: typesVersions mirrors every subpath's types, so TypeScript's older moduleResolution "node" finds them too
{
  const full = JSON.parse(readFileSync("package.json", "utf8")) as { exports: Record<string, Record<string, string> | string>; typesVersions?: Record<string, Record<string, string[]>> };
  const want = Object.entries(full.exports).filter(([k, v]) => k !== "." && typeof v === "object" && v.types).map(([k, v]) => [k.slice(2), (v as Record<string, string>).types]);
  const have = full.typesVersions?.["*"] ?? {};
  const missing = want.filter(([k, t]) => have[k]?.[0] !== t).map(([k]) => k);
  report(missing.length === 0 && Object.keys(have).length === want.length, "package: typesVersions names each subpath's types, as its export does (0.92.2)", missing.join(", "));
}
// 0.92.2: under stripInternal, a file's opening comment that mentions the internal JSDoc tag strips the import after it
// from the published declarations (router.d.ts lost its zod import that way), so no source file's first comment may
{
  const { readdirSync } = await import("node:fs");
  const files = (readdirSync("src", { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).map((f) => `src/${f}`);
  const tagged = files.filter((f) => /^\/\*\*[\s\S]*?\*\//.exec(readFileSync(f, "utf8"))?.[0].includes("@" + "internal"));
  report(tagged.length === 0, "package: no source file's opening comment carries the internal tag, which would strip its first import from the declarations (0.92.2)", tagged.join(", "));
}
// 0.92.3: each root's schema module declares its companion type, export type X = z.infer<typeof X>
{
  const { readdirSync } = await import("node:fs");
  const sources = (readdirSync("src", { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).map((f) => readFileSync(`src/${f}`, "utf8"));
  const names = [...readFileSync("src/roots.ts", "utf8").matchAll(/schema: (\w+)/g)].map((m) => m[1]).filter((n) => n !== "z");
  const missing = names.filter((n) => !sources.some((s) => s.includes(`export type ${n} = z.infer<typeof ${n}>;`)));
  report(names.length === Object.keys(ROOTS).length && missing.length === 0, `package: every root record's schema exports a type of the same name (${names.length} roots) (0.92.3)`, missing.join(", "));
}
// 0.92.4: pfp's help and version go to stdout with exit 0; an unknown command is an error. Declarations map to the
// shipped source (go-to-definition lands in src/), and only the CLI is marked as having side effects
{
  const run = (...a: string[]) => Bun.spawnSync(["bun", "src/cli/pfp.ts", ...a]);
  const help = run("--help"), version = run("--version"), unknown = run("nope");
  const pkgVersion = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;
  report(help.exitCode === 0 && help.stdout.toString().includes("usage: pfp") && version.exitCode === 0 && version.stdout.toString().trim() === pkgVersion && unknown.exitCode === 2,
    "package: pfp --help and --version print to stdout and exit 0, and an unknown command exits 2 (0.92.4)", `${help.exitCode} ${version.stdout.toString().trim()} ${unknown.exitCode}`);
  const full = JSON.parse(readFileSync("package.json", "utf8")) as { sideEffects?: string[] };
  const ts = JSON.parse(readFileSync("tsconfig.json", "utf8")) as { compilerOptions: { declarationMap?: boolean } };
  report(JSON.stringify(full.sideEffects) === JSON.stringify(["./dist/cli/*.js", "./src/cli/*.ts"]) && ts.compilerOptions.declarationMap === true,
    "package: sideEffects names only the CLI, and declarations map to the shipped source (0.92.4)");
}
// 0.94.0: validateRecord takes a kind's wire name and gives "path: message" issues, agreeing with each schema on the
// conformance fixtures; it refuses a kind it doesn't know, inherited names included, and reports fields it dropped
{
  const { validateRecord, RECORD_KINDS } = await import("../src/validate");
  const { existsSync } = await import("node:fs");
  let fixtures = 0; const wrong: string[] = [];
  for (const kind of RECORD_KINDS) {
    const f = `conformance/${kind}.json`;
    if (!existsSync(f)) continue;
    const c = JSON.parse(readFileSync(f, "utf8")) as { valid?: { name?: string; record?: unknown }[]; invalid?: { name?: string; record?: unknown }[] };
    for (const v of c.valid ?? []) { if (v.record === undefined) continue; fixtures++; const r = validateRecord(kind, v.record); if (!r.ok) wrong.push(`${kind} ${v.name}: ${r.issues[0]}`); }
    for (const v of c.invalid ?? []) { if (v.record === undefined) continue; fixtures++; if (validateRecord(kind, v.record).ok) wrong.push(`${kind} ${v.name}: accepted`); }
  }
  report(fixtures > 300 && wrong.length === 0, `package: validateRecord accepts every valid conformance fixture and refuses every invalid one (${fixtures}) (0.94.0)`, wrong.slice(0, 5).join(" | "));
  const unknown = ["constructor", "toString", "__proto__", "Financing-Product", ""].map((k) => validateRecord(k, {}));
  report(unknown.every((r) => !r.ok && r.issues[0].includes("isn't a record kind")), "package: validateRecord refuses a kind it doesn't know, an inherited name included (0.94.0)");
  const bad = validateRecord("quote", null), empty = validateRecord("financing-product", {});
  report(!bad.ok && bad.issues[0].startsWith("(record): ") && !empty.ok && empty.issues.some((i) => i.startsWith("institutionId: ")), "package: validateRecord's issues are path: message lines (0.94.0)");
  const fp = JSON.parse(readFileSync("conformance/financing-product.json", "utf8")).valid[0].record;
  // 0.94.1: validateWith gives the same answer for a schema handed to it, and a bundle keeps only that schema
  const { validateWith } = await import("../src/validateWith");
  const { FinancingProduct } = await import("../src/core/financingProduct");
  const w = validateWith(FinancingProduct, { ...fp, intrestRate: 6.5 }), wr = validateRecord("financing-product", { ...fp, intrestRate: 6.5 }), wBad = validateWith(FinancingProduct, {});
  report(w.ok && wr.ok && JSON.stringify(w.value) === JSON.stringify(wr.value) && w.unknownFields.join() === "intrestRate" && w.value.id === fp.id && !wBad.ok && JSON.stringify(wBad.issues) === JSON.stringify((validateRecord("financing-product", {}) as { issues: string[] }).issues),
    "package: validateWith(schema, input) gives validateRecord's answer, typed by the schema (0.94.1)");
  const edgeSize = async (code: string) => { const f = "node_modules/.cache/pfp-validate-size.ts"; writeFileSync(f, code); const o = await Bun.build({ entrypoints: [f], target: "browser", conditions: ["workerd"], minify: true, external: ["node:*"] }); return o.success ? (await o.outputs[0].text()).length : -1; };
  const src = process.cwd() + "/src/index.ts";
  const schemaOnly = await edgeSize(`import { InstrumentPrice } from "${src}"; console.log(InstrumentPrice);`);
  const withValidate = await edgeSize(`import { InstrumentPrice, validateWith } from "${src}"; console.log(validateWith(InstrumentPrice, {}));`);
  const byKind = await edgeSize(`import { validateRecord } from "${src}"; console.log(validateRecord("instrument-price", {}));`);
  report(schemaOnly > 0 && withValidate - schemaOnly < 8 * 1024 && withValidate < byKind / 2, `package: in a Worker build, validateWith adds ${((withValidate - schemaOnly) / 1024).toFixed(1)} KB to the schema it's given; validateRecord keeps every schema (${(byKind / 1024).toFixed(0)} KB) (0.94.1)`);
  const typo = validateRecord("financing-product", { ...fp, intrestRate: 6.5 });
  report(typo.ok && typo.unknownFields.join() === "intrestRate", "package: validateRecord names a field the schema doesn't know, which parsing dropped (0.94.0)", JSON.stringify(typo));
}
// 0.94.0: pfp init writes a manifest and institution record that pass pfp check --file as they are, refuses to replace
// files without --force, and asks for the facts only the company knows rather than filling them in
{
  const { mkdtempSync, rmSync, writeFileSync: write } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { generateKeyPairSync } = await import("node:crypto");
  const { generateMlDsa } = await import("../src/protocol/signatures");
  const dir = mkdtempSync(`${tmpdir()}/pfp-init-`);
  try {
    write(`${dir}/keys.public.json`, JSON.stringify([{ kid: "acme-es256", jwk: generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" }) }, { kid: "acme-mldsa65", jwk: generateMlDsa("ML-DSA-65").jwk }]));
    const pfp = (...a: string[]) => Bun.spawnSync(["bun", "src/cli/pfp.ts", ...a]);
    const lender = ["init", "--role", "lender", "--domain", "acme-lending.example", "--publisher-id", "acme:institution", "--name", "Acme Lending LLC", "--nmls", "0000001", "--charter-authority", "Example State Department of Banking", "--keys", `${dir}/keys.public.json`, "--out", `${dir}/lender`];
    const made = pfp(...lender), checked = pfp("check", "--file", `${dir}/lender/personal-finance.json`, "--file", `${dir}/lender/institution.json`, "--role", "lender");
    report(made.exitCode === 0 && checked.exitCode === 0 && checked.stdout.toString().includes("0 failed"), "package: pfp init's files pass pfp check --file --role lender as written (0.94.0)", made.stderr.toString() + checked.stdout.toString().slice(-300));
    const again = pfp(...lender), forced = pfp(...lender, "--force");
    report(again.exitCode === 1 && again.stderr.toString().includes("--force") && forced.exitCode === 0, "package: pfp init won't replace its files without --force (0.94.0)", again.stderr.toString());
    const noNmls = pfp(...lender.filter((x, i) => x !== "--nmls" && lender[i - 1] !== "--nmls"), "--out", `${dir}/x`), noKeys = pfp(...lender.filter((x, i) => x !== "--keys" && lender[i - 1] !== "--keys"), "--out", `${dir}/y`);
    report(noNmls.exitCode === 2 && noNmls.stderr.toString().includes("--nmls") && noKeys.exitCode === 2 && noKeys.stderr.toString().includes("pfp keygen"),
      "package: pfp init asks for a lender's NMLS id and for the keys, and fills in neither (0.94.0)");
    const data = pfp("init", "--role", "data_publisher", "--domain", "markets.example", "--publisher-id", "example-markets:institution", "--name", "Example Markets LLC", "--keys", `${dir}/keys.public.json`, "--out", `${dir}/data`);
    const dataChecked = pfp("check", "--file", `${dir}/data/personal-finance.json`, "--file", `${dir}/data/institution.json`, "--role", "data_publisher");
    report(data.exitCode === 0 && dataChecked.exitCode === 0, "package: pfp init's files for a data publisher pass pfp check --file too (0.94.0)", dataChecked.stdout.toString().slice(-300));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
// 0.94.0: native ES modules, one per source file: Node's import loads each entry with the same exports as its source,
// a class two entries share is one class, every relative import names its file, and a bundler drops what isn't imported
{
  const { buildEsm, ESM_ENTRIES, rewriteSpecifiers } = await import("../scripts/build-esm");
  let built = false, error = "";
  try { buildEsm(); built = true; } catch (e) { error = e instanceof Error ? e.message : String(e); }
  report(built, "package: the ES modules build, every relative import resolving to a module (0.94.0)", error.slice(0, 500));
  const full = JSON.parse(readFileSync("package.json", "utf8")) as { exports: Record<string, Record<string, string>> };
  // 0.104.0: keygen/setup is Node and Bun only, so its import condition sits under node
  const importOf = (e: Record<string, unknown> | undefined) => (e?.import ?? (e?.node as { import?: string } | undefined)?.import);
  report(Object.entries(ESM_ENTRIES).every(([k, v]) => importOf(full.exports[k]) === `./${v}`) && !full.exports["./registry-data"].import, "package: each ES module entry is its export's import condition, and registry-data has none (0.94.0)");
  const probe = `const E = ${JSON.stringify(ESM_ENTRIES)}; const out = {};
for (const [k, f] of Object.entries(E)) out[k] = Object.keys(await import(process.cwd() + "/" + f)).sort();
const a = await import(process.cwd() + "/" + E["./signer"]), b = await import(process.cwd() + "/" + E["./signer/records"]);
out.sharedClass = a.SignerError === b.SignerError; console.log(JSON.stringify(out));`;
  const node = Bun.spawnSync(["node", "--input-type=module", "-e", probe], { stdout: "pipe", stderr: "pipe" });
  let got: Record<string, unknown> = {};
  try { got = JSON.parse(node.stdout.toString()); } catch { /* reported below */ }
  const sources: Record<string, string> = { ".": "../src/index", "./reference": "../src/reference", "./webmcp": "../src/webmcp", "./signer": "../src/signer/index", "./signer/records": "../src/signer/records", "./verify": "../src/verify" };
  const mismatched: string[] = [];
  for (const [k, s] of Object.entries(sources)) { const want = Object.keys(await import(s)).sort(); if (JSON.stringify(want) !== JSON.stringify(got[k])) mismatched.push(k); }
  report(node.exitCode === 0 && mismatched.length === 0 && got.sharedClass === true, "package: in Node, each ES module entry has its source's exports, and SignerError is one class across the signer entries (0.94.0)", mismatched.join(", ") + node.stderr.toString().slice(0, 400));
  const bundle = async (code: string) => { const f = "node_modules/.cache/pfp-esm-shake.mjs"; writeFileSync(f, code); const o = await Bun.build({ entrypoints: [f], target: "browser", minify: true, external: ["node:*"] }); return o.success ? (await o.outputs[0].text()).length : -1; };
  const one = await bundle(`import { SCHEMA_VERSION } from "${process.cwd()}/dist/esm/index.js"; console.log(SCHEMA_VERSION);`);
  const all = await bundle(`import * as all from "${process.cwd()}/dist/esm/index.js"; console.log(all);`);
  report(one > 0 && all > 0 && one < all / 4, `package: a bundler keeps only what's imported from the ES modules (SCHEMA_VERSION alone: ${(one / 1024).toFixed(0)} KB of ${(all / 1024).toFixed(0)} KB) (0.94.0)`);
  const r = rewriteSpecifiers("dist/esm/index.js", `export * from "./core/primitives";\nimport { x } from "./nowhere";\nimport "zod";`);
  report(r.text.includes('"./core/primitives.js"') && r.unresolved.join() === "./nowhere" && r.text.includes('import "zod"'), "package: the ESM build's import rewriting names files, leaves packages alone, and reports what resolves to nothing (0.94.0)");
}
const ver = await import("../src/verify");
report(["checkPublish", "verifyRecord", "verifyPublished", "expandPage", "keysFromManifest", "verifyRegistryIndex", "propertyFactsIssues", "keyChangeIssues", "keyTransition", "checkSigned", "keyFromJwk", "verifyLetter", "unsafeTextIssues"].every((n) => typeof (ver as Record<string, unknown>)[n] === "function"),
  "package: the verify entry exports the registry's checks");
// 0.102.0: verify/edge's types carry nothing from node, so a Worker or browser project with no @types/node type-checks
// against them (without skipLibCheck)
{
  const { writeVerifyEdgeTypes } = await import("../scripts/build-verify-edge");
  const { mkdirSync, rmSync } = await import("node:fs");
  const dir = `${process.cwd()}/node_modules/.cache/pfp-edge-types`;
  rmSync(dir, { recursive: true, force: true });
  const tsc = `${process.cwd()}/node_modules/.bin/tsc`;
  const emit = Bun.spawnSync([tsc, "-p", "tsconfig.json", "--emitDeclarationOnly", "--declarationMap", "false", "--outDir", `${dir}/dist`], { stdout: "pipe", stderr: "pipe" });
  const files = emit.exitCode === 0 ? writeVerifyEdgeTypes(`${dir}/dist`) : 0;
  mkdirSync(`${dir}/app`, { recursive: true });
  writeFileSync(`${dir}/app/main.ts`, `import { verifyRecord, keyFromJwk, checkSigned } from "../dist/verify-edge/verify";\nexport const used = [verifyRecord, keyFromJwk, checkSigned];\n`);
  writeFileSync(`${dir}/app/tsconfig.json`, JSON.stringify({ compilerOptions: { strict: true, noEmit: true, module: "esnext", moduleResolution: "bundler", target: "es2022", lib: ["es2022", "dom"], types: [], skipLibCheck: false }, files: ["main.ts"] }));
  const check = Bun.spawnSync([tsc, "-p", `${dir}/app/tsconfig.json`], { stdout: "pipe", stderr: "pipe" });
  report(emit.exitCode === 0 && files > 1 && check.exitCode === 0 && (pkg.exports["./verify/edge"] as Record<string, string>).types === "./dist/verify-edge/verify.d.ts",
    "package: verify/edge's types import nothing from node, and type-check in a project without @types/node (0.102.0)", (emit.stderr.toString() + check.stdout.toString()).slice(0, 600));
}
const ref = await import("../src/reference");
report(typeof ref.ReferenceRouter === "function" && typeof ref.ReferenceProvider === "function", "package: the reference entry exports ReferenceRouter and ReferenceProvider");
// the WebMCP entry: its own export, the same conditions, bundled for a browser with nothing from node (no externals at
// all, so a node: import would fail the build), and its tools the connector's own definitions
{
  report(typeof pkg.exports["./webmcp"] === "object" && conditions("./webmcp") === conditions(".") && (pkg.exports["./webmcp"] as Record<string, string>).source === "./src/webmcp.ts",
    "package: personal-finance-protocol/webmcp is an export, with the main entry's conditions in the same order", JSON.stringify(pkg.exports["./webmcp"]));
  const b = await Bun.build({ entrypoints: ["src/webmcp.ts"], target: "browser", minify: true });
  const wcode = b.success ? await b.outputs[0].text() : "";
  report(b.success && !wcode.includes("node:") && !wcode.includes("zod") && wcode.length < 20_000, "webmcp: bundles for a browser with no dependencies and nothing from node", b.success ? `${wcode.length} bytes` : b.logs.map(String).join("; "));
  const { webMcpToolDefinitions, CONNECTOR_TOOLS, PUBLISHER_TOOLS, toolInputSchema } = await import("../src/protocol/connector");
  const { WEBMCP_TOOL_DEFINITIONS } = await import("../src/webmcp.data");
  report(JSON.stringify(WEBMCP_TOOL_DEFINITIONS) === JSON.stringify(webMcpToolDefinitions()), "webmcp: the generated definitions match the connector's (run bun run build after changing a tool)");
  const w = await import("../src/webmcp");
  const calls: [string, unknown][] = [];
  const tools = w.webMcpTools(async (op, input) => { calls.push([op, input]); return { ok: op }; });
  const same = tools.every((t) => { const c = [...CONNECTOR_TOOLS, ...PUBLISHER_TOOLS].find((x) => x.name === t.name)!; const { $schema: _s, ...s } = toolInputSchema(c); return c.description === t.description && JSON.stringify(s) === JSON.stringify(t.inputSchema); });
  report(tools.map((t) => t.name).join() === "discover_products,search_products,estimate,verify_letter,find_providers" && same && tools.every((t) => t.annotations.readOnlyHint && /^[A-Za-z0-9_.-]{1,128}$/.test(t.name)),
    "webmcp: the five browser-friendly operations, each named and described exactly as MCP describes it, read-only, with names the draft allows");
  const res = await tools.find((t) => t.name === "verify_letter")!.execute({ letter: {} });
  report(JSON.stringify(res) === JSON.stringify({ ok: "verify_letter" }) && calls[0][0] === "verify_letter", "webmcp: execute hands the operation and its input to the page's executor");
  // 0.91.0: a scenario field the protocol doesn't have (a name, an email) is refused in the page, before the executor
  const before = calls.length, disc = tools.find((t) => t.name === "discover_products")!;
  const scen = { id: "example:sc-1", asOf: "2026-12-21", family: "financing", geo: { state: "IL" } };
  const refused = await disc.execute({ scenario: { ...scen, email: "pat@example.com" } }).then(() => "", (e: Error) => e.message);
  const nested = await disc.execute({ scenario: { ...scen, geo: { state: "IL", street: "1 Example St" } } }).then(() => "", (e: Error) => e.message);
  await disc.execute({ scenario: scen });
  report(refused.includes("scenario.email") && nested.includes("scenario.geo.street") && calls.length === before + 1, "webmcp: a scenario carrying a field it doesn't have is refused before the executor sends it", `${refused} | ${nested}`);
  let threw = false; try { w.webMcpTools(async () => null, ["authorize_credit" as never]); } catch { threw = true; }
  report(threw && w.webMcpTools(async () => null, ["estimate"]).length === 1, "webmcp: only the five are offered (no credit authorization, SSN or signing), and a page can offer fewer");
  const registered = new Map<string, AbortSignal | undefined>();
  const mc = { registerTool: async (t: { name: string }, o?: { signal?: AbortSignal }) => { registered.set(t.name, o?.signal); } };
  const ctl = await w.registerWebMcpTools(async () => null, { modelContext: mc });
  report(registered.size === 5 && [...registered.values()].every((s) => s && !s.aborted), "webmcp: registerWebMcpTools registers each tool with the model context, with a signal");
  ctl.abort();
  report([...registered.values()].every((s) => s?.aborted), "webmcp: aborting the returned controller unregisters them all, as the draft's signal does");
  let noMc = false; try { await w.registerWebMcpTools(async () => null); } catch (e) { noMc = String(e).includes("document.modelContext"); }
  report(noMc, "webmcp: a browser without document.modelContext gets a clear error");
}
const main = await import("../src/index");
report(!("ReferenceRouter" in main.protocol) && !("ReferenceProvider" in main.protocol), "package: the main entry's protocol namespace no longer has them");
// dead exports removed: nothing used them (a watch is protocol/watches' RateWatch; sensitivity is x-sensitivity in descriptions)
report(!("Watch" in main) && !("FIELD_SENSITIVITY" in main), "package: the unused Watch and FIELD_SENSITIVITY are gone from the main entry");

// a source comment that names a .ts file names one that exists
{
  const { readdirSync, statSync, existsSync } = await import("node:fs");
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = `${d}/${f}`; return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : []; });
  const files = [...walk("src"), ...walk("scripts"), ...walk("workers/api/src"), ...walk("test"), ...walk("examples")];
  const names = new Set(files.map((p) => p.split("/").at(-1)!));
  const dangling = walk("src").flatMap((f) => [...readFileSync(f, "utf8").matchAll(/\b([A-Za-z][\w./-]*\.ts)\b/g)].map((m) => m[1])
    .filter((ref) => !existsSync(ref) && !names.has(ref.split("/").at(-1)!)).map((ref) => `${f}: ${ref}`));
  report(!dangling.length, "source: every .ts file a comment in src/ names exists", dangling.join("; "));
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
