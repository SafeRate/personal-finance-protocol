/**
 * Checks a provider's live integration: bun run check <domain>. Prints each check and exits 1 if any fails.
 * Add --json for the report as JSON.
 */
import { checkIntegration } from "../src/check/integration";

const args = process.argv.slice(2), domain = args.find((a) => !a.startsWith("--"));
if (!domain) { console.error("usage: bun run check <domain> [--json]"); process.exit(2); }
const r = await checkIntegration(domain, (url, init) => fetch(url, init));
if (args.includes("--json")) console.log(JSON.stringify(r, null, 2));
else {
  const mark = { pass: "pass", fail: "FAIL", warn: "warn", skip: "skip" } as const;
  console.log(`Integration check for ${r.domain}, ${r.checkedAt}\n`);
  for (const c of r.checks) console.log(`${mark[c.status].padEnd(4)}  ${c.title}: ${c.detail}`);
  console.log(`\n${r.summary.pass} passed, ${r.summary.fail} failed, ${r.summary.warn} warnings, ${r.summary.skip} skipped`);
}
process.exit(r.summary.fail ? 1 : 0);
