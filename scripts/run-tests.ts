/**
 * Runs every test suite, one after another, and reports them all: a failure in one doesn't hide the rest. Each suite
 * is a plain script that prints "N passed, M failed" and exits non-zero on a failure (bun's own test runner would stop
 * after the first, since they exit the process). Exits non-zero if any suite failed or crashed.
 *
 *   bun run test                     every suite
 *   bun run test routing signing     only the suites whose file names contain these words
 */
const SUITES = [
  "test/json-schema.test.ts",
  "test/conformance.test.ts",
  "test/flow.test.ts",
  "test/routing.test.ts",
  "test/attribution.test.ts",
  "test/security.test.ts",
  "test/routed-requests.test.ts",
  "test/routed-documents.test.ts",
  "test/routed-lending.test.ts",
  "test/registry.test.ts",
  "test/key-pinning.test.ts",
  "test/shopper-dids.test.ts",
  "test/property-facts.test.ts",
  "test/edge-signer.test.ts",
  "test/verify-edge.test.ts",
  "test/entries.test.ts",
  "test/signing-vectors.test.ts",
  "test/quote-signing.test.ts",
  "test/kit-scripts.test.ts",
  "test/batch.test.ts",
  "test/down-payment-assistance.test.ts",
  "test/poppy.test.ts",
  "test/poppy-bridges.test.ts",
  "test/integration-check.test.ts",
  "test/file-check.test.ts",
  "test/credit.test.ts",
  "test/package.test.ts",
  "test/types.test.ts",
  "test/decisions.test.ts",
  "test/shopper.test.ts",
  "test/urla.test.ts",
  "test/handover.test.ts",
  "test/edge-mandates.test.ts",
  "test/instrument-watch.test.ts",
  "test/registry-notice.test.ts",
  "test/edge-webhooks.test.ts",
  "test/signing.test.ts",
  "test/documents.test.ts",
  "test/prequal.test.ts",
  "test/transaction.test.ts",
  "test/underwriting.test.ts",
  "test/closing.test.ts",
  "test/watches.test.ts",
  "test/passkeys.test.ts",
  "test/ucp.test.ts",
  "test/insurance.test.ts",
  "test/mortgage-deposit.test.ts",
  "test/spelling.test.ts",
  "test/webmcp-site.test.ts",
  "test/site-content.test.ts",
  "test/doc-examples.test.ts",
  "test/attested.test.ts",
  "test/findings.test.ts",
  "test/custody.test.ts",
  "test/quantum.test.ts",
  "test/digests.test.ts",
  "test/competing.test.ts",
  "test/audit.test.ts",
  "test/screening.test.ts",
  "test/slack-relay.test.ts",
  "test/api.test.ts",
  "test/registry-api.test.ts",
  "test/demos.test.ts",
  "test/kit.test.ts",
];

const only = process.argv.slice(2);
const chosen = only.length ? SUITES.filter((s) => only.some((w) => s.includes(w))) : SUITES;
let passed = 0, failed = 0;
const bad: string[] = [];
for (const suite of chosen) {
  const r = Bun.spawnSync(["bun", "run", suite], { stdout: "pipe", stderr: "pipe", env: process.env });
  const out = r.stdout.toString(), err = r.stderr.toString();
  const m = out.match(/(\d+) passed, (\d+) failed\s*$/);
  if (m) { passed += Number(m[1]); failed += Number(m[2]); }
  const ok = r.exitCode === 0 && !!m && m[2] === "0";
  // a suite prints only its failures (and everything under VERBOSE); show them, and the crash when it didn't finish
  process.stdout.write(out);
  if (!ok) { bad.push(m ? `${suite} (${m[2]} failed)` : `${suite} (crashed before finishing)`); if (!m) process.stderr.write(err); }
}
console.log(`\n${chosen.length} suites: ${passed} passed, ${failed} failed${bad.length ? `\nfailing: ${bad.join(", ")}` : ""}`);
process.exit(bad.length ? 1 : 0);
