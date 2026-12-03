/**
 * Demo story "Apply once, with consent": Pat applies to the lender they chose. The application goes nowhere until Pat
 * signs a consent, identity verification is handed to Pat, the lender's quote arrives with a Loan Estimate, and the
 * rate is locked on Pat's signed acceptance of that exact quote.
 *
 * This file runs the story against the reference provider with a fixed clock and records every message as it is
 * produced. It follows test/flow.test.ts. The lender is fictional; its product is the conformance suite's conforming
 * loan under the lender's name, and its rates are the story's own inputs. Only the `say` lines, titles and notes are
 * written by hand, and the story stops with an error if a step does not end the way those lines describe.
 *
 * Two steps carry what-ifs: attempts the agent could have made in their place, each played against the same provider
 * just before the step itself. The story stops if one is not turned away the way its question says.
 *
 *   bun run scripts/demos/apply-with-consent.ts     print the recording as JSON
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceProvider } from "../../src/protocol/reference";
import { LimitTable } from "../../src/core/limits";
import { signMandate, canonicalHash, quoteTermsHash, type MandateClaimsT } from "../../src/protocol/mandates";
import { CAPABILITY_VERSION } from "../../src/protocol/protocol";
import { SCHEMA_VERSION } from "../../src/core/primitives";
import type { Principal } from "../../src/protocol/security";
import { recorder, calls, whatIf, type Caller, type Mark, type Party, type Recording, type WhatIf } from "./recorder";
import { cast, PUBLISHER_NAME } from "./cast";

const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const SLUG = "apply-with-consent";

export function record(): Recording {
  let clock = "2026-11-17T15:00:00Z";

  // ---- the cast
  const L = cast();
  const BANK = "example:inst_first_bank", PUBLISHER = "example:pub_market", HH = "example:hh_pat", PAT = "example:pat", AGENT = "agent:muse";
  const bank = L.institutions.find((i: { id: string }) => i.id === BANK) as { legalName: string; identifiers: { scheme: string; value: string }[] };
  const bankName = bank.legalName.replace(/,? (N\.A\.|LLC|Inc)$/, "");
  const parties: Party[] = [
    { id: PAT, name: "Pat", role: "Buying a home", side: "shopper" },
    { id: AGENT, name: "Pat's agent", role: "Pat's own AI assistant. It speaks for Pat", side: "shopper" },
    { id: PUBLISHER, name: PUBLISHER_NAME, role: "The service Pat's agent signs in to. It holds Pat's application and delivers it to the lender Pat chooses", side: "router", holdsRecord: true },
    { id: BANK, name: bankName, legalName: bank.legalName, role: "The lender Pat chose", side: "provider", nmlsId: bank.identifiers.find((x) => x.scheme === "nmls")?.value },
  ];
  const fixture = (file: string, name: string) => structuredClone(load(file).valid.find((c: { name: string }) => c.name === name).record);
  const product = { ...fixture("financing-product.json", "wholesaleConforming"), id: "example:firstbank-conforming-30", institutionId: BANK };
  const household = { id: HH, people: [{ id: PAT, roles: ["borrower"] as ["borrower"], attributes: [] }], income: [], accounts: [],
    assets: [{ id: "example:home", kind: "property" as const, propertyId: "example:prop-1", address: "Illustrative", fips: "17031", propertyType: "sfr", purchasePriceCents: 50000000, attributes: [], valuations: [] }] };
  const lender = { institutionId: BANK, kindAtQuote: "bank", role: "lender", channel: "retail", affiliated: false, nmlsId: "0000002" } as const;
  const RATE = 5.875, APR = 6.01;   // the lender's pricing in this story: an input, not a computed figure

  // ---- the reference provider, standing in for the publisher and for the lender behind it
  const pat = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const tokens: Record<string, Principal> = { shopper: { role: "shopper", subjectId: HH, scopes: ["finance:read", "finance:apply", "finance:lock", "finance:message"] } };
  const agentKey = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const shopper: Caller = { agentId: AGENT, keyId: "agent-key-1", privateKey: agentKey.privateKey, token: "shopper" };
  const provider = new ReferenceProvider({ agentKeys: { [shopper.keyId]: { key: agentKey.publicKey, agentId: AGENT } }, products: [product], households: [household], personKeys: { "pat-key": { key: pat.publicKey, personId: PAT, householdRef: HH } },
    now: () => clock, identityVerificationRequired: true, humanStepUrl: "https://bank.example/continue",
    limits: load("limit-table.json").valid.map((c: { record: unknown }) => LimitTable.parse(c.record)),
    authenticate: (h) => tokens[(h.authorization ?? "").replace("Bearer ", "")] ?? null,
    estimate: (s, p) => ({ id: "example:est-three-quotes", kind: "estimate", productId: p.id, productVersion: 1, scenarioId: s.id, provider: lender, createdAt: clock, expiresAt: "2026-11-17T23:59:00Z", status: "active",
      headline: { value: APR, unit: "pct", basis: "apr" }, disclosures: [{ code: "estimate_not_quote" }], detail: { family: "financing", noteRate: RATE, apr: APR, aprMethod: "reg_z_actuarial" } }),
  });
  const { steps, push, facts, loanFields } = recorder(parties, { identifies: (m) => m.to === PUBLISHER && m.from === AGENT && !!m.headers?.authorization });

  const send = calls(provider, () => clock), aside = calls(provider, () => clock, "whatif-");
  /** One call by the agent, recorded. `expect` is the envelope status the story's next lines depend on. `whatIfs` are played first, so each meets the provider as the step itself is about to. */
  const call = (operation: string, title: string, body: Record<string, unknown>, o: { spec: string; marks?: Mark[]; highlight?: string; note?: string; signedIn?: boolean; expect: string; whatIfs?: (() => WhatIf)[] }) => {
    const whatIfs = o.whatIfs?.map((play) => play());
    // an open operation is called with no signature and no sign-in; every other call is signed with the agent's key
    const r = send(o.signedIn === false ? "anyone" : shopper, operation, body);
    if (r.result.status !== o.expect) throw new Error(`${SLUG}: the story says ${operation} ends ${o.expect}, and it ended ${r.result.status ?? `HTTP ${r.httpStatus}`}: ${JSON.stringify(r.result.messages ?? r.result).slice(0, 300)}`);
    push({ kind: "message", from: AGENT, to: PUBLISHER, title, operation, channel: "api", marks: o.marks ?? [], at: clock, spec: o.spec, highlight: o.highlight, note: o.note, body, ...r, ...(whatIfs ? { whatIfs } : {}) });
    return r.result;
  };
  /** Something the agent could have sent in a step's place, signed like any call of its own, and how the provider answered. */
  const instead = (question: string, outcome: WhatIf["outcome"], because: RegExp, operation: string, body: Record<string, unknown>, note?: string) => () => whatIf(SLUG, question, outcome, because, operation, body, aside(shopper, operation, body), note);
  let mandates = 0;
  /** A mandate Pat signs, with Pat present, shown with its claims beside the signed token. */
  const mandate = (claims: Record<string, unknown>) => ({ id: `example:m-${++mandates}`, subject: HH, personId: PAT, agentId: AGENT, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true, ...claims });
  /** A mandate for a what-if: one that is not part of the story. `key` is whose key signs it. */
  const other = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const asideMandate = (claims: Record<string, unknown>, key = pat.privateKey) => signMandate(mandate(claims) as MandateClaimsT, key, "pat-key");
  const sign = (title: string, claims: Record<string, unknown>, highlight: string, note: string) => {
    const full = mandate(claims);
    const signed = signMandate(full as MandateClaimsT, pat.privateKey, "pat-key");
    push({ kind: "message", from: PAT, to: AGENT, title, channel: "device", marks: ["signed", "needs_person"], at: clock, spec: "6-mandates", highlight, note, body: { claims: full, signed } });
    return signed;
  };

  // ---- 1. an estimate, then the application
  push({ kind: "say", from: PAT, text: `I'd like to apply to ${bankName} for the 30-year loan.` });
  const scenario = { id: "example:sc-apply", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL", county: "17031" }, amountCents: 40000000, termMonths: 360,
    creditScore: { score: 742, pull: "soft" }, dti: 36, residency: "us_citizen", occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: 50000000, estimatedValueCents: 51000000 }] };
  const est = call("estimate", `The agent asks for ${bankName}'s estimate`, { scenario, productId: product.id }, { spec: "2-operations", marks: ["anonymous"], highlight: "amountCents", signedIn: false, expect: "ok",
    note: "This operation is open. It needs no sign-in." });
  const estimate = (est.data as { estimate: { kind: string; disclosures: { code: string }[]; detail: { noteRate: number; apr: number } } }).estimate;
  if (estimate.kind !== "estimate" || !estimate.disclosures.some((d) => d.code === "estimate_not_quote")) throw new Error(`${SLUG}: the estimate is no longer marked as not a quote`);
  push({ kind: "say", from: AGENT, text: `${bankName}'s estimate is a ${estimate.detail.noteRate.toFixed(3)}% rate, ${estimate.detail.apr.toFixed(3)}% APR. It is an estimate, and only the bank's quote can be locked. I'll start the application. The bank gets none of it until you sign.` });

  const created = call("create_application", "The agent starts the application", { scenarioId: scenario.id, productId: product.id, providerId: BANK, householdRef: HH }, { spec: "2-operations", highlight: "providerId", expect: "ok",
    note: "The application is a draft, held by the publisher. The lender has not seen it." });
  const application = (created.data as { application: { id: string; status: string } }).application;
  if (application.status !== "draft") throw new Error(`${SLUG}: a new application is no longer a draft`);

  // ---- 2. consent, then the step that is Pat's alone
  const fields = ["contact", "income", "assets", "credit", "property"];
  push({ kind: "say", from: AGENT, text: `To send it, I need your consent to share your contact details, income, assets, credit and property details with ${bankName}, and your Social Security number. Sharing the number means you have to sign it yourself.` });
  const terms = { type: "data_sharing_consent", providerId: BANK, applicationId: application.id, fields, ssn: true };
  const consent = sign("Pat signs a consent to share the application", terms, "fields",
    "The consent names one lender, one application and the kinds of data shared.");
  const submit = (c: unknown) => ({ applicationId: application.id, consent: c });
  const held = call("submit_application", "The agent submits the application", submit(consent), { spec: "7-human-handoff", marks: ["consent", "needs_person"], highlight: "applicationId", expect: "needs_human",
    note: "The answer is not a refusal. The application waits, and the answer says what Pat has to do and where.",
    whatIfs: [
      instead("What if the consent had been signed without Pat there?", "refused", /person present/, "submit_application", submit(asideMandate({ ...terms, humanPresent: false }))),
      instead("What if the consent named a different lender?", "refused", /different provider/, "submit_application", submit(asideMandate({ ...terms, providerId: "example:inst_chicago_broker" }))),
      instead("What if a key that is not Pat's had signed it?", "refused", /signature doesn't verify/, "submit_application", submit(asideMandate(terms, other.privateKey))),
    ] });
  if (held.requiresHuman?.reason !== "identity_verification") throw new Error(`${SLUG}: the hand-off is no longer for identity verification`);
  push({ kind: "say", from: AGENT, text: `${bankName} needs you to verify your identity on its own page first. I'll wait.` });
  push({ kind: "say", from: PAT, text: "Done." });
  provider.completeIdentityVerification(HH, PAT);
  const delivered = call("submit_application", "The agent submits the application again", { applicationId: application.id, consent }, { spec: "7-human-handoff", marks: ["consent", "signed"], highlight: "applicationId", expect: "ok",
    note: "Pat verified their identity on the bank's page in between. That step happens outside the protocol." });
  const sent = (delivered.data as { application: { status: string; consent: { fields: string[]; ssn: boolean } } }).application;
  if (sent.status !== "delivered") throw new Error(`${SLUG}: the application is ${sent.status}, not delivered`);
  push({ kind: "message", from: PUBLISHER, to: BANK, title: `The publisher delivers the application to ${bankName}`, channel: "api", marks: ["consent"], at: clock, spec: "2-operations", highlight: "fields",
    note: "The reference code records the delivery, the consent it was made under and the export it names. It does not build the export, so the application's contents are not shown here.",
    body: { application: sent } });
  push({ kind: "say", from: AGENT, text: `${bankName} has your application.` });

  // ---- 3. the lender's quote, with a Loan Estimate that Pat must be shown
  clock = "2026-11-18T16:30:00Z";
  // the hash stands in for the Loan Estimate document's own
  const leHash = canonicalHash({ document: "loan-estimate-v1", noteRate: RATE });
  const base = fixture("quote.json", "providerQuote");
  provider.receiveProviderQuote({ ...base, id: "example:q-apply-1", applicationId: application.id, scenarioId: scenario.id, productId: product.id, provider: lender, lenderOfRecordId: undefined,
    createdAt: clock, expiresAt: "2026-11-30T00:00:00Z", commitment: undefined, headline: { value: APR, unit: "pct", basis: "apr" },
    disclosures: [{ code: "tila", mustPresent: true, contentHash: leHash, documentId: "example:doc_le_1" }], documents: [{ kind: "loan_estimate", ref: "example:doc_le_1", issuedAt: clock }],
    loanEstimate: { documentId: "example:doc_le_1", issuedAt: clock, deliveredAt: clock }, paymentSchedule: undefined, detail: { ...base.detail, noteRate: RATE, apr: APR, buydown: undefined } });
  const quote = provider.quotes.get("example:q-apply-1")!;
  push({ kind: "message", from: BANK, to: PUBLISHER, title: `${bankName} sends its quote, with a Loan Estimate`, channel: "api", marks: [], at: clock, spec: "loan-estimates", highlight: "mustPresent",
    note: "The quote names a disclosure the person must be shown, by the hash of its content.", body: { quote } });
  const listed = call("list_quotes", "The agent reads the quote", { applicationId: application.id }, { spec: "2-operations", highlight: "applicationId", expect: "ok" });
  const quotes = (listed.data as { quotes: { id: string; kind: string; detail: { noteRate: number; apr: number } }[] }).quotes;
  if (quotes.length !== 1 || quotes[0].kind !== "provider_quote") throw new Error(`${SLUG}: expected one provider quote, and got ${quotes.length}`);
  const LOCK_DAYS = 45;
  push({ kind: "say", from: AGENT, text: `${bankName}'s quote is in: a ${quotes[0].detail.noteRate.toFixed(3)}% rate, ${quotes[0].detail.apr.toFixed(3)}% APR, with a Loan Estimate. To lock it for ${LOCK_DAYS} days I need two signatures from you. One says you were shown the Loan Estimate. The other accepts this exact quote.` });

  // ---- 4. the lock, bound to what Pat signed
  const acknowledgment = sign("Pat acknowledges the Loan Estimate", { type: "disclosure_acknowledgment", quoteId: quote.id, disclosures: [{ code: "tila", contentHash: leHash }] }, "contentHash",
    "The acknowledgment carries the hash of the document Pat was shown. An acknowledgment of different content does not count.");
  const acceptance = sign("Pat accepts the quote", { type: "lock_acceptance", quoteId: quote.id, quoteHash: quoteTermsHash(quote), lockDays: LOCK_DAYS }, "quoteHash",
    "The acceptance carries a hash of the quote's terms and the length of the lock. It cannot be used for a changed quote or a different period.");
  const accept = (over: Record<string, unknown> = {}) => asideMandate({ type: "lock_acceptance", quoteId: quote.id, quoteHash: quoteTermsHash(quote), lockDays: LOCK_DAYS, ...over });
  const acknowledge = () => asideMandate({ type: "disclosure_acknowledgment", quoteId: quote.id, disclosures: [{ code: "tila", contentHash: leHash }] });
  const changed = quoteTermsHash({ ...quote, detail: { ...quote.detail, noteRate: RATE + 0.125 } } as typeof quote);
  const locked = call("request_lock", "The agent asks for the lock", { quoteId: quote.id, lockDays: LOCK_DAYS, acceptance, disclosureAcknowledgment: acknowledgment }, { spec: "6-mandates", marks: ["signed"], highlight: "lockDays", expect: "ok",
    whatIfs: [
      instead("What if the agent had asked without Pat's acknowledgment of the Loan Estimate?", "held", /acknowledge/, "request_lock", { quoteId: quote.id, lockDays: LOCK_DAYS, acceptance: accept() },
        "The lock waits until Pat has been shown the Loan Estimate and has acknowledged it."),
      instead("What if Pat had accepted different terms from the ones in the quote?", "refused", /different version/, "request_lock", { quoteId: quote.id, lockDays: LOCK_DAYS, acceptance: accept({ quoteHash: changed }), disclosureAcknowledgment: acknowledge() },
        `Here the acceptance carries the hash of the same quote at a ${(RATE + 0.125).toFixed(3)}% rate.`),
      instead(`What if the agent had asked for 60 days, when Pat accepted ${LOCK_DAYS}?`, "refused", new RegExp(`accepted a ${LOCK_DAYS}-day lock`), "request_lock", { quoteId: quote.id, lockDays: 60, acceptance: accept(), disclosureAcknowledgment: acknowledge() }),
    ] });
  const lock = (locked.data as { lock: { status: string; lockDays?: number; expiresAt?: string } }).lock;
  if (lock.status !== "locked") throw new Error(`${SLUG}: the lock is ${lock.status}`);
  push({ kind: "say", from: AGENT, text: `Locked at ${quotes[0].detail.noteRate.toFixed(3)}% for ${LOCK_DAYS} days${lock.expiresAt ? `, until ${lock.expiresAt.slice(0, 10)}` : ""}.` });

  return { slug: SLUG, title: "Apply once, with consent", summary: "Pat applies to one lender. Nothing reaches the lender until Pat signs, and the rate is locked on the exact quote Pat accepted.",
    schemaVersion: SCHEMA_VERSION, capabilityVersion: CAPABILITY_VERSION, records: ["application", "signed-mandate", "quote"], parties, facts: facts(), loanFields: loanFields(),
    ledgerNotes: [`${PUBLISHER_NAME} is not in the table. It is the service Pat's agent signs in to, and it held Pat's household record before this story began.`, `For ${bankName}, the table shows what the consent covers.`], steps };
}

if (import.meta.main) console.log(JSON.stringify(record(), null, 2));
