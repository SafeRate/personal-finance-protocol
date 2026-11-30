/**
 * The Slack relay example (examples/slack-relay): events the reference router signs and sends reach Slack as one
 * line each; anything unsigned, stale or tampered with doesn't; a Slack failure is answered 502 so the router retries.
 */
import { readFileSync } from "node:fs";
import { ReferenceRouter } from "../src/protocol/router";
import relay, { message, verify } from "../examples/slack-relay/worker";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));

const SECRET = "whsec_" + Buffer.from("relay-secret-0123456789").toString("base64");
const A = "example:inst_first_bank", L = load("licenses.json");
const profile = { institutionId: A, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts: [{ requestType: "quote_request", verticals: ["mortgage"], purposes: ["purchase"], states: ["IL"] }],
  delivery: { webhook: { url: "https://slack-relay.bank.example", signing: "standard-webhooks" }, fallback: { email: ["q@bank.example"] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } };
const sent: { url: string; headers: Record<string, string>; body: string }[] = [];
const clock = new Date().toISOString().slice(0, 19) + "Z";   // the relay checks timestamps against its own clock
const router = new ReferenceRouter({ profiles: [profile] as never, institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { [A]: SECRET },
  now: () => clock, transport: (url, headers, body) => { sent.push({ url, headers, body }); return 200; }, notify: () => {}, replySecret: "r", replyDomain: "reply.example", portalUrl: "https://p.example" });
const sc = { id: "example:sc-slack", asOf: clock.slice(0, 10), family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL", county: "17031" }, residency: "us_citizen",
  amountCents: 42000000, termMonths: 360, creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 52500000 }] };
router.submit({ id: "example:qr-slack", scenario: sc, routing: { mode: "chosen", providerIds: [A] }, createdAt: clock, respondBy: new Date(Date.parse(clock) + 86400000).toISOString() } as never);
const delivery = sent.find((s) => JSON.parse(s.body).type === "quote_request.created")!;
report(!!delivery, "router: the quote request is sent to the relay's URL, signed", sent.map((s) => s.url).join(", "));

const posts: unknown[] = [];
let slackStatus = 200;
globalThis.fetch = (async (_url: string, init: { body: string }) => { posts.push(JSON.parse(init.body)); return new Response("ok", { status: slackStatus }); }) as never;
const env = { PFP_WEBHOOK_SECRET: SECRET, SLACK_WEBHOOK_URL: "https://hooks.slack.example/services/T/B/x", PORTAL_URL: "https://bank.example/pfp" };
const call = (headers: Record<string, string>, body: string) => relay.fetch(new Request("https://slack-relay.bank.example", { method: "POST", headers, body }), env);

report(await verify(SECRET, new Headers(delivery.headers), delivery.body), "verify: the router's Standard Webhooks signature checks");
const r1 = await call(delivery.headers, delivery.body);
const text = (posts[0] as { text: string } | undefined)?.text ?? "";
report(r1.status === 204 && text.startsWith("New quote request: mortgage, purchase, IL, $420,000 (example:qr-slack)"), "slack: one line, the anonymous loan shape and the request id", text);
report(text.includes("<https://bank.example/pfp/requests/example%3Aqr-slack|Open>"), "slack: with a link into the lender's own app");
report(!text.includes("742") && !text.includes("17031"), "slack: no more than it needs: not the credit score or county");
await call(delivery.headers, delivery.body);
report(posts.length === 1, "slack: a repeat delivery (same webhook-id) isn't posted twice");
report((await call(delivery.headers, delivery.body.replace("420", "999"))).status === 401, "verify: a body changed in transit is refused");
report((await call({ ...delivery.headers, "webhook-signature": "v1,AAAA" }, delivery.body)).status === 401, "verify: a wrong signature is refused");
const stale = { ...delivery.headers, "webhook-timestamp": String(Math.floor(Date.now() / 1000) - 3600) };
report(!(await verify(SECRET, new Headers(stale), delivery.body)), "verify: an hour-old delivery is refused (replay)");
slackStatus = 500;
const again = { ...delivery.headers, "webhook-id": "msg_other_0001" };
const { signWebhook } = await import("../src/protocol/events");
const resigned = signWebhook(SECRET, again["webhook-id"], Number((again as Record<string, string>)["webhook-timestamp"]), delivery.body);
report((await call({ ...delivery.headers, ...resigned }, delivery.body)).status === 502, "slack down: 502, so the router retries and falls to the next channel");
report(message({ id: "x", type: "application.delivered", occurredAt: clock, subject: { applicationId: "example:app-1" }, data: { fetch: "https://p.example/applications/example%3Aapp-1" } })
  === "An application was shared with you (example:app-1) <https://p.example/applications/example%3Aapp-1|Open>", "slack: an application is a link to fetch, nothing from it");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
