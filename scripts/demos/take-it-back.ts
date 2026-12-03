/**
 * Demo story "Take it back": Pat applied to a lender, then chose another. Pat withdraws the consent the application was
 * shared under. From then on the lender can ask for nothing more, the consent is refused wherever it is presented, and
 * the lender confirms what it deleted and what the law makes it keep.
 *
 * This file runs the story against the reference provider with a fixed clock and records every message as it is
 * produced. It follows the withdrawal steps of test/security.test.ts. The lender is fictional. Only the `say` lines,
 * titles and notes are written by hand, and the story stops with an error if a step does not end the way those lines
 * describe. What the lender keeps, and until when, is the story's own input: an example, not a statement of any law.
 *
 *   bun run scripts/demos/take-it-back.ts     print the recording as JSON
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { ReferenceProvider } from "../../src/protocol/reference";
import { LimitTable } from "../../src/core/limits";
import { signMandate, type MandateClaimsT } from "../../src/protocol/mandates";
import { CAPABILITY_VERSION } from "../../src/protocol/protocol";
import { SCHEMA_VERSION } from "../../src/core/primitives";
import type { Principal } from "../../src/protocol/security";
import { recorder, calls, whatIf, type Caller, type Mark, type Party, type Recording, type WhatIf } from "./recorder";
import { cast, PUBLISHER_NAME } from "./cast";

const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const SLUG = "take-it-back";

export function record(): Recording {
  let clock = "2026-11-17T15:00:00Z";

  // ---- the cast
  const L = cast();
  const BANK = "example:inst_first_bank", PUBLISHER = "example:pub_market", HH = "example:hh_pat", PAT = "example:pat", AGENT = "agent:muse", BANK_AGENT = "agent:bank";
  const bank = L.institutions.find((i: { id: string }) => i.id === BANK) as { legalName: string; identifiers: { scheme: string; value: string }[] };
  const bankName = bank.legalName.replace(/,? (N\.A\.|LLC|Inc)$/, "");
  const parties: Party[] = [
    { id: PAT, name: "Pat", role: "Applied to one lender, then chose another", side: "shopper" },
    { id: AGENT, name: "Pat's agent", role: "Pat's own AI assistant. It speaks for Pat", side: "shopper" },
    { id: PUBLISHER, name: PUBLISHER_NAME, role: "The service Pat's agent signs in to. It holds Pat's application and delivers it to the lender Pat chooses", side: "router", holdsRecord: true },
    { id: BANK, name: bankName, legalName: bank.legalName, role: "The lender Pat applied to first", side: "provider", nmlsId: bank.identifiers.find((x) => x.scheme === "nmls")?.value },
  ];
  const fixture = (file: string, name: string) => structuredClone(load(file).valid.find((c: { name: string }) => c.name === name).record);
  const product = { ...fixture("financing-product.json", "wholesaleConforming"), id: "example:firstbank-conforming-30", institutionId: BANK };
  const household = { id: HH, people: [{ id: PAT, roles: ["borrower"] as ["borrower"], attributes: [] }], income: [], accounts: [], assets: [] };

  // ---- the reference provider, standing in for the publisher and for the lender behind it
  const pat = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const tokens: Record<string, Principal> = { shopper: { role: "shopper", subjectId: HH, scopes: ["finance:read", "finance:apply"] },
    bank: { role: "provider", subjectId: BANK, scopes: ["finance:read", "finance:underwrite", "finance:privacy"] } };
  const agentKeys: Record<string, { key: KeyObject; agentId: string }> = {};
  const caller = (token: string, agentId: string): Caller => { const k = generateKeyPairSync("ec", { namedCurve: "P-256" }); agentKeys[`${token}-key`] = { key: k.publicKey, agentId };
    return { agentId, keyId: `${token}-key`, privateKey: k.privateKey, token }; };
  const callers = { shopper: caller("shopper", AGENT), bank: caller("bank", BANK_AGENT) };
  const provider = new ReferenceProvider({ agentKeys, products: [product], households: [household], personKeys: { "pat-key": { key: pat.publicKey, personId: PAT, householdRef: HH } },
    now: () => clock, limits: load("limit-table.json").valid.map((c: { record: unknown }) => LimitTable.parse(c.record)),
    authenticate: (h) => tokens[(h.authorization ?? "").replace("Bearer ", "")] ?? null });
  const { steps, push, facts, loanFields } = recorder(parties, { identifies: (m) => m.to === PUBLISHER && m.from === AGENT && !!m.headers?.authorization });

  const send = calls(provider, () => clock), aside = calls(provider, () => clock, "whatif-");
  type Opts = { spec: string; marks?: Mark[]; highlight?: string; note?: string | ((said: string) => string); expect: string; after?: (() => WhatIf)[] };
  /** One signed call, recorded. `expect` is the envelope status the story's next lines depend on. `after` are what-ifs played once the call has been answered. */
  const call = (who: keyof typeof callers, operation: string, title: string, body: Record<string, unknown>, o: Opts) => {
    const r = send(callers[who], operation, body);
    if (r.result.status !== o.expect) throw new Error(`${SLUG}: the story says ${operation} ends ${o.expect}, and it ended ${r.result.status ?? `HTTP ${r.httpStatus}`}: ${JSON.stringify(r.result.messages ?? r.result).slice(0, 300)}`);
    const whatIfs = o.after?.map((play) => play());
    // a note may quote the answer: the reason is the reference code's, in its own words
    const note = typeof o.note === "function" ? o.note(r.result.messages?.[0]?.content ?? "") : o.note;
    push({ kind: "message", from: who === "bank" ? BANK : AGENT, to: PUBLISHER, title, operation, channel: "api", marks: o.marks ?? [], at: clock, spec: o.spec, highlight: o.highlight, note, body, ...r, ...(whatIfs ? { whatIfs } : {}) });
    return r.result;
  };
  const instead = (question: string, because: RegExp, operation: string, body: Record<string, unknown>, note?: string) => () => whatIf(SLUG, question, "refused", because, operation, body, aside(callers.shopper, operation, body), note);
  let mandates = 0;
  const mandate = (claims: Record<string, unknown>) => ({ id: `example:m-${++mandates}`, subject: HH, personId: PAT, agentId: AGENT, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true, ...claims });
  /** A mandate Pat signs, shown with its claims beside the signed token. */
  const sign = (title: string, claims: Record<string, unknown>, marks: Mark[], highlight: string, note: string) => {
    const full = mandate(claims), signed = signMandate(full as MandateClaimsT, pat.privateKey, "pat-key");
    push({ kind: "message", from: PAT, to: AGENT, title, channel: "device", marks, at: clock, spec: claims.type === "revocation" ? "17-withdrawing-consent-and-deletion" : "6-mandates", highlight, note, body: { claims: full, signed } });
    return { id: full.id, signed };
  };

  // ---- before the story: the application Pat's agent drafted. These two calls set the scene and are not steps of it.
  const scenario = { id: "example:sc-take-back", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL", county: "17031" }, amountCents: 40000000, termMonths: 360,
    creditScore: { score: 742, pull: "soft" }, dti: 36, residency: "us_citizen", occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: 50000000, estimatedValueCents: 51000000 }] };
  const draft = (n: number) => {
    const r = send(callers.shopper, "create_application", { scenarioId: scenario.id, productId: product.id, providerId: BANK, householdRef: HH });
    if (r.result.status !== "ok") throw new Error(`${SLUG}: application ${n} could not be drafted: ${JSON.stringify(r.result).slice(0, 300)}`);
    return (r.result.data as { application: { id: string } }).application.id;
  };
  if (send("anyone", "search_products", { scenario }).result.status !== "ok") throw new Error(`${SLUG}: the scenario was not accepted`);
  const applicationId = draft(1);

  // ---- 1. the application is shared, under one consent
  const fields = ["contact", "income", "assets", "credit", "property"];
  push({ kind: "say", from: AGENT, text: `Your application to ${bankName} is ready. To send it, I need your consent to share your contact details, income, assets, credit and property details, and your Social Security number.` });
  const consent = sign("Pat signs a consent to share the application", { type: "data_sharing_consent", providerId: BANK, applicationId, fields, ssn: true }, ["signed", "needs_person", "consent"], "fields",
    "Everything the lender receives is shared under this one consent. Its id is what a withdrawal names.");
  const delivered = call("shopper", "submit_application", "The agent submits the application", { applicationId, consent: consent.signed }, { spec: "2-operations", marks: ["consent", "signed"], highlight: "applicationId", expect: "ok" });
  const sent = (delivered.data as { application: { status: string } }).application;
  if (sent.status !== "delivered") throw new Error(`${SLUG}: the application is ${sent.status}, not delivered`);
  push({ kind: "message", from: PUBLISHER, to: BANK, title: `The publisher delivers the application to ${bankName}`, channel: "api", marks: ["consent"], at: clock, spec: "2-operations", highlight: "fields",
    note: "The reference code records the delivery and the consent it was made under. It does not build the export, so the application's contents are not shown here.", body: { application: sent } });

  // ---- 2. two days later, Pat withdraws it
  clock = "2026-11-19T14:00:00Z";
  push({ kind: "say", from: PAT, text: `I'm going with another lender. I don't want ${bankName} holding on to my information.` });
  push({ kind: "say", from: AGENT, text: `You can withdraw the consent you gave. After that, nothing more can be shared on that application, and ${bankName} has to delete what it received or say what the law makes it keep.` });
  const revocation = sign("Pat signs a withdrawal of the consent", { type: "revocation", revokesMandateId: consent.id, applicationId, providerId: BANK, reason: "Chose another lender" }, ["signed"], "revokesMandateId",
    "The withdrawal names the consent it withdraws. Unlike sharing a Social Security number, a withdrawal does not need the person present.");
  const second = draft(2);   // for a what-if: a new application the withdrawn consent is tried on
  const again = () => signMandate(mandate({ type: "revocation", revokesMandateId: consent.id, applicationId, providerId: BANK }) as MandateClaimsT, pat.privateKey, "pat-key");
  const revoked = call("shopper", "revoke_consent", "The agent delivers the withdrawal", { applicationId, revocation: revocation.signed }, { spec: "17-withdrawing-consent-and-deletion", marks: ["signed"], highlight: "applicationId", expect: "ok",
    note: "The answer says by when the lender must delete. The 45 days are the protocol's default and not a legal deadline. The law that applies sets the real one.",
    after: [
      instead("What if the same consent were presented again, on a new application?", /withdrew this consent/, "submit_application", { applicationId: second, consent: consent.signed },
        "The first reason is the withdrawal. The second would have applied in any case: the consent names the first application."),
      instead("What if the withdrawal were sent a second time?", /already withdrawn/, "revoke_consent", { applicationId, revocation: again() }, "The date deletion is due stays where the first withdrawal put it."),
    ] });
  const due = (revoked.data as { revokedAt: string; deletionDueBy: string }).deletionDueBy;
  const days = Math.round((Date.parse(due) - Date.parse(clock)) / 86400000);
  if (provider.applications.get(applicationId)?.consent?.deletion?.dueBy !== due) throw new Error(`${SLUG}: a second withdrawal moved the date deletion is due`);
  push({ kind: "say", from: AGENT, text: `Done. The consent is withdrawn, and ${bankName} has ${days} days, until ${due.slice(0, 10)}, to delete what it received.` });

  // ---- 3. the lender can ask for nothing more
  clock = "2026-11-20T16:00:00Z";
  const condition = { key: "pay-stubs", stage: "prior_to_approval", kind: "document", document: { kind: "pay_stub", count: 2 }, reason: "Income", requestedOf: "borrower", status: "open", history: [{ status: "open", at: clock, by: "underwriter" }] };
  const turnedAway = call("bank", "open_conditions", `${bankName} asks for two pay stubs`, { applicationId, conditions: [condition] }, { spec: "17-withdrawing-consent-and-deletion", marks: ["refused"], highlight: "key", expect: "rejected",
    note: (said) => `The request is turned away, and the answer says why: "${said}" Nothing reaches Pat's agent.` });
  if (!turnedAway.messages?.some((m) => m.code === "consent.revoked")) throw new Error(`${SLUG}: the lender's request was not turned away because of the withdrawal`);

  // ---- 4. the lender confirms what it deleted, and what it keeps
  clock = "2026-11-26T15:00:00Z";
  const retained = [{ category: "A record of the application", basis: "legal_retention", until: "2028-12-31" }];
  call("bank", "confirm_deletion", `${bankName} confirms the deletion`, { applicationId, retained }, { spec: "17-withdrawing-consent-and-deletion", highlight: "basis", expect: "ok",
    note: "The lender lists anything it keeps, with the legal basis. What it keeps here, and until when, is an example. The law that applies decides both." });
  const read = call("shopper", "get_application", "The agent reads the application", { applicationId }, { spec: "17-withdrawing-consent-and-deletion", highlight: "confirmedAt", expect: "ok" });
  const state = (read.data as { application: { consent?: { revokedAt?: string; deletion?: { dueBy: string; confirmedAt?: string; retained: { category: string; basis: string; until?: string }[] } } } }).application.consent;
  if (!state?.revokedAt || !state.deletion?.confirmedAt || state.deletion.retained.length !== 1) throw new Error(`${SLUG}: the application does not show the withdrawal and the confirmed deletion`);
  const kept = state.deletion.retained[0];
  push({ kind: "say", from: AGENT, text: `${bankName} confirmed on ${state.deletion.confirmedAt.slice(0, 10)} that it deleted your application. It kept one thing: ${kept.category[0].toLowerCase()}${kept.category.slice(1)}, which it says the law requires it to hold until ${kept.until}. The consent can't be used again.` });

  const confirmStep = steps.findIndex((s) => s.kind === "message" && s.operation === "confirm_deletion") + 1;
  return { slug: SLUG, title: "Take it back", summary: "Pat withdraws a consent. The lender can ask for nothing more, and confirms what it deleted and what the law makes it keep.",
    schemaVersion: SCHEMA_VERSION, capabilityVersion: CAPABILITY_VERSION, records: ["application", "signed-mandate"], parties, facts: facts(), loanFields: loanFields(),
    ledgerNotes: [`${PUBLISHER_NAME} is not in the table. It is the service Pat's agent signs in to, and it held Pat's household record before this story began.`,
      `For ${bankName}, the table shows what the consent covered, and so what the bank was sent. At step ${confirmStep} the bank confirms deleting it, apart from what it lists as kept. That confirmation is the bank's own statement. The protocol records it and cannot check it.`], steps };
}

if (import.meta.main) console.log(JSON.stringify(record(), null, 2));
