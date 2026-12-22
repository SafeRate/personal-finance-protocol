// Starts a test Worker (test/workerd/edge-signer-worker.ts, or the file named as the first argument) in workerd (wrangler's local runtime, no nodejs_compat), posts each request
// body read from stdin (a JSON array), and prints the responses as JSON. Node, not Bun: wrangler can't forward
// requests to a Worker under Bun (oven-sh/bun#39247). Used by test/edge-signer.test.ts.
import { unstable_dev } from "wrangler";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const bodies = JSON.parse(input);
const worker = await unstable_dev(process.argv[2] ?? "test/workerd/edge-signer-worker.ts", { compatibilityDate: "2026-11-01", compatibilityFlags: [], experimental: { disableExperimentalWarning: true }, logLevel: "error" });
try {
  const out = [];
  for (const b of bodies) {
    const res = await worker.fetch("/", { method: "POST", body: JSON.stringify(b) });
    out.push({ status: res.status, body: await res.json() });
  }
  process.stdout.write(JSON.stringify(out));
} finally { await worker.stop(); }
