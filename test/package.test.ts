/**
 * The package as a consumer gets it: the main entry bundles for a Worker or a browser without touching the disk, and
 * generated data matches its source.
 */
import { readFileSync } from "node:fs";
import { ATTRIBUTES_DATA } from "../src/extensions/attributes.data";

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
report(typeof pkg.exports["./reference"] === "object" && conditions("./reference") === conditions(".") && (pkg.exports["./reference"] as Record<string, string>).source === "./src/reference.ts",
  "package: personal-finance-protocol/reference is an export, with the main entry's conditions in the same order", JSON.stringify(pkg.exports["./reference"]));
const ref = await import("../src/reference");
report(typeof ref.ReferenceRouter === "function" && typeof ref.ReferenceProvider === "function", "package: the reference entry exports ReferenceRouter and ReferenceProvider");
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
