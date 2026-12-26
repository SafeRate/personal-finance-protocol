/**
 * US English: the protocol covers US financial products, so its docs, messages, code and records use US spelling.
 * Flags the British spellings that have crept in before, in every tracked file outside research/ and the generated
 * json-schema/ (which the build makes from the Zod sources this test does read).
 */
import { $ } from "bun";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

const BRITISH = /\b\w*(licenc|modell|labell|honour|judgement|favour|colour|enrolment|behaviour|recognis|catalogue|artefact|travell|programme)\w*/gi;
/** fulfil, fulfils and fulfilment: 0.65.0 renamed the wire names, and only these files name the old ones, to accept or document them. */
const FULFIL = /\b[A-Za-z_]*[Ff]ulfil(s|ment|ments)?(_request)?\b/g;
const OLD_NAMES_OK = new Set(["CHANGELOG.md", "PROTOCOL.md", "src/core/infoRequests.ts", "src/core/fields.ts", "src/protocol/protocol.ts", "src/protocol/operationsSchema.ts", "src/descriptions.ts", "conformance/info-request.json", "test/flow.test.ts"]);
// `aria-labelledby` is an attribute name the HTML standard fixes: the demo pages use it to name a region by its heading
const WIRE = new Set<string>(["labelledby"]);

const files = (await $`git ls-files`.text()).split("\n").filter((f) => f && !f.startsWith("research/") && !f.startsWith("json-schema/") && f !== "test/spelling.test.ts" && (/\.(ts|md|json|css|html|yml|yaml|sh|txt)$/.test(f) || ["NOTICE", "LICENSE"].includes(f)));
const found: string[] = [];
for (const f of files) {
  const text = await Bun.file(f).text().catch(() => "");
  for (const m of text.matchAll(BRITISH)) if (!WIRE.has(m[0])) found.push(`${f}: ${m[0]}`);
  if (!OLD_NAMES_OK.has(f)) for (const m of text.matchAll(FULFIL)) found.push(`${f}: ${m[0]}`);
}
report(found.length === 0, "US spelling: no British spellings in tracked files", found.slice(0, 20).join("; "));

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
