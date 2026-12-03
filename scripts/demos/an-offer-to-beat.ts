/**
 * Demo story "An offer to beat": Pat has one lender's Loan Estimate and asks a broker to beat it. The request is not
 * anonymous: the broker gets Pat's application and the Loan Estimate, under a consent Pat signs. The broker answers
 * with a Loan Estimate of its own, the two are compared line by line, and the first lender is not told.
 *
 * This file runs the story against the reference router and provider with a fixed clock, and records every message as
 * it is produced. It follows test/competing.test.ts, with one borrower. Every party is fictional. Each lender's rate,
 * charges and credits are the story's own inputs; the payments, the APRs and every total are computed from them. Only
 * the `say` lines, titles and notes are written by hand, and the story stops with an error if a step does not end the
 * way those lines describe.
 *
 *   bun run scripts/demos/an-offer-to-beat.ts     print the recording as JSON
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { ReferenceProvider } from "../../src/protocol/reference";
import { ReferenceRouter } from "../../src/protocol/router";
import { ReferenceRegistry } from "../../src/protocol/registry";
import { signMandate, canonicalHash, type MandateClaimsT } from "../../src/protocol/mandates";
import { LoanEstimateFigures, totals, type LoanEstimateFiguresT } from "../../src/protocol/competing";
import { verifyWebhook } from "../../src/protocol/events";
import { monthlyPrincipalAndInterestCents } from "../../src/engine/options";
import { CAPABILITY_VERSION } from "../../src/protocol/protocol";
import { SCHEMA_VERSION } from "../../src/core/primitives";
import type { Principal } from "../../src/protocol/security";
import { recorder, calls, whatIf, type Caller, type Mark, type Party, type Recording, type WhatIf, type CompareLine } from "./recorder";
import { cast, PUBLISHER_NAME } from "./cast";

const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const SLUG = "an-offer-to-beat";
const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

export function record(): Recording {
  let clock = "2026-11-17T15:00:00Z";

  // ---- the cast
  const L = cast();
  const BANK = "example:inst_first_bank", BROKER = "example:inst_chicago_broker", PUBLISHER = "example:pub_market", HH = "example:hh_pat", PAT = "example:pat", AGENT = "agent:muse";
  const inst = (id: string) => L.institutions.find((i: { id: string }) => i.id === id) as { legalName: string; identifiers: { scheme: string; value: string }[] };
  const nameOf = (id: string) => inst(id).legalName.replace(/,? (N\.A\.|LLC|Inc)$/, ""), nmlsOf = (id: string) => inst(id).identifiers.find((x) => x.scheme === "nmls")!.value;
  const bankName = nameOf(BANK), brokerName = nameOf(BROKER);
  const parties: Party[] = [
    { id: PAT, name: "Pat", role: `Buying a home. Has a Loan Estimate from ${bankName}`, side: "shopper" },
    { id: AGENT, name: "Pat's agent", role: "Pat's own AI assistant. It speaks for Pat", side: "shopper" },
    { id: PUBLISHER, name: PUBLISHER_NAME, role: "The service Pat's agent signs in to. It holds Pat's application and documents, and passes requests to the lender Pat chooses", side: "router", holdsRecord: true },
    { id: BANK, name: bankName, legalName: inst(BANK).legalName, role: "The lender that issued the Loan Estimate. No message in this story is sent to it", side: "provider", nmlsId: nmlsOf(BANK), holdsRecord: true },
    { id: BROKER, name: brokerName, legalName: inst(BROKER).legalName, role: "A mortgage broker Pat asks to beat the Loan Estimate", side: "provider", nmlsId: nmlsOf(BROKER) },
  ];

  // ---- the figures. Rates, charges and credits are inputs. The payment is computed from the rate, and the APR is the
  // rate at which the payments are worth the amount financed: here the loan less sections A and B, a simplification.
  const LOAN = 42000000, PRICE = 52500000, MONTHS = 360;
  const aprPct = (amountFinancedCents: number, paymentCents: number) => {
    let lo = 0, hi = 0.05;
    for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2, pv = paymentCents * (1 - (1 + m) ** -MONTHS) / m; pv > amountFinancedCents ? (lo = m) : (hi = m); }
    return Math.round(((lo + hi) / 2) * 12 * 100 * 1000) / 1000;
  };
  const figures = (rate: number, s: { A: number; B: number; C: number }, credits = 0): LoanEstimateFiguresT => {
    const pi = monthlyPrincipalAndInterestCents(LOAN, rate, MONTHS), sections = { ...s, E: 45000, F: 380000, G: 290000, H: 150000 };
    return LoanEstimateFigures.parse({ loanAmountCents: LOAN, termMonths: MONTHS, product: "30 Year Fixed Rate", loanType: "conventional", purpose: "purchase", noteRate: rate, apr: aprPct(LOAN - s.A - s.B, pi),
      monthlyPrincipalInterestCents: pi, rateLockedUntil: "2026-12-30T00:00:00Z", sections, lenderCreditsCents: credits, cashToCloseCents: PRICE - LOAN + totals({ sections, lenderCreditsCents: credits }).J });
  };
  const bankFigures = figures(6.5, { A: 210000, B: 95000, C: 180000 }), brokerFigures = figures(6.25, { A: 150000, B: 95000, C: 180000 }, 50000);

  // ---- the router and the provider in front of it, with every outbound message captured
  const { steps, push, facts, loanFields } = recorder(parties, { facts: ["Loan details", "Name", "Email", "Phone", "Income", "Assets", "Credit", "Property details", "Social Security number", "Another lender's Loan Estimate"] });
  const SECRETS: Record<string, string> = { [BROKER]: "broker-secret-0123456789", [BANK]: "bank-secret-0123456789" };
  const hostOwner: [string, string][] = [["broker.example", BROKER], ["bank.example", BANK]];
  const wire: { url: string; headers: Record<string, string>; body: string; at: string }[] = [], notes: { to: string; subject: string; body: string; at: string }[] = [];
  const pat = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const profile = (id: string, host: string, types: string[]) => ({ institutionId: id, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts: types.map((requestType) => ({ requestType, verticals: ["mortgage"], states: ["IL"] })),
    delivery: { webhook: { url: `https://${host}/hooks`, signing: "standard-webhooks" }, fallback: { email: [`quotes@${host}`] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } });
  const router = new ReferenceRouter({
    profiles: [profile(BROKER, "broker.example", ["application", "competing_offer"]), profile(BANK, "bank.example", ["application"])] as never,
    institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: SECRETS, personKeys: { "pat-key": { key: pat.publicKey, personId: PAT, householdRef: HH } },
    now: () => clock, transport: (url, headers, body) => { wire.push({ url, headers, body, at: clock }); return 200; }, notify: (_c, to, subject, body) => { notes.push({ to, subject, body, at: clock }); },
    replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
  });
  const tokens: Record<string, Principal> = { shopper: { role: "shopper", subjectId: HH, scopes: ["finance:read", "finance:apply"] }, broker: { role: "provider", subjectId: BROKER, scopes: ["finance:read", "finance:respond"] } };
  const agentKeys: Record<string, { key: KeyObject; agentId: string }> = {};
  const caller = (token: string, agentId: string): Caller => { const k = generateKeyPairSync("ec", { namedCurve: "P-256" }); agentKeys[`${token}-key`] = { key: k.publicKey, agentId };
    return { agentId, keyId: `${token}-key`, privateKey: k.privateKey, token }; };
  const callers = { shopper: caller("shopper", AGENT), broker: caller("broker", "agent:broker") };
  const provider = new ReferenceProvider({ products: [], households: [], personKeys: {}, now: () => clock, agentKeys,
    authenticate: (h) => tokens[(h.authorization ?? "").replace("Bearer ", "")] ?? null, routing: { router, registry: new ReferenceRegistry({ now: () => clock }) } });

  const send = calls(provider, () => clock), aside = calls(provider, () => clock, "whatif-");
  const SPEC = "offers-to-beat";
  type Who = keyof typeof callers;
  type Opts = { marks?: Mark[]; highlight?: string; note?: string; whatIfs?: (() => WhatIf)[] };
  /** One signed call, recorded. The story stops unless it ends ok. `whatIfs` are played first. */
  const call = (who: Who, operation: string, title: string, body: Record<string, unknown>, o: Opts = {}) => {
    const whatIfs = o.whatIfs?.map((play) => play());
    const r = send(callers[who], operation, body);
    if (r.result.status !== "ok") throw new Error(`${SLUG}: the story says ${operation} ends ok, and it ended ${r.result.status ?? `HTTP ${r.httpStatus}`}: ${JSON.stringify(r.result.messages ?? r.result).slice(0, 300)}`);
    push({ kind: "message", from: who === "broker" ? BROKER : AGENT, to: PUBLISHER, title, operation, channel: "api", marks: o.marks ?? [], at: clock, spec: SPEC, highlight: o.highlight, note: o.note, body, ...r, ...(whatIfs ? { whatIfs } : {}) });
    return r.result;
  };
  const instead = (who: Who, question: string, because: RegExp, operation: string, body: Record<string, unknown>, note?: string) => () => whatIf(SLUG, question, "refused", because, operation, body, aside(callers[who], operation, body), note);
  /** The webhooks sent since `from`, as messages. Each must verify with its receiver's secret, and none may go to the lender that issued the Loan Estimate. */
  const delivered = (from: number, card: Record<string, { title: string; highlight?: string; note?: string; marks?: Mark[] }>) => {
    for (const w of wire.slice(from)) {
      const to = hostOwner.find(([h]) => w.url.includes(h))![1], body = JSON.parse(w.body) as { type: string };
      if (to === BANK) throw new Error(`${SLUG}: ${bankName} was sent ${body.type}`);
      if (!verifyWebhook(SECRETS[to], w.headers, w.body, Math.floor(Date.parse(w.at) / 1000))) throw new Error(`${SLUG}: the webhook to ${to} does not verify`);
      const c = card[body.type];
      if (!c) throw new Error(`${SLUG}: the story has no card for ${body.type}`);
      push({ kind: "message", from: PUBLISHER, to, title: c.title, channel: "webhook", marks: c.marks ?? ["signed"], at: w.at, spec: "12-events-and-webhooks", highlight: c.highlight, note: c.note, body, headers: { ...w.headers, "sent-to": w.url }, httpStatus: 200 });
    }
  };
  /** What the publisher told Pat since `from`, as messages. */
  const told = (from: number, title: string, note?: string) => {
    const mine = notes.slice(from);
    if (mine.length !== 1) throw new Error(`${SLUG}: expected one notice to Pat, and there were ${mine.length}`);
    push({ kind: "message", from: PUBLISHER, to: PAT, title, channel: "email", marks: [], at: mine[0].at, spec: SPEC, highlight: "subject", note, body: mine[0] });
    return mine[0];
  };
  let mandates = 0;
  const mandate = (claims: Record<string, unknown>) => ({ id: `example:m-${++mandates}`, subject: HH, personId: PAT, agentId: AGENT, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true, ...claims });
  const asideMandate = (claims: Record<string, unknown>) => signMandate(mandate(claims) as MandateClaimsT, pat.privateKey, "pat-key");

  // ---- before the story: Pat's application with the bank, and the bank's Loan Estimate, both held by the publisher
  const APP = "example:app-beat", LE = "example:doc-le-bank", OFFER = "example:co-1";
  const sha = (document: string, f: LoanEstimateFiguresT) => canonicalHash({ document, figures: f });   // stands in for the hash of the document's bytes
  const leHash = sha("loan-estimate-bank", bankFigures);
  const fields = ["contact", "income", "assets", "credit", "property"];
  const application = { id: APP, schemaVersion: SCHEMA_VERSION, householdRef: HH, applicants: [{ personId: PAT, role: "primary" }], scenarioRef: "example:sc-beat", providerId: BANK,
    consent: { fields, grantedAt: "2026-11-10T15:00:00Z", ssn: true }, export: { format: "mismo_3_4", documentRef: "example:doc-application" }, deliveredAt: "2026-11-10T15:00:00Z", status: "delivered", events: [{ status: "delivered", at: "2026-11-10T15:00:00Z", by: "publisher" }] };
  const held = router.holdDocument({ id: LE, schemaVersion: SCHEMA_VERSION, kind: "loan_estimate", issuedBy: BANK, people: [PAT], periodOrDate: "2026-11-16", receivedAt: "2026-11-16T15:00:00Z", sha256: leHash,
    storageRef: `vault://${LE}`, sensitivity: "sensitive", contentType: "application/pdf" }, HH);
  if (held.length) throw new Error(`${SLUG}: the Loan Estimate could not be held: ${held.join("; ")}`);
  router.setAlertChannels(PAT, HH, [{ kind: "email", to: "pat@home.example" }] as never);

  // ---- 1. Pat asks whether anyone can do better
  const rate = (f: LoanEstimateFiguresT) => `${f.noteRate.toFixed(3)}%`;
  push({ kind: "say", from: PAT, text: `${bankName} sent me a Loan Estimate at ${rate(bankFigures)}. Can anyone do better?` });
  push({ kind: "say", from: AGENT, text: `I can ask ${brokerName}. This request can't be anonymous: to answer with a Loan Estimate of their own, they need your application. They would get your application and ${bankName}'s Loan Estimate. ${bankName} would not be told.` });
  const terms = { type: "data_sharing_consent", providerId: BROKER, applicationId: APP, fields, ssn: true, documents: { ids: [LE] } };
  const full = mandate(terms), consent = signMandate(full as MandateClaimsT, pat.privateKey, "pat-key");
  push({ kind: "message", from: PAT, to: AGENT, title: "Pat signs a consent to share the application and the Loan Estimate", channel: "device", marks: ["signed", "needs_person", "consent"], at: clock, spec: "6-mandates", highlight: "documents",
    note: "The consent names the lender, the application and the Loan Estimate.", body: { claims: full, signed: consent } });
  const request = { id: OFFER, schemaVersion: SCHEMA_VERSION, householdRef: HH, applicationId: APP, providerId: BROKER, createdAt: clock, respondBy: "2026-11-19T15:00:00Z",
    offer: { documentId: LE, sha256: leHash, issuer: { institutionId: BANK, name: bankName, nmlsId: nmlsOf(BANK) }, figures: bankFigures } };
  let sentBefore = wire.length, toldBefore = notes.length;
  call("shopper", "request_competing_offer", `The agent asks ${brokerName} to beat the Loan Estimate`, { request, consents: [consent], application }, { marks: ["consent", "signed"], highlight: "respondBy",
    note: "The request names one lender and a deadline. It carries the application, because the broker does not hold it yet.",
    whatIfs: [
      instead("shopper", "What if the consent had not named the Loan Estimate?", /doesn't name the Loan Estimate/, "request_competing_offer", { request: { ...request, id: "example:co-unnamed" }, consents: [asideMandate({ ...terms, documents: undefined })], application }),
      instead("shopper", "What if the consent had been signed without Pat there?", /present/, "request_competing_offer", { request: { ...request, id: "example:co-absent" }, consents: [asideMandate({ ...terms, humanPresent: false })], application }),
      instead("shopper", `What if the agent had asked ${bankName} to beat its own Loan Estimate?`, /the lender.s own Loan Estimate/, "request_competing_offer", { request: { ...request, id: "example:co-own", providerId: BANK }, consents: [asideMandate({ ...terms, providerId: BANK })], application }),
    ] });
  delivered(sentBefore, {
    "application.delivered": { title: `${brokerName} is told it has an application to fetch`, highlight: "fetch", note: "The event carries a link. The application is fetched through the API and is never sent in an event." },
    "documents.shared": { title: `${brokerName} is told a document was shared with it`, highlight: "fetch" },
    "competing_offer.requested": { title: `${brokerName} receives the offer to beat`, highlight: "provenance", note: "The Loan Estimate goes whole, with its hash and its issuer. The publisher received it from the issuer, so it tells the broker the two match." },
  });
  const fetched = router.getApplication(BROKER, APP);
  if (!fetched) throw new Error(`${SLUG}: the broker cannot read the application it was told about`);
  push({ kind: "message", from: PUBLISHER, to: BROKER, title: `${brokerName} fetches the application`, channel: "api", marks: ["consent"], at: clock, spec: SPEC, highlight: "fields",
    note: "This is the application as the reference router gives it to the broker. It records what the application was assembled from, and the table reads that.", body: { application: fetched } });
  told(toldBefore, `Pat is told who now has the Loan Estimate`);

  // ---- 2. the broker answers with a Loan Estimate of its own
  clock = "2026-11-18T16:00:00Z";
  const base = structuredClone(load("quote.json").valid.find((c: { name: string }) => c.name === "providerQuoteWithLoanEstimate").record);
  const quote = (f: LoanEstimateFiguresT, hash: string) => ({ ...base, id: "example:q-broker-beat", applicationId: APP, scenarioId: application.scenarioRef, createdAt: clock, expiresAt: "2026-11-25T00:00:00Z",
    detail: { ...base.detail, noteRate: f.noteRate, apr: f.apr, buydown: undefined, totalLoanCostsCents: totals(f).D, cashToCloseCents: f.cashToCloseCents }, paymentSchedule: undefined, headline: { ...base.headline, value: f.apr },
    loanEstimate: { ...base.loanEstimate, issuedAt: clock, deliveredAt: clock },
    disclosures: base.disclosures.map((d: { documentId?: string }) => d.documentId === base.loanEstimate.documentId ? { ...d, contentHash: hash } : d) });
  const answer = (hash: string) => ({ response: { requestId: OFFER, providerId: BROKER, outcome: "loan_estimate", quote: quote(brokerFigures, hash), figures: brokerFigures, respondedAt: clock } });
  toldBefore = notes.length;
  call("broker", "respond_competing_offer", `${brokerName} answers with its own Loan Estimate`, answer(sha("loan-estimate-broker", brokerFigures)), { highlight: "outcome",
    note: "The answer is a quote of the broker's own, on Pat's application. Its rate and APR must be the figures it states.",
    whatIfs: [instead("broker", `What if the broker had sent back ${bankName}'s Loan Estimate as its own?`, /answers with its own/, "respond_competing_offer", answer(leHash), "Here the answer's Loan Estimate has the same hash as the one the broker was shown.")] });
  told(toldBefore, "Pat is told the broker answered");

  // ---- 3. side by side
  const got = call("shopper", "get_competing_offer", "The agent reads the two offers side by side", { competingOfferId: OFFER }, { highlight: "summary" });
  const cmp = (got.data as { status: string; provenance: string; comparison?: { comparable: boolean; differences: string[]; summary: string; lines: CompareLine[] } });
  if (cmp.status !== "answered" || !cmp.comparison) throw new Error(`${SLUG}: the offer is ${cmp.status}, with no comparison`);
  push({ kind: "comparison", title: "The two Loan Estimates, line by line", offeredBy: BANK, answeredBy: BROKER, ...cmp.comparison });
  const line = (key: string) => cmp.comparison!.lines.find((l) => l.key === key)!;
  const same = ["E", "F", "G", "H"].every((k) => line(k).delta === 0);
  if (!cmp.comparison.comparable || line("noteRate").better !== "answer" || line("A").delta >= 0 || line("lenderCredits").delta <= 0 || line("J").delta >= 0 || !same || !cmp.comparison.summary.includes("beats"))
    throw new Error(`${SLUG}: the comparison no longer reads the way the agent describes it: ${JSON.stringify(cmp.comparison.lines.map((l) => [l.key, l.delta]))}`);
  push({ kind: "say", from: AGENT, text: `${brokerName} answered at ${rate(brokerFigures)}, against ${bankName}'s ${rate(bankFigures)}. Their origination charges are ${dollars(-line("A").delta)} lower and they add a ${dollars(line("lenderCredits").delta)} credit, so total closing costs are ${dollars(-line("J").delta)} lower. Taxes, prepaids and escrow are the same on both.` });

  // ---- 4. who has seen it
  const shares = router.loanEstimateShares(HH);
  if (shares.length !== 1 || shares[0].providerId !== BROKER) throw new Error(`${SLUG}: the record of who has seen the Loan Estimate is not one lender, the broker`);
  if (wire.some((w) => w.url.includes("bank.example"))) throw new Error(`${SLUG}: ${bankName} was sent something`);
  push({ kind: "message", from: PUBLISHER, to: PUBLISHER, title: "The publisher's record of who has seen the Loan Estimate", channel: "router", marks: [], at: clock, spec: SPEC, highlight: "providerId",
    note: "The holder keeps a record of every lender each Loan Estimate went to.", body: { shares: shares.map((s) => ({ ...s, name: inst(s.providerId).legalName })) } });
  push({ kind: "say", from: AGENT, text: `${bankName} was not told. Your record shows one lender has seen its Loan Estimate: ${brokerName}.` });

  return { slug: SLUG, title: "An offer to beat", summary: "Pat asks a broker to beat one lender's Loan Estimate. The broker answers with its own, the two are compared line by line, and the first lender is not told.",
    schemaVersion: SCHEMA_VERSION, capabilityVersion: CAPABILITY_VERSION, records: ["competing-offer-request", "competing-offer-response", "signed-mandate", "quote"], parties, facts: facts(), loanFields: loanFields(),
    ledgerNotes: [`${PUBLISHER_NAME} is not in the table. It is the service Pat's agent signs in to, and it held Pat's application before this story began.`,
      `${bankName} is not in the table either. It has held Pat's application since before this story began, and no message in this story is sent to it.`,
      `For ${brokerName}, the table shows what the application it fetched was assembled from.`], steps };
}

if (import.meta.main) console.log(JSON.stringify(record(), null, 2));
