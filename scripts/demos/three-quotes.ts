/**
 * Demo story "Three quotes, no name": one anonymous quote request, three lenders answering by pricing engine, portal and
 * email, and contact details released to the one lender chosen.
 *
 * This file runs the story against the reference router and provider with a fixed clock, and records every message as
 * it is produced. Only the `say` lines and the titles are written by hand. The setting is test/routing.test.ts's: all
 * parties are fictional.
 *
 *   bun run scripts/demos/three-quotes.ts     print the recording as JSON
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { ReferenceProvider } from "../../src/protocol/reference";
import { ReferenceRouter } from "../../src/protocol/router";
import { ReferenceRegistry } from "../../src/protocol/registry";
import { signMandate, canonicalHash } from "../../src/protocol/mandates";
import { parseEmailReply, verifySignedLink } from "../../src/protocol/email";
import { CAPABILITY_VERSION, OPERATIONS } from "../../src/protocol/protocol";
import { SCHEMA_VERSION } from "../../src/core/primitives";
import { monthlyPrincipalAndInterestCents } from "../../src/engine/options";
import type { Principal } from "../../src/protocol/security";

import { recorder, calls, type Caller, type Mark, type Party, type Message, type GridRow, type Recording } from "./recorder";
import { cast, EMAIL_BROKER, UNLICENSED_LENDER } from "./cast";

const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));

// ---------------------------------------------------------------- the story
export function record(): Recording {
  let clock = "2026-11-17T15:00:00Z";
  const at = (minutes: number) => { clock = new Date(Date.parse("2026-11-17T15:00:00Z") + minutes * 60000).toISOString().replace(/\.\d{3}Z$/, "Z"); };

  // ---- the cast
  const L = cast();
  const A = "example:inst_first_bank", B = "example:inst_chicago_broker", C = "example:inst_email_broker", D = "example:inst_wi_lender", W = "example:inst_wholesale";
  const HH = "example:hh_pat", PAT = "example:pat", AGENT = "agent:muse", ROUTER = "router";
  const brokerTemplate = L.institutions.find((i: { id: string }) => i.id === B);
  const institutions = [...L.institutions,
    { ...brokerTemplate, id: C, legalName: EMAIL_BROKER, identifiers: [{ scheme: "nmls", value: "0000003" }] },
    { ...brokerTemplate, id: D, legalName: UNLICENSED_LENDER, kind: "independent_mortgage_bank", identifiers: [{ scheme: "nmls", value: "0000004" }] }];
  const lic = (holder: object, state: string, type: string, n: string) => ({ holder, state, regulator: `${state} regulator`, type, number: `${state}-${n}`, status: "approved",
    source: "nmls_consumer_access", verifiedAt: "2026-11-17T12:00:00Z", expiresAt: "2027-12-31" });
  const licenses = [...L.licenses, lic({ institutionId: C }, "IL", "mortgage_broker", C), lic({ institutionId: D }, "WI", "mortgage_lender", D), lic({ personId: "example:lo_carl" }, "IL", "mortgage_loan_originator", "lo_carl")];
  const rel = (id: string, principalId: string, agentId: string, kind: string, scope: object = {}) => ({ id: `example:rel-${id}`, principalId, agentId, kind, scope, status: "active",
    effectiveFrom: "2026-01-01", source: kind === "employment" ? "nmls_sponsorship" : "principal_attested", verifiedAt: "2026-11-01T00:00:00Z" });
  const relationships = [rel("w-b", W, B, "wholesale_approval", { verticals: ["mortgage"], states: ["IL"] }), rel("w-c", W, C, "wholesale_approval", { verticals: ["mortgage"], states: ["IL"] }),
    rel("b-jane", B, "example:lo_jane", "employment"), rel("c-carl", C, "example:lo_carl", "employment")];
  const accepts = (states: string[]) => [{ requestType: "quote_request", verticals: ["mortgage"], purposes: ["purchase", "rate_term_refi"], states, loanAmountCents: { min: 10000000, max: 200000000 }, minCreditScore: 620 }];
  const profile = (id: string, over: object) => ({ institutionId: id, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts: accepts(["IL"]),
    delivery: { fallback: { email: [`quotes@${id.split(":")[1].replace(/_/g, "-")}.example`] } }, responseChannels: ["portal"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 }, ...over });
  const profiles = [
    profile(A, { delivery: { webhook: { url: "https://bank.example/hooks", signing: "standard-webhooks" }, fallback: { email: ["mortgage@bank.example"] } }, responseChannels: ["api", "pricing_engine"], commitments: { acknowledgeWithinMinutes: 5, respondWithinHours: 1 } }),
    profile(B, { delivery: { webhook: { url: "https://broker.example/hooks", signing: "standard-webhooks" }, fallback: { email: ["team@broker.example"], sms: ["+13125550100"] } }, responseChannels: ["portal", "api"] }),
    profile(C, { responseChannels: ["email", "portal"], commitments: { acknowledgeWithinMinutes: 60, respondWithinHours: 4 } }),
    profile(D, { accepts: accepts(["IL", "WI"]) }),
  ];
  const legalName = (id: string) => institutions.find((i: { id: string }) => i.id === id)?.legalName as string;
  /** The name as said in a sentence: the legal name without its company suffix. */
  const nameOf = (id: string) => legalName(id).replace(/,? (N\.A\.|LLC|Inc)$/, "");
  const nmlsOf = (id: string) => (institutions.find((i: { id: string }) => i.id === id)?.identifiers as { scheme: string; value: string }[]).find((x) => x.scheme === "nmls")?.value;
  const parties: Party[] = [
    { id: PAT, name: "Pat", role: "Buying a home", side: "shopper" },
    { id: AGENT, name: "Pat's agent", role: "Pat's own AI assistant. It speaks for Pat", side: "shopper" },
    { id: ROUTER, name: "Router", role: "A service in the middle. Matches the request to lenders and delivers it. Any company can run one", side: "router" },
    ...[[A, "A bank. Answers from its pricing engine."], [B, "A mortgage broker. Answers through the router's lender portal."], [C, "A mortgage broker. Answers by email."], [D, "A lender with no Illinois license."]]
      .map(([id, role]) => ({ id, name: nameOf(id), legalName: legalName(id), role, side: "provider" as const, nmlsId: nmlsOf(id) })),
  ];
  const words = ["no", "one", "two", "three", "four", "five", "six"];
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

  // ---- the router and the provider in front of it, with every outbound message captured
  // the agent signs in to call the router, so the router knows which household is asking
  const { steps, push, facts, loanFields } = recorder(parties, { identifies: (m) => m.to === ROUTER && m.from === AGENT && !!m.operation });
  const hostOwner: [string, string][] = [["bank.example", A], ["broker.example", B]];
  const secrets = { [A]: "whsec_" + Buffer.from("bank-secret-0123456789").toString("base64"), [B]: "broker-secret-abcdef", [C]: "unused", [D]: "unused" };
  const wire: { url: string; headers: Record<string, string>; body: string; status: number; at: string }[] = [];
  const notes: { channel: string; to: string; subject: string; body: string; at: string }[] = [];
  const pat = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const router = new ReferenceRouter({
    personKeys: { "pat-key": { key: pat.publicKey, personId: PAT, householdRef: HH } },
    profiles: profiles as never, institutions, licenses, relationships: relationships as never, products: [], webhookSecrets: secrets, now: () => clock,
    transport: (url, headers, body) => { const status = url.includes("broker.example") ? 503 : 200; wire.push({ url, headers, body, status, at: clock }); return status; },
    notify: (channel, to, subject, body) => notes.push({ channel, to, subject, body, at: clock }),
    replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example/lenders",
  });
  const ALL = ["finance:read", "finance:apply", "finance:respond", "finance:profile"];
  const tokens: Record<string, Principal> = { shopper: { role: "shopper", subjectId: HH, scopes: ALL }, bank: { role: "provider", subjectId: A, scopes: ALL },
    broker: { role: "provider", subjectId: B, scopes: ALL }, emailbroker: { role: "provider", subjectId: C, scopes: ALL } };
  // each caller signs its requests with its own key, which the provider has on file
  const agentKeys: Record<string, { key: KeyObject; agentId: string }> = {};
  const caller = (token: string, agentId: string): Caller => { const k = generateKeyPairSync("ec", { namedCurve: "P-256" }); agentKeys[`${token}-key`] = { key: k.publicKey, agentId };
    return { agentId, keyId: `${token}-key`, privateKey: k.privateKey, token }; };
  const callers: Record<string, Caller> = { shopper: caller("shopper", AGENT), bank: caller("bank", "agent:bank"), broker: caller("broker", "agent:broker"), emailbroker: caller("emailbroker", "agent:emailbroker") };
  const provider = new ReferenceProvider({ products: [], households: [], personKeys: {}, now: () => clock, agentKeys,
    authenticate: (h) => tokens[(h.authorization ?? "").replace("Bearer ", "")] ?? null, routing: { router, registry: new ReferenceRegistry({ now: () => clock }) } });
  const send = calls(provider, () => clock);
  /** One signed call. The story stops if it doesn't end with the status the lines around it describe. */
  const call = (operation: string, token: string, body: unknown, expect = 200) => {
    const r = send(callers[token], operation, body);
    if (r.httpStatus !== expect || (expect === 200 && r.result.status !== "ok")) throw new Error(`three-quotes: the story says ${operation} ends ${expect}, and it ended ${r.httpStatus} ${r.result.status ?? ""}: ${JSON.stringify(r.result).slice(0, 300)}`);
    return r;
  };
  /** Webhooks sent since `from`, as messages. */
  const deliveries = (from: number, title: (to: string, ok: boolean) => string, marks: Mark[], spec: string, highlight?: string, note?: (ok: boolean) => string | undefined) => {
    for (const w of wire.slice(from)) {
      const to = hostOwner.find(([h]) => w.url.includes(h))![1], ok = w.status === 200;
      push({ kind: "message", from: ROUTER, to, delivered: ok, title: title(to, ok), channel: "webhook", marks: ok ? marks : [], at: w.at, spec, highlight, note: note?.(ok),
        body: JSON.parse(w.body), headers: { ...w.headers, "sent-to": w.url }, httpStatus: w.status });
    }
  };
  /** What a lender reads when it follows the signed link in its email or text: the event the router holds for it. */
  const opensLink = (to: string, link: string) => {
    const event = router.events.find((e) => e.type === "quote_request.created" && e.subject.providerId === to)!;
    const checked = verifySignedLink("reply-secret", link, clock);
    push({ kind: "message", from: ROUTER, to, title: `${nameOf(to)} opens the signed link and reads the request`, channel: "portal", marks: ["anonymous", "signed"], at: clock, spec: "13-email-responses",
      highlight: "amountCents", note: "The link is signed for this lender and this request. It opens the router's lender portal, a page of whoever runs the router. The reference router holds the event that page shows.",
      body: event, result: { linkIsFor: checked } });
  };
  const linkIn = (text: string) => text.match(/https:\/\/publisher\.example\/lenders\/r\/\S+/)![0];

  // ---- 1. Pat asks
  push({ kind: "say", from: PAT, text: "I'm buying a house in Illinois for $500,000. I need a $400,000 loan. Can you get me quotes?" });
  push({ kind: "say", from: AGENT, text: "Yes. I'll send lenders the loan's details and your 742 score. Your name, email and phone stay with me." });

  const scenario = { id: "example:sc-three-quotes", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" },
    amountCents: 40000000, termMonths: 360, creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary",
    collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 50000000 }] };
  const request = { id: "example:qr-three-quotes", schemaVersion: SCHEMA_VERSION, scenario, routing: { mode: "matched", maxProviders: 3 }, createdAt: clock, respondBy: "2026-11-18T15:00:00Z" };
  const created = call("create_quote_request", "shopper", { request });
  push({ kind: "message", from: AGENT, to: ROUTER, title: "The agent sends the quote request", operation: "create_quote_request", channel: "api", marks: ["anonymous"], at: clock,
    spec: "9-quote-requests-and-responses", highlight: "amountCents", body: { request }, ...created });

  // The router's own record of who it sent the request to and who it left out. The same request sent again by its
  // sender is a retry: the router answers with the first result and delivers nothing twice.
  const routed = router.submit(OPERATIONS.create_quote_request.request.parse({ request }).request as never, { role: "shopper", subjectId: HH });
  push({ kind: "message", from: ROUTER, to: ROUTER, title: "The router matches the request to licensed lenders", channel: "router", marks: [], at: clock, spec: "14-routing", highlight: "reasons",
    note: "This is the router's own record. The agent is told only who received the request.",
    body: { matched: routed.matched.map((id) => ({ providerId: id, name: legalName(id) })), excluded: routed.excluded.map((e) => ({ ...e, name: legalName(e.providerId) })) } });
  const hours = Math.round((Date.parse(request.respondBy) - Date.parse(request.createdAt)) / 3600000);
  push({ kind: "say", from: AGENT, text: `${cap(words[routed.matched.length])} lenders have the request. They have ${hours} hours to answer.` });

  // ---- 2. delivery
  deliveries(0, (to, ok) => ok ? `A signed webhook reaches ${nameOf(to)}` : `The webhook at ${nameOf(to)} is down`, ["anonymous", "signed"], "12-events-and-webhooks", "amountCents",
    (ok) => ok ? undefined : "The lender's server answered 503. The router will try again.");
  const cNote = notes.find((n) => n.to.startsWith("quotes@inst-email-broker"))!;
  const [cTo, replyTo] = cNote.to.split("|reply-to:");
  push({ kind: "message", from: ROUTER, to: C, title: `${nameOf(C)} has no webhook, so it gets an email`, channel: "email", marks: ["signed"], at: cNote.at, spec: "13-email-responses", highlight: "text",
    note: "The email carries a signed link to the request and a signed reply address. It carries none of the request.", body: { to: cTo, replyTo, subject: cNote.subject, text: cNote.body } });

  const wireBefore = wire.length, notesBefore = notes.length;
  for (const m of [1, 6, 21]) { at(m); router.tick(); }
  const attempts = [wire.find((w) => w.url.includes("broker.example"))!, ...wire.slice(wireBefore).filter((w) => w.url.includes("broker.example"))];
  const fallback = notes.slice(notesBefore);
  push({ kind: "message", from: ROUTER, to: B, title: `After ${words[attempts.length]} failed attempts, the router sends ${nameOf(B)} an email and a text`, channel: "email", marks: ["signed"], at: clock, spec: "14-routing",
    highlight: "fallback", note: "Like the email above, these carry a signed link and none of the request.",
    body: { webhookAttempts: attempts.map((w) => ({ at: w.at, httpStatus: w.status })), fallback: fallback.map((n) => ({ channel: n.channel, to: n.to.split("|reply-to:")[0], subject: n.subject, text: n.body })) } });

  // ---- 3. three answers, three channels
  const hash = canonicalHash(router.requests.get(request.id)!.scenario);
  const quoteBase = { ...load("quote.json").valid.find((c: { name: string }) => c.name === "providerQuote").record, expiresAt: "2026-12-31T00:00:00Z" };
  const indicative = (id: string, who: object, noteRate: number, apr: number, discountPoints: number, extra: object = {}) => ({ ...quoteBase, id, kind: "indicative", applicationId: undefined, lenderOfRecordId: undefined,
    scenarioId: scenario.id, provider: who, documents: [], commitment: undefined, disclosures: [{ code: "indicative_not_binding" }], headline: { value: apr, unit: "pct", basis: "apr" },
    detail: { family: "financing", noteRate, apr, aprMethod: "reg_z_actuarial", discountPoints }, ...extra });
  const bank = { institutionId: A, kindAtQuote: "bank", role: "lender", channel: "retail", affiliated: false, nmlsId: "0000002" };
  const broker = (id: string, nmls: string) => ({ institutionId: id, kindAtQuote: "mortgage_broker", role: "broker", channel: "wholesale_broker", affiliated: false, nmlsId: nmls });
  const respond = (token: string, from: string, title: string, channel: Message["channel"], response: Record<string, unknown>, highlight: string, note: string) => {
    const r = call("submit_quote_response", token, { response });
    push({ kind: "message", from, to: ROUTER, title, operation: "submit_quote_response", channel, marks: [], at: clock, spec: "9-quote-requests-and-responses", highlight, note, body: { response }, ...r });
  };

  at(22);
  respond("bank", A, `${nameOf(A)}'s pricing engine answers with two options`, "api", { id: "example:resp-a", schemaVersion: SCHEMA_VERSION, requestId: request.id, providerId: A,
    respondedBy: { kind: "system", systemId: "bank-ppe" }, status: "quoted", channel: "pricing_engine", entry: "priced", pricing: { engine: "bank-ppe", pricedAt: clock, scenarioHash: hash }, respondedAt: clock,
    quotes: [indicative("example:q-a1", bank, 5.875, 6.01, 0.25), indicative("example:q-a2", bank, 6.125, 6.19, 0)] }, "scenarioHash",
    "The engine states a hash of the scenario it priced. It matches the request, so the router takes the answer as priced for exactly what was asked.");
  push({ kind: "say", from: AGENT, text: `${nameOf(A)} answered with two options.` });

  at(40);
  opensLink(B, linkIn(fallback.find((n) => n.channel === "email")!.body));
  at(45);
  respond("broker", B, `${nameOf(B)} answers through the router's lender portal`, "portal", { id: "example:resp-b", schemaVersion: SCHEMA_VERSION, requestId: request.id, providerId: B,
    respondedBy: { kind: "person", personId: "example:lo_jane", role: "loan_officer", nmlsId: "0000101" }, onBehalfOf: W, status: "quoted", channel: "portal", entry: "manual", respondedAt: clock,
    assumptions: [{ field: "creditScore", requested: 742, used: 760 }],
    quotes: [indicative("example:q-b1", broker(B, "0000001"), 5.75, 5.9, 0.25, { lenderOfRecordId: W })] }, "assumptions",
    "The loan officer priced a different score from the one requested, and has to say so.");
  push({ kind: "say", from: AGENT, text: `${nameOf(B)} answered. It priced a 760 score. You asked at 742.` });

  at(110);
  opensLink(C, linkIn(cNote.body));
  at(120);
  const emailText = "Hi! For this one we can do a rate of 5.990% (APR 6.080%) with 0.5 points, 45-day lock. Thanks, Carl";
  const emailIssues = router.receiveEmailReply({ to: replyTo, from: `${nameOf(C)} <${cTo}>`, text: emailText });
  push({ kind: "message", from: C, to: ROUTER, title: `${nameOf(C)} replies by email, in plain words`, channel: "email", marks: [], at: clock, spec: "13-email-responses", highlight: "text",
    body: { from: cTo, to: replyTo, text: emailText }, result: { accepted: emailIssues.length === 0, problems: emailIssues } });
  const parsed = parseEmailReply(emailText), reply = router.replies.at(-1)!;
  const draft = { id: "example:resp-c", schemaVersion: SCHEMA_VERSION, requestId: request.id, providerId: C, respondedBy: { kind: "person", personId: "example:lo_carl", role: "loan_officer", nmlsId: "0000103" },
    onBehalfOf: W, status: "draft", channel: "email", entry: "extracted", respondedAt: clock,
    quotes: [indicative("example:q-c1", broker(C, "0000003"), parsed.noteRate!, parsed.apr!, parsed.discountPoints!, { lenderOfRecordId: W })] };
  const draftIssues = router.draftFromReply(reply.id, draft as never);
  const seenByAgent = router.visibleResponses(request.id).length;
  push({ kind: "message", from: ROUTER, to: ROUTER, title: "The router reads the email into a draft", channel: "router", marks: ["draft"], at: clock, spec: "13-email-responses", highlight: "status",
    note: `Pat's agent cannot see a draft. It still sees ${words[seenByAgent]} answers.`, body: { readFromEmail: parsed, response: draft }, result: { accepted: draftIssues.length === 0, problems: draftIssues } });

  at(125);
  const confirmed = call("confirm_quote_response", "emailbroker", { requestId: request.id, responseId: draft.id });
  push({ kind: "message", from: C, to: ROUTER, title: `${nameOf(C)} confirms the draft`, operation: "confirm_quote_response", channel: "portal", marks: [], at: clock, spec: "9-quote-requests-and-responses",
    highlight: "responseId", body: { requestId: request.id, responseId: draft.id }, ...confirmed });

  // ---- 4. one grid
  const listed = call("list_quote_responses", "shopper", { requestId: request.id });
  push({ kind: "message", from: AGENT, to: ROUTER, title: "The agent reads the answers", operation: "list_quote_responses", channel: "api", marks: [], at: clock, spec: "9-quote-requests-and-responses",
    highlight: "requestId", body: { requestId: request.id }, ...listed });
  const responses = (listed.result.data as { responses: { providerId: string; channel: string; assumptions?: { field: string; requested: unknown; used: unknown }[];
    quotes: { detail: { noteRate: number; apr: number; discountPoints?: number } }[] }[] }).responses;
  const rows: GridRow[] = responses.flatMap((r) => r.quotes.map((q) => ({ providerId: r.providerId, name: nameOf(r.providerId), noteRate: q.detail.noteRate, apr: q.detail.apr, points: q.detail.discountPoints ?? 0,
    paymentCents: monthlyPrincipalAndInterestCents(scenario.amountCents, q.detail.noteRate, scenario.termMonths), channel: r.channel,
    ...(r.assumptions?.length ? { assumption: r.assumptions.map((a) => `Priced a ${a.used} score. The request said ${a.requested}.`).join(" ") } : {}) })));
  push({ kind: "say", from: AGENT, text: `All ${words[responses.length]} lenders have answered, with ${words[rows.length]} options between them. These are indicative quotes, so a lender can still change them.` });
  push({ kind: "grid", title: `${cap(words[responses.length])} lenders, ${words[rows.length]} options`, amountCents: scenario.amountCents, termMonths: scenario.termMonths, rows });

  // ---- 5. Pat chooses, and only then says who they are
  push({ kind: "say", from: PAT, text: `I'll talk to ${nameOf(A)}. It priced my actual score.` });
  push({ kind: "say", from: AGENT, text: `To give ${nameOf(A)} your name, email and phone, I need your signature. It covers this lender and this request only.` });
  const claims = { id: "example:m-contact", subject: HH, personId: PAT, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true, type: "data_sharing_consent",
    providerId: A, requestId: request.id, fields: ["contact"], ssn: false };
  const consent = signMandate(claims as never, pat.privateKey, "pat-key");
  push({ kind: "message", from: PAT, to: AGENT, title: "Pat signs a consent", channel: "device", marks: ["signed", "needs_person"], at: clock, spec: "6-mandates", highlight: "providerId",
    note: "Signed with Pat's own key, with Pat present. The consent names one lender, one request and one kind of data.", body: { claims, signed: consent } });

  const contact = { people: [{ personId: PAT, role: "borrower" as const, name: { given: "Pat", family: "Shopper" },
    contacts: [{ kind: "email" as const, value: "pat@example.com", preferred: true }, { kind: "phone" as const, value: "+13125550123", textOk: true }] }] };
  const wireAtRelease = wire.length;
  const released = call("release_contact", "shopper", { requestId: request.id, providerId: A, householdRef: HH, consents: [consent], contact });
  push({ kind: "message", from: AGENT, to: ROUTER, title: `The agent releases Pat's contact details to ${nameOf(A)}`, operation: "release_contact", channel: "api", marks: ["consent", "signed"], at: clock,
    spec: "choosing-a-provider", highlight: "providerId", note: "The details pass through the router on their way to the lender.",
    body: { requestId: request.id, providerId: A, householdRef: HH, consents: [consent], contact }, ...released });
  deliveries(wireAtRelease, (to) => `${nameOf(to)} alone receives Pat's contact details`, ["consent", "signed"], "choosing-a-provider", "given");

  const refused = call("get_released_contact", "broker", { requestId: request.id }, 404);
  push({ kind: "message", from: B, to: ROUTER, title: `${nameOf(B)} asks for the contact details and is refused`, operation: "get_released_contact", channel: "api", marks: ["refused"], at: clock,
    spec: "choosing-a-provider", highlight: "requestId", body: { requestId: request.id }, ...refused });
  push({ kind: "say", from: AGENT, text: `${nameOf(A)} has your name, email and phone. ${nameOf(B)} and ${nameOf(C)} have none of them.` });

  return { slug: "three-quotes", title: "Three quotes, no name", summary: "Pat asks lenders for a mortgage quote. No lender learns who Pat is until Pat picks one.",
    schemaVersion: SCHEMA_VERSION, capabilityVersion: CAPABILITY_VERSION, records: ["quote-request", "quote-response", "signed-mandate", "event", "contact-release"],
    parties, facts: facts(), loanFields: loanFields(), castNote: "Pat's agent talks to the router for Pat. The router talks to the lenders.", ledgerNotes: ["The router is run by the service Pat's agent signs in to."], steps };
}

if (import.meta.main) console.log(JSON.stringify(record(), null, 2));
