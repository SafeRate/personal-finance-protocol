/**
 * Demo story "Two borrowers, two signatures": Pat and Sam ask to be preapproved together. Each signs a consent for
 * their own data and authorizes their own credit pull, with their own key. One borrower cannot sign for the other, and
 * the lender cannot claim a credit pull that either of them did not authorize.
 *
 * This file runs the story against the reference router and provider with a fixed clock, and records every message as
 * it is produced. It follows the first two parts of test/prequal.test.ts. Every party is fictional, and the amounts the
 * broker approves are the story's own inputs. Only the `say` lines, titles and notes are written by hand, and the story
 * stops with an error if a step does not end the way those lines describe.
 *
 *   bun run scripts/demos/two-borrowers-two-signatures.ts     print the recording as JSON
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { ReferenceProvider } from "../../src/protocol/reference";
import { ReferenceRouter } from "../../src/protocol/router";
import { ReferenceRegistry } from "../../src/protocol/registry";
import { signMandate, type MandateClaimsT } from "../../src/protocol/mandates";
import { verifyWebhook } from "../../src/protocol/events";
import { CAPABILITY_VERSION } from "../../src/protocol/protocol";
import { SCHEMA_VERSION } from "../../src/core/primitives";
import type { Principal } from "../../src/protocol/security";
import { recorder, calls, whatIf, type Caller, type Mark, type Party, type Recording, type WhatIf } from "./recorder";
import { cast, PUBLISHER_NAME } from "./cast";

const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const SLUG = "two-borrowers-two-signatures";
const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

export function record(): Recording {
  let clock = "2026-11-17T15:00:00Z";

  // ---- the cast
  const L = cast();
  const BROKER = "example:inst_chicago_broker", PUBLISHER = "example:pub_market", HH = "example:hh_pat_sam", PAT = "example:pat", SAM = "example:sam", AGENT = "agent:muse";
  const broker = L.institutions.find((i: { id: string }) => i.id === BROKER) as { legalName: string; identifiers: { scheme: string; value: string }[] };
  const brokerName = broker.legalName.replace(/,? (N\.A\.|LLC|Inc)$/, ""), brokerNmls = broker.identifiers.find((x) => x.scheme === "nmls")!.value;
  // the agent comes second, so the page reads it as the one who speaks for the people around it
  const parties: Party[] = [
    { id: PAT, name: "Pat", role: "Buying a home with Sam", side: "shopper" },
    { id: AGENT, name: "Their agent", role: "The AI assistant Pat and Sam share. It speaks for them", side: "shopper" },
    { id: SAM, name: "Sam", role: "Buying a home with Pat", side: "shopper" },
    { id: PUBLISHER, name: PUBLISHER_NAME, role: "The service the agent signs in to. It holds the household's records and passes requests to the lender they choose", side: "router", holdsRecord: true },
    { id: BROKER, name: brokerName, legalName: broker.legalName, role: "A mortgage broker. It preapproves Pat and Sam", side: "provider", nmlsId: brokerNmls },
  ];
  const nameOf: Record<string, string> = { [PAT]: "Pat", [SAM]: "Sam" };

  // ---- the router and the provider in front of it, with every outbound message captured
  const { steps, push, facts, loanFields } = recorder(parties, { facts: ["Name", "Email", "Phone", "Income", "Assets", "Credit", "Social Security number", "The most the lender would lend"] });
  const SECRET = "broker-secret-0123456789";
  const wire: { url: string; headers: Record<string, string>; body: string; at: string }[] = [];
  const keysOf: Record<string, { key: ReturnType<typeof generateKeyPairSync>; kid: string }> = {
    [PAT]: { key: generateKeyPairSync("ec", { namedCurve: "P-256" }), kid: "pat-key" }, [SAM]: { key: generateKeyPairSync("ec", { namedCurve: "P-256" }), kid: "sam-key" } };
  const profile = { institutionId: BROKER, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry",
    accepts: [{ requestType: "quote_request", verticals: ["mortgage"], purposes: ["purchase"], states: ["IL"], loanAmountCents: { min: 10000000, max: 200000000 }, minCreditScore: 620 }],
    delivery: { webhook: { url: "https://broker.example/hooks", signing: "standard-webhooks" }, fallback: { email: ["quotes@broker.example"] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } };
  const router = new ReferenceRouter({
    profiles: [profile] as never, institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { [BROKER]: SECRET },
    // each key is bound to one person in the household: it signs for that person and no one else
    personKeys: { "pat-key": { key: keysOf[PAT].key.publicKey, personId: PAT, householdRef: HH }, "sam-key": { key: keysOf[SAM].key.publicKey, personId: SAM, householdRef: HH } },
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
  const SPEC = "prequalification-and-preapproval";
  type Who = keyof typeof callers;
  /** One signed call, recorded. The story stops unless it ends ok. `whatIfs` are played first. */
  const call = (who: Who, operation: string, title: string, body: Record<string, unknown>, o: { marks?: Mark[]; highlight?: string; note?: string; whatIfs?: (() => WhatIf)[] } = {}) => {
    const whatIfs = o.whatIfs?.map((play) => play());
    const r = send(callers[who], operation, body);
    if (r.result.status !== "ok") throw new Error(`${SLUG}: the story says ${operation} ends ok, and it ended ${r.result.status ?? `HTTP ${r.httpStatus}`}: ${JSON.stringify(r.result.messages ?? r.result).slice(0, 300)}`);
    push({ kind: "message", from: who === "broker" ? BROKER : AGENT, to: PUBLISHER, title, operation, channel: "api", marks: o.marks ?? [], at: clock, spec: SPEC, highlight: o.highlight, note: o.note, body, ...r, ...(whatIfs ? { whatIfs } : {}) });
    return r.result;
  };
  const instead = (who: Who, question: string, because: RegExp, operation: string, body: Record<string, unknown>, note?: string) => () => whatIf(SLUG, question, "refused", because, operation, body, aside(callers[who], operation, body), note);
  let mandates = 0;
  /** A mandate's claims, in one person's name. Each person's mandate ids are their own. */
  const claimsFor = (personId: string, claims: Record<string, unknown>) => ({ id: `example:m-${nameOf[personId].toLowerCase()}-${++mandates}`, subject: HH, personId, agentId: AGENT, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true, ...claims });
  /** A mandate signed with `signer`'s key. In the story the signer is the person named; a what-if may name someone else. */
  const signedBy = (signer: string, claims: ReturnType<typeof claimsFor>) => signMandate(claims as MandateClaimsT, keysOf[signer].key.privateKey, keysOf[signer].kid);
  /** A mandate one of them signs, with that person present, shown with its claims beside the signed token. */
  const sign = (personId: string, title: string, claims: Record<string, unknown>, marks: Mark[], highlight: string, note?: string) => {
    const full = claimsFor(personId, claims), signed = signedBy(personId, full);
    push({ kind: "message", from: personId, to: AGENT, title, channel: "device", marks, at: clock, spec: "6-mandates", highlight, note, body: { claims: full, signed } });
    return { claims: full, signed };
  };

  // ---- 1. each signs for their own data, and their own credit pull
  const PQ = "example:pq-joint";
  const sharing = { type: "data_sharing_consent", providerId: BROKER, prequalificationId: PQ, fields: ["contact", "income", "assets"], ssn: true };
  const pulling = (pull: "soft" | "hard") => ({ type: "credit_authorization", providerId: BROKER, pull, purpose: "preapproval", prequalificationId: PQ });
  push({ kind: "say", from: PAT, text: `Sam and I want ${brokerName} to preapprove us together.` });
  push({ kind: "say", from: AGENT, text: "Each of you signs for your own data, with your own key. Pat can't share Sam's income, and Sam can't authorize a pull of Pat's credit. So I need two signatures from each of you." });
  const patShare = sign(PAT, "Pat signs a consent to share Pat's own data", sharing, ["signed", "needs_person", "consent"], "personId", "The consent names the person it is for. It covers that person's data and no one else's.");
  const patPull = sign(PAT, "Pat authorizes a hard pull of Pat's credit", pulling("hard"), ["signed", "needs_person"], "pull");
  push({ kind: "say", from: SAM, text: "A soft pull is all I want for now." });
  const samShare = sign(SAM, "Sam signs a consent to share Sam's own data", sharing, ["signed", "needs_person", "consent"], "personId");
  const samPull = sign(SAM, "Sam authorizes a soft pull of Sam's credit", pulling("soft"), ["signed", "needs_person"], "pull");

  // ---- 2. the request, with all four
  const ask = (id: string, consents: unknown[]) => ({ prequalificationId: id, providerId: BROKER, householdRef: HH, people: [PAT, SAM], level: "preapproved", consents });
  /** The four mandates again, under another request id, with one swapped out. */
  const variant = (id: string) => ({ share: (p: string, signer = p, over: Record<string, unknown> = {}) => signedBy(signer, claimsFor(p, { ...sharing, prequalificationId: id, ...over })),
    pull: (p: string, kind: "soft" | "hard", over: Record<string, unknown> = {}) => signedBy(p, claimsFor(p, { ...pulling(kind), prequalificationId: id, ...over })) });
  const alone = variant("example:pq-aside-1"), forged = variant("example:pq-aside-2"), absent = variant("example:pq-aside-3");
  const sentBefore = wire.length;
  call("shopper", "request_prequalification", "The agent asks for the preapproval, with all four signatures", ask(PQ, [patShare.signed, samShare.signed, patPull.signed, samPull.signed]), { marks: ["consent", "signed"], highlight: "people",
    note: "The request names both borrowers. It goes through only with a consent from each, and a credit authorization from each.",
    whatIfs: [
      instead("shopper", "What if only Pat had signed?", /hasn't consented/, "request_prequalification", ask("example:pq-aside-1", [alone.share(PAT), alone.pull(PAT, "hard")])),
      instead("shopper", "What if Pat's key had signed a consent in Sam's name?", /different person/, "request_prequalification", ask("example:pq-aside-2", [forged.share(PAT), forged.share(SAM, PAT), forged.pull(PAT, "hard"), forged.pull(SAM, "soft")]),
        "Here the consent names Sam and is signed with Pat's key."),
      instead("shopper", "What if Pat's hard pull had been authorized without Pat there?", /hard pull needs/, "request_prequalification",
        ask("example:pq-aside-3", [absent.share(PAT), absent.share(SAM), absent.pull(PAT, "hard", { humanPresent: false }), absent.pull(SAM, "soft")])),
    ] });
  for (const w of wire.slice(sentBefore)) {
    if (!verifyWebhook(SECRET, w.headers, w.body, Math.floor(Date.parse(w.at) / 1000))) throw new Error(`${SLUG}: the webhook to the broker does not verify`);
    push({ kind: "message", from: PUBLISHER, to: BROKER, title: `${brokerName} is told a preapproval was asked for`, channel: "webhook", marks: ["signed"], at: w.at, spec: "12-events-and-webhooks", highlight: "borrowers",
      note: "The event says there are two borrowers and carries a link. It carries no data about either of them.", body: JSON.parse(w.body), headers: { ...w.headers, "sent-to": w.url }, httpStatus: 200 });
  }
  if (wire.length - sentBefore !== 1) throw new Error(`${SLUG}: expected one event to the broker, and there were ${wire.length - sentBefore}: a refused request may have been sent on`);
  if (steps.at(-1)!.knows[BROKER].length) throw new Error(`${SLUG}: the event told the broker something about the borrowers`);
  push({ kind: "message", from: PUBLISHER, to: BROKER, title: `${brokerName} fetches what each of them agreed to share`, channel: "api", marks: ["consent"], at: clock, spec: SPEC, highlight: "personId",
    note: "The reference code keeps the request and the mandates it came with. It does not build the data the link returns. This card shows the four mandates, and the table shows what they cover.",
    body: { prequalificationId: PQ, sharedUnder: [patShare.claims, samShare.claims, patPull.claims, samPull.claims] } });

  // ---- 3. the broker preapproves them, on the credit pull both authorized
  clock = "2026-11-18T16:00:00Z";
  const MAX_LOAN = 52000000, MAX_PRICE = 65000000;   // the broker's decision in this story: an input
  const prequalification = (credit: "soft_pull" | "hard_pull") => ({ id: PQ, schemaVersion: SCHEMA_VERSION, providerId: BROKER, householdRef: HH, people: [PAT, SAM], level: "preapproved",
    basis: { credit, incomeVerified: true, assetsVerified: true, employmentVerified: true }, maxLoanAmountCents: MAX_LOAN, maxPurchasePriceCents: MAX_PRICE,
    programs: ["Conventional 30-year fixed"], occupancy: "primary", assumptions: ["a 30-year fixed rate", "the house is their main home"], conditions: ["satisfactory appraisal", "no material change in income"],
    issuedBy: { nmlsId: brokerNmls }, issuedAt: clock, expiresAt: "2027-02-15T00:00:00Z" });
  call("broker", "issue_prequalification", `${brokerName} preapproves Pat and Sam`, { prequalification: prequalification("soft_pull") }, { highlight: "credit",
    note: "The preapproval says what it rests on. It can name only a credit pull that every borrower authorized.",
    whatIfs: [instead("broker", "What if the preapproval had claimed a hard pull of both?", /hard pull wasn't authorized by every borrower/, "issue_prequalification", { prequalification: prequalification("hard_pull") }, "Sam authorized a soft pull only.")] });
  const brokerKnows = steps.at(-1)!.knows[BROKER];
  if (!["Income", "Assets", "Credit", "Social Security number", "The most the lender would lend"].every((f) => brokerKnows.includes(f))) throw new Error(`${SLUG}: the broker knows ${brokerKnows.join(", ")}`);
  push({ kind: "say", from: AGENT, text: `You're preapproved together, for a loan of up to ${dollars(MAX_LOAN)} on a house of up to ${dollars(MAX_PRICE)}. The preapproval rests on a soft pull, because that is what Sam authorized. ${brokerName} holds a consent from each of you, and each one covers only the person who signed it.` });

  return { slug: SLUG, title: "Two borrowers, two signatures", summary: "Pat and Sam are preapproved together. Each signs for their own data and their own credit pull, and neither can sign for the other.",
    schemaVersion: SCHEMA_VERSION, capabilityVersion: CAPABILITY_VERSION, records: ["prequalification", "signed-mandate", "mandate"], parties, facts: facts(), loanFields: loanFields(),
    ledgerNotes: [`${PUBLISHER_NAME} is not in the table. It is the service the agent signs in to, and it held the household's records before this story began.`,
      `For ${brokerName}, the table shows what the four mandates cover, for both borrowers taken together.`], steps };
}

if (import.meta.main) console.log(JSON.stringify(record(), null, 2));
