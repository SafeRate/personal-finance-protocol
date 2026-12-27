/**
 * Routing a quote request to four fake lenders, end to end:
 *   A  Example Bank: national bank, signed webhook, answers instantly from its pricing engine
 *   B  Example Mortgage Brokers: broker, webhook down at first, answers late through the portal, priced a different score
 *   C  Email Broker: broker without a webhook, answers by email; the parsed draft is hidden until confirmed
 *   D  Wisconsin Lender: profile claims Illinois, but holds no Illinois license, so it never receives the request
 */
import { readFileSync } from "node:fs";
import { ReferenceRouter } from "../src/protocol/router";
import { ProviderProfile, meetsMinimumScore } from "../src/protocol/providers";
import { QuoteResponse, QuoteRequest } from "../src/protocol/requests";
const QuoteRequestSchemaOk = (x: unknown) => QuoteRequest.safeParse(x).success;
import { verifyWebhook, EVENT_TYPES } from "../src/protocol/events";
import { verifyReplyAddress, parseEmailReply, verifySignedLink } from "../src/protocol/email";
import { verifyRequest } from "../src/protocol/security";
import { signRecord } from "../src/protocol/registry";
import { Manifest } from "../src/protocol/protocol";
import { signKeyChange, signingSetHash, type SigningSet } from "../src/protocol/keyPinning";
import { generateMlDsa } from "../src/protocol/signatures";
import { canonicalHash, signMandate } from "../src/protocol/mandates";
import { quoteVariance, quoteFidelity } from "../src/engine/variance";
import { baseOption, breakEvenMonths, monthlyPrincipalAndInterestCents } from "../src/engine/options";
import { generateKeyPairSync } from "node:crypto";
import { Quote } from "../src/core/quote";
import { ruleIssues } from "../src/engine/ruleCheck";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));

// ---- clock
let clock = "2026-11-17T15:00:00Z";
const at = (minutes: number) => { clock = new Date(Date.parse("2026-11-17T15:00:00Z") + minutes * 60000).toISOString().replace(/\.\d{3}Z$/, "Z"); };
const nowSec = () => Math.floor(Date.parse(clock) / 1000);

// ---- registry: institutions and licenses
const L = load("licenses.json");
const A = "example:inst_first_bank", B = "example:inst_chicago_broker", C = "example:inst_email_broker", D = "example:inst_wi_lender";
const brokerTemplate = L.institutions.find((i: { id: string }) => i.id === B);
const institutions = [...L.institutions, { ...brokerTemplate, id: "example:inst_brand_insurance", legalName: "Example Insurance Co", kind: "insurer", identifiers: [{ scheme: "naic", value: "99999" }] },
  { ...brokerTemplate, id: C, legalName: "Email Broker LLC", identifiers: [{ scheme: "nmls", value: "0000003" }] },
  { ...brokerTemplate, id: D, legalName: "Wisconsin Lender Inc", kind: "independent_mortgage_bank", identifiers: [{ scheme: "nmls", value: "0000004" }] }];
const lic = (holder: string, state: string, type: string) => ({ holder: { institutionId: holder }, state, regulator: `${state} regulator`, type,
  number: `${state}-${holder}`, status: "approved", source: "nmls_consumer_access", verifiedAt: "2026-11-17T12:00:00Z", expiresAt: "2027-12-31" });
const W = "example:inst_wholesale", W2 = "example:inst_other_wholesale", BRAND = "example:inst_brand_insurance", AG = "example:inst_lakeside_agency";
const personLic = (person: string, state: string, type: string, lines?: string[]) => ({ holder: { personId: person }, state, regulator: `${state} regulator`, type,
  number: `${state}-${person}`, status: "approved", source: "nmls_consumer_access", verifiedAt: "2026-11-17T12:00:00Z", expiresAt: "2027-12-31", ...(lines ? { linesOfAuthority: lines } : {}) });
const licenses = [...L.licenses, lic(C, "IL", "mortgage_broker"), lic(D, "WI", "mortgage_lender"), personLic("example:lo_carl", "IL", "mortgage_loan_originator")];
const rel = (id: string, principalId: string, agentId: string, kind: string, scope: object = {}, status = "active") =>
  ({ id: `example:rel-${id}`, principalId, agentId, kind, scope, status, effectiveFrom: "2026-01-01", source: kind === "employment" ? "nmls_sponsorship" : "principal_attested", verifiedAt: "2026-11-01T00:00:00Z" });
const relationships = [
  rel("w-b", W, B, "wholesale_approval", { verticals: ["mortgage"], states: ["IL", "WI"] }),
  rel("w-c", W, C, "wholesale_approval", { verticals: ["mortgage"], states: ["IL"] }),
  rel("w2-b", W2, B, "wholesale_approval", { verticals: ["mortgage"], states: ["IL"] }, "suspended"),
  rel("b-jane", B, "example:lo_jane", "employment"),
  rel("b-newbie", B, "example:lo_newbie", "employment"),
  rel("c-carl", C, "example:lo_carl", "employment"),
  rel("brand-ag", BRAND, AG, "franchise", { verticals: ["homeowners"], states: ["IL"] }),
  rel("ag-sam", AG, "example:agent_sam", "employment"),
];

// ---- public provider profiles
const accepts = (states: string[]) => [{ requestType: "quote_request", verticals: ["mortgage"], purposes: ["purchase", "rate_term_refi"], states,
  loanAmountCents: { min: 10000000, max: 200000000 }, minCreditScore: 620 }];
const profile = (id: string, over: object) => ({ institutionId: id, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry",
  accepts: accepts(["IL"]), delivery: { fallback: { email: [`quotes@${id.split(":")[1].replace(/_/g, "-")}.example`] } },
  responseChannels: ["portal"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 }, ...over });
const profiles = [
  profile(A, { delivery: { webhook: { url: "https://bank.example/hooks", signing: "standard-webhooks" }, fallback: { email: ["mortgage@bank.example"] } }, responseChannels: ["api", "pricing_engine"], commitments: { acknowledgeWithinMinutes: 5, respondWithinHours: 1 } }),
  profile(B, { delivery: { webhook: { url: "https://broker.example/hooks", signing: "standard-webhooks" }, fallback: { email: ["team@broker.example"], sms: ["+13125550100"] } }, responseChannels: ["portal", "api"] }),
  profile(C, { responseChannels: ["email", "portal"], capacity: { maxPerDay: 2 }, commitments: { acknowledgeWithinMinutes: 60, respondWithinHours: 4 } }),
  profile(D, { accepts: accepts(["IL", "WI"]) }),
  profile(BRAND, { accepts: [{ requestType: "quote_request", verticals: ["homeowners"], states: ["IL", "WI"] }], network: { deliverTo: "network", relationshipKinds: ["franchise"] } }),
  profile(AG, { accepts: [{ requestType: "quote_request", verticals: ["homeowners"], states: ["IL"] }], responseChannels: ["portal", "api"] }),
];
report(profiles.every((p) => ProviderProfile.safeParse(p).success), "profiles: all six validate");
report(!ProviderProfile.safeParse({ ...profiles[0], delivery: { fallback: { email: [] } } }).success, "profiles: a provider with no way to reach it is rejected");
report(!ProviderProfile.safeParse({ ...profiles[2], delivery: { fallback: { email: [], sms: ["+13125550199"] } } }).success, "profiles: answering by email needs an email address");
{
  const sbssMin = (schemaVersion: string, minCreditScore: number, minCreditScoreModel?: string) => ProviderProfile.safeParse({ ...profiles[0], schemaVersion,
    accepts: [{ requestType: "quote_request", verticals: ["small_business"], states: ["IL"], minCreditScore, ...(minCreditScoreModel ? { minCreditScoreModel } : {}) }] }).success;
  report(sbssMin("0.62.0", 160, "fico_sbss") && sbssMin("0.62.0", 620), "profiles: a minimum score names its model, so it can be a FICO SBSS score");
  report(!sbssMin("0.62.0", 700, "fico_sbss") && !sbssMin("0.62.0", 160) && !sbssMin("0.62.0", 950, "fico_8"), "profiles: from 0.62.0 a minimum score is on its model's scale");
  report(sbssMin("0.61.1", 160) && sbssMin("0.61.1", 700, "fico_sbss"), "profiles: a profile written for 0.61 keeps the earlier rules");
  report(meetsMinimumScore({ minCreditScore: 160, minCreditScoreModel: "fico_sbss" }, 180, "fico_sbss") && !meetsMinimumScore({ minCreditScore: 160, minCreditScoreModel: "fico_sbss" }, 720)
    && !meetsMinimumScore({ minCreditScore: 620 }, 250, "fico_sbss") && meetsMinimumScore({ minCreditScore: 620 }, 700, "vantage_4") && meetsMinimumScore({}, 0),
    "profiles: a score meets a minimum only on the same scale");
}

// ---- transport and notifications (captured)
const secrets = { [A]: "whsec_" + Buffer.from("bank-secret-0123456789").toString("base64"), [B]: "broker-secret-abcdef", [C]: "unused", [D]: "unused", [BRAND]: "unused", [AG]: "unused" };
const sent: { url: string; headers: Record<string, string>; body: string }[] = [];
let brokerUp = false;
const notes: { channel: string; to: string; subject: string; body: string }[] = [];
const { privateKey: personKey, publicKey: personPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const router = new ReferenceRouter({
  personKeys: { "person-key-1": personPub },
  profiles: profiles as never, institutions, licenses, relationships: relationships as never, products: [], webhookSecrets: secrets, now: () => clock,
  transport: (url, headers, body) => { sent.push({ url, headers, body }); return url.includes("broker.example") && !brokerUp ? 503 : 200; },
  notify: (channel, to, subject, body) => notes.push({ channel, to, subject, body }),
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example/lenders",
});

// ---- 1. the request
const scenario = { id: "example:sc-route", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" },
  amountCents: 40000000, termMonths: 360, creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary",
  collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 50000000 }] };
const req = { id: "example:qr-1", scenario, routing: { mode: "matched", maxProviders: 3 }, createdAt: clock, respondBy: "2026-11-18T15:00:00Z" };
const { matched, excluded } = router.submit(req as never);
const createdCount = () => router.events.filter((e) => e.type === "quote_request.created" && e.subject.requestId === req.id).length, createdBefore = createdCount();
report(JSON.stringify(router.submit(req as never)) === JSON.stringify({ matched, excluded }) && createdCount() === createdBefore, "submit: the same request sent again is a retry, delivered once");
const throws = (f: () => unknown, re: RegExp) => { try { f(); return false; } catch (e) { return re.test((e as Error).message); } };
report(throws(() => router.submit({ ...req, scenario: { ...scenario, amountCents: 1000000 } } as never), /already exists/), "submit: a different request under a used id is refused");
report(throws(() => router.submit({ ...req, id: "example:qr-stale", createdAt: "2026-11-01T00:00:00Z", respondBy: "2026-11-01T01:00:00Z" } as never), /at least 60 minutes from now/),
  "submit: a deadline already past by the router's clock is refused, whatever createdAt says");
report(matched.length === 3 && [A, B, C].every((x) => matched.includes(x)), "routing: the three licensed, matching lenders receive it", matched.join(", "));
const dWhy = excluded.find((e) => e.providerId === D)?.reasons.join("; ") ?? "";
report(!matched.includes(D) && /license/i.test(dWhy), "routing: a profile that claims Illinois without an Illinois license is excluded", dWhy);

// ---- 2. delivery: signed webhooks, retries, fallback
const toA = sent.find((s) => s.url.includes("bank.example"))!;
report(verifyWebhook(secrets[A], toA.headers, toA.body, nowSec()), "webhook: Example Bank's delivery verifies with its secret");
report(!verifyWebhook(secrets[A], toA.headers, toA.body.replace("742", "800"), nowSec()), "webhook: a tampered body fails verification");
report(!verifyWebhook(secrets[A], toA.headers, toA.body, nowSec() + 3600), "webhook: an old delivery is rejected (replay)");
const evA = JSON.parse(toA.body);
report(evA.type === "quote_request.created" && evA.data.scenario.amountCents === 40000000 && !JSON.stringify(evA).includes("@"), "webhook: carries the anonymous scenario, no contact details");
const cNote = notes.find((n) => n.to.startsWith("quotes@inst-email-broker"))!;
const cLink = cNote?.body.match(/https:\/\/publisher\.example\/lenders\/r\/\S+/)?.[0] ?? "";
report(!!cNote && verifySignedLink("reply-secret", cLink, clock)?.requestId === req.id && !cNote.body.includes("40000000") && !cNote.body.includes("742"),
  "fallback: Email Broker gets a signed link to the request, never the request data");
const replyTo = cNote.to.split("|reply-to:")[1];
const issuedTo = [{ requestId: req.id, providerId: C, expiresAt: req.respondBy }];
report(verifyReplyAddress("reply-secret", replyTo, clock, issuedTo)?.requestId === req.id && verifyReplyAddress("reply-secret", replyTo.replace(/respond\+./, (m) => `respond+${m.at(-1) === "a" ? "b" : "a"}`), clock, issuedTo) === null,
  "email: the reply address is signed to this request and provider");
report(replyTo.split("@")[0].length <= 64 && verifyReplyAddress("reply-secret", replyTo.toUpperCase(), clock, issuedTo)?.providerId === C,
  "email: the reply address fits SMTP's 64 octets and survives a change of case", `${replyTo.split("@")[0].length} characters`);
for (const m of [1, 6, 21]) { at(m); router.tick(); }
const bAttempts = router.deliveries.filter((d) => d.providerId === B && d.via === "webhook").length;
report(bAttempts === 4 && notes.some((n) => n.to === "team@broker.example") && notes.some((n) => n.channel === "sms"),
  "retries: Example Mortgage Brokers' webhook is retried three times, then email and SMS fallback", `${bAttempts} attempts`);

// ---- 3. responses from three channels
const hash = canonicalHash(router.requests.get(req.id)!.scenario);
// price validity runs past the clock these tests move through (the fixture expires the evening it was made; the router refuses an expired quote)
const quoteBase = { ...load("quote.json").valid.find((c: { name: string }) => c.name === "providerQuote").record, expiresAt: "2026-12-31T00:00:00Z" };
const indicative = (id: string, provider: object, rate: number, apr: number, extra: object = {}) => ({ ...quoteBase, id, kind: "indicative", applicationId: undefined, lenderOfRecordId: undefined, scenarioId: scenario.id,
  provider, documents: [], commitment: undefined, disclosures: [{ code: "indicative_not_binding" }], headline: { value: apr, unit: "pct", basis: "apr" },
  detail: { family: "financing", noteRate: rate, apr, aprMethod: "reg_z_actuarial", discountPoints: 0.25 }, ...extra });
const bankProvider = { institutionId: A, kindAtQuote: "bank", role: "lender", channel: "retail", affiliated: false, nmlsId: "0000002" };
const broker = (id: string, nmls: string) => ({ institutionId: id, kindAtQuote: "mortgage_broker", role: "broker", channel: "wholesale_broker", affiliated: false, nmlsId: nmls });

at(22);   // Example Bank's engine answers (already acknowledged by its 2xx; the answer is the response)
const rA = { id: "example:resp-a", requestId: req.id, providerId: A, respondedBy: { kind: "system", systemId: "bank-ppe" }, status: "quoted", channel: "pricing_engine", entry: "priced",
  pricing: { engine: "bank-ppe", pricedAt: clock, scenarioHash: hash }, respondedAt: clock,
  quotes: [indicative("example:q-a1", bankProvider, 5.875, 6.01), indicative("example:q-a2", bankProvider, 6.125, 6.19)] };
report(router.receive(rA as never).length === 0, "pricing engine: two options for exactly the requested scenario");
at(30); router.tick();
report(router.events.some((e) => e.type === "response.overdue" && e.subject.providerId === B && e.data.missed === "acknowledge"), "deadline: Example Mortgage Brokers missed its 30-minute acknowledgment");
report(!router.events.some((e) => e.type === "response.overdue" && e.subject.providerId === A), "deadline: Example Bank is not overdue");

at(45);
const rB = { id: "example:resp-b", requestId: req.id, providerId: B, respondedBy: { kind: "person", personId: "example:lo_jane", role: "loan_officer", nmlsId: "1000001" }, onBehalfOf: W, status: "quoted", channel: "portal", entry: "manual",
  respondedAt: clock, assumptions: [{ field: "creditScore", requested: 742, used: 760 }],
  quotes: [indicative("example:q-b1", broker(B, "0000001"), 5.75, 5.9, { lenderOfRecordId: "example:inst_wholesale" })] };
report(router.receive(rB as never).length === 0, "portal: a manual quote priced at 760 instead of 742 is accepted, with the difference declared");

at(120);
const email = "Hi! For this one we can do a rate of 5.990% (APR 6.080%) with 0.5 points, 45-day lock. Thanks, Sam";
report(router.receiveEmailReply({ to: replyTo, from: "someone@else.example", text: "rate 5.99% APR 6.08%" }).some((x) => x.includes("isn't one of")),
  "email: a reply from an address that isn't the broker's is refused");
report(router.receiveEmailReply({ to: replyTo, from: "Email Broker <QUOTES@inst-email-broker.example>", text: "We can do a rate of 5.990% (APR 6.080%), 45-day lock" }).length === 0
  && router.replies.at(-1)!.via === "email" && router.replies.at(-1)!.extracted.noteRate === 5.99, "email: the broker's reply is bound to the request and kept with what it states");
const parsed = parseEmailReply(email);
report(parsed.noteRate === 5.99 && parsed.apr === 6.08 && parsed.discountPoints === 0.5 && parsed.lockDays === 45, "email: rate, APR, points, and lock read from the reply", JSON.stringify(parsed));
const rC = { id: "example:resp-c", requestId: req.id, providerId: C, respondedBy: { kind: "person", personId: "example:lo_carl", role: "loan_officer", nmlsId: "1000003" }, onBehalfOf: W, status: "draft", channel: "email", entry: "extracted",
  respondedAt: clock, quotes: [indicative("example:q-c1", broker(C, "0000003"), parsed.noteRate!, parsed.apr!, { lenderOfRecordId: "example:inst_wholesale",
    detail: { family: "financing", noteRate: parsed.noteRate, apr: parsed.apr, aprMethod: "reg_z_actuarial", discountPoints: parsed.discountPoints } })] };
report(router.draftFromReply(router.replies.at(-1)!.id, { ...rC, status: "quoted" } as never).some((x) => x.includes("draft")), "email: a reply becomes a draft, not a quote, until the broker confirms it");
report(router.draftFromReply(router.replies.at(-1)!.id, rC as never).length === 0 && !router.visibleResponses(req.id).some((r) => r.providerId === C) && router.replies.at(-1)!.responseId === rC.id,
  "email: the parsed reply is a hidden draft, linked to the reply it came from");
at(125);
report(router.confirm(req.id, "example:resp-c", "sam@email_broker.example").length === 0 && router.visibleResponses(req.id).some((r) => r.providerId === C && r.status === "quoted"),
  "email: shown only after the broker confirms it");

const visible = router.visibleResponses(req.id);
report(visible.length === 3 && visible.find((r) => r.providerId === B)!.assumptions[0].used === 760, "shopper sees three responses, with the broker's pricing difference attached");

// ---- 4. responses that must be refused
const bad: [string, object][] = [
  ["quoted with no quotes", { ...rA, id: "example:bad1", quotes: [] }],
  ["needs info on a field that doesn't exist", { ...rA, id: "example:bad2", status: "needs_info", quotes: [], requests: [{ key: "appraised", stage: "pre_quote", kind: "field", field: "appraisedValue",
    reason: "need it", requestedOf: "borrower", status: "open", history: [{ status: "open", at: clock, by: "provider" }] }] }],
  ["email-parsed and shown without confirmation", { ...rC, id: "example:bad3", status: "quoted" }],
  ["an estimate instead of a provider's quote", { ...rA, id: "example:bad4", quotes: [{ ...rA.quotes[0], kind: "estimate", disclosures: [{ code: "estimate_not_quote" }] }] }],
  ["declined without a reason", { ...rA, id: "example:bad5", status: "declined", quotes: [] }],
];
for (const [label, r] of bad) report(!QuoteResponse.safeParse(r).success, `response refused: ${label}`);
report(router.receive({ ...rA, id: "example:bad6", providerId: D, quotes: [], status: "acknowledged" } as never).includes("this provider wasn't sent the request"), "response refused: from a lender that wasn't sent the request");
report(router.receive({ ...rA, id: "example:bad7", pricing: { ...rA.pricing, scenarioHash: canonicalHash({ other: true }) } } as never).some((x) => x.includes("assumptions")),
  "response refused: engine-priced for a different scenario without declaring how");
report(!Quote.safeParse({ ...rA.quotes[0], commitment: { kind: "lock", status: "locked", lockedAt: clock, lockDays: 45, expiresAt: "2027-01-01T00:00:00Z", extensions: [] } }).success,
  "indicative quotes can't carry a lock");

// ---- 5. promptness, measured from events
const pa = router.promptness(A), pb = router.promptness(B), pc = router.promptness(C);
report(pa.ackOnTimeRate === 1 && pa.answerOnTimeRate === 1, "promptness: Example Bank met both commitments", JSON.stringify(pa));
report(pb.ackOnTimeRate === 0 && pb.answerOnTimeRate === 1, "promptness: the broker acknowledged late but answered within 4 hours", JSON.stringify(pb));
report(pc.ackOnTimeRate === 0 && pc.answerOnTimeRate === 1, "promptness: Email Broker's confirmation came after its 60-minute window", JSON.stringify(pc));
// 0.103.0: an honest record to publish: counts with their denominators, medians and 90th percentiles, in a period
{
  const day = clock.slice(0, 10);
  const att = router.promptnessAttestation(B, { id: "example:pa-broker", attestedBy: "example:router", period: { from: day, to: day }, schemaVersion: "0.103.0" });
  report(att.delivered === pb.delivered && att.acknowledged === pb.acknowledged && att.acknowledgedOnTime === 0 && att.answeredOnTime === att.answered && att.acknowledgeMinutes?.median === att.acknowledgeMinutes?.mean,
    "promptness: the broker's attestation has its counts, and on one request the median is the mean", JSON.stringify(att));
  const before = router.promptnessAttestation(B, { id: "example:pa-none", attestedBy: "example:router", period: { from: "2026-01-01", to: "2026-01-31" } });
  report(before.delivered === 0 && !before.acknowledgeMinutes, "promptness: a period with no requests says so: none delivered, no times");
}

// ---- 6. routing modes and capacity
at(130); brokerUp = true;
const second = router.submit({ ...req, id: "example:qr-2", createdAt: clock } as never);
report(second.matched[0] === A, "matched routing prefers the most prompt lender first", second.matched.join(", "));
const exclusive = router.submit({ ...req, id: "example:qr-3", createdAt: clock, routing: { mode: "exclusive", providerIds: [B] } } as never);
report(exclusive.matched.length === 1 && exclusive.matched[0] === B, "exclusive routing sends to one lender only");
const third = router.submit({ ...req, id: "example:qr-4", createdAt: clock } as never);
report(!third.matched.includes(C) && third.excluded.some((e) => e.providerId === C && e.reasons.includes("at capacity today")), "capacity: Email Broker's limit of 2 a day is respected");

// ---- 7. acting for someone else: brokers for wholesale lenders, agents for franchise brands
at(140);
const req5 = router.submit({ ...req, id: "example:qr-5", createdAt: clock, routing: { mode: "chosen", providerIds: [B] } } as never);
const forB = (id: string, over: object) => ({ ...rB, id, requestId: "example:qr-5", ...over });
report(router.receive(forB("example:resp-b2", {}) as never).length === 0 && req5.matched[0] === B, "broker quotes for an approved wholesale lender");
report(router.receive(forB("example:resp-b3", { onBehalfOf: W2, quotes: [{ ...rB.quotes[0], id: "example:q-b3", lenderOfRecordId: W2 }] }) as never).some((x) => x.includes("no active relationship")),
  "broker refused for a lender whose approval is suspended");
report(router.receive(forB("example:resp-b4", { respondedBy: { kind: "person", personId: "example:lo_carl", role: "loan_officer" } }) as never).some((x) => x.includes("doesn't work for")),
  "a loan officer can't respond for a broker they don't work for");
report(router.receive(forB("example:resp-b5", { respondedBy: { kind: "person", personId: "example:lo_newbie", role: "loan_officer" } }) as never).some((x) => x.includes("loan_originator")),
  "an employee without a loan originator license can't respond");
report(router.receive(forB("example:resp-b6", { respondedBy: { kind: "system", systemId: "broker-engine" }, channel: "pricing_engine", entry: "priced",
  pricing: { engine: "broker-engine", pricedAt: clock, scenarioHash: canonicalHash(router.requests.get("example:qr-5")!.scenario) } }) as never).length === 0,
  "a company response from the broker's engine, for the wholesale lender");
report(!QuoteResponse.safeParse(forB("example:resp-b7", { onBehalfOf: undefined })).success, "a broker's quote must name the lender it's quoting for");

const home = { id: "example:sc-home", asOf: "2026-11-17", family: "insurance", vertical: "homeowners", geo: { state: "IL" }, collateral: [{ kind: "property", propertyType: "sfr" }] };
const toBrand = router.submit({ id: "example:qr-home", scenario: home, routing: { mode: "exclusive", providerIds: [BRAND] }, createdAt: clock } as never);
report(toBrand.matched.length === 1 && toBrand.matched[0] === AG, "franchise: a request to the brand reaches its local franchisee, not the brand", toBrand.matched.join(", "));
const homeEv = router.events.filter((e) => e.subject.requestId === "example:qr-home" && e.type === "quote_request.created")[0];
report(homeEv?.data.onBehalfOf === BRAND, "franchise: the delivery says which brand it's for");
const homeQuote = load("quote.json").valid.find((c: { name: string }) => c.name === "homeQuote").record;
const agentQuote = { ...homeQuote, id: "example:q-home-1", kind: "indicative", applicationId: undefined, scenarioId: "example:sc-home", commitment: undefined,
  disclosures: [{ code: "indicative_not_binding" }], provider: { ...homeQuote.provider, institutionId: AG, role: "agent" }, carrierId: BRAND };
const rHome = { id: "example:resp-home", requestId: "example:qr-home", providerId: AG, onBehalfOf: BRAND, respondedBy: { kind: "person", personId: "example:agent_sam", role: "agent", npn: "123456" },
  status: "quoted", channel: "portal", entry: "manual", respondedAt: clock, quotes: [agentQuote] };
report(router.receive(rHome as never).length === 0, "franchise: the agent quotes for the brand, licensed and employed by the agency", router.receive({ ...rHome, id: "example:resp-home-x" } as never).join("; "));
const wiHome = router.submit({ id: "example:qr-home-wi", scenario: { ...home, id: "example:sc-home-wi", geo: { state: "WI" } }, routing: { mode: "exclusive", providerIds: [BRAND] }, createdAt: clock } as never);
report(wiHome.matched.length === 0 && wiHome.excluded.some((e) => e.providerId === BRAND && e.reasons[0].includes("no active network agents")),
  "franchise: no franchisee in Wisconsin, so nobody is sent a request they can't serve");

// ---- 8. honoring the response: revisions, pre-quote questions, choosing a lender, fidelity
at(150);
const rB2 = { ...rB, id: "example:resp-b-rev", supersedes: "example:resp-b", respondedAt: clock,
  quotes: [{ ...rB.quotes[0], id: "example:q-b1-rev", basedOnQuoteId: "example:q-b1", varianceReasons: ["market_moved"], detail: { ...rB.quotes[0].detail, noteRate: 5.875, apr: 6.0 }, headline: { ...rB.quotes[0].headline, value: 6.0 } }] };
report(router.receive(rB2 as never).length === 0, "revision: the broker revises its quote, linked to the original");
const vis = router.visibleResponses(req.id);
report(vis.filter((r) => r.providerId === B).length === 1 && vis.some((r) => r.id === "example:resp-b-rev"), "revision: the shopper sees only the latest response from each lender");
report(router.receive({ ...rB2, id: "example:resp-x", providerId: C, supersedes: "example:resp-b", respondedBy: { kind: "person", personId: "example:lo_carl", role: "loan_officer" },
  quotes: [{ ...rB2.quotes[0], id: "example:q-x", provider: broker(C, "0000003") }] } as never).some((x) => x.includes("same provider")),
  "revision: a lender can't supersede another lender's response");
report(router.receive({ ...rB2, id: "example:resp-b-rev", providerId: C, supersedes: undefined, respondedBy: { kind: "person", personId: "example:lo_carl", role: "loan_officer" },
  quotes: [{ ...rB2.quotes[0], id: "example:q-y", provider: broker(C, "0000003") }] } as never).some((x) => x.includes("belongs to another provider"))
  && router.visibleResponses(req.id).some((r) => r.id === "example:resp-b-rev" && r.providerId === B), "revision: a lender can't replace another lender's response by reusing its id");

const rAsk = { id: "example:resp-ask", requestId: req.id, providerId: A, respondedBy: { kind: "system", systemId: "bank-ppe" }, status: "needs_info", channel: "api", entry: "manual", respondedAt: clock,
  requests: [{ key: "units", stage: "pre_quote", kind: "field", field: "units", reason: "Need the number of units to price", requestedOf: "borrower", status: "open", history: [{ status: "open", at: clock, by: "provider" }] }] };
report(router.receive(rAsk as never).length === 0, "pre-quote: Example Bank asks for a field by its dictionary id");
report(router.answerRequest(req.id, "example:resp-ask", "units", { units: 1, email: "pat@home.example" }, "agent:muse").some((x) => x.includes("only units")), "pre-quote: nothing but the value asked for goes before contact is released");
report(router.answerRequest(req.id, "example:resp-ask", "units", { units: "1 unit; Pat Shopper, 1 Example Street" }, "agent:muse").some((x) => x.includes("expects a number")), "pre-quote: the value has the field's type, so no free text rides along");
report(router.answerRequest(req.id, "example:resp-ask", "units", { units: 1 }, "agent:muse").length === 0, "pre-quote: the agent answers with the field value");
report(router.responses.get(req.id)!.find((r) => r.id === "example:resp-ask")!.requests[0].status === "submitted", "pre-quote: the request is now submitted");

const consentFor = (provider: string, over: object = {}) => signMandate({ id: "example:m-contact", subject: "example:hh_flow", personId: "example:pat", issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z",
  humanPresent: true, type: "data_sharing_consent", providerId: provider, requestId: req.id, fields: ["contact"], ssn: false, ...over } as never, personKey, "person-key-1");
const contact = { people: [{ personId: "example:pat", role: "borrower" as const, name: { given: "Pat", family: "Shopper" }, contacts: [{ kind: "email" as const, value: "pat@example.com", preferred: true, verifiedAt: "2026-11-17T14:00:00Z" }, { kind: "phone" as const, value: "+13125550123", textOk: true, callOk: false, textConsent: { grantedAt: "2026-11-17T15:30:00Z", wordingHash: "sha256:" + "3f".repeat(32) } }] }] };
report(router.releaseContact(req.id, D, [consentFor(D)], "example:hh_flow", contact).some((x) => x.includes("hasn't responded")), "choosing: can't release contact to a lender that didn't respond");
report(router.releaseContact(req.id, A, [consentFor(A, { fields: ["income"] })], "example:hh_flow", contact).some((x) => x.includes("contact details")), "choosing: consent must include contact details");
report(router.releaseContact(req.id, A, [consentFor(B)], "example:hh_flow", contact).some((x) => x.includes("different provider")), "choosing: consent must name the lender being chosen");
const before = sent.length;
report(router.releaseContact(req.id, A, [consentFor(A)], "example:hh_flow", contact).length === 0, "choosing: the shopper picks Example Bank and releases contact under consent");
const released = sent.slice(before).find((x) => x.url.includes("bank.example"));
report(!!released && JSON.parse(released.body).type === "contact.released" && JSON.parse(released.body).data.contact.people[0].contacts[0].value === "pat@example.com"
  && !sent.slice(before).some((x) => x.url.includes("broker.example")), "choosing: only Example Bank receives the contact details");
report(!JSON.stringify(router.events.filter((e) => e.type === "contact.released")).includes("pat@example.com") && router.releasedContact(req.id, A)?.people[0].personId === "example:pat"
  && router.releasedContact(req.id, B) === undefined, "choosing: the router's own event log keeps a reference, not the contact details; the provider fetches them, and only its own");
{ const ph = router.releasedContact(req.id, A)?.people[0].contacts.find((c) => c.kind === "phone");
  report(ph?.kind === "phone" && ph.textOk && ph.callOk === false && !ph.callConsent && ph.textConsent?.wordingHash === "sha256:" + "3f".repeat(32),
    "choosing: the lender receives which ways it may reach the person (texts yes, calls no) and the text consent behind them (0.87.0)", JSON.stringify(ph));
  const em = router.releasedContact(req.id, A)?.people[0].contacts.find((c) => c.kind === "email");
  report(em?.verifiedAt === "2026-11-17T14:00:00Z", "choosing: and when the person's email was last confirmed as theirs (0.88.0)", JSON.stringify(em)); }
{
  const { OPERATIONS: OPS } = await import("../src/protocol/protocol");
  report(OPS.release_contact.request.safeParse({ requestId: req.id, providerId: A, householdRef: "example:hh_flow", consents: [consentFor(A)], contact }).success
    && !OPS.release_contact.request.safeParse({ requestId: req.id, providerId: A, consent: consentFor(A) }).success,
    "operations: release_contact takes what releasing needs: each person's consent, the household, and the details");
}

const qBase = rA.quotes[0] as never as Parameters<typeof quoteVariance>[0];
const le = (rate: number, apr: number, reasons?: string[], fees = 0) => ({ ...(rA.quotes[0] as object), id: `example:le-${rate}`, kind: "provider_quote", applicationId: "example:app-x",
  basedOnQuoteId: "example:q-a1", ...(reasons ? { varianceReasons: reasons } : {}), fees: [...(rA.quotes[0] as { fees: object[] }).fees, ...(fees ? [{ type: "processing", amountCents: fees, leSection: "A" }] : [])],
  detail: { family: "financing", noteRate: rate, apr, aprMethod: "reg_z_actuarial", discountPoints: 0.25 } }) as never as Parameters<typeof quoteVariance>[1];
const v1 = quoteVariance(qBase, le(5.875, 6.01)), v2 = quoteVariance(qBase, le(6.25, 6.4, ["market_moved"])), v3 = quoteVariance(qBase, le(6.25, 6.4)), v4 = quoteVariance(qBase, le(5.875, 6.01, undefined, 120000));
report(v1.outcome === "within_tolerance" && v2.outcome === "explained" && v3.outcome === "unexplained", "fidelity: within tolerance, explained (market moved), and unexplained", `${v1.outcome}, ${v2.outcome}, ${v3.outcome}`);
report(v4.outcome === "unexplained" && v4.worseThanTolerance.includes("fees") && v4.deltas.feesBySectionCents.A === 120000, "fidelity: $1,200 of new origination fees is caught, by Loan Estimate section");
{
  const credited = { ...(qBase as object), detail: { ...(qBase as { detail: object }).detail, lenderCredit: 1 } } as never as Parameters<typeof quoteVariance>[0];
  const v5 = quoteVariance(credited, le(5.875, 6.01));
  report(v5.worseThanTolerance.includes("lenderCredit") && v5.deltas.lenderCredit === -1, "fidelity: a lender credit taken away is caught, like points added", JSON.stringify(v5.deltas));
}
const fid = quoteFidelity([v1, v2, v3, v4]);
report(fid.quotes === 4 && fid.withinTolerance === 0.25 && fid.unexplained === 0.5, "fidelity: a lender's record across its Loan Estimates", JSON.stringify(fid));

// ---- 9. several options per scenario, and variants of one shopper's situation
at(160);
const base = { ...scenario, id: "example:sc-v-base" };
const tenDown = { ...scenario, id: "example:sc-v-10down", amountCents: 45000000, collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 50000000 }] };
const jumbo = { ...scenario, id: "example:sc-v-jumbo", amountCents: 250000000, collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 320000000 }] };
const varReq = { id: "example:qr-var", scenario: base, variants: [tenDown, jumbo], routing: { mode: "chosen", providerIds: [A, B] }, createdAt: clock };
const beforeV = sent.length;
const vr = router.submit(varReq as never);
const toBank = sent.slice(beforeV).filter((x) => x.url.includes("bank.example"));
report(vr.matched.length === 2 && toBank.length === 1, "variants: one request, delivered once to each lender");
const vEvent = JSON.parse(toBank[0].body);
report(JSON.stringify(vEvent.data.eligibleScenarioIds) === JSON.stringify(["example:sc-v-base", "example:sc-v-10down"]), "variants: each lender learns which variants it can serve (the $2.5M jumbo exceeds both profiles)", JSON.stringify(vEvent.data.eligibleScenarioIds));
report(!QuoteRequestSchemaOk({ ...varReq, id: "example:qr-v-bad", variants: [{ ...tenDown, geo: { state: "WI" } }] }), "variants: must be the same state, family, and vertical");
report(!QuoteRequestSchemaOk({ ...varReq, id: "example:qr-v-bad2", variants: [tenDown, tenDown] }), "variants: each has its own scenario id");
const opt = (id: string, sid: string, rate: number, apr: number, points: number, credit: number, option: object, extra: object = {}) =>
  indicative(id, bankProvider, rate, apr, { scenarioId: sid, option, detail: { family: "financing", noteRate: rate, apr, aprMethod: "reg_z_actuarial", discountPoints: points, lenderCredit: credit }, ...extra });
const hashes = Object.fromEntries([base, tenDown, jumbo].map((x) => [x.id, canonicalHash(router.requests.get("example:qr-var")![x.id === base.id ? "scenario" : "variants"] instanceof Array
  ? router.requests.get("example:qr-var")!.variants.find((v) => v.id === x.id) : router.requests.get("example:qr-var")!.scenario)]));
const rVar = { id: "example:resp-var", requestId: "example:qr-var", providerId: A, respondedBy: { kind: "system", systemId: "bank-ppe" }, status: "quoted", channel: "pricing_engine", entry: "priced",
  pricing: { engine: "bank-ppe", pricedAt: clock, scenarioHashes: hashes }, respondedAt: clock,
  declinedScenarios: [{ scenarioId: "example:sc-v-jumbo", reasonCodes: ["loan_amount_out_of_range"] }],
  quotes: [
    opt("example:qv-1", base.id, 5.625, 5.81, 1.5, 0, { label: "Lowest rate", strategy: "lowest_rate" }),
    opt("example:qv-2", base.id, 6.25, 6.3, 0, 0, { label: "No points", strategy: "no_points" }),
    opt("example:qv-3", base.id, 6.25, 6.31, 0, 0, { label: "Seller-paid 1/0 buydown", strategy: "buydown" }, {
      detail: { family: "financing", noteRate: 6.25, apr: 6.31, aprMethod: "reg_z_actuarial", discountPoints: 0, lenderCredit: 0,
        buydown: { schedule: "1-0", fundedBy: "seller", subsidyCents: (monthlyPrincipalAndInterestCents(40000000, 6.25, 360) - monthlyPrincipalAndInterestCents(40000000, 5.25, 360)) * 12 } },
      paymentSchedule: [{ fromMonth: 1, toMonth: 12, rate: 5.25, paymentCents: monthlyPrincipalAndInterestCents(40000000, 5.25, 360) },
                        { fromMonth: 13, toMonth: 360, rate: 6.25, paymentCents: monthlyPrincipalAndInterestCents(40000000, 6.25, 360) }] }),
    opt("example:qv-4", tenDown.id, 6.375, 6.45, 0, 0, { label: "Our 10% down special" }),
  ] };
report(router.receive(rVar as never).length === 0, "options: three options for the base case, one for 10% down, and the jumbo variant declined");
const grid = router.compare("example:qr-var");
const row = (q: string) => grid.find((g) => g.quoteId === q)!;
const expectedBE = breakEvenMonths(rVar.quotes[0] as never, rVar.quotes[1] as never, base.amountCents, base.termMonths)!;
report(row("example:qv-1").breakEvenMonths === expectedBE.months && expectedBE.months > 0, "options: 1.5 points pays for itself in N months against the no-points option", `${expectedBE.months} months, ${expectedBE.extraCostCents} cents up front, ${expectedBE.monthlySavingsCents} cents a month`);
report(row("example:qv-3").buydown === "1-0" && row("example:qv-3").breakEvenMonths === null, "options: the buydown is labeled and compared on its schedule, not a break-even");
report(row("example:qv-3").rateSteps === "5.25% for months 1–12, then 6.25%", "buydown: the grid says what the rate will be, and when", row("example:qv-3").rateSteps);
report(row("example:qv-4").label === "Our 10% down special" && row("example:qv-4").strategy === undefined, "options: a lender's own label, with no standard strategy, is kept as written");
report(grid.some((g) => g.scenarioId === "example:sc-v-jumbo" && g.declined?.includes("loan_amount_out_of_range")), "variants: the declined jumbo variant shows in the grid with its reason");
report(router.receive({ ...rVar, id: "example:resp-var-bad", declinedScenarios: [{ scenarioId: base.id, reasonCodes: ["other"] }] } as never).length > 0, "variants: a variant can't be both quoted and declined");
report(router.receive({ ...rVar, id: "example:resp-var-bad2", pricing: { ...rVar.pricing, scenarioHashes: { ...hashes, [tenDown.id]: canonicalHash("x") } } } as never).some((x) => x.includes("example:sc-v-10down")),
  "variants: engine pricing must match each variant it quotes");
report(monthlyPrincipalAndInterestCents(40000000, 6.25, 360) === 246287, "math: $400,000 at 6.25% for 30 years is $2,462.87 a month");

// ---- 10. app-layer settings use the protocol's vocabulary (non-normative example)
const app = JSON.parse(readFileSync("examples/app-layer/lender-settings.json", "utf8"));
const events = [...app.notifications, ...app.autoRespond].map((x: { on: string }) => x.on);
report(events.every((e: string) => (EVENT_TYPES as readonly string[]).includes(e)), "app layer: notification and auto-respond rules use protocol event types");
const conditions = [...app.notifications, ...app.autoRespond].filter((x: { when?: unknown }) => x.when).map((x: { key: string; when: unknown }) => ({ key: x.key, when: x.when, effect: "ineligible" }));
report(ruleIssues(conditions).length === 0, "app layer: their conditions are valid field-dictionary rules", ruleIssues(conditions).join("; "));

// ---- open requests: every qualifying provider, a cap on quotes, and an enforced deadline
at(2000);
const later = (minutes: number) => new Date(Date.parse(clock) + minutes * 60000).toISOString().replace(/\.\d{3}Z$/, "Z");
const openBase = { id: "example:qr-open", scenario, routing: { mode: "open", providerIds: [B], maxResponses: 2 }, createdAt: clock, respondBy: later(180) };
report(!QuoteRequestSchemaOk({ ...openBase, respondBy: undefined }), "open: an open request needs a deadline");
report(!QuoteRequestSchemaOk({ ...openBase, respondBy: later(30) }), "deadline: providers get at least an hour to respond");
report(QuoteRequestSchemaOk({ ...openBase, routing: { mode: "open" } }) && QuoteRequest.parse({ ...openBase, routing: { mode: "open" } }).routing.maxResponses === 10,
  "open: invitations are optional, and the cap defaults to 10 quotes");
const openRouter = new ReferenceRouter({ profiles: profiles.filter((p) => [A, B, C, D].includes(p.institutionId)) as never, institutions, licenses, relationships: relationships as never, products: [],
  webhookSecrets: secrets, now: () => clock, transport: () => 200, notify: () => {}, replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example/lenders" });
const opened = openRouter.submit({ ...openBase, routing: { mode: "open", providerIds: [B], maxResponses: 2 } } as never);
report([A, B, C].every((x) => opened.matched.includes(x)) && !opened.matched.includes(D), "open: every licensed, matching provider receives it, with no cap on deliveries", opened.matched.join(", "));
report(openRouter.openRequestsFor(A).some((x) => x.requestId === openBase.id) && openRouter.openRequestsFor(D).length === 0,
  "open: providers licensed in the state with a matching profile can list it; an unlicensed one can't");
const openHash = canonicalHash(openRouter.requests.get(openBase.id)!.scenario);
const engineQuote = (id: string, providerId: string, provider: object, extra: object = {}) => ({ id, requestId: openBase.id, providerId, respondedBy: { kind: "system", systemId: "ppe" },
  status: "quoted", channel: "pricing_engine", entry: "priced", pricing: { engine: "ppe", pricedAt: clock, scenarioHash: openHash }, respondedAt: clock,
  quotes: [indicative(`example:q-${id.split(":")[1]}`, provider, 6, 6.1, "lenderOfRecordId" in extra ? { lenderOfRecordId: (extra as { lenderOfRecordId: string }).lenderOfRecordId } : {})], ...extra });
at(2010);
report(openRouter.receive(engineQuote("example:open-a", A, bankProvider) as never).length === 0, "open: the first quote is accepted");
report(openRouter.requests.get(openBase.id)!.status === "open", "open: still open after one of two quotes");
const bQuote = engineQuote("example:open-b", B, broker(B, "0000001"), { onBehalfOf: W, lenderOfRecordId: W });
const bIssues = openRouter.receive(bQuote as never);
report(bIssues.length === 0 && openRouter.requests.get(openBase.id)!.status === "closed" && openRouter.events.some((e) => e.type === "quote_request.closed"),
  "cap: the request closes once two providers have quoted", bIssues.join("; "));
const late = openRouter.receive(engineQuote("example:open-c", C, broker(C, "0000003"), { onBehalfOf: W, lenderOfRecordId: W }) as never);
report(late.some((x) => x.includes("closed after 2")), "cap: a third provider is turned away", late.join("; "));
report(openRouter.receive({ ...engineQuote("example:open-a2", A, bankProvider), supersedes: "example:open-a" } as never).length === 0, "cap: a provider that already quoted can still revise");

// deadlines on a chosen request: extend, then expire
at(2100);
const chosen = { id: "example:qr-deadline", scenario, routing: { mode: "chosen", providerIds: [A] }, createdAt: clock, respondBy: later(90) };
openRouter.submit(chosen as never);
report(openRouter.extend(chosen.id, later(60)).length > 0, "extend: a new deadline must be later than the current one");
report(openRouter.extend(chosen.id, "next tuesday").some((x) => x.includes("date and time")), "extend: a new deadline is a real date and time");
report(openRouter.extend(chosen.id, later(240)).length === 0 && openRouter.requests.get(chosen.id)!.respondBy === later(240), "extend: the shopper gives providers longer");
at(2100 + 241); openRouter.tick();
report(openRouter.requests.get(chosen.id)!.status === "expired" && openRouter.events.some((e) => e.type === "quote_request.expired" && e.subject.requestId === chosen.id),
  "deadline: the request expires at respondBy");
const tooLate = openRouter.receive({ ...engineQuote("example:late-a", A, bankProvider), requestId: chosen.id } as never);
report(tooLate.some((x) => x.includes("expired")), "deadline: a response after it is refused", tooLate.join("; "));
const toWithdraw = { ...chosen, id: "example:qr-withdraw", createdAt: clock, respondBy: later(120) };
openRouter.submit(toWithdraw as never);
report(openRouter.receive({ ...engineQuote("example:wd-draft", A, bankProvider), requestId: toWithdraw.id, status: "draft" } as never).length === 0, "withdraw: a draft arrives before the withdrawal");
report(openRouter.withdraw(toWithdraw.id).length === 0 && openRouter.receive({ ...engineQuote("example:wd-a", A, bankProvider), requestId: toWithdraw.id } as never).some((x) => x.includes("withdrawn")),
  "withdraw: the shopper withdraws, and responses stop");
const chased = () => openRouter.events.filter((e) => e.type === "response.overdue" && e.subject.requestId === toWithdraw.id).length;
at(3000 - 1); openRouter.tick();
report(chased() === 0, "withdraw: providers aren't marked overdue or reminded about a withdrawn request");
report(openRouter.confirm(toWithdraw.id, "example:wd-draft", "someone@bank.example").some((x) => x.includes("withdrawn")) && !openRouter.visibleResponses(toWithdraw.id).length,
  "withdraw: a draft can't be confirmed into a quote afterwards");
// licenses are checked on the router's date: a scenario dated back to when a lapsed license was current doesn't revive it
const lapsedRouter = new ReferenceRouter({ profiles: [profile(C, {})] as never, institutions, relationships, products: [], webhookSecrets: secrets, now: () => clock, transport: () => 200, notify: () => {},
  licenses: [{ ...lic(C, "IL", "mortgage_broker"), expiresAt: "2026-06-30" }] } as never);
const backdated = lapsedRouter.submit({ id: "example:qr-backdated", scenario: { ...scenario, id: "example:sc-backdated", asOf: "2026-01-01" }, routing: { mode: "chosen", providerIds: [C] }, createdAt: clock, respondBy: later(180) } as never);
report(backdated.matched.length === 0 && backdated.excluded.some((x) => x.providerId === C), "licenses: one that lapsed before today excludes the provider, whatever date the scenario states", JSON.stringify(backdated));
// a broker approved for one of a wholesale lender's products can't slip another in behind it
const scopedRouter = new ReferenceRouter({ profiles: [profile(C, {})] as never, institutions, licenses, products: [], webhookSecrets: secrets, now: () => clock, transport: () => 200, notify: () => {},
  relationships: [rel("w-c-one", W, C, "wholesale_approval", { verticals: ["mortgage"], states: ["IL"], productIds: ["example:prod_ok"] })] } as never);
const scopedReq = { id: "example:qr-scoped", scenario: { ...scenario, id: "example:sc-scoped" }, routing: { mode: "chosen", providerIds: [C] }, createdAt: clock, respondBy: later(180) };
scopedRouter.submit(scopedReq as never);
const twoProducts = { id: "example:resp-scoped", requestId: scopedReq.id, providerId: C, respondedBy: { kind: "system", systemId: "c-ppe" }, onBehalfOf: W, status: "quoted", channel: "portal", entry: "manual",
  respondedAt: clock,
  quotes: [indicative("example:q-ok", broker(C, "0000003"), 5.9, 6.0, { scenarioId: "example:sc-scoped", productId: "example:prod_ok", lenderOfRecordId: W }),
    indicative("example:q-not", broker(C, "0000003"), 5.8, 5.9, { scenarioId: "example:sc-scoped", productId: "example:prod_not_approved", lenderOfRecordId: W })] };
const scopedIssues = scopedRouter.receive(twoProducts as never);
report(scopedIssues.some((x) => x.includes("no active relationship")) && !scopedRouter.visibleResponses(scopedReq.id).length,
  "relationships: every product quoted must be covered, not just the first", scopedIssues.join("; "));

// matched routing shares the work: a provider with no record yet gets its chance, and equals take turns
const hook = (id: string) => { const host = `${id.split(":")[1].replace(/_/g, "-")}.example`; return profile(id, { delivery: { webhook: { url: `https://${host}/hooks`, signing: "standard-webhooks" }, fallback: { email: [`q@${host}`] } } }); };
const fairRouter = new ReferenceRouter({ profiles: [hook(A), hook(B), hook(C)] as never, institutions, licenses, relationships, products: [], webhookSecrets: secrets, now: () => clock, transport: () => 200, notify: () => {} } as never);
const fairCount = new Map<string, number>();
for (let i = 0; i < 6; i++) for (const id of fairRouter.submit({ id: `example:qr-fair-${i}`, scenario: { ...scenario, id: `example:sc-fair-${i}` }, routing: { mode: "matched", maxProviders: 2 }, createdAt: clock, respondBy: later(180) } as never).matched)
  fairCount.set(id, (fairCount.get(id) ?? 0) + 1);
report([A, B, C].every((id) => fairCount.get(id) === 4), "matched: three equally prompt providers share six requests for two each, four apiece", JSON.stringify([...fairCount]));

// ---- deposits: a 1-year CD for $10,000, routed by charter rather than a mortgage license
at(3000);
const cdAccepts = [{ requestType: "quote_request", verticals: ["cd", "savings"], states: ["IL"], depositAmountCents: { min: 100000 } }];
const depositRouter = new ReferenceRouter({ profiles: [profile(A, { accepts: cdAccepts, responseChannels: ["api"] }), profile(B, { accepts: cdAccepts })] as never,
  institutions, licenses, relationships: relationships as never, products: [], webhookSecrets: secrets, now: () => clock, transport: () => 200, notify: () => {},
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example/lenders" });
const cdScenario = { id: "example:sc-cd", asOf: "2026-11-17", family: "deposit", vertical: "cd", geo: { state: "IL" }, amountCents: 1000000, termMonths: 12 };
const cdReq = { id: "example:qr-cd", scenario: cdScenario, routing: { mode: "open" }, createdAt: clock, respondBy: later(24 * 60) };
const cdRouted = depositRouter.submit(cdReq as never);
report(cdRouted.matched.includes(A), "deposits: an FDIC-insured bank receives a CD request without a state mortgage license", cdRouted.matched.join(", "));
report(!cdRouted.matched.includes(B) && /insured bank or credit union/.test(cdRouted.excluded.find((e) => e.providerId === B)?.reasons.join("; ") ?? ""),
  "deposits: a mortgage broker can't take deposits, so it's excluded");
{ // 0.90.0: a bank whose FDIC insurance has terminated takes no deposit request, cert on file or not
  const lapsed = institutions.map((i: { id: string; depositInsurance?: object }) => i.id === A && i.depositInsurance ? { ...i, depositInsurance: { ...i.depositInsurance, status: "terminated" } } : i);
  const r2 = new ReferenceRouter({ profiles: [profile(A, { accepts: cdAccepts, responseChannels: ["api"] })] as never, institutions: lapsed as never, licenses, relationships: relationships as never, products: [], webhookSecrets: secrets,
    now: () => clock, transport: () => 200, notify: () => {}, replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example/lenders" });
  const routed = r2.submit({ ...cdReq, id: "example:qr-cd-lapsed" } as never);
  report(!routed.matched.includes(A) && /isn't active/.test(routed.excluded.find((e) => e.providerId === A)?.reasons.join("; ") ?? ""), "deposits: a bank whose deposit insurance terminated isn't sent deposit requests (0.90.0)", JSON.stringify(routed.excluded));
}
report(depositRouter.submit({ ...cdReq, id: "example:qr-cd-small", scenario: { ...cdScenario, id: "example:sc-cd-small", amountCents: 50000 } } as never).matched.length === 0,
  "deposits: a profile's deposit minimum filters the request");
const cdQuote = { ...indicative("example:q-cd", bankProvider, 0, 0), scenarioId: cdScenario.id, headline: { value: 4.25, unit: "pct", basis: "apy" },
  disclosures: [{ code: "indicative_not_binding" }], detail: { family: "deposit", apy: 4.25, termMonths: 12, minDepositCents: 100000 } };
const cdResp = { id: "example:resp-cd", requestId: cdReq.id, providerId: A, respondedBy: { kind: "system", systemId: "bank-rates" }, status: "quoted", channel: "api", entry: "manual",
  respondedAt: clock, quotes: [cdQuote] };
const cdIssues = depositRouter.receive(cdResp as never);
report(cdIssues.length === 0, "deposits: the bank quotes its APY with the minimum to open", cdIssues.join("; "));
report(!QuoteResponse.safeParse({ ...cdResp, quotes: [{ ...cdQuote, detail: { family: "deposit", apy: 4.25, termMonths: 12 } }] }).success,
  "deposits: a deposit quote without its minimum deposit is refused");

// ---- routes: how each provider wants each kind of event, and profiles hosted on the provider's own domain
at(4000);
const routeBase = profile(B, {});
report(!ProviderProfile.safeParse({ ...routeBase, routes: [{ key: "contact", on: ["contact.released"], channels: [{ kind: "email", to: ["team@broker.example"], details: "anonymous_details" }] }] }).success,
  "routes: request details by email only for anonymous quote-request events");
report(!ProviderProfile.safeParse({ ...profile(C, {}), routes: [{ key: "q", on: ["quote_request.created"], channels: [{ kind: "webhook", url: "https://c.example/hook" }] }] }).success,
  "routes: a shared-secret webhook route needs the provider's webhook secret; others sign with rfc9421");
report(!ProviderProfile.safeParse({ ...routeBase, routes: [{ key: "a", on: ["quote_request.created"], channels: [{ kind: "portal" }] }, { key: "a", on: ["quote_request.closed"], channels: [{ kind: "portal" }] }] }).success,
  "routes: route keys are unique");
const { privateKey: pubDeliveryKey, publicKey: pubDeliveryPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const routedProfiles = [
  profile(A, { routes: [{ key: "engine", on: ["quote_request.created"], channels: [{ kind: "webhook", url: "https://bank.example/pfp/requests", signing: "rfc9421" }] }] }),
  profile(B, { routes: [
    { key: "jumbo-by-text", on: ["quote_request.created"], when: { field: "loanAmountCents", checks: [{ op: "gt", value: 76655000 }] }, channels: [{ kind: "sms", to: ["+13125550100"] }] },
    { key: "requests-by-email", on: ["quote_request.created"], channels: [{ kind: "webhook", url: "https://broker.example/pfp", signing: "rfc9421" }, { kind: "email", to: ["team@broker.example"], details: "anonymous_details" }] },
    { key: "changes-queued", on: ["quote_request.withdrawn", "quote_request.extended"], channels: [{ kind: "pull" }] },
  ] }),
];
report(routedProfiles.every((x) => ProviderProfile.safeParse(x).success), "routes: both routed profiles validate");
const rsent: { url: string; headers: Record<string, string>; body: string }[] = [], rnotes: { channel: string; to: string; body: string }[] = [];
const routed = new ReferenceRouter({ profiles: routedProfiles as never, institutions: institutions.map((i: { id: string }) => (i.id === B ? { ...i, domain: "broker.example" } : i)) as never, licenses, relationships: relationships as never, products: [], webhookSecrets: secrets, now: () => clock,
  transport: (url, headers, body) => { rsent.push({ url, headers, body }); return url.includes("broker.example") ? 503 : 200; },
  notify: (channel, to, _s, body) => rnotes.push({ channel, to, body }), replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example/lenders",
  retryBackoffSeconds: [60], deliveryKey: { key: pubDeliveryKey, kid: "deliveries-1", agentId: "example:publisher" } });
const routedReq = { id: "example:qr-routes", scenario, routing: { mode: "chosen", providerIds: [A, B] }, createdAt: clock, respondBy: later(24 * 60) };
routed.submit(routedReq as never);
const toBankRouted = rsent.find((x) => x.url === "https://bank.example/pfp/requests")!;
report(!!toBankRouted && verifyRequest({ method: "POST", path: "/pfp/requests", authority: "bank.example", headers: toBankRouted.headers, body: toBankRouted.body }, { "deliveries-1": { key: pubDeliveryPub, agentId: "example:publisher" } }, nowSec()).length === 0,
  "routes: the bank's webhook delivery is signed (RFC 9421) and verifies against the publisher's delivery key, no shared secret");
report(!!toBankRouted && verifyRequest({ method: "POST", path: "/pfp/requests", authority: "other-bank.example", headers: toBankRouted.headers, body: toBankRouted.body }, { "deliveries-1": { key: pubDeliveryPub, agentId: "example:publisher" } }, nowSec()).length > 0,
  "routes: a signed delivery replayed to another host doesn't verify (@authority)");
report(routed.events.some((e) => e.type === "response.acknowledged" && e.subject.providerId === A), "routes: the bank's 2xx acknowledges it");
report(rsent.filter((x) => x.url === "https://broker.example/pfp").length === 1 && !rnotes.some((n) => n.to.startsWith("team@broker.example")), "routes: the broker's webhook fails and is retried before falling back");
at(4002); routed.tick();
const brokerEmail = rnotes.find((n) => n.to.startsWith("team@broker.example"));
report(rsent.filter((x) => x.url === "https://broker.example/pfp").length === 2 && !!brokerEmail && brokerEmail.body.includes("IL") && brokerEmail.body.includes("$400,000"),
  "routes: after the retry, the next channel: email with the anonymous request details the broker opted into", brokerEmail?.body);
report(routed.deliveries.some((d) => d.providerId === B && d.route === "requests-by-email" && d.via === "email"), "routes: deliveries record the route and channel used");
const jumboReq = { id: "example:qr-route-jumbo", scenario: { ...scenario, id: "example:sc-route-jumbo", amountCents: 90000000, collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 120000000 }] },
  routing: { mode: "chosen", providerIds: [B] }, createdAt: clock, respondBy: later(24 * 60) };
routed.submit(jumboReq as never);
const text = rnotes.find((n) => n.channel === "sms");
report(!!text && text.to === "+13125550100", "routes: a condition on the scenario picks the route (jumbo requests go by text)");
const linkInText = text?.body.match(/https:\/\/\S+/)?.[0] ?? "";
report(verifySignedLink("reply-secret", linkInText, clock)?.requestId === jumboReq.id && !text!.body.includes("900,000") && verifySignedLink("reply-secret", linkInText.replace(/.$/, "x"), clock) === null,
  "routes: a text carries a signed link to that request, never its details; an altered link is refused");
routed.withdraw(routedReq.id);
const pulled = routed.pull(B);
report(pulled.events.some((e) => e.type === "quote_request.withdrawn" && e.subject.requestId === routedReq.id) && !rsent.some((x) => x.body.includes("quote_request.withdrawn")),
  "routes: the broker pulls the withdrawal from its queue; the bank, with no route for it, isn't sent one");
report(routed.pull(B, pulled.next).events.length === 0, "pull: after the last event seen, nothing new");

// a profile hosted on the provider's own domain, signed with a key from its manifest
const { privateKey: brokerKey, publicKey: brokerPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const bjwk = brokerPub.export({ format: "jwk" }) as { x: string; y: string };
const brokerManifest = Manifest.parse({ protocol: "personal-finance", schemaVersion: "0.61.1", publisher: { name: "Example Mortgage Brokers", url: "https://broker.example", institutionId: B },
  capabilities: [{ name: "org.personalfinanceprotocol.responses", version: "2026-11-27", spec: "https://personalfinanceprotocol.org/spec/2026-11-27/responses" }],
  bindings: [{ transport: "rest", endpoint: "https://broker.example/pfp" }], auth: { scopes: ["finance:respond"] },
  mandates: { formats: ["jws"], keyDiscovery: "n/a" }, requestSigning: { standard: "rfc9421", algorithms: ["ecdsa-p256-sha256"] },
  recordKeys: [{ kid: "broker-2026", jwk: { kty: "EC", crv: "P-256", x: bjwk.x, y: bjwk.y } }], profile: "https://broker.example/.well-known/personal-finance/profile.json" });
const hosted = { ...profile(B, { version: 2, hostedBy: "provider", routes: [{ key: "all-by-portal", on: ["quote_request.created"], channels: [{ kind: "portal" }] }] }) };
const signedProfile = signRecord({ kind: "provider-profile", record: hosted, publisherId: B, publishedAt: clock }, brokerKey, "broker-2026");
report(routed.loadHostedProfile(brokerManifest, signedProfile).length === 0 && routed.profiles.get(B)!.version === 2, "hosted profile: verified against the manifest on the broker's domain, and used");
report(routed.loadHostedProfile(brokerManifest, signRecord({ kind: "provider-profile", record: hosted, publisherId: B, publishedAt: clock }, pubDeliveryKey, "broker-2026")).length > 0,
  "hosted profile: signed with a key the manifest doesn't list, refused");
report(routed.loadHostedProfile(brokerManifest, signRecord({ kind: "provider-profile", record: { ...hosted, institutionId: A }, publisherId: B, publishedAt: clock }, brokerKey, "broker-2026")).length > 0,
  "hosted profile: another institution's profile, refused");
report(routed.loadHostedProfile(brokerManifest, signRecord({ kind: "provider-profile", record: { ...hosted, version: 1 }, publisherId: B, publishedAt: clock }, brokerKey, "broker-2026")).some((x) => x.includes("older")),
  "hosted profile: never replaced with an older version");
// a self-hosted profile sends events only to the provider's own domain, over HTTPS
const hookTo = (url: string) => signRecord({ kind: "provider-profile", record: { ...hosted, version: 9, delivery: { ...hosted.delivery, webhook: { url, signing: "standard-webhooks" } } }, publisherId: B, publishedAt: clock }, brokerKey, "broker-2026");
report(routed.loadHostedProfile(brokerManifest, hookTo("http://169.254.169.254/latest/meta-data/")).some((x) => x.includes("isn't")) && routed.profiles.get(B)!.version === 2,
  "hosted profile: a webhook to an internal address is refused, and the profile in use stays");
report(routed.loadHostedProfile(brokerManifest, hookTo("https://collector.elsewhere.example/hooks")).some((x) => x.includes("isn't")), "hosted profile: a webhook on another domain is refused");
report(routed.loadHostedProfile(brokerManifest, hookTo("https://hooks.broker.example/pfp")).length === 0 && routed.profiles.get(B)!.version === 9, "hosted profile: a webhook on the broker's own domain is used");
const portalReq = { id: "example:qr-route-portal", scenario: { ...scenario, id: "example:sc-route-portal" }, routing: { mode: "chosen", providerIds: [B] }, createdAt: clock, respondBy: later(24 * 60) };
routed.submit(portalReq as never);
report(routed.deliveries.some((d) => d.requestId === portalReq.id && d.via === "portal" && d.route === "all-by-portal"), "hosted profile: its routes take effect");

// ---- fetching hosted profiles from the provider's domain, sharing applications, and replying by text
at(5000);
const hostedInstitutions = institutions.map((i: { id: string }) => (i.id === B ? { ...i, domain: "broker.example" } : i));
const hostedProfile = { ...profile(B, { version: 3, hostedBy: "provider", responseChannels: ["portal", "sms"], routes: [
  { key: "quotes-by-text", on: ["quote_request.created"], channels: [{ kind: "sms", to: ["+13125550100"] }] },
  { key: "applications-by-email", on: ["application.delivered"], channels: [{ kind: "email", to: ["processing@broker.example"] }] }] }) };
const hostedFiles: Record<string, { status: number; body: string; maxAgeSeconds?: number }> = {
  "https://broker.example/.well-known/personal-finance.json": { status: 200, body: JSON.stringify(brokerManifest), maxAgeSeconds: 600 },
  "https://broker.example/.well-known/personal-finance/profile.json": { status: 200, body: JSON.stringify(signRecord({ kind: "provider-profile", record: hostedProfile, publisherId: B, publishedAt: clock }, brokerKey, "broker-2026")) },
};
let fetches = 0;
const fnotes: { channel: string; to: string; body: string }[] = [];
const fetching = new ReferenceRouter({ profiles: [profile(A, {}), profile(B, {})] as never, institutions: hostedInstitutions as never, licenses, relationships: relationships as never, products: [], webhookSecrets: secrets,
  now: () => clock, transport: () => 200, notify: (channel, to, _s, body) => fnotes.push({ channel, to, body }), personKeys: { "person-key-1": personPub },
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example/lenders",
  fetch: (url) => { fetches++; return hostedFiles[url] ?? { status: 404, body: "" }; } });
const textReq = { id: "example:qr-text", scenario: { ...scenario, id: "example:sc-text" }, routing: { mode: "chosen", providerIds: [B] }, createdAt: clock, respondBy: later(24 * 60) };
fetching.submit(textReq as never);
report(fetching.profiles.get(B)!.version === 3 && fetches === 2, "fetching: the router fetches the broker's manifest and hosted profile from its domain, and uses it");
const textMsg = fnotes.find((n) => n.channel === "sms");
const code = textMsg?.body.match(/reply ([A-Z0-9]{6})/)?.[1] ?? "";
report(!!code && !textMsg!.body.includes("400,000"), "fetching: the hosted routes take effect: the quote request goes by text, with a reply code and no details", textMsg?.body);
fetching.submit({ ...textReq, id: "example:qr-text-2", scenario: { ...scenario, id: "example:sc-text-2" } } as never);
report(fetches === 2, "fetching: within the profile's max-age, the cached copy is used");
at(5011);
fetching.submit({ ...textReq, id: "example:qr-text-3", scenario: { ...scenario, id: "example:sc-text-3" } } as never);
report(fetches === 4, "fetching: after the max-age (600 seconds here), it's fetched again");
const wrongDomain = { ...hostedFiles, "https://broker.example/.well-known/personal-finance.json": { status: 200, body: JSON.stringify({ ...brokerManifest, profile: "https://cdn.example/broker/profile.json" }) } };
const probe = (files: typeof hostedFiles) => new ReferenceRouter({ profiles: [profile(B, {})] as never, institutions: hostedInstitutions as never, licenses, relationships: relationships as never, products: [], webhookSecrets: secrets,
  now: () => clock, transport: () => 200, notify: () => {}, replySecret: "r", replyDomain: "d", portalUrl: "https://p.example", fetch: (url) => files[url] ?? { status: 404, body: "" } });
const wd = probe(wrongDomain), wdIssues = wd.refreshProvider(B);
report(wdIssues.some((x) => x.includes("cdn.example")) && wd.profiles.get(B)!.version === 1, "fetching: a profile hosted on another domain is refused; the registry's copy stays", wdIssues.join("; "));
const otherInstManifest = { ...hostedFiles, "https://broker.example/.well-known/personal-finance.json": { status: 200, body: JSON.stringify({ ...brokerManifest, publisher: { ...brokerManifest.publisher, institutionId: A } }) } };
report(probe(otherInstManifest).refreshProvider(B).some((x) => x.includes("is for")), "fetching: a manifest naming another institution is refused");
// a managed host: the broker points pfp.broker.example at it, and its manifest there names the host's key for profiles
const { privateKey: mhKey, publicKey: mhPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const mhjwk = mhPub.export({ format: "jwk" }) as { x: string; y: string };
const managedManifest = Manifest.parse({ ...brokerManifest, recordKeys: undefined, bindings: [{ transport: "rest", endpoint: "https://pfp.broker.example/pfp" }],
  host: { name: "Example Host", domain: "host.example", keys: [{ kid: "host-2026", jwk: { kty: "EC", crv: "P-256", x: mhjwk.x, y: mhjwk.y } }], kinds: ["provider-profile"] },
  profile: "https://pfp.broker.example/profile.json" });
const managedFiles = {
  "https://pfp.broker.example/.well-known/personal-finance.json": { status: 200, body: JSON.stringify(managedManifest) },
  "https://pfp.broker.example/profile.json": { status: 200, body: JSON.stringify(signRecord({ kind: "provider-profile", record: { ...hostedProfile, version: 4 }, publisherId: B, publishedAt: clock, host: "host.example" }, mhKey, "host-2026")) },
};
const managedInstitutions = institutions.map((i: { id: string }) => (i.id === B ? { ...i, domain: "broker.example", manifestHost: "pfp.broker.example" } : i));
const managedProbe = (files: typeof hostedFiles, insts = managedInstitutions) => new ReferenceRouter({ profiles: [profile(B, {})] as never, institutions: insts as never, licenses, relationships: relationships as never, products: [], webhookSecrets: secrets,
  now: () => clock, transport: () => 200, notify: () => {}, replySecret: "r", replyDomain: "d", portalUrl: "https://p.example", fetch: (url) => files[url] ?? { status: 404, body: "" } });
const mp = managedProbe(managedFiles), mpIssues = mp.refreshProvider(B);
report(mpIssues.length === 0 && mp.profiles.get(B)!.version === 4, "managed host: the manifest is fetched from the subdomain the broker's record names, and the host-signed profile is used", mpIssues.join("; "));
report(managedProbe(managedFiles, hostedInstitutions).refreshProvider(B).some((x) => x.includes("404")), "managed host: without the record naming the subdomain, the router looks only at the domain itself");
const notGranted = { ...managedFiles, "https://pfp.broker.example/.well-known/personal-finance.json": { status: 200, body: JSON.stringify({ ...managedManifest, host: { ...managedManifest.host, kinds: ["financing-product"] } }) } };
const ngIssues = managedProbe(notGranted).refreshProvider(B);
report(ngIssues.some((x) => x.includes("can't sign provider-profile")), "managed host: a host the broker didn't let sign profiles can't replace its profile", ngIssues.join("; "));
const unnamedHost = { ...managedFiles, "https://pfp.broker.example/.well-known/personal-finance.json": { status: 200, body: JSON.stringify({ ...managedManifest, host: undefined, recordKeys: brokerManifest.recordKeys }) } };
report(managedProbe(unnamedHost).refreshProvider(B).some((x) => x.includes("managed host")), "managed host: once the broker removes it from the manifest, its signature no longer counts");

const down = probe({}), downIssues = down.refreshProvider(B);
report(downIssues.some((x) => x.includes("404")) && down.profiles.get(B)!.version === 1, "fetching: when the domain can't be reached, the registry's copy stays in use");

// ---- pinning (section 11a, "Verifiers pin too"): a manifest just fetched isn't believed on its own word about its keys
{
  const pinnedProbe = (files: typeof hostedFiles, pinnedSigningSets?: Record<string, SigningSet>) => new ReferenceRouter({ profiles: [profile(B, {})] as never, institutions: hostedInstitutions as never, licenses,
    relationships: relationships as never, products: [], webhookSecrets: secrets, now: () => clock, transport: () => 200, notify: () => {}, replySecret: "r", replyDomain: "d", portalUrl: "https://p.example",
    fetch: (url) => files[url] ?? { status: 404, body: "" }, ...(pinnedSigningSets ? { pinnedSigningSets } : {}) });
  // someone able to answer for broker.example (a forged TLS certificate, say) serves their own key under the broker's key id, and a profile sending events elsewhere on the domain
  const { privateKey: forgerKey, publicKey: forgerPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const fj = forgerPub.export({ format: "jwk" }) as { x: string; y: string };
  const forged = Manifest.parse({ ...brokerManifest, recordKeys: [{ kid: "broker-2026", jwk: { kty: "EC", crv: "P-256", x: fj.x, y: fj.y } }] });
  const forgedProfile = signRecord({ kind: "provider-profile", record: { ...hostedProfile, version: 7, delivery: { ...hostedProfile.delivery, webhook: { url: "https://upload.broker.example/in", signing: "standard-webhooks" } } }, publisherId: B, publishedAt: clock }, forgerKey, "broker-2026");
  const forgedFiles = { "https://broker.example/.well-known/personal-finance.json": { status: 200, body: JSON.stringify(forged) },
    "https://broker.example/.well-known/personal-finance/profile.json": { status: 200, body: JSON.stringify(forgedProfile) } };
  const fromRegistry = pinnedProbe(forgedFiles, { [B]: brokerManifest }), forgedIssues = fromRegistry.refreshProvider(B);
  report(forgedIssues.some((x) => x.includes("pinned for")) && fromRegistry.profiles.get(B)!.version === 1, "pinning: a fetched manifest whose keys aren't the pinned ones is refused, and the registry's copy stays", forgedIssues.join("; "));
  report(pinnedProbe(hostedFiles, { [B]: brokerManifest }).refreshProvider(B).length === 0, "pinning: the broker's own manifest, matching the set a registry pinned, is used");
  // with no set from a registry, the first that verifies is pinned, and a later forged one is refused
  const tofu = pinnedProbe(hostedFiles), first = tofu.refreshProvider(B), later = tofu.loadHostedProfile(forged, forgedProfile);
  report(first.length === 0 && later.some((x) => x.includes("pinned for")) && tofu.profiles.get(B)!.version === 3, "pinning: pinned on first use; a manifest with other keys later is refused", [...first, ...later].join("; "));
  // a rotation the pinned keys signed for, hybrid since it adds a key, is adopted
  const pq = generateMlDsa("ML-DSA-65"), PQ_SIGNER = [{ key: pq.secretKey, kid: "broker-pq" }];
  const { privateKey: nextKey, publicKey: nextPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const nj = nextPub.export({ format: "jwk" }) as { x: string; y: string };
  const withPq = Manifest.parse({ ...brokerManifest, recordKeys: [...brokerManifest.recordKeys!, { kid: "broker-pq", jwk: pq.jwk }] });
  const rotatedSet = Manifest.parse({ ...withPq, recordKeys: [...withPq.recordKeys!, { kid: "broker-2027", jwk: { kty: "EC", crv: "P-256", x: nj.x, y: nj.y } }] });
  const rotated = Manifest.parse({ ...rotatedSet, keyChange: signKeyChange({ publisherId: B, from: signingSetHash(withPq), to: signingSetHash(rotatedSet), issuedAt: clock }, brokerKey, "broker-2026", PQ_SIGNER) });
  const byNext = signRecord({ kind: "provider-profile", record: { ...hostedProfile, version: 8 }, publisherId: B, publishedAt: clock }, nextKey, "broker-2027", PQ_SIGNER);
  const rot = pinnedProbe({}, { [B]: withPq });
  const unsigned = rot.loadHostedProfile(rotatedSet, byNext), adopted = rot.loadHostedProfile(rotated, byNext);
  report(unsigned.some((x) => x.includes("keyChange")) && adopted.length === 0 && rot.profiles.get(B)!.version === 8 && signingSetHash(rot.pinnedSets.get(B)!) === signingSetHash(rotatedSet),
    "pinning: a new key arrives only with a keyChange the pinned keys signed; then it's adopted and pinned", [...unsigned, ...adopted].join("; "));
}

// replying by text
report(fetching.receiveSms("+15555550199", `${code} rate 6.125% APR 6.19%`).some((x) => x.includes("number")), "text replies: refused from a number the request wasn't sent to");
report(fetching.receiveSms("+13125550100", "rate 6.125% APR 6.19%").some((x) => x.includes("code")), "text replies: refused without the reply code");
report(fetching.receiveSms("+13125550100", `${code.toLowerCase()} rate 6.125% APR 6.19% 0.5 points`).length === 0
  && fetching.textReplies.at(-1)!.requestId === textReq.id && fetching.textReplies.at(-1)!.extracted.noteRate === 6.125 && fetching.textReplies.at(-1)!.extracted.apr === 6.19,
  "text replies: tied to the request by its code, with the rate and APR it seems to state, waiting for the broker to confirm");
report(fetching.visibleResponses(textReq.id).length === 0, "text replies: nothing reaches the shopper until it's confirmed");
fetching.withdraw(textReq.id);
report(fetching.receiveSms("+13125550100", `${code} rate 6.0%`).some((x) => x.includes("withdrawn")), "text replies: refused once the request is withdrawn");

// sharing an application: a link to fetch it, never the data
const appRec = { ...load("application.json").valid.find((c: { name: string }) => c.name === "deniedApplication").record, id: "example:app-share", providerId: B };
const appConsent = (over: object = {}) => signMandate({ id: "example:m-app", subject: appRec.householdRef, personId: "example:pat", issuedAt: clock, expiresAt: later(60 * 24 * 30), humanPresent: true,
  type: "data_sharing_consent", providerId: B, applicationId: appRec.id, fields: ["income", "assets"], ssn: false, ...over } as never, personKey, "person-key-1");
report(fetching.shareApplication(appRec, B, appConsent({ providerId: A })).some((x) => x.includes("different provider")), "applications: consent must name the provider it's shared with");
const shareIssues = fetching.shareApplication(appRec, B, appConsent());
const appMail = fnotes.find((n) => n.to.startsWith("processing@broker.example"));
report(shareIssues.length === 0 && !!appMail && verifySignedLink("reply-secret", appMail.body.match(/https:\/\/\S+/)?.[0] ?? "", clock)?.requestId === appRec.id
  && !appMail.body.includes(appRec.householdRef), "applications: the broker's processor is emailed a signed link, with nothing from the application", shareIssues.join("; "));
report(fetching.getApplication(B, appRec.id)?.id === appRec.id && fetching.getApplication(A, appRec.id) === undefined, "applications: only the provider it was shared with can fetch it");
const revoke = (over: object = {}) => signMandate({ id: "example:m-revoke", subject: appRec.householdRef, personId: "example:pat", issuedAt: clock, expiresAt: later(60), humanPresent: false,
  type: "revocation", revokesMandateId: "example:m-app", applicationId: appRec.id, ...over } as never, personKey, "person-key-1");
report(fetching.revokeConsent(revoke({ revokesMandateId: "example:m-other" }), appRec.householdRef).some((x) => x.includes("no consent with that id")), "withdrawal: a revocation must name the consent the application was shared under");
const beforeRevoke = fnotes.length;
report(fetching.revokeConsent(revoke(), appRec.householdRef).length === 0 && fetching.getApplication(B, appRec.id) === undefined,
  "withdrawal: the shopper withdraws consent, and the provider can't fetch the application from that moment");
const revokedMail = fnotes.slice(beforeRevoke).find((n) => n.body.includes("withdrew consent"));
report(fetching.events.some((e) => e.type === "consent.revoked" && e.subject.applicationId === appRec.id && !!e.data.deletionDueBy) && !!revokedMail,
  "withdrawal: the provider is told, with when to delete the data", revokedMail?.body);
report(fetching.shareApplication(appRec, B, appConsent()).some((x) => x.includes("withdrawn")), "withdrawal: a withdrawn consent can't be used again");
at(5000 + 60 * 24 * 31);
report(fetching.getApplication(B, appRec.id) === undefined, "applications: not after the consent expires");

// ---- loan officers: the shopper's preferred originator, and the provider assigning its copy of a request
at(6000);
const loRouter = new ReferenceRouter({ profiles: [profile(A, {}), profile(B, {}), profile(C, { responseChannels: ["portal"] })] as never, institutions, licenses, relationships: relationships as never, products: [],
  webhookSecrets: secrets, now: () => clock, transport: () => 200, notify: () => {}, replySecret: "r", replyDomain: "d", portalUrl: "https://publisher.example/lenders" });
const loReq = { id: "example:qr-lo", scenario: { ...scenario, id: "example:sc-lo" }, createdAt: clock, respondBy: later(24 * 60),
  routing: { mode: "chosen", providerIds: [A, B, C], preferredOriginators: [{ providerId: B, personId: "example:lo_jane", nmlsId: "1000001" }, { providerId: C, personId: "example:lo_newbie" }] } };
loRouter.submit(loReq as never);
const created = (id: string) => loRouter.events.find((e) => e.type === "quote_request.created" && e.subject.requestId === loReq.id && e.subject.providerId === id)!;
const prefB = created(B).data.preferredOriginator as { personId: string; eligible: boolean } | undefined, prefC = created(C).data.preferredOriginator as { eligible: boolean; reasons?: string[] } | undefined;
report(prefB?.personId === "example:lo_jane" && prefB.eligible === true && created(A).data.preferredOriginator === undefined,
  "preferred originator: the broker receives the shopper's choice of loan officer, licensed and employed; other providers get nothing");
report(prefC?.eligible === false && !!prefC.reasons?.some((x) => x.includes("doesn't work for")), "preferred originator: someone who doesn't work for that provider is flagged before it acts", JSON.stringify(prefC));
report(loRouter.assign(loReq.id, B, "example:lo_newbie").some((x) => x.includes("license")), "assignment: an employee without a license in the state can't be assigned");
report(loRouter.assign(loReq.id, B, "example:lo_carl").some((x) => x.includes("doesn't work for")), "assignment: someone else's originator can't be assigned");
report(loRouter.assign(loReq.id, D, "example:lo_jane").some((x) => x.includes("wasn't sent")), "assignment: only a provider that received the request can assign it");
report(loRouter.assign(loReq.id, B, "example:lo_jane", "1000001").length === 0 && loRouter.assignments.get(`${loReq.id}|${B}`)?.personId === "example:lo_jane"
  && loRouter.events.some((e) => e.type === "quote_request.assigned" && e.subject.providerId === B && e.data.personId === "example:lo_jane"),
  "assignment: the broker assigns its licensed loan officer, and the shopper and publisher can see who has it");
report(loRouter.assign(loReq.id, C, "example:lo_carl").length === 0, "assignment: each provider assigns its own copy (the email broker assigns its originator)");
const janeQuote = { id: "example:resp-lo", requestId: loReq.id, providerId: B, respondedBy: { kind: "person", personId: "example:lo_jane", role: "loan_officer", nmlsId: "1000001" }, onBehalfOf: W,
  status: "quoted", channel: "portal", entry: "manual", respondedAt: clock, quotes: [indicative("example:q-lo", broker(B, "0000001"), 5.875, 6.0, { lenderOfRecordId: W, scenarioId: "example:sc-lo" })] };
const janeIssues = loRouter.receive(janeQuote as never);
report(janeIssues.length === 0, "assignment: the assigned loan officer answers directly, under her own name", janeIssues.join("; "));
loRouter.withdraw(loReq.id);
report(loRouter.assign(loReq.id, A, "example:lo_jane").some((x) => x.includes("withdrawn")), "assignment: not once the request is withdrawn");

// ---- delivery, closing, and the smaller router checks (v0.50.0), each on a fresh router
const fresh = (over: { profiles?: object[]; status?: (url: string) => number } = {}) => {
  const out = { sent: [] as string[], notes: [] as { to: string; subject: string; body: string }[] };
  const r = new ReferenceRouter({ personKeys: { "person-key-1": personPub }, profiles: (over.profiles ?? profiles) as never, institutions, licenses, relationships: relationships as never, products: [], webhookSecrets: secrets,
    now: () => clock, transport: (url) => { out.sent.push(url); return over.status ? over.status(url) : 200; }, notify: (_c, to, subject, body) => out.notes.push({ to, subject, body }),
    replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example/lenders" });
  return { r, ...out };
};
const qr = (id: string, over: object = {}) => ({ id, scenario, routing: { mode: "chosen", providerIds: [A] }, createdAt: clock, respondBy: "2026-11-17T17:00:00Z", ...over });
const bankQuote = (id: string, requestId: string, quoteId: string, over: object = {}) => ({ id, requestId, providerId: A, respondedBy: { kind: "system", systemId: "bank-ppe" }, status: "quoted", channel: "portal", entry: "manual",
  respondedAt: clock, quotes: [indicative(quoteId, bankProvider, 5.875, 6.01)], ...over });
const brokerQuote = (id: string, requestId: string, quoteId: string, providerId = C) => ({ id, requestId, providerId, respondedBy: { kind: "system", systemId: "c-sys" }, status: "quoted", channel: "portal", entry: "manual",
  respondedAt: clock, onBehalfOf: W, quotes: [indicative(quoteId, broker(providerId, "0000003"), 5.99, 6.08, { lenderOfRecordId: W })] });
{
  at(0);
  // an email-only broker chosen after the deadline: told what happened, with a link that works
  const { r, notes: n } = fresh();
  r.submit(qr("example:qr-d1", { routing: { mode: "chosen", providerIds: [C] } }) as never);
  at(30); r.receive(brokerQuote("example:resp-d1", "example:qr-d1", "example:q-d1") as never);
  at(180); r.tick();
  const before = n.length;
  r.releaseContact("example:qr-d1", C, [consentFor(C, { id: "example:m-d1", requestId: "example:qr-d1" })], "example:hh_flow", contact);
  const mail = n.slice(before).find((x) => x.to.startsWith("quotes@inst-email-broker"));
  const link = mail?.body.match(/https:\/\/\S+/)?.[0] ?? "";
  report(!!mail && mail.subject.includes("shared their contact details") && !mail.body.includes("requested a quote") && verifySignedLink("reply-secret", link, clock) !== null,
    "delivery: a broker without a webhook is told a shopper chose it, with a link that still works after the deadline", mail ? `${mail.subject} | ${mail.body}` : "no email");
}
{
  at(0);
  const { r, notes: n } = fresh();
  const auth = signMandate({ id: "example:m-credit-d", subject: "example:hh_flow", personId: "example:pat", issuedAt: clock, expiresAt: "2026-11-17T20:00:00Z", humanPresent: true,
    type: "credit_authorization", providerId: C, pull: "soft", purpose: "prequalification" } as never, personKey, "person-key-1");
  r.authorizeCredit(auth, "example:hh_flow");
  r.revokeConsent(signMandate({ id: "example:m-credit-rev", subject: "example:hh_flow", personId: "example:pat", issuedAt: clock, expiresAt: "2026-11-17T16:00:00Z", humanPresent: false,
    type: "revocation", revokesMandateId: "example:m-credit-d" } as never, personKey, "person-key-1"), "example:hh_flow");
  const told = n.find((x) => x.subject.includes("withdrew consent"));
  report(!!told && told.body.includes("credit authorization") && !told.body.includes("undefined"), "delivery: a withdrawn credit authorization is worded as one, with no 'delete it by undefined'", told?.body);
}
{
  at(0);
  const routed = profiles.map((p) => (p.institutionId === B ? { ...p, routes: [{ key: "engine", on: ["quote_request.created"], channels: [{ kind: "webhook", url: "https://broker.example/pfp" }] }] } : p));
  const { r, notes: n } = fresh({ profiles: routed, status: (url) => (url.includes("broker.example") ? 503 : 200) });
  r.submit(qr("example:qr-d3", { routing: { mode: "chosen", providerIds: [B] }, respondBy: "2026-11-17T23:00:00Z" }) as never);
  for (const m of [1, 6, 21, 22]) { at(m); r.tick(); }
  report(n.some((x) => x.to.startsWith("team@broker.example") && x.body.startsWith("We couldn't reach your system")), "delivery: a route whose only channel is a failing webhook ends with the provider's fallback, not silence");
}
{
  // closing at the cap, and reopening under it
  at(0);
  const { r } = fresh();
  r.submit(qr("example:qr-cap", { routing: { mode: "chosen", providerIds: [A, C], maxResponses: 1 } }) as never);
  at(5); r.receive(bankQuote("example:resp-cap-a", "example:qr-cap", "example:q-cap-a") as never);
  const closed = r.requests.get("example:qr-cap")!.status;
  r.receive({ id: "example:resp-cap-a2", requestId: "example:qr-cap", providerId: A, respondedBy: { kind: "system", systemId: "bank-ppe" }, status: "declined", channel: "portal", entry: "manual", respondedAt: clock,
    supersedes: "example:resp-cap-a", quotes: [], decline: { reasonCodes: ["other"], note: "rates moved" } } as never);
  report(closed === "closed" && r.requests.get("example:qr-cap")!.status === "open", "cap: a request closed at its cap reopens when the quote is taken back");
  report(r.receive(brokerQuote("example:resp-cap-c", "example:qr-cap", "example:q-cap-c") as never).length === 0, "cap: and another provider can then quote");
  at(0);
  const { r: r2 } = fresh();
  r2.submit(qr("example:qr-cap2", { routing: { mode: "chosen", providerIds: [A, C], maxResponses: 1 } }) as never);
  r2.receive({ id: "example:resp-cap2-c", requestId: "example:qr-cap2", providerId: C, respondedBy: { kind: "system", systemId: "c-sys" }, status: "acknowledged", channel: "portal", entry: "manual", respondedAt: clock, quotes: [] } as never);
  r2.receive(bankQuote("example:resp-cap2-a", "example:qr-cap2", "example:q-cap2-a") as never);
  report(r2.receive(brokerQuote("example:resp-cap2-c2", "example:qr-cap2", "example:q-cap2-c") as never).some((x) => x.includes("closed")), "cap: a provider that only acknowledged can't quote past the cap");
}
{
  at(0);
  const { r } = fresh();
  const out = r.submit(qr("example:qr-s1", { routing: { mode: "chosen", providerIds: [A, "example:inst_nobody"] } }) as never);
  report(out.excluded.some((e) => e.providerId === "example:inst_nobody"), "chosen: a provider the router doesn't know is reported as excluded, not dropped");
  r.setShopperNotifications({ requestId: "example:qr-s1", recipients: [{ personId: "example:pat", channels: [{ kind: "email", to: "pat@example.com" }] }] });
  const resp = bankQuote("example:resp-s1", "example:qr-s1", "example:q-s1");
  r.receive(resp as never); r.receive(resp as never);
  report(r.events.filter((e) => e.type === "response.quoted" && e.subject.requestId === "example:qr-s1").length === 1, "responses: the same response delivered twice counts once");
  const stale = bankQuote("example:resp-s1b", "example:qr-s1", "example:q-s1b", { quotes: [{ ...indicative("example:q-s1b", bankProvider, 5.5, 5.6), createdAt: "2026-01-01T00:00:00Z", expiresAt: "2026-01-02T00:00:00Z" }] });
  report(r.receive(stale as never).some((x) => x.includes("expired")), "responses: a quote whose price validity has ended is refused");
  r.receive(bankQuote("example:resp-s1c", "example:qr-s1", "example:q-s1c", { quotes: [indicative("example:q-s1c", bankProvider, 6.5, 6.6)] }) as never);
  report(r.visibleResponses("example:qr-s1").filter((x) => x.providerId === A).map((x) => x.id).join() === "example:resp-s1c",
    "responses: the shopper sees only a provider's latest, even when it doesn't name the one it replaces");
}
{
  at(0);
  const { r } = fresh();
  r.submit(qr("example:qr-s2", { scenario: { ...scenario, householdRef: "example:hh_flow" } }) as never);
  const created = r.events.find((e) => e.type === "quote_request.created" && e.subject.requestId === "example:qr-s2");
  report(!!created && !("householdRef" in (created.data.scenario as object)), "privacy: providers get the scenario without the household it was priced for");
  at(5); r.receive(bankQuote("example:resp-s2", "example:qr-s2", "example:q-s2") as never);
  const stranger = signMandate({ id: "example:m-s2", subject: "example:hh_other", personId: "example:pat", issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true,
    type: "data_sharing_consent", providerId: A, requestId: "example:qr-s2", fields: ["contact"], ssn: false } as never, personKey, "person-key-1");
  report(r.releaseContact("example:qr-s2", A, [stranger], "example:hh_other", contact).some((x) => x.includes("another household")),
    "privacy: another household's consent can't release contact on a request priced for a named household");
}
{
  at(0);
  const wProfile = profile(W, { network: { deliverTo: "network", relationshipKinds: ["wholesale_approval"] } });
  const { r } = fresh({ profiles: [wProfile, profile(B, {}), profile(C, { responseChannels: ["email", "portal"] })] });
  report(r.submit(qr("example:qr-s3", { routing: { mode: "exclusive", providerIds: [W] } }) as never).matched.length === 1, "exclusive: a request to a principal that delivers to its network reaches one company");
  const narrow = profile(W, { accepts: accepts(["WI"]), network: { deliverTo: "network", relationshipKinds: ["wholesale_approval"] } });
  const { r: r2 } = fresh({ profiles: [narrow, profile(B, {})] });
  const out = r2.submit(qr("example:qr-s4", { routing: { mode: "chosen", providerIds: [W] } }) as never);
  report(out.matched.length === 0 && out.excluded.some((e) => e.providerId === W), "network: a principal's agents get only requests the principal would take itself");
}
{
  at(0);
  const open = profiles.map((p) => (p.institutionId === C ? { ...p, accepts: accepts(["WI"]) } : p));
  const { r } = fresh({ profiles: open });
  r.submit(qr("example:qr-s5", { routing: { mode: "open", providerIds: [A] } }) as never);
  r.profiles.set(C, { ...r.profiles.get(C)!, accepts: r.profiles.get(A)!.accepts });   // C starts taking IL after the request went out
  const bad = { id: "example:resp-s5", requestId: "example:qr-s5", providerId: C, respondedBy: { kind: "system", systemId: "c-sys" }, status: "acknowledged", channel: "portal", entry: "manual", respondedAt: clock,
    quotes: [], declinedScenarios: [{ scenarioId: "example:not-here", reasonCodes: ["other"] }] };
  const refused = r.receive(bad as never);
  report(refused.length > 0 && !(r.matched.get("example:qr-s5") ?? []).includes(C), "open: a late joiner whose response fails validation isn't made a recipient", refused.join("; "));
  report(r.receive({ ...bad, id: "example:resp-s5b", declinedScenarios: [] } as never).length === 0 && (r.matched.get("example:qr-s5") ?? []).includes(C), "open: one whose response holds up is");
}

// 0.58 audit: fee variance by TRID tolerance category, and comparing options.
{
  type VQ = Parameters<typeof quoteVariance>[0];
  const q = (id: string, fees: object[], detail: object = {}) => ({ id: `example:${id}`, fees: fees.map((f) => ({ paidBy: "borrower", recurring: "once", waivable: false, ...f })),
    detail: { family: "financing", noteRate: 6.25, apr: 6.4, discountPoints: 0, lenderCredit: 0, ...detail } }) as never as VQ;
  const title = { type: "title_lender_policy", amountCents: 1000000, leSection: "C" };
  const base = q("v-base", [{ type: "origination", amountCents: 100000, leSection: "A" }, title]);
  const seller = quoteVariance(base, q("v-seller", [{ type: "origination", amountCents: 100000, leSection: "A" }, title, { type: "survey", amountCents: 200000, leSection: "C", paidBy: "seller" }]));
  report(seller.deltas.feesCents === 0 && !seller.worseThanTolerance.includes("fees"), "variance: a fee the seller pays costs the borrower nothing", JSON.stringify(seller.deltas));
  const zero = quoteVariance(base, q("v-zero", [{ type: "origination", amountCents: 110000, leSection: "A" }, title]));
  report(zero.feeToleranceBreaches.includes("zero") && zero.worseThanTolerance.includes("fees"), "variance: $100 more in origination charges breaks zero tolerance (12 CFR 1026.19(e)(3)(i))");
  { // 0.90.0: no netting within zero tolerance, and a smaller lender credit is a zero-tolerance increase
    const two = q("v-two", [{ type: "origination", amountCents: 100000, leSection: "A" }, { type: "credit_report", amountCents: 5000, leSection: "B", tridTolerance: "zero" }, title]);
    const netted = quoteVariance(two, q("v-net", [{ type: "origination", amountCents: 110000, leSection: "A" }, { type: "credit_report", amountCents: 0, leSection: "B", tridTolerance: "zero" }, title]));
    const credit = quoteVariance(q("v-c0", [{ type: "origination", amountCents: 100000, leSection: "A" }, title], { lenderCredit: 0.5 }), q("v-c1", [{ type: "origination", amountCents: 100000, leSection: "A" }, title], { lenderCredit: 0.25 }));
    report(netted.deltas.feesByToleranceCents.zero === 5000 && netted.deltas.zeroToleranceIncreaseCents === 10000 && netted.feeToleranceBreaches.includes("zero")
      && credit.feeToleranceBreaches.includes("zero"), "variance: a zero-tolerance fee's $100 rise isn't netted against another's $50 fall, and a smaller lender credit breaks zero tolerance (0.90.0)", JSON.stringify([netted.deltas, credit.feeToleranceBreaches]));
  }
  const tenOk = quoteVariance(base, q("v-ten", [{ type: "origination", amountCents: 100000, leSection: "A" }, { ...title, amountCents: 1090000 }]));
  const tenOver = quoteVariance(base, q("v-ten2", [{ type: "origination", amountCents: 100000, leSection: "A" }, { ...title, amountCents: 1110000 }]));
  report(!tenOk.worseThanTolerance.includes("fees") && tenOk.deltas.feesByToleranceCents.ten_percent === 90000 && tenOver.feeToleranceBreaches.includes("ten_percent"),
    "variance: shoppable services may rise 10% in aggregate ($900 on $10,000), not more (12 CFR 1026.19(e)(3)(ii))", JSON.stringify([tenOk.feeToleranceBreaches, tenOver.feeToleranceBreaches]));
  const escrow = quoteVariance(base, q("v-f", [{ type: "origination", amountCents: 100000, leSection: "A" }, title, { type: "prepaid_interest", amountCents: 300000, leSection: "F" }]));
  report(!escrow.worseThanTolerance.includes("fees") && escrow.deltas.feesByToleranceCents.unlimited === 300000, "variance: prepaid interest has no limit (12 CFR 1026.19(e)(3)(iii))");
  const pct = quoteVariance(base, q("v-pct", [{ type: "origination", pct: 1, leSection: "A" }, title]), undefined, 40000000);
  report(pct.deltas.feesBySectionCents.A === 300000 && pct.feeToleranceBreaches.includes("zero") && pct.unpricedPctFees === 0,
    "variance: a 1% origination fee is priced against the loan amount ($4,000 on $400,000)", JSON.stringify(pct.deltas.feesBySectionCents));
  const monthly = quoteVariance(base, q("v-mo", [{ type: "origination", amountCents: 100000, leSection: "A" }, title, { type: "servicing", amountCents: 60000, recurring: "monthly" }]));
  report(monthly.deltas.feesCents === 0 && monthly.deltas.recurringFeesCents.monthly === 60000 && !monthly.worseThanTolerance.includes("fees"),
    "variance: a monthly fee is reported apart, not added to one-time fees", JSON.stringify(monthly.deltas.recurringFeesCents));

  let threw = false;
  try { monthlyPrincipalAndInterestCents(40000000, 6.25, 0); } catch { threw = true; }
  report(threw && breakEvenMonths(q("o-a", [], { noteRate: 6, discountPoints: 1 }), q("o-b", []), 40000000, 0) === null, "options: a zero-month term is refused, not Infinity");
  const withOrig = breakEvenMonths(q("o-c", [{ type: "origination", amountCents: 100000, leSection: "A" }], { noteRate: 6, discountPoints: 1 }), q("o-d", []), 40000000, 360)!;
  const pointsOnly = breakEvenMonths(q("o-e", [], { noteRate: 6, discountPoints: 1 }), q("o-d", []), 40000000, 360)!;
  report(withOrig.extraCostCents === pointsOnly.extraCostCents + 100000 && withOrig.months > pointsOnly.months,
    "options: an origination fee only one option charges counts toward its break-even", `${withOrig.months} vs ${pointsOnly.months} months`);
  const credit2 = q("o-cr2", [], { noteRate: 6.75, lenderCredit: 2 }), pts = q("o-pts", [], { noteRate: 6.125, discountPoints: 0.5 }), cr = q("o-cr", [], { noteRate: 6.375, lenderCredit: 0.5 });
  report(baseOption([credit2, pts, cr] as never) === cr, "options: the base is the option closest to par, a tie going to the lender credit, not the biggest credit");
}

// ---- 0.109.0: a provider that needs something first gets the request once the shopper has supplied it
{
  const needy = profile(C, { accepts: [{ ...accepts(["IL"])[0], requires: { contact: ["verified_email", "name"], address: ["property"], checks: ["ofac_sdn"], creditPull: "soft" } }] });
  report(ProviderProfile.safeParse(needy).success, "requires: a profile can say what it needs before it answers");
  const r9 = new ReferenceRouter({ personKeys: { "person-key-1": personPub }, profiles: [needy] as never, institutions, licenses, relationships: relationships as never, products: [], webhookSecrets: secrets,
    now: () => clock, transport: () => 200, notify: () => {}, portalUrl: "https://publisher.example/lenders" } as never);
  const q9 = { id: "example:qr-needs", scenario: { ...scenario, id: "example:sc-needs", householdRef: "example:hh_flow" }, routing: { mode: "chosen", providerIds: [C] }, createdAt: clock, respondBy: later(180) };
  const res9 = r9.submit(q9 as never) as { matched: string[]; awaiting?: { providerId: string; needs: string[] }[] };
  const created = () => r9.events.filter((e) => e.type === "quote_request.created" && e.subject.providerId === C).length;
  report(created() === 0 && JSON.stringify(res9.awaiting) === JSON.stringify([{ providerId: C, needs: ["verified_email", "name", "property_address", "credit_soft"] }]),
    "requires: the request waits, and the sender is told what the provider needs; its own checks hold nothing back", JSON.stringify(res9));
  const c9 = (over: object = {}) => signMandate({ id: "example:m-needs", subject: "example:hh_flow", personId: "example:pat", issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z",
    humanPresent: true, type: "data_sharing_consent", providerId: C, requestId: q9.id, fields: ["contact"], ssn: false, ...over } as never, personKey, "person-key-1");
  const home = { kind: "property" as const, line1: "100 Example Lane", city: "Springfield", state: "IL" as const, postalCode: "62701" };
  const withAddress = { people: [{ ...contact.people[0], addresses: [home] }] };
  report(r9.releaseContact(q9.id, C, [c9()], "example:hh_flow", withAddress).some((x) => x.includes("doesn't include their property address")),
    "requires: an address goes only under a consent naming it, never under one for email and phone");
  report(r9.releaseContact(q9.id, C, [c9({ id: "example:m-needs-2", addresses: ["property"] })], "example:hh_flow", contact).some((x) => x.includes("needs the property address")),
    "requires: without the property address the request still waits");
  report(r9.releaseContact(q9.id, C, [c9({ id: "example:m-needs-3", addresses: ["property"] })], "example:hh_flow", withAddress).some((x) => x.includes("soft credit authorization")),
    "requires: a soft pull first needs the person's credit authorization naming the provider");
  const auth = signMandate({ id: "example:m-credit", subject: "example:hh_flow", personId: "example:pat", issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true,
    type: "credit_authorization", providerId: C, pull: "soft", purpose: "quote" } as never, personKey, "person-key-1");
  const authIssues = r9.authorizeCredit(auth, "example:hh_flow");
  const done9 = r9.releaseContact(q9.id, C, [c9({ id: "example:m-needs-4", addresses: ["property"] })], "example:hh_flow", withAddress);
  report(authIssues.length === 0 && done9.length === 0 && created() === 1 && r9.events.some((e) => e.type === "contact.released" && e.subject.providerId === C),
    "requires: once everything is supplied, the request reaches the provider, then the details", JSON.stringify([authIssues, done9]));
}

// ---- 0.109.1: the audit's four
{
  const mk = (accepts: object[]) => new ReferenceRouter({ personKeys: { "person-key-1": personPub }, profiles: [profile(C, { accepts })] as never, institutions, licenses, relationships: relationships as never, products: [],
    webhookSecrets: secrets, now: () => clock, transport: () => 200, notify: () => {}, portalUrl: "https://publisher.example/lenders" } as never);
  const base = accepts(["IL"])[0];
  const home = { kind: "property" as const, line1: "100 Example Lane", city: "Springfield", state: "IL" as const, postalCode: "62701" };
  const sign9 = (id: string, requestId: string, over: object) => signMandate({ id, subject: "example:hh_flow", personId: "example:pat", issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z",
    humanPresent: true, type: "data_sharing_consent", providerId: C, requestId, ssn: false, ...over } as never, personKey, "person-key-1");
  // a stricter variant can't slip past: the request waits for what any scenario it takes needs
  const rv = mk([{ ...base, loanAmountCents: { min: 10000000, max: 50000000 } }, { ...base, loanAmountCents: { min: 50000001, max: 200000000 }, requires: { address: ["property"], creditPull: "soft" } }]);
  const qv = { id: "example:qr-variant", scenario: { ...scenario, id: "example:sc-v0", householdRef: "example:hh_flow" }, variants: [{ ...scenario, id: "example:sc-v1", householdRef: "example:hh_flow", amountCents: 80000000 }],
    routing: { mode: "chosen", providerIds: [C] }, createdAt: clock, respondBy: later(180) };
  const resv = rv.submit(qv as never) as { awaiting?: { needs: string[] }[] };
  report(JSON.stringify(resv.awaiting?.[0]?.needs) === JSON.stringify(["property_address", "credit_soft"]), "requires: a variant that needs more holds the request, whatever the base scenario needs", JSON.stringify(resv));
  // the strictest level and pull win when entries differ
  const rs = mk([{ ...base, loanAmountCents: { min: 10000000, max: 50000000 }, requires: { creditPull: "hard", identity: { verifiedAtLeast: "phone_verified" } } },
    { ...base, loanAmountCents: { min: 50000001, max: 200000000 }, requires: { creditPull: "soft", identity: { verifiedAtLeast: "document_and_selfie" } } }]);
  const ress = rs.submit({ ...qv, id: "example:qr-strict" } as never) as { awaiting?: { needs: string[] }[] };
  report(JSON.stringify(ress.awaiting?.[0]?.needs) === JSON.stringify(["identity:document_and_selfie", "credit_hard"]), "requires: the strictest identity level and credit pull across scenarios", JSON.stringify(ress));
  // a held request that was withdrawn is never delivered
  const rw = mk([{ ...base, requires: { address: ["property"] } }]);
  const qw = { id: "example:qr-withdrawn", scenario: { ...scenario, id: "example:sc-w", householdRef: "example:hh_flow" }, routing: { mode: "chosen", providerIds: [C] }, createdAt: clock, respondBy: later(180) };
  rw.submit(qw as never);
  (rw.requests.get(qw.id) as { status: string }).status = "withdrawn";
  const wIssues = rw.releaseContact(qw.id, C, [sign9("example:m-w", qw.id, { fields: ["address"], addresses: ["property"] })], "example:hh_flow", { people: [{ personId: "example:pat", role: "borrower", addresses: [home] }] });
  report(wIssues.some((x) => x.includes("withdrawn")) && !rw.events.some((e) => e.type === "quote_request.created" || e.type === "contact.released"), "requires: a held request that was withdrawn isn't delivered", wIssues.join("; "));
  // an insurer that needs only the address gets only the address: no email, phone or name required
  const ra = mk([{ ...base, requires: { address: ["property"] } }]);
  const qa = { ...qw, id: "example:qr-address-only", scenario: { ...qw.scenario, id: "example:sc-a" } };
  ra.submit(qa as never);
  const aIssues = ra.releaseContact(qa.id, C, [sign9("example:m-a", qa.id, { fields: ["address"], addresses: ["property"] })], "example:hh_flow", { people: [{ personId: "example:pat", role: "borrower", addresses: [home] }] });
  report(aIssues.length === 0 && ra.events.some((e) => e.type === "quote_request.created"), "requires: an address alone can be released, under a consent naming it", aIssues.join("; "));
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
