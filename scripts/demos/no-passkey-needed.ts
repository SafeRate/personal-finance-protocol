/**
 * Demo story "No passkey needed": Pat shares data to be prequalified without a passkey or a wallet. Pat agrees on the
 * publisher's own page, and the publisher signs, as itself, a statement of what Pat agreed to. The consent is marked as
 * attested by the host, it is kept on record with the host's evidence, and Pat is told it was recorded.
 *
 * This file runs the story against the reference router and provider with a fixed clock, and records every message as
 * it is produced. It follows test/attested.test.ts, through the prequalification operation. Every party is fictional.
 * Only the `say` lines, titles and notes are written by hand, and the story stops with an error if a step does not end
 * the way those lines describe. Agreeing on the publisher's page happens outside the protocol: the story begins with
 * the statement the publisher signs afterwards.
 *
 *   bun run scripts/demos/no-passkey-needed.ts     print the recording as JSON
 */
import { generateMlDsa } from "../../src/protocol/signatures";
import { readFileSync } from "node:fs";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { ReferenceProvider } from "../../src/protocol/reference";
import { ReferenceRouter } from "../../src/protocol/router";
import { ReferenceRegistry, keysFromManifest, RecordKey } from "../../src/protocol/registry";
import { signHostAttested, verifyMandate, canonicalHash, type MandateClaimsT, type HostAttestationT } from "../../src/protocol/mandates";
import { verifyWebhook } from "../../src/protocol/events";
import { CAPABILITY_VERSION } from "../../src/protocol/protocol";
import { SCHEMA_VERSION } from "../../src/core/primitives";
import type { Principal } from "../../src/protocol/security";
import { recorder, calls, whatIf, type Caller, type Party, type Recording, type WhatIf } from "./recorder";
import { cast, PUBLISHER_NAME } from "./cast";

const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const SLUG = "no-passkey-needed";

export function record(): Recording {
  let clock = "2026-11-17T15:00:00Z";

  // ---- the cast
  const L = cast();
  const BROKER = "example:inst_chicago_broker", BANK = "example:inst_first_bank", PUBLISHER = "example:pub_market", HH = "example:hh_pat", PAT = "example:pat", AGENT = "agent:muse";
  const inst = (id: string) => L.institutions.find((i: { id: string }) => i.id === id) as { legalName: string; identifiers: { scheme: string; value: string }[] };
  const nameOf = (id: string) => inst(id).legalName.replace(/,? (N\.A\.|LLC|Inc)$/, "");
  const brokerName = nameOf(BROKER), bankName = nameOf(BANK), HOST = { domain: "publisher.example", name: PUBLISHER_NAME };
  const parties: Party[] = [
    { id: PAT, name: "Pat", role: "Wants to be prequalified. Has no passkey and no wallet", side: "shopper" },
    { id: AGENT, name: "Pat's agent", role: "Pat's own AI assistant. It speaks for Pat", side: "shopper" },
    { id: PUBLISHER, name: HOST.name, role: "The service Pat signs in to. It holds Pat's records, attests to what Pat agrees to on its pages, and passes requests to the lender Pat chooses", side: "router", holdsRecord: true },
    { id: BROKER, name: brokerName, legalName: inst(BROKER).legalName, role: "A mortgage broker Pat asks to prequalify them", side: "provider", nmlsId: inst(BROKER).identifiers.find((x) => x.scheme === "nmls")!.value },
  ];

  // ---- the router and the provider in front of it, with every outbound message captured
  const { steps, push, facts, loanFields } = recorder(parties, { facts: ["Name", "Email", "Phone", "Income", "Assets", "Credit", "Social Security number"] });
  const SECRET = "broker-secret-0123456789";
  const wire: { url: string; headers: Record<string, string>; body: string; at: string }[] = [], notes: { to: string; subject: string; body: string; at: string }[] = [];
  const hostKey = generateKeyPairSync("ec", { namedCurve: "P-256" }), strangerKey = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = (k: KeyObject) => { const j = k.export({ format: "jwk" }) as { x: string; y: string }; return { kty: "EC" as const, crv: "P-256" as const, x: j.x, y: j.y }; };
  // the key the publisher's own domain lists for the statements it signs
  // and its ML-DSA-65 key, which cosigns every statement, as 0.68.0 requires
  const hostPq = generateMlDsa("ML-DSA-65"), HOST_PQ = [{ key: hostPq.secretKey, kid: "attest-pq-1" }];
  const hostKeys = keysFromManifest([RecordKey.parse({ kid: "attest-1", jwk: jwk(hostKey.publicKey) }), RecordKey.parse({ kid: "attest-pq-1", jwk: hostPq.jwk })]);
  const profile = (id: string, host: string, over: object = {}) => ({ institutionId: id, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts: [{ requestType: "quote_request", verticals: ["mortgage"], states: ["IL"] }],
    delivery: { webhook: { url: `https://${host}/hooks`, signing: "standard-webhooks" }, fallback: { email: [`quotes@${host}`] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 }, ...over });
  const router = new ReferenceRouter({
    // the bank is here for one what-if: its profile takes only the person's own key for data sharing
    profiles: [profile(BROKER, "broker.example"), profile(BANK, "bank.example", { minimumAssurance: { data_sharing_consent: "person_key" } })] as never,
    institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { [BROKER]: SECRET, [BANK]: "bank-secret-0123456789" }, personKeys: {}, attestingHosts: { [HOST.domain]: hostKeys },
    now: () => clock, transport: (url, headers, body) => { wire.push({ url, headers, body, at: clock }); return 200; }, notify: (_c, to, subject, body) => { notes.push({ to, subject, body, at: clock }); },
    replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
  });
  router.setAlertChannels(PAT, HH, [{ kind: "email", to: "pat@home.example" }] as never);
  const tokens: Record<string, Principal> = { shopper: { role: "shopper", subjectId: HH, scopes: ["finance:read", "finance:apply"] } };
  const agentKey = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const shopper: Caller = { agentId: AGENT, keyId: "agent-key-1", privateKey: agentKey.privateKey, token: "shopper" };
  const provider = new ReferenceProvider({ products: [], households: [], personKeys: {}, now: () => clock, agentKeys: { [shopper.keyId]: { key: agentKey.publicKey, agentId: AGENT } },
    authenticate: (h) => tokens[(h.authorization ?? "").replace("Bearer ", "")] ?? null, routing: { router, registry: new ReferenceRegistry({ now: () => clock }) } });
  const send = calls(provider, () => clock), aside = calls(provider, () => clock, "whatif-");

  // ---- what Pat agreed to, and the publisher's statement of it
  const SCREEN = `Share your contact details, income and assets with ${inst(BROKER).legalName}, so that it can prequalify you.`;
  let mandates = 0, asks = 0;
  const claims = (over: Record<string, unknown> = {}) => ({ id: `example:m-${++mandates}`, subject: HH, personId: PAT, agentId: AGENT, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true,
    type: "data_sharing_consent", providerId: BROKER, fields: ["contact", "income", "assets"], ssn: false, ...over }) as MandateClaimsT;
  const attestation = (over: Partial<HostAttestationT> = {}): HostAttestationT => ({ host: HOST, sessionId: "sess-7f3a", verifiedBy: "email_verified", at: clock, personPresent: true, screenSha256: canonicalHash({ screen: SCREEN }), ...over });
  const request = (prequalificationId: string, providerId: string, consent: unknown) => ({ prequalificationId, providerId, householdRef: HH, people: [PAT], level: "prequalified", consents: [consent] });
  /** The same request with a different statement, or to a different lender, and how the router answers it. */
  const instead = (question: string, because: RegExp, o: { claims?: Record<string, unknown>; attestation?: Partial<HostAttestationT>; key?: KeyObject; providerId?: string }, note?: string) => () => {
    const id = `example:pq-aside-${++asks}`, to = o.providerId ?? BROKER;
    const body = request(id, to, signHostAttested(claims({ prequalificationId: id, providerId: to, ...o.claims }), attestation(o.attestation), o.key ?? hostKey.privateKey, "attest-1", HOST_PQ));
    return whatIf(SLUG, question, "refused", because, "request_prequalification", body, aside(shopper, "request_prequalification", body), note);
  };

  // ---- 1. Pat agrees on the publisher's page, and the publisher signs a statement of it
  const PQ = "example:pq-1";
  push({ kind: "say", from: PAT, text: `I'd like ${brokerName} to prequalify me. I haven't set up a passkey.` });
  push({ kind: "say", from: AGENT, text: `You don't need one for this. ${HOST.name} can record your consent itself: you agree on its page, where you are signed in, and it signs a statement of what you agreed to. I've opened the page.` });
  push({ kind: "say", from: PAT, text: "I've read it and clicked Share." });
  const agreed = claims({ prequalificationId: PQ }), evidence = attestation(), statement = signHostAttested(agreed, evidence, hostKey.privateKey, "attest-1", HOST_PQ);
  push({ kind: "message", from: PUBLISHER, to: AGENT, title: `${HOST.name} signs a statement of what Pat agreed to`, channel: "api", marks: ["consent", "signed"], at: clock, spec: "6-mandates", highlight: "verifiedBy",
    note: `The publisher signs as itself. It does not claim to be Pat's signature. The statement says how Pat was verified, when, that Pat was present, and the hash of the screen Pat agreed to. That screen read: "${SCREEN}"`,
    body: { claims: agreed, attestation: evidence, signed: statement } });

  // ---- 2. the request goes out under that statement
  const sentBefore = wire.length;
  const whatIfs: WhatIf[] = [
    instead("What if the share had included Pat's Social Security number?", /step-up|fresh|authenticat/i, { claims: { ssn: true } },
      "A Social Security number needs a fresh confirmation that it is Pat, such as an emailed code, within 15 minutes before the consent. This statement records none.")(),
    instead("What if the lender took only the person's own key?", /requires the person's own key/, { providerId: BANK }, `Here the same request goes to ${bankName}, whose profile asks for the person's own key for data sharing.`)(),
    instead("What if the publisher's statement said Pat was not present?", /present/, { attestation: { personPresent: false } })(),
    instead("What if a key the publisher's domain does not list had signed the statement?", /signature|attesting host/i, { key: strangerKey.privateKey })(),
  ];
  const body = request(PQ, BROKER, statement), sent = send(shopper, "request_prequalification", body);
  if (sent.result.status !== "ok") throw new Error(`${SLUG}: the request ended ${sent.result.status ?? `HTTP ${sent.httpStatus}`}: ${JSON.stringify(sent.result).slice(0, 300)}`);
  push({ kind: "message", from: AGENT, to: PUBLISHER, title: "The agent asks for the prequalification, under the publisher's statement", operation: "request_prequalification", channel: "api", marks: ["consent", "signed"], at: clock,
    spec: "prequalification-and-preapproval", highlight: "level", note: "A prequalification needs no credit pull, so this one consent is all the request carries.", body, ...sent, whatIfs });
  for (const w of wire.slice(sentBefore)) {
    if (!verifyWebhook(SECRET, w.headers, w.body, Math.floor(Date.parse(w.at) / 1000))) throw new Error(`${SLUG}: the webhook to the broker does not verify`);
    push({ kind: "message", from: PUBLISHER, to: BROKER, title: `${brokerName} is told a prequalification was asked for`, channel: "webhook", marks: ["signed"], at: w.at, spec: "12-events-and-webhooks", highlight: "fetch",
      note: "The event carries a link and no data about Pat.", body: JSON.parse(w.body), headers: { ...w.headers, "sent-to": w.url }, httpStatus: 200 });
  }
  if (wire.length - sentBefore !== 1 || wire.some((w) => w.url.includes("bank.example"))) throw new Error(`${SLUG}: expected one event, to the broker`);

  // what any verifier reads from the statement: the claims, the level and the host's evidence
  const read = verifyMandate(statement, { "attest-1": { key: hostKey.publicKey, host: HOST.domain, kind: "host" as const }, "attest-pq-1": { key: hostPq.publicKey, host: HOST.domain, kind: "host" as const } });
  if (!read.ok || read.assurance !== "host_attested") throw new Error(`${SLUG}: the statement does not verify as attested by the host`);
  push({ kind: "message", from: PUBLISHER, to: BROKER, title: `${brokerName} fetches what Pat agreed to share`, channel: "api", marks: ["consent"], at: clock, spec: "6-mandates", highlight: "assurance",
    note: "The reference code keeps the request and the consent it came with. It does not build the data the link returns, so the table shows what the consent covers. The level and the evidence are what a verifier reads from the statement.",
    body: { prequalificationId: PQ, assurance: read.assurance, attestation: read.attestation, sharedUnder: [read.claims] } });

  // ---- 3. on the record, and announced to Pat
  const onRecord = router.consentRecord(HH);
  if (onRecord.length !== 1 || onRecord[0].consentId !== agreed.id) throw new Error(`${SLUG}: the record holds ${onRecord.length} consents: a refused attempt may have been recorded`);
  push({ kind: "message", from: PUBLISHER, to: PUBLISHER, title: "The consent is kept on record, with the publisher's evidence", channel: "router", marks: [], at: clock, spec: "6-mandates", highlight: "sessionId",
    note: "Every consent a host attests to is kept for the household to see. The four attempts that were refused are not on it.", body: { consents: onRecord } });
  clock = "2026-11-17T15:01:01Z";
  const toldBefore = notes.length;
  router.tick();
  const told = notes.slice(toldBefore);
  if (told.length !== 1 || !/consent was recorded/.test(told[0].subject) || !/If this wasn't you/.test(told[0].body)) throw new Error(`${SLUG}: Pat was not told the consent was recorded: ${JSON.stringify(told).slice(0, 300)}`);
  push({ kind: "message", from: PUBLISHER, to: PAT, title: "Pat is told a consent was recorded", channel: "email", marks: [], at: told[0].at, spec: "6-mandates", highlight: "subject",
    note: "The notice goes out about a minute later, so that consents from one click are announced together. A consent that a dishonest or breached host invented would be announced the same way.", body: told[0] });
  const broker = steps.at(-1)!.knows[BROKER];
  if (broker.join() !== "Name,Email,Phone,Income,Assets") throw new Error(`${SLUG}: the broker knows ${broker.join(", ")}`);
  push({ kind: "say", from: AGENT, text: `${brokerName} can now fetch your contact details, income and assets. It can see the consent was attested by ${HOST.name} and was not signed with a key of your own. You have an email saying it was recorded. It did not cover your Social Security number.` });

  return { slug: SLUG, title: "No passkey needed", summary: "Pat shares data without a passkey. The publisher signs a statement of what Pat agreed to, and Pat is told the consent was recorded.",
    schemaVersion: SCHEMA_VERSION, capabilityVersion: CAPABILITY_VERSION, records: ["signed-mandate", "prequalification"], parties, facts: facts(), loanFields: loanFields(),
    ledgerNotes: [`${HOST.name} is not in the table. It is the service Pat signs in to, and it held Pat's records before this story began.`, `For ${brokerName}, the table shows what the consent covers.`], steps };
}

if (import.meta.main) console.log(JSON.stringify(record(), null, 2));
