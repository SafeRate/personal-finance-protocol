/**
 * Demo story "Is this letter real?": Pat is preapproved by a broker, asks for a letter that states one offer, and the
 * seller's agent checks that letter without an account. The letter says the offer price, so the seller never sees how
 * much more Pat could borrow.
 *
 * This file runs the story against the reference router and provider with a fixed clock, and records every message as
 * it is produced. It follows test/prequal.test.ts, with one borrower. Every party is fictional, and the amounts the
 * broker approves are the story's own inputs. Only the `say` lines, titles and notes are written by hand, and the story
 * stops with an error if a step does not end the way those lines describe.
 *
 *   bun run scripts/demos/is-this-letter-real.ts     print the recording as JSON
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { ReferenceProvider } from "../../src/protocol/reference";
import { ReferenceRouter } from "../../src/protocol/router";
import { ReferenceRegistry, keysFromManifest, RecordKey } from "../../src/protocol/registry";
import { signMandate, type MandateClaimsT } from "../../src/protocol/mandates";
import { signLetter } from "../../src/protocol/prequal";
import { generateMlDsa } from "../../src/protocol/signatures";
import { verifyWebhook } from "../../src/protocol/events";
import { CAPABILITY_VERSION } from "../../src/protocol/protocol";
import { SCHEMA_VERSION } from "../../src/core/primitives";
import type { Principal } from "../../src/protocol/security";
import { recorder, calls, whatIf, type Caller, type Mark, type Party, type Recording, type WhatIf } from "./recorder";
import { cast, PUBLISHER_NAME } from "./cast";

const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const SLUG = "is-this-letter-real";
const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

export function record(): Recording {
  let clock = "2026-11-17T15:00:00Z";

  // ---- the cast
  const L = cast();
  const BROKER = "example:inst_chicago_broker", PUBLISHER = "example:pub_market", SELLER = "example:listing_agent", HH = "example:hh_pat", PAT = "example:pat", AGENT = "agent:muse";
  const broker = L.institutions.find((i: { id: string }) => i.id === BROKER) as { legalName: string; identifiers: { scheme: string; value: string }[] };
  const brokerName = broker.legalName.replace(/,? (N\.A\.|LLC|Inc)$/, ""), brokerNmls = broker.identifiers.find((x) => x.scheme === "nmls")!.value;
  const parties: Party[] = [
    { id: PAT, name: "Pat", role: "Making an offer on a house", side: "shopper" },
    { id: AGENT, name: "Pat's agent", role: "Pat's own AI assistant. It speaks for Pat", side: "shopper" },
    { id: PUBLISHER, name: PUBLISHER_NAME, role: "The service Pat's agent signs in to. It holds Pat's records and passes requests to the lender Pat chooses", side: "router", holdsRecord: true },
    { id: BROKER, name: brokerName, legalName: broker.legalName, role: "A mortgage broker. It preapproves Pat and signs the letter", side: "provider", nmlsId: brokerNmls },
    { id: SELLER, name: "The seller's agent", role: "Works for the seller of the house. Has no account with the publisher", side: "provider" },
  ];

  // ---- the router and the provider in front of it, with every outbound message captured
  const { steps, push, facts, loanFields } = recorder(parties, { facts: ["Name", "Email", "Phone", "Income", "Assets", "Credit", "Social Security number", "Offer price", "The most the lender would lend"] });
  const SECRET = "broker-secret-0123456789";
  const wire: { url: string; headers: Record<string, string>; body: string; at: string }[] = [];
  // the broker signs hybrid, ES256 and ML-DSA-65, as every signature must from 0.68.0
  const brokerPq = generateMlDsa("ML-DSA-65"), BROKER_PQ = [{ key: brokerPq.secretKey, kid: "broker-pq-1" }];
  const pat = generateKeyPairSync("ec", { namedCurve: "P-256" }), brokerKey = generateKeyPairSync("ec", { namedCurve: "P-256" }), strangerKey = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = (k: KeyObject) => { const j = k.export({ format: "jwk" }) as { x: string; y: string }; return { kty: "EC" as const, crv: "P-256" as const, x: j.x, y: j.y }; };
  const profile = { institutionId: BROKER, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry",
    accepts: [{ requestType: "quote_request", verticals: ["mortgage"], purposes: ["purchase"], states: ["IL"], loanAmountCents: { min: 10000000, max: 200000000 }, minCreditScore: 620 }],
    delivery: { webhook: { url: "https://broker.example/hooks", signing: "standard-webhooks" }, fallback: { email: ["quotes@broker.example"] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } };
  const router = new ReferenceRouter({
    profiles: [profile] as never, institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { [BROKER]: SECRET },
    personKeys: { "pat-key": { key: pat.publicKey, personId: PAT, householdRef: HH } },
    // the keys the broker's own domain lists: a letter is checked against these
    providerKeys: { [BROKER]: { keys: keysFromManifest([RecordKey.parse({ kid: "broker-1", jwk: jwk(brokerKey.publicKey) }), RecordKey.parse({ kid: "broker-pq-1", jwk: brokerPq.jwk })]) } },
    now: () => clock, transport: (url, headers, body) => { wire.push({ url, headers, body, at: clock }); return 200; }, notify: () => undefined,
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
  type Who = keyof typeof callers | "anyone";
  type Opts = { spec?: string; marks?: Mark[]; highlight?: string; note?: string; whatIfs?: (() => WhatIf)[] };
  const SPEC = "prequalification-and-preapproval";
  /** One call, recorded: signed by its caller, or open. The story stops unless it ends ok. `whatIfs` are played first. */
  const call = (who: Who, from: string, operation: string, title: string, body: Record<string, unknown>, o: Opts = {}) => {
    const whatIfs = o.whatIfs?.map((play) => play());
    const r = send(who === "anyone" ? who : callers[who], operation, body);
    if (r.result.status !== "ok") throw new Error(`${SLUG}: the story says ${operation} ends ok, and it ended ${r.result.status ?? `HTTP ${r.httpStatus}`}: ${JSON.stringify(r.result.messages ?? r.result).slice(0, 300)}`);
    push({ kind: "message", from, to: PUBLISHER, title, operation, channel: "api", marks: o.marks ?? [], at: clock, spec: o.spec ?? SPEC, highlight: o.highlight, note: o.note, body, ...r, ...(whatIfs ? { whatIfs } : {}) });
    return r.result;
  };
  const instead = (who: Who, question: string, outcome: WhatIf["outcome"], because: RegExp, operation: string, body: Record<string, unknown>, note?: string) => () =>
    whatIf(SLUG, question, outcome, because, operation, body, aside(who === "anyone" ? who : callers[who], operation, body), note);
  /** The webhooks sent since `from`, as messages. Each must verify with the broker's secret. */
  const delivered = (from: number, title: string, highlight: string, note: string) => {
    for (const w of wire.slice(from)) {
      if (!verifyWebhook(SECRET, w.headers, w.body, Math.floor(Date.parse(w.at) / 1000))) throw new Error(`${SLUG}: the webhook to the broker does not verify`);
      push({ kind: "message", from: PUBLISHER, to: BROKER, title, channel: "webhook", marks: ["signed"], at: w.at, spec: "12-events-and-webhooks", highlight, note, body: JSON.parse(w.body), headers: { ...w.headers, "sent-to": w.url }, httpStatus: 200 });
    }
  };
  let mandates = 0;
  /** A mandate Pat signs, with Pat present, shown with its claims beside the signed token. */
  const sign = (title: string, claims: Record<string, unknown>, marks: Mark[], highlight: string, note: string) => {
    const full = { id: `example:m-${++mandates}`, subject: HH, personId: PAT, agentId: AGENT, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true, ...claims };
    const signed = signMandate(full as MandateClaimsT, pat.privateKey, "pat-key");
    push({ kind: "message", from: PAT, to: AGENT, title, channel: "device", marks, at: clock, spec: "6-mandates", highlight, note, body: { claims: full, signed } });
    return { claims: full, signed };
  };

  // ---- 1. Pat asks to be preapproved
  const PQ = "example:pq-1", LETTER = "example:letter-1";
  push({ kind: "say", from: PAT, text: "I want to make an offer on a house. The seller's agent wants proof that I can get the loan." });
  push({ kind: "say", from: AGENT, text: `${brokerName} can preapprove you. They need your contact details, income, assets and Social Security number, and your permission to pull your credit report. Each needs your signature.` });
  const share = sign("Pat signs a consent to share data for the preapproval", { type: "data_sharing_consent", providerId: BROKER, prequalificationId: PQ, fields: ["contact", "income", "assets"], ssn: true }, ["signed", "needs_person", "consent"], "fields",
    "The consent names one lender and one preapproval.");
  const pull = sign("Pat authorizes a credit pull", { type: "credit_authorization", providerId: BROKER, pull: "hard", purpose: "preapproval", prequalificationId: PQ }, ["signed", "needs_person"], "pull",
    "A hard pull needs the person present.");
  let sentBefore = wire.length;
  call("shopper", AGENT, "request_prequalification", "The agent asks for the preapproval", { prequalificationId: PQ, providerId: BROKER, householdRef: HH, people: [PAT], level: "preapproved", consents: [share.signed, pull.signed] }, { marks: ["consent", "signed"], highlight: "level" });
  delivered(sentBefore, `${brokerName} is told a preapproval was asked for`, "fetch", "The event carries a link and no data about Pat. The broker fetches the data under the consents.");
  if (steps.at(-1)!.knows[BROKER].length) throw new Error(`${SLUG}: the event told the broker something about Pat`);
  push({ kind: "message", from: PUBLISHER, to: BROKER, title: `${brokerName} fetches what Pat agreed to share`, channel: "api", marks: ["consent"], at: clock, spec: SPEC, highlight: "fields",
    note: "The reference code keeps the request and the consents it came with. It does not build the data the link returns. This card shows the consents, and the table shows what they cover.",
    body: { prequalificationId: PQ, sharedUnder: [share.claims, pull.claims] } });

  // ---- 2. the broker preapproves Pat
  clock = "2026-11-18T16:00:00Z";
  const MAX_LOAN = 48000000, MAX_PRICE = 60000000;   // the broker's decision in this story: an input
  const prequalification = { id: PQ, schemaVersion: SCHEMA_VERSION, providerId: BROKER, householdRef: HH, people: [PAT], level: "preapproved",
    basis: { credit: "hard_pull", incomeVerified: true, assetsVerified: true, employmentVerified: true }, maxLoanAmountCents: MAX_LOAN, maxPurchasePriceCents: MAX_PRICE,
    programs: ["Conventional 30-year fixed"], occupancy: "primary", assumptions: ["a 30-year fixed rate", "the house is Pat's main home"], conditions: ["satisfactory appraisal", "no material change in income"],
    issuedBy: { nmlsId: brokerNmls }, issuedAt: clock, expiresAt: "2027-02-15T00:00:00Z" };
  call("broker", BROKER, "issue_prequalification", `${brokerName} preapproves Pat`, { prequalification }, { highlight: "maxLoanAmountCents",
    note: "The preapproval says what it rests on, the most the broker would lend, and when it ends. It is not a commitment to lend." });
  const offer = { purchasePriceCents: 52500000, loanAmountCents: 42000000, property: { line1: "123 Example St", city: "Chicago", state: "IL", postalCode: "60601" } };
  push({ kind: "say", from: AGENT, text: `You're preapproved for a loan of up to ${dollars(MAX_LOAN)}, on a house of up to ${dollars(MAX_PRICE)}. Your offer is ${dollars(offer.purchasePriceCents)}. I'll ask for a letter that states ${dollars(offer.purchasePriceCents)}, so the seller sees your offer and not your limit.` });

  // ---- 3. a letter for one offer
  sentBefore = wire.length;
  call("shopper", AGENT, "request_letter", "The agent asks for a letter for this offer", { letterId: LETTER, prequalificationId: PQ, ...offer }, { highlight: "purchasePriceCents",
    whatIfs: [instead("shopper", "What if the agent had asked for a letter above the approved price?", "refused", /over what's approved/, "request_letter", { letterId: "example:letter-over", prequalificationId: PQ, ...offer, purchasePriceCents: MAX_PRICE + 2000000, loanAmountCents: MAX_LOAN })] });
  delivered(sentBefore, `${brokerName} is told a letter was asked for`, "purchasePriceCents", "The event names the price and the loan amount Pat asked for.");
  clock = "2026-11-18T17:30:00Z";
  const unsigned = { id: LETTER, schemaVersion: SCHEMA_VERSION, prequalificationId: PQ, providerId: BROKER, lender: { name: broker.legalName, nmlsId: brokerNmls }, loanOfficer: { name: "Example Officer", nmlsId: "0000101" },
    level: "preapproved", borrowers: [{ given: "Pat", family: "Shopper" }], property: offer.property, purchasePriceCents: offer.purchasePriceCents, loanAmountCents: offer.loanAmountCents,
    program: "Conventional 30-year fixed", occupancy: "primary", conditions: ["satisfactory appraisal"], issuedAt: clock, expiresAt: "2026-12-17T00:00:00Z" };
  const letter = signLetter(unsigned as never, brokerKey.privateKey, "broker-1", BROKER_PQ);
  call("broker", BROKER, "issue_letter", `${brokerName} signs the letter`, { letter }, { marks: ["signed"], highlight: "purchasePriceCents",
    note: "The letter is signed with a key the broker's own domain lists. The publisher checks the signature, that the letter says what was asked for, and that it fits the preapproval.",
    whatIfs: [
      instead("broker", "What if the letter had been signed with a key the broker's domain does not list?", "refused", /signature doesn't verify/, "issue_letter", { letter: signLetter(unsigned as never, strangerKey.privateKey, "broker-1") }),
      instead("broker", "What if the letter stated a higher price than Pat asked for?", "refused", /aren't the ones asked for/, "issue_letter", { letter: signLetter({ ...unsigned, purchasePriceCents: offer.purchasePriceCents + 2500000 } as never, brokerKey.privateKey, "broker-1", BROKER_PQ) }),
    ] });

  // ---- 4. the letter goes with the offer, and the seller's agent checks it
  clock = "2026-11-19T15:00:00Z";
  push({ kind: "message", from: AGENT, to: SELLER, title: "The agent sends the letter with Pat's offer", channel: "email", marks: ["signed"], at: clock, spec: SPEC, highlight: "purchasePriceCents",
    note: "How a letter travels to the seller's side is outside the protocol. Here it goes by email with the offer.", body: { letter } });
  const later = (at: string, play: () => WhatIf) => () => { const now = clock; clock = at; try { return play(); } finally { clock = now; } };
  const checked = call("anyone", SELLER, "verify_letter", "The seller's agent checks the letter", { letter }, { highlight: "purchasePriceCents",
    note: "This operation is open. The seller's agent needs no account and no sign-in. The check is of the signature, against the broker's listed keys, and of the dates. The publisher holds the preapproval, so it also checks that the letter still fits it.",
    whatIfs: [
      instead("anyone", "What if someone had raised the price on the letter?", "invalid", /changed after it was signed/, "verify_letter", { letter: { ...letter, purchasePriceCents: MAX_PRICE } }),
      instead("anyone", "What if a line had been added to it?", "invalid", /no signature covers/, "verify_letter", { letter: { ...letter, contingencyWaived: true } }),
      later("2026-12-18T00:00:00Z", instead("anyone", "What if it were checked after it expired?", "invalid", /expired/, "verify_letter", { letter }, "Here the same letter is checked on 2026-12-18, the day after it ends.")),
    ] });
  if ((checked.data as { valid: boolean }).valid !== true) throw new Error(`${SLUG}: the letter does not verify`);
  push({ kind: "say", from: AGENT, text: `The seller's agent checked the letter against the keys ${brokerName} lists, and it is valid until ${unsigned.expiresAt.slice(0, 10)}. They saw your name and your ${dollars(offer.purchasePriceCents)} offer. They did not see your ${dollars(MAX_PRICE)} limit.` });

  // what the last line says, checked against the ledger
  const seller = steps.at(-1)!.knows[SELLER];
  if (seller.join() !== "Name,Offer price") throw new Error(`${SLUG}: the seller's agent knows ${seller.join(", ")}`);

  return { slug: SLUG, title: "Is this letter real?", summary: "Pat is preapproved and sends a letter with an offer. The seller's agent checks it without an account, and sees the offer price, not Pat's limit.",
    schemaVersion: SCHEMA_VERSION, capabilityVersion: CAPABILITY_VERSION, records: ["prequalification", "prequal-letter", "signed-mandate"], parties, facts: facts(), loanFields: loanFields(),
    ledgerNotes: [`${PUBLISHER_NAME} is not in the table. It is the service Pat's agent signs in to, and it held Pat's records before this story began.`, `For ${brokerName}, the table shows what the consents cover.`,
      "The letter also names the house and the loan amount. The seller's agent knows the house already."], steps };
}

if (import.meta.main) console.log(JSON.stringify(record(), null, 2));
