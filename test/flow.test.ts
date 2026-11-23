/**
 * End-to-end mortgage flow over the Personal Finance Protocol, against the reference provider:
 * discovery, screening with explanations, estimate, application under consent, human handoff,
 * provider quote, disclosure acknowledgment, lock acceptance, and an autonomous lock under an intent mandate.
 */
import { z } from "zod";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceProvider } from "../src/protocol/reference";
import { Manifest, Envelope, ProtocolError, CAPABILITY_VERSION, OPERATIONS, mcpTools } from "../src/protocol/protocol";
import { signMandate, canonicalHash, type MandateClaimsT } from "../src/protocol/mandates";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const find = (f: string, n: string) => structuredClone(load(f).valid.find((c: { name: string }) => c.name === n).record);

// ---- the person's signing key (in practice: device-held, discovered via the manifest's keyDiscovery)
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const { privateKey: strangerKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const NOW = "2026-11-17T15:00:00Z", LATER = "2026-12-31T00:00:00Z";
const HH = "example:hh_flow";
const sign = (c: MandateClaimsT, key = privateKey) => signMandate(c, key, "person-key-1");
const base = (id: string, humanPresent = true) => ({ id, subject: HH, agentId: "agent:muse", issuedAt: NOW, expiresAt: LATER, humanPresent });

// ---- products: a conforming loan, a HELOC, and a screener product with a minimum appraised value
const conforming = find("financing-product.json", "wholesaleConforming");
const heloc = find("financing-product.json", "heloc");
const minAppraisal = { ...structuredClone(conforming), id: "example:min-appraisal-30",
  rules: [{ key: "min-appraised-value", when: { field: "appraisedValueCents", checks: [{ op: "lt", value: 10000000 }] }, effect: "ineligible", note: "Minimum appraised value $100,000" }] };

// ---- a household whose property has an appraisal and an AVM
const household = { id: HH, people: [{ id: "example:p1", roles: ["borrower"] as ["borrower"], attributes: [] }], income: [], accounts: [],
  assets: [{ id: "example:home", kind: "property" as const, propertyId: "example:prop-1", address: "Illustrative", fips: "17031", propertyType: "sfr",
    purchasePriceCents: 50000000, attributes: [],
    valuations: [
      { valueCents: 9500000, effectiveDate: "2026-10-01", method: "full_appraisal" as const, formType: "uniform_residential_appraisal_report" },
      { valueCents: 51000000, effectiveDate: "2026-11-01", method: "automated_valuation_model" as const, provider: "publisher" },
    ] }] };

const provider = new ReferenceProvider({
  products: [conforming, heloc, minAppraisal], households: [household], personKeys: { "person-key-1": publicKey },
  now: () => NOW, identityVerificationRequired: true,
  estimate: (s, p) => ({ id: `example:est-${p.id.split(":")[1]}`, kind: "estimate", productId: p.id, productVersion: 1, scenarioId: s.id,
    provider: { institutionId: p.institutionId, kindAtQuote: "independent_mortgage_bank", role: "lender", channel: "direct", affiliated: false, nmlsId: "000001" },
    createdAt: NOW, expiresAt: "2026-11-17T23:59:00Z", status: "active", headline: { value: 6.125, unit: "pct", basis: "apr" },
    disclosures: [{ code: "estimate_not_quote" }], detail: { family: "financing", noteRate: 5.99, apr: 6.125, aprMethod: "reg_z_actuarial" } }),
});

let seq = 0;
const headers = (extra: Record<string, string> = {}) => ({ "agent-id": "agent:muse", "signature-input": 'sig1=("@method" "@path");keyid="agent-1"', signature: "sig1=:placeholder:",
  "request-id": `req-${++seq}`, "protocol-version": CAPABILITY_VERSION, ...extra });
const call = (op: string, body: unknown, extra: Record<string, string> = {}) => provider.handle(op, headers(extra), body);
const data = <T = Record<string, unknown>>(r: { body: Record<string, unknown> }) => r.body.data as T;
const codes = (r: { body: Record<string, unknown> }) => ((r.body.messages as { code: string }[]) ?? []).map((m) => m.code);

// ---- 0. discovery
const manifest = Manifest.parse({
  protocol: "personal-finance", schemaVersion: "0.9.0",
  publisher: { name: "Example Publisher", url: "https://publisher.example" },
  capabilities: Object.entries({ products: 1, estimates: 1, applications: 1, quotes: 1, locks: 1 }).map(([k]) =>
    ({ name: `org.personalfinanceprotocol.${k}`, version: CAPABILITY_VERSION, spec: `https://personalfinanceprotocol.org/spec/${CAPABILITY_VERSION}/${k}` })),
  bindings: [{ transport: "rest", endpoint: "https://publisher.example/personal-finance" }, { transport: "mcp", endpoint: "https://publisher.example/mcp" }],
  auth: { poppy: "https://publisher.example/.well-known/poppy.json", scopes: ["finance:read", "finance:apply", "finance:lock"] },
  mandates: { formats: ["jws-es256"], keyDiscovery: "Person keys are registered at sign-in and listed per household." },
  requestSigning: { standard: "rfc9421", algorithms: ["ecdsa-p256-sha256", "ed25519"] },
});
mkdirSync("examples/well-known", { recursive: true });
writeFileSync("examples/well-known/personal-finance.json", JSON.stringify(manifest, null, 2) + "\n");
report(true, "manifest validates");
report(mcpTools().length === Object.keys(OPERATIONS).length, "every operation is also an MCP tool");

// ---- 1. protocol errors are HTTP errors; business outcomes are 200 + messages
const noKey = provider.handle("create_application", headers(), { scenarioId: "example:sc", productId: conforming.id, providerId: conforming.institutionId, householdRef: HH });
report(noKey.httpStatus === 400 && ProtocolError.safeParse(noKey.body).success && (noKey.body.error as { detail: string }).detail === "idempotency-key", "missing idempotency key → 400 protocol error");
const oldVersion = call("search_products", { scenario: { id: "example:s0", asOf: "2026-11-17", family: "financing", geo: { state: "IL" } } }, { "protocol-version": "2025-01-01" });
report(oldVersion.httpStatus === 400, "unsupported capability version → 400");

// ---- 2. screening with explanations
const scenario = { id: "example:sc_flow", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase",
  geo: { state: "IL" }, amountCents: 40000000, termMonths: 360, creditScore: { score: 742, pull: "soft" }, dti: 36, residency: "us_citizen",
  occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 50000000, estimatedValueCents: 51000000 }] };
const search = call("search_products", { scenario });
report(search.httpStatus === 200 && Envelope(z.any()).safeParse(search.body).success, "search: 200 envelope");
const results = data<{ results: { productId: string; decision: string; messages: { code: string; content: string }[]; fieldsUsed: { field: string; from: string; value: unknown }[] }[] }>(search).results;
const r = (id: string) => results.find((x) => x.productId === id)!;
report(r(conforming.id).decision === "eligible", "search: conforming eligible");
report(r(conforming.id).messages.some((m) => m.code === "eligibility.value_is_estimate"), "search: flags LTV based on an estimate, not an appraisal");
report(r(conforming.id).fieldsUsed.find((u) => u.field === "ltv")?.value === 80, "search: LTV 80% from the lesser of price and estimate");
report(r(heloc.id).decision === "ineligible" && r(heloc.id).messages.some((m) => m.code === "eligibility.purpose_not_allowed"), "search: HELOC not offered for a purchase, with reason");
report(r(minAppraisal.id).decision === "needs_info" && r(minAppraisal.id).messages.some((m) => m.code === "eligibility.needs_field"), "search: no appraisal yet → needs info, not a silent pass");

const withHousehold = { ...scenario, id: "example:sc_flow_hh", householdRef: HH, collateral: [{ kind: "property", propertyType: "sfr" }] };
const search2 = data<typeof results extends never ? never : { results: typeof results }>(call("search_products", { scenario: withHousehold, productIds: [minAppraisal.id] })).results[0];
const appraisedUse = search2.fieldsUsed.find((u) => u.field === "appraisedValueCents");
report(search2.decision === "ineligible" && search2.messages.some((m) => m.code === "eligibility.rule_ineligible" && m.content.includes("$95,000")),
  "screener: minimum appraised value applied, with the value in the explanation", search2.messages.map((m) => m.content).join(" | "));
report(!!appraisedUse && appraisedUse.from.includes("valuations[method=full_appraisal"), "screener: says where the appraised value came from", appraisedUse?.from);
report(search2.messages.some((m) => (m as { path?: string }).path === "rules[key=min-appraised-value]"), "screener: explanation points to the rule by key, not position");

// ---- 3. estimate
const est = call("estimate", { scenario, productId: conforming.id });
const estQuote = data<{ estimate: { kind: string; disclosures: { code: string }[] } }>(est).estimate;
report(est.body.status === "ok" && estQuote.kind === "estimate" && estQuote.disclosures.some((d) => d.code === "estimate_not_quote"), "estimate: an estimate, disclosed as not a quote");

// ---- 4. application, consent, human handoff, idempotency
const created = call("create_application", { scenarioId: scenario.id, productId: conforming.id, providerId: conforming.institutionId, householdRef: HH }, { "idempotency-key": "create-0001" });
const appId = data<{ application: { id: string; status: string } }>(created).application.id;
report(data<{ application: { status: string } }>(created).application.status === "draft", "application: created as draft");
const replay = call("create_application", { scenarioId: scenario.id, productId: conforming.id, providerId: conforming.institutionId, householdRef: HH }, { "idempotency-key": "create-0001" });
report(JSON.stringify(replay.body.data) === JSON.stringify(created.body.data), "idempotency: replay returns the original result");
const conflict = call("create_application", { scenarioId: "example:other", productId: conforming.id, providerId: conforming.institutionId, householdRef: HH }, { "idempotency-key": "create-0001" });
report(conflict.httpStatus === 409, "idempotency: same key, different request → 409");

const consent = (over: Partial<MandateClaimsT> = {}, key = privateKey) => sign({ ...base("example:m-consent"), type: "data_sharing_consent",
  providerId: conforming.institutionId, applicationId: appId, fields: ["income", "assets", "credit", "property"], ssn: true, ...over } as MandateClaimsT, key);
const s1 = call("submit_application", { applicationId: appId, consent: consent({ humanPresent: false }) }, { "idempotency-key": "submit-1" });
report(s1.body.status === "rejected" && codes(s1).includes("mandate.human_required"), "consent: SSN sharing without the person present is rejected");
const s2 = call("submit_application", { applicationId: appId, consent: consent({}, strangerKey) }, { "idempotency-key": "submit-2" });
report(codes(s2).includes("mandate.invalid_signature"), "consent: wrong signer rejected");
const s3 = call("submit_application", { applicationId: appId, consent: consent({ subject: "example:someone-else" }) }, { "idempotency-key": "submit-3" });
report(codes(s3).includes("mandate.scope_mismatch"), "consent: mandate for another household rejected");
const s4 = call("submit_application", { applicationId: appId, consent: consent() }, { "idempotency-key": "submit-4" });
report(s4.body.status === "needs_human" && (s4.body.requiresHuman as { reason: string }).reason === "identity_verification", "handoff: identity verification goes to the person, with a continue URL");
provider.completeIdentityVerification(HH);
const s5 = call("submit_application", { applicationId: appId, consent: consent() }, { "idempotency-key": "submit-5" });
report(data<{ application: { status: string } }>(s5).application.status === "delivered", "application: delivered after verification");

// ---- 5. provider quote with a must-present Loan Estimate
const leHash = canonicalHash({ document: "loan-estimate-v1", noteRate: 5.99 });
const providerQuote = (id: string, noteRate: number) => ({ ...find("quote.json", "providerQuote"), id, applicationId: appId, scenarioId: scenario.id,
  productId: conforming.id, expiresAt: "2026-11-30T00:00:00Z", commitment: undefined,
  disclosures: [{ code: "tila", mustPresent: true, contentHash: leHash, documentId: "example:doc_le_1" }],
  detail: { ...find("quote.json", "providerQuote").detail, noteRate } });
provider.receiveProviderQuote(providerQuote("example:q-a", 5.99));
const quotes = data<{ quotes: Record<string, unknown>[] }>(call("list_quotes", { applicationId: appId })).quotes;
report(quotes.length === 1 && provider.applications.get(appId)!.status === "quoted", "quotes: provider quote arrives; application quoted");
const qa = quotes[0];

// ---- 6. lock: disclosures first, then acceptance bound to the exact quote
const accept = (quote: Record<string, unknown>, over: Partial<MandateClaimsT> = {}) => sign({ ...base("example:m-lock"), type: "lock_acceptance",
  quoteId: quote.id as string, quoteHash: canonicalHash(quote), lockDays: 45, ...over } as MandateClaimsT);
const ack = (quoteId: string, hash = leHash) => sign({ ...base("example:m-ack"), type: "disclosure_acknowledgment", quoteId, disclosures: [{ code: "tila", contentHash: hash }] } as MandateClaimsT);
const l1 = call("request_lock", { quoteId: qa.id, lockDays: 45, acceptance: accept(qa) }, { "idempotency-key": "lock-1" });
report(l1.body.status === "needs_human" && codes(l1).includes("disclosure.must_present"), "lock: required disclosures must be acknowledged first");
const l2 = call("request_lock", { quoteId: qa.id, lockDays: 45, acceptance: accept(qa), disclosureAcknowledgment: ack(qa.id as string, canonicalHash("other")) }, { "idempotency-key": "lock-2" });
report(l2.body.status === "needs_human", "lock: acknowledging different disclosure content doesn't count");
const tampered = { ...qa, detail: { ...(qa.detail as object), noteRate: 5.5 } };
const l3 = call("request_lock", { quoteId: qa.id, lockDays: 45, acceptance: accept(tampered), disclosureAcknowledgment: ack(qa.id as string) }, { "idempotency-key": "lock-3" });
report(codes(l3).includes("mandate.scope_mismatch"), "lock: acceptance of a different version of the quote is rejected");
const l4 = call("request_lock", { quoteId: qa.id, lockDays: 45, acceptance: accept(qa), disclosureAcknowledgment: ack(qa.id as string) }, { "idempotency-key": "lock-4" });
report(l4.body.status === "ok" && (data<{ lock: { status: string } }>(l4).lock.status === "locked"), "lock: locked with acceptance bound to the quote's hash");

// ---- 7. delegated lock under an intent mandate (person not present): only within the person's limits
provider.receiveProviderQuote(providerQuote("example:q-b", 5.95));
provider.receiveProviderQuote(providerQuote("example:q-c", 6.25));
const intent = (over: Partial<MandateClaimsT> = {}) => sign({ ...base("example:m-intent", false), type: "intent", allowedOperations: ["request_lock"],
  constraints: [{ when: { field: "quoteNoteRate", checks: [{ op: "lte", value: 6.0 }] }, note: "Rate at or below 6.00%" }],
  scope: { providerIds: [conforming.institutionId] }, promptPlayback: "Lock my 30-year fixed if the rate is 6% or lower.", ...over } as MandateClaimsT);
const qb = provider.quotes.get("example:q-b")!, qc = provider.quotes.get("example:q-c")!;
const l5 = call("request_lock", { quoteId: qc.id, lockDays: 45, acceptance: intent(), disclosureAcknowledgment: ack(qc.id) }, { "idempotency-key": "lock-5" });
report(codes(l5).includes("mandate.constraint_violation"), "intent: 6.25% is outside the person's 6% limit, so no lock");
const l6 = call("request_lock", { quoteId: qb.id, lockDays: 45, acceptance: intent(), disclosureAcknowledgment: ack(qb.id) }, { "idempotency-key": "lock-6" });
report(l6.body.status === "ok", "intent: 5.95% is within the limit, so the agent locks it");
const l7 = call("request_lock", { quoteId: qc.id, lockDays: 45, acceptance: intent({ expiresAt: "2026-11-01T00:00:00Z" }), disclosureAcknowledgment: ack(qc.id) }, { "idempotency-key": "lock-7" });
report(codes(l7).includes("mandate.expired"), "intent: an expired mandate is rejected");
const l8 = call("request_lock", { quoteId: qc.id, lockDays: 45, acceptance: intent({ allowedOperations: ["estimate"] }), disclosureAcknowledgment: ack(qc.id) }, { "idempotency-key": "lock-8" });
report(codes(l8).includes("mandate.scope_mismatch"), "intent: a mandate that doesn't allow locking can't lock");

// ---- 7b. raw transactions need their own consent scope (bank-statement loans)
const app2 = data<{ application: { id: string } }>(call("create_application", { scenarioId: scenario.id, productId: conforming.id, providerId: conforming.institutionId, householdRef: HH }, { "idempotency-key": "create-0002" })).application.id;
const txConsent = (over: Partial<MandateClaimsT> = {}) => sign({ ...base("example:m-consent-tx"), type: "data_sharing_consent",
  providerId: conforming.institutionId, applicationId: app2, fields: ["income", "assets", "transactions"], ssn: false, ...over } as MandateClaimsT);
const t1 = call("submit_application", { applicationId: app2, consent: txConsent() }, { "idempotency-key": "submit-tx-1" });
report(codes(t1).includes("mandate.scope_mismatch"), "transactions: naming the field without months and accounts is rejected");
const t2 = call("submit_application", { applicationId: app2, consent: txConsent({ transactions: { months: 24 }, humanPresent: false } as Partial<MandateClaimsT>) }, { "idempotency-key": "submit-tx-2" });
report(codes(t2).includes("mandate.human_required"), "transactions: sharing raw transactions needs the person present");
const t3 = call("submit_application", { applicationId: app2, consent: txConsent({ transactions: { months: 24, accountIds: ["example:acct_biz_b"] } } as Partial<MandateClaimsT>) }, { "idempotency-key": "submit-tx-3" });
const a3 = data<{ application: { status: string; consent: { transactions?: { months: number } } } }>(t3).application;
report(a3.status === "delivered" && a3.consent.transactions?.months === 24, "transactions: 24 months of statements shared under an explicit scope");

// ---- 8. every response is a valid envelope or protocol error
const all = [search, est, created, s1, s4, s5, l1, l3, l4, l5, l6];
report(all.every((x) => (x.httpStatus === 200 ? Envelope(z.any()) : ProtocolError).safeParse(x.body).success), "every response is a valid envelope");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
