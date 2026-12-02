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

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
