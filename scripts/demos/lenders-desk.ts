/**
 * Demo story "A request with no name on it": a quote request as a lender receives it. A broker's loan officer takes
 * it, asks for one missing value and gets that value alone, and quotes. A bank declines with its reason. The broker
 * learns who the shopper is only when the shopper chooses it.
 *
 * This file runs the story against the reference router and provider with a fixed clock and records every message as
 * it is produced. The setting is test/routing.test.ts's, seen from the lender's side: all parties are fictional. Only
 * the `say` lines, titles and notes are written by hand, and the story stops if a step ends differently from the lines
 * around it.
 *
 *   bun run scripts/demos/lenders-desk.ts     print the recording as JSON
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { ReferenceProvider } from "../../src/protocol/reference";
import { ReferenceRouter } from "../../src/protocol/router";
import { ReferenceRegistry } from "../../src/protocol/registry";
import { signMandate } from "../../src/protocol/mandates";
import { verifyWebhook } from "../../src/protocol/events";
import { CAPABILITY_VERSION } from "../../src/protocol/protocol";
import { SCHEMA_VERSION } from "../../src/core/primitives";
import type { Principal } from "../../src/protocol/security";
import { recorder, calls, type Caller, type Mark, type Party, type Recording } from "./recorder";
import { cast } from "./cast";

const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const SLUG = "lenders-desk";

export function record(): Recording {
  let clock = "2026-11-17T15:00:00Z";
  const at = (minutes: number) => { clock = new Date(Date.parse("2026-11-17T15:00:00Z") + minutes * 60000).toISOString().replace(/\.\d{3}Z$/, "Z"); };

  // ---- the cast: a broker with a working webhook, and a bank that will decline
  const L = cast();
  const BANK = "example:inst_first_bank", BROKER = "example:inst_chicago_broker", WHOLESALE = "example:inst_wholesale", JANE = "example:lo_jane";
  const HH = "example:hh_pat", PAT = "example:pat", AGENT = "agent:muse", ROUTER = "router";
  const legalName = (id: string) => L.institutions.find((i: { id: string }) => i.id === id)?.legalName as string;
  const nameOf = (id: string) => legalName(id).replace(/,? (N\.A\.|LLC|Inc)$/, "");
  const nmlsOf = (id: string) => (L.institutions.find((i: { id: string }) => i.id === id)?.identifiers as { scheme: string; value: string }[]).find((x) => x.scheme === "nmls")?.value;
  const parties: Party[] = [
    { id: JANE, name: "Jane", role: `A loan officer at ${nameOf(BROKER)}`, side: "provider", partOf: BROKER },
    { id: AGENT, name: "A shopper's agent", role: "A shopper's own AI assistant. It speaks for the shopper, and the lenders are not told who that is", side: "shopper" },
    { id: ROUTER, name: "Router", role: "A service in the middle. Matches the request to lenders and delivers it. Any company can run one", side: "router" },
    { id: BROKER, name: nameOf(BROKER), legalName: legalName(BROKER), role: "A mortgage broker. Its systems take requests by webhook", side: "provider", nmlsId: nmlsOf(BROKER) },
    { id: BANK, name: nameOf(BANK), legalName: legalName(BANK), role: "A bank. It declines this request", side: "provider", nmlsId: nmlsOf(BANK) },
  ];
  const rel = (id: string, principalId: string, agentId: string, kind: string, scope: object = {}) => ({ id: `example:rel-${id}`, principalId, agentId, kind, scope, status: "active",
    effectiveFrom: "2026-01-01", source: kind === "employment" ? "nmls_sponsorship" : "principal_attested", verifiedAt: "2026-11-01T00:00:00Z" });
  const accepts = [{ requestType: "quote_request", verticals: ["mortgage"], purposes: ["purchase", "rate_term_refi"], states: ["IL"], loanAmountCents: { min: 10000000, max: 200000000 }, minCreditScore: 620 }];
  const profile = (id: string, host: string, over: object = {}) => ({ institutionId: id, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts,
    delivery: { webhook: { url: `https://${host}/hooks`, signing: "standard-webhooks" }, fallback: { email: [`quotes@${host}`] } }, responseChannels: ["api", "portal"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 }, ...over });

  // ---- the router and the provider in front of it, with every outbound message captured
  const secrets: Record<string, string> = { [BROKER]: "whsec_" + Buffer.from("broker-secret-0123456789").toString("base64"), [BANK]: "whsec_" + Buffer.from("bank-secret-0123456789").toString("base64") };
  const hostOwner: [string, string][] = [["broker.example", BROKER], ["bank.example", BANK]];
  const wire: { url: string; headers: Record<string, string>; body: string; at: string }[] = [];
  const pat = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const router = new ReferenceRouter({
    personKeys: { "pat-key": { key: pat.publicKey, personId: PAT, householdRef: HH } },
    profiles: [profile(BROKER, "broker.example"), profile(BANK, "bank.example", { responseChannels: ["api", "pricing_engine"] })] as never, institutions: L.institutions, licenses: L.licenses,
    relationships: [rel("w-b", WHOLESALE, BROKER, "wholesale_approval", { verticals: ["mortgage"], states: ["IL"] }), rel("b-jane", BROKER, JANE, "employment")] as never,
    products: [], webhookSecrets: secrets, now: () => clock, transport: (url, headers, body) => { wire.push({ url, headers, body, at: clock }); return 200; }, notify: () => {},
    replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example/lenders",
  });
  const agentKeys: Record<string, { key: KeyObject; agentId: string }> = {};
  const caller = (token: string, agentId: string): Caller => { const k = generateKeyPairSync("ec", { namedCurve: "P-256" }); agentKeys[`${token}-key`] = { key: k.publicKey, agentId };
    return { agentId, keyId: `${token}-key`, privateKey: k.privateKey, token }; };
  const callers: Record<string, Caller> = { shopper: caller("shopper", AGENT), broker: caller("broker", "agent:broker"), bank: caller("bank", "agent:bank") };
  const ALL = ["finance:read", "finance:apply", "finance:respond", "finance:profile"];
  const tokens: Record<string, Principal> = { shopper: { role: "shopper", subjectId: HH, scopes: ALL }, broker: { role: "provider", subjectId: BROKER, scopes: ALL }, bank: { role: "provider", subjectId: BANK, scopes: ALL } };
  const provider = new ReferenceProvider({ products: [], households: [], personKeys: {}, now: () => clock, agentKeys,
    authenticate: (h) => tokens[(h.authorization ?? "").replace("Bearer ", "")] ?? null, routing: { router, registry: new ReferenceRegistry({ now: () => clock }) } });
  const { steps, push, facts, loanFields } = recorder(parties, { identifies: (m) => m.to === ROUTER && m.from === AGENT && !!m.operation });
  const send = calls(provider, () => clock);
  /** One signed call, recorded. The story stops if it doesn't end the way the lines around it say. */
  const call = (token: string, from: string, operation: string, title: string, body: unknown, o: { spec: string; marks?: Mark[]; highlight?: string; note?: string; expect?: number }) => {
    const r = send(callers[token], operation, body), expect = o.expect ?? 200;
    if (r.httpStatus !== expect || (expect === 200 && r.result.status !== "ok")) throw new Error(`${SLUG}: the story says ${operation} ends ${expect}, and it ended ${r.httpStatus} ${r.result.status ?? ""}: ${JSON.stringify(r.result).slice(0, 300)}`);
    push({ kind: "message", from, to: ROUTER, title, operation, channel: "api", marks: o.marks ?? [], at: clock, spec: o.spec, highlight: o.highlight, note: o.note, body, ...r });
    return r.result;
  };
  /** Webhooks sent since `from`, as messages, each checked against its receiver's secret as the receiver would. */
  const deliveries = (from: number, title: (to: string, type: string) => string | undefined, marks: Mark[], spec: string, highlight?: string, note?: string) => {
    for (const w of wire.slice(from)) {
      const to = hostOwner.find(([h]) => w.url.includes(h))![1], event = JSON.parse(w.body) as { type: string };
      const t = title(to, event.type);
      if (!t) continue;
      if (!verifyWebhook(secrets[to], w.headers, w.body, Math.floor(Date.parse(w.at) / 1000))) throw new Error(`${SLUG}: the webhook to ${to} does not verify`);
      push({ kind: "message", from: ROUTER, to, title: t, channel: "webhook", marks, at: w.at, spec, highlight, note, body: event, headers: { ...w.headers, "sent-to": w.url }, httpStatus: 200 });
    }
  };

  // ---- 1. the request arrives
  const scenario = { id: "example:sc-desk", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" }, amountCents: 40000000, termMonths: 360,
    creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 50000000 }] };
  const request = { id: "example:qr-desk", schemaVersion: SCHEMA_VERSION, scenario, routing: { mode: "matched", maxProviders: 2 }, createdAt: clock, respondBy: "2026-11-18T15:00:00Z" };
  call("shopper", AGENT, "create_quote_request", "Somewhere, a shopper's agent sends a quote request", { request }, { spec: "9-quote-requests-and-responses", marks: ["anonymous"], highlight: "amountCents" });
  const arrived = wire.length;
  deliveries(0, (to, type) => to === BROKER && type === "quote_request.created" ? `The request reaches ${nameOf(BROKER)} by signed webhook` : undefined, ["anonymous", "signed"], "12-events-and-webhooks", "amountCents",
    "This is all the broker has: the loan's details and a deadline. There is no name, and no way to reach the shopper. The broker checks the signature with a secret it shares with the router.");
  wire.splice(arrived);   // nothing new was sent; the bank's copy is shown next
  deliveries(0, (to, type) => to === BANK && type === "quote_request.created" ? `The same request reaches ${nameOf(BANK)}` : undefined, ["anonymous", "signed"], "12-events-and-webhooks", "amountCents");
  push({ kind: "say", from: JANE, text: "A $400,000 purchase in Illinois, 742 score. I'll take it." });
  at(4);
  const assigned = call("broker", BROKER, "assign_quote_request", `${nameOf(BROKER)} says who has the request`, { requestId: request.id, personId: JANE }, { spec: "9-quote-requests-and-responses", highlight: "personId",
    note: "The router checks that the person works for the broker and is licensed in the state. The shopper's agent can then see who is handling the request." });
  if ((assigned.data as { personId?: string }).personId !== JANE) throw new Error(`${SLUG}: the request is not assigned to the loan officer`);

  // ---- 2. one question, and only its answer
  push({ kind: "say", from: JANE, text: "I can't price it without the number of units." });
  at(9);
  const ask = { id: "example:resp-desk-ask", schemaVersion: SCHEMA_VERSION, requestId: request.id, providerId: BROKER, respondedBy: { kind: "person", personId: JANE, role: "loan_officer", nmlsId: "0000101" }, onBehalfOf: WHOLESALE,
    status: "needs_info", channel: "portal", entry: "manual", respondedAt: clock,
    requests: [{ key: "units", stage: "pre_quote", kind: "field", field: "units", reason: "Need the number of units to price", requestedOf: "borrower", status: "open", history: [{ status: "open", at: clock, by: "provider" }] }] };
  call("broker", BROKER, "submit_quote_response", `${nameOf(BROKER)} asks for one value`, { response: ask }, { spec: "requests-and-conditions", highlight: "field",
    note: "The question names a field from the dictionary. Before a shopper has chosen a lender, a lender can ask only for the kind of fact a scenario holds." });
  at(15);
  const answered = router.answerRequest(request.id, ask.id, "units", { units: 1 }, AGENT);
  if (answered.length) throw new Error(`${SLUG}: the answer was refused: ${answered.join("; ")}`);
  const refusedExtra = router.answerRequest(request.id, ask.id, "units", { units: 1, email: "pat@example.com" }, AGENT);
  if (!refusedExtra.some((x) => x.includes("only units"))) throw new Error(`${SLUG}: an answer carrying more than was asked is no longer refused`);
  const fulfilled = router.responses.get(request.id)!.find((x) => x.id === ask.id)!.requests[0];
  push({ kind: "message", from: AGENT, to: BROKER, title: "The shopper's agent answers with that value and nothing else", channel: "api", marks: ["anonymous"], at: clock, spec: "requests-and-conditions", highlight: "units",
    note: "The router takes only the value asked for. An answer that also carried an email address would be refused.", body: { scenario: { units: 1 }, request: fulfilled } });

  // ---- 3. the quote, and a decline
  push({ kind: "say", from: JANE, text: "One unit. I can quote that." });
  at(40);
  const quoteBase = { ...load("quote.json").valid.find((c: { name: string }) => c.name === "providerQuote").record, expiresAt: "2026-12-31T00:00:00Z" };
  const quote = { ...quoteBase, id: "example:q-desk-1", kind: "indicative", applicationId: undefined, scenarioId: scenario.id, lenderOfRecordId: WHOLESALE,
    provider: { institutionId: BROKER, kindAtQuote: "mortgage_broker", role: "broker", channel: "wholesale_broker", affiliated: false, nmlsId: "0000001" }, documents: [], commitment: undefined,
    disclosures: [{ code: "indicative_not_binding" }], headline: { value: 5.9, unit: "pct", basis: "apr" }, detail: { family: "financing", noteRate: 5.75, apr: 5.9, aprMethod: "reg_z_actuarial", discountPoints: 0.25 } };
  call("broker", BROKER, "submit_quote_response", `${nameOf(BROKER)} quotes`, { response: { id: "example:resp-desk-quote", schemaVersion: SCHEMA_VERSION, requestId: request.id, providerId: BROKER,
    respondedBy: { kind: "person", personId: JANE, role: "loan_officer", nmlsId: "0000101" }, onBehalfOf: WHOLESALE, supersedes: ask.id, status: "quoted", channel: "portal", entry: "manual", respondedAt: clock, quotes: [quote] } },
    { spec: "9-quote-requests-and-responses", highlight: "indicative_not_binding", note: "An indicative quote is the lender's real pricing and is not binding. It must say so, and it cannot hold a lock." });
  at(52);
  call("bank", BANK, "submit_quote_response", `${nameOf(BANK)} declines, and says why`, { response: { id: "example:resp-desk-decline", schemaVersion: SCHEMA_VERSION, requestId: request.id, providerId: BANK,
    respondedBy: { kind: "system", systemId: "bank-ppe" }, status: "declined", channel: "api", entry: "manual", respondedAt: clock, quotes: [], decline: { reasonCodes: ["capacity"], note: "Not taking new purchase requests this week." } } },
    { spec: "9-quote-requests-and-responses", highlight: "reasonCodes", note: "A decline must carry a reason from a fixed list, so the shopper's agent can tell a full pipeline from a loan that does not fit." });

  // ---- 4. chosen: only now does the broker learn who the shopper is
  at(180);
  const consent = signMandate({ id: "example:m-desk-contact", subject: HH, personId: PAT, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true, type: "data_sharing_consent",
    providerId: BROKER, requestId: request.id, fields: ["contact"], ssn: false } as never, pat.privateKey, "pat-key");
  const contact = { people: [{ personId: PAT, role: "borrower" as const, name: { given: "Pat", family: "Shopper" },
    contacts: [{ kind: "email" as const, value: "pat@example.com", preferred: true }, { kind: "phone" as const, value: "+13125550123", textOk: true }] }] };
  const wireAtRelease = wire.length;
  call("shopper", AGENT, "release_contact", `The shopper chooses ${nameOf(BROKER)}`, { requestId: request.id, providerId: BROKER, householdRef: HH, consents: [consent], contact },
    { spec: "choosing-a-provider", marks: ["consent", "signed"], highlight: "providerId", note: "The shopper signed a consent that names this broker and this request." });
  deliveries(wireAtRelease, (to, type) => to === BROKER && type === "contact.released" ? `${nameOf(BROKER)} learns who the shopper is` : undefined, ["consent", "signed"], "choosing-a-provider", "given",
    "Three hours after the request arrived, and only because the shopper chose this broker.");
  if (wire.slice(wireAtRelease).some((w) => w.url.includes("bank.example") && w.body.includes("pat@example.com"))) throw new Error(`${SLUG}: the bank was sent the contact details`);
  push({ kind: "say", from: JANE, text: "Pat chose us. Now I can call." });

  return { slug: SLUG, title: "A request with no name on it", summary: "A quote request as a lender receives it. The lender prices a loan, and learns who the shopper is only if the shopper chooses it.",
    schemaVersion: SCHEMA_VERSION, capabilityVersion: CAPABILITY_VERSION, records: ["quote-request", "quote-response", "event", "provider-profile"], parties, facts: facts(), loanFields: loanFields(), castNote: "The agent talks to the router for a shopper. The router talks to the lenders, and Jane answers for one of them.",
    ledgerNotes: ["The router is run by the service the shopper's agent signs in to."], steps };
}

if (import.meta.main) console.log(JSON.stringify(record(), null, 2));
