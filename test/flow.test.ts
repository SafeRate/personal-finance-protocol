/**
 * End-to-end mortgage flow over the Personal Finance Protocol, against the reference provider:
 * discovery, screening with explanations, estimate, application under consent, human handoff,
 * provider quote, disclosure acknowledgment, lock acceptance, and an autonomous lock under an intent mandate.
 */
import { z } from "zod";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceProvider } from "../src/protocol/reference";
import { signPropertyFacts } from "../src/protocol/propertyFacts";
import { generateMlDsa } from "../src/protocol/signatures";
import { keysFromManifest, RecordKey } from "../src/protocol/registry";
import { LimitTable } from "../src/core/limits";
import { Manifest, Envelope, ProtocolError, CAPABILITY_VERSION, OPERATIONS, mcpTools } from "../src/protocol/protocol";
import { signMandate, canonicalHash, quoteTermsHash, type MandateClaimsT } from "../src/protocol/mandates";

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
const base = (id: string, humanPresent = true) => ({ id, subject: HH, personId: "example:person-1", agentId: "agent:muse", issuedAt: NOW, expiresAt: LATER, humanPresent });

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

// a data service whose signed property facts the provider accepts (0.78.0)
const svcEc = generateKeyPairSync("ec", { namedCurve: "P-256" }), svcPq = generateMlDsa("ML-DSA-65");
const svcJwk = svcEc.publicKey.export({ format: "jwk" }) as { x: string; y: string };
const dataServices = { "data.example": keysFromManifest([RecordKey.parse({ kid: "svc-es256", jwk: { kty: "EC", crv: "P-256", x: svcJwk.x, y: svcJwk.y } }), RecordKey.parse({ kid: "svc-mldsa65", jwk: svcPq.jwk })]) };
const provider = new ReferenceProvider({ requestSigning: "off", dataServices,   // this flow is about the protocol's steps; signing is tested in security.test.ts

  products: [conforming, heloc, minAppraisal], households: [household], personKeys: { "person-key-1": publicKey },
  now: () => NOW, identityVerificationRequired: true,
  limits: JSON.parse(readFileSync("conformance/limit-table.json", "utf8")).valid.map((c: { record: unknown }) => LimitTable.parse(c.record)),
  authenticate: (h) => h.authorization === "Bearer shopper-token" ? { role: "shopper", subjectId: HH, scopes: ["finance:read", "finance:apply", "finance:lock", "finance:message"] }
    : h.authorization === "Bearer provider-token" ? { role: "provider", subjectId: conforming.institutionId, scopes: ["finance:read", "finance:underwrite", "finance:message", "finance:respond"] } : null,
  estimate: (s, p) => ({ id: `example:est-${p.id.split(":")[1]}`, kind: "estimate", productId: p.id, productVersion: 1, scenarioId: s.id,
    provider: { institutionId: p.institutionId, kindAtQuote: "independent_mortgage_bank", role: "lender", channel: "direct", affiliated: false, nmlsId: "000001" },
    createdAt: NOW, expiresAt: "2026-11-17T23:59:00Z", status: "active", headline: { value: 6.125, unit: "pct", basis: "apr" },
    disclosures: [{ code: "estimate_not_quote" }], detail: { family: "financing", noteRate: 5.99, apr: 6.125, aprMethod: "reg_z_actuarial" } }),
});

let seq = 0;
const headers = (extra: Record<string, string> = {}) => ({ "agent-id": "agent:muse", "signature-input": 'sig1=("@method" "@path");keyid="agent-1"', signature: "sig1=:placeholder:",
  "request-id": `req-${++seq}`, "protocol-version": CAPABILITY_VERSION, ...extra });
const PROVIDER_OPS = ["open_conditions", "review_request", "confirm_deletion"];
const call = (op: string, body: unknown, extra: Record<string, string> = {}) =>
  provider.handle(op, headers({ authorization: PROVIDER_OPS.includes(op) ? "Bearer provider-token" : "Bearer shopper-token", ...extra }), body);
const data = <T = Record<string, unknown>>(r: { body: Record<string, unknown> }) => r.body.data as T;
const codes = (r: { body: Record<string, unknown> }) => ((r.body.messages as { code: string }[]) ?? []).map((m) => m.code);

// ---- 0. discovery
const manifest = Manifest.parse({
  protocol: "personal-finance", schemaVersion: "0.61.1",
  publisher: { name: "Example Publisher", url: "https://publisher.example" },
  capabilities: Object.entries({ products: 1, estimates: 1, applications: 1, quotes: 1, locks: 1 }).map(([k]) =>
    ({ name: `org.personalfinanceprotocol.${k}`, version: CAPABILITY_VERSION, spec: `https://personalfinanceprotocol.org/spec/${CAPABILITY_VERSION}/${k}` })),
  bindings: [{ transport: "rest", endpoint: "https://publisher.example/personal-finance" }, { transport: "mcp", endpoint: "https://publisher.example/mcp" }],
  auth: { poppy: "https://publisher.example/.well-known/poppy.json", scopes: ["finance:read", "finance:apply", "finance:lock"] },
  mandates: { formats: ["jws"], keyDiscovery: "Person keys are registered at sign-in and listed per household." },
  requestSigning: { standard: "rfc9421", algorithms: ["ecdsa-p256-sha256", "ed25519"] },
});
// the tracked example is compared, not rewritten: UPDATE_EXAMPLES=1 rewrites it
const exampleText = JSON.stringify(manifest, null, 2) + "\n", examplePath = "examples/well-known/personal-finance.json";
if (process.env.UPDATE_EXAMPLES) { mkdirSync("examples/well-known", { recursive: true }); writeFileSync(examplePath, exampleText); }
report(readFileSync(examplePath, "utf8") === exampleText, `examples: ${examplePath} is current (UPDATE_EXAMPLES=1 rewrites it)`);
report(true, "manifest validates");
report(mcpTools().length === Object.keys(OPERATIONS).length, "every operation is also an MCP tool");
{
  const pkg = await import("../src/index");
  const reachable = ["verifyLetter", "earliestConsummation", "signKeyBinding", "ucpProfile", "buildExamPackage", "verifyWireInstructions", "deidentificationIssues", "evidenceIssues", "quietUntil", "RateWatch", "auditChainIssues"]
    .filter((n) => typeof (pkg.protocol as Record<string, unknown>)[n] === "undefined");
  report(reachable.length === 0 && typeof pkg.addBusinessMinutes === "function", "package: every protocol module is reachable from the entry", reachable.join(", "));
}

// ---- 1. protocol errors are HTTP errors; business outcomes are 200 + messages
const noKey = provider.handle("create_application", headers({ authorization: "Bearer shopper-token" }), { scenarioId: "example:sc", productId: conforming.id, providerId: conforming.institutionId, householdRef: HH });
report(noKey.httpStatus === 400 && ProtocolError.safeParse(noKey.body).success && (noKey.body.error as { detail: string }).detail === "idempotency-key", "missing idempotency key → 400 protocol error");
const oldVersion = call("search_products", { scenario: { id: "example:s0", asOf: "2026-11-17", family: "financing", geo: { state: "IL" } } }, { "protocol-version": "2025-01-01" });
report(oldVersion.httpStatus === 400, "unsupported capability version → 400");

// ---- 2. screening with explanations
const scenario = { id: "example:sc_flow", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase",
  geo: { state: "IL", county: "17031" }, amountCents: 40000000, termMonths: 360, creditScore: { score: 742, pull: "soft" }, dti: 36, residency: "us_citizen",
  occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: 50000000, estimatedValueCents: 51000000 }] };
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
const spaced = call("create_application", { scenarioId: scenario.id, productId: conforming.id, providerId: conforming.institutionId, householdRef: HH }, { "idempotency-key": "  create-0001 " });
report(JSON.stringify(spaced.body.data) === JSON.stringify(created.body.data), "idempotency: a key with surrounding spaces, which a signature covers trimmed, is the same key (0.89.0)");
const conflict = call("create_application", { scenarioId: "example:other", productId: conforming.id, providerId: conforming.institutionId, householdRef: HH }, { "idempotency-key": "create-0001" });
report(conflict.httpStatus === 409, "idempotency: same key, different request → 409");

const consent = (over: Partial<MandateClaimsT> = {}, key = privateKey) => sign({ ...base("example:m-consent"), type: "data_sharing_consent",
  providerId: conforming.institutionId, applicationId: appId, fields: ["income", "assets", "credit", "property"], ssn: true, ...over } as MandateClaimsT, key);
const s1 = call("submit_application", { applicationId: appId, consent: consent({ humanPresent: false }) }, { "idempotency-key": "submit-1" });
report(s1.body.status === "rejected" && codes(s1).includes("mandate.human_required"), "consent: SSN sharing without the person present is rejected");
const s2 = call("submit_application", { applicationId: appId, consent: consent({}, strangerKey) }, { "idempotency-key": "submit-2" });
report(codes(s2).includes("mandate.invalid_signature"), "consent: wrong signer rejected");
// contact details need the person present too, with or without an SSN; an agent acting alone can't send them
const s1c = call("submit_application", { applicationId: appId, consent: consent({ humanPresent: false, ssn: false, fields: ["income", "contact"] }) }, { "idempotency-key": "submit-1c" });
report(s1c.body.status === "rejected" && codes(s1c).includes("mandate.human_required"), "consent: contact details without the person present are rejected");
const s4 = call("submit_application", { applicationId: appId, consent: consent() }, { "idempotency-key": "submit-4" });
report(s4.body.status === "needs_human" && (s4.body.requiresHuman as { reason: string }).reason === "identity_verification", "handoff: identity verification goes to the person, with a continue URL");
// after the person's own consent has tied the reference setup's bare key to them
const s3 = call("submit_application", { applicationId: appId, consent: consent({ subject: "example:someone-else" }) }, { "idempotency-key": "submit-3" });
report(codes(s3).includes("mandate.scope_mismatch"), "consent: mandate for another household rejected");
provider.completeIdentityVerification(HH, "example:person-2");
const s4b = call("submit_application", { applicationId: appId, consent: consent() }, { "idempotency-key": "submit-4b" });
report(s4b.body.status === "needs_human" && (s4b.body.messages as { content: string }[]).some((m) => m.content.includes("example:person-1")),
  "handoff: identity is verified per person: another member of the household verifying doesn't count for the person applying");
provider.completeIdentityVerification(HH, "example:person-1");
const facts = signPropertyFacts({ id: "pf-1", schemaVersion: "0.78.0", service: { name: "Example Property Data", domain: "data.example" }, issuedAt: NOW,
  subject: { address: { line1: "100 Example St", city: "Springfield", state: "IL", zip5: "62701" }, latitude: 39.799, longitude: -89.644, matchPrecision: "exact" },
  facts: [{ attributeId: "flood_zone", value: "X", asOf: NOW.slice(0, 10), source: { kind: "third_party_estimate" } }] }, svcEc.privateKey, "svc-es256", [{ key: svcPq.secretKey, kid: "svc-mldsa65" }]);
const s5bad = call("submit_application", { applicationId: appId, consent: consent(), propertyFacts: [{ ...facts, facts: [{ ...facts.facts[0], value: "AE" }] }] }, { "idempotency-key": "submit-5-bad" });
report(s5bad.body.status === "rejected" && (s5bad.body.messages as { content: string }[]).some((m) => m.content.includes("changed after")),
  "application: property facts changed after the service signed them are refused at submission");
const s5 = call("submit_application", { applicationId: appId, consent: consent(), propertyFacts: [facts] }, { "idempotency-key": "submit-5" });
report(data<{ application: { status: string } }>(s5).application.status === "delivered", "application: delivered after verification");
report((data<{ application: { propertyFacts?: unknown[] } }>(s5).application.propertyFacts ?? []).length === 1, "application: signed property facts travel with it, as received");

// ---- 5. provider quote with a must-present Loan Estimate
const leHash = canonicalHash({ document: "loan-estimate-v1", noteRate: 5.99 });
const providerQuote = (id: string, noteRate: number) => ({ ...find("quote.json", "providerQuote"), id, applicationId: appId, scenarioId: scenario.id,
  productId: conforming.id, expiresAt: "2026-11-30T00:00:00Z", commitment: undefined,
  disclosures: [{ code: "tila", mustPresent: true, contentHash: leHash, documentId: "example:doc_le_1" }],
  documents: [{ kind: "loan_estimate", ref: "example:doc_le_1", issuedAt: NOW }],
  loanEstimate: { documentId: "example:doc_le_1", issuedAt: NOW, deliveredAt: NOW },
  paymentSchedule: undefined, detail: { ...find("quote.json", "providerQuote").detail, noteRate, buydown: undefined } });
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
// one live lock per application: quote B can't be locked while A's lock stands; once the lender cancels A's, it can
const blocked = call("request_lock", { quoteId: qb.id, lockDays: 45, acceptance: intent(), disclosureAcknowledgment: ack(qb.id) }, { "idempotency-key": "lock-6a" });
report(blocked.body.status === "rejected" && JSON.stringify(blocked.body).includes(`live lock, on quote ${qa.id}`), "lock: one live lock per application, so B waits while A's lock stands", JSON.stringify(blocked.body).slice(0, 200));
(provider.quotes.get(qa.id as string)!.commitment as { status: string }).status = "cancelled";   // the lender cancels A's lock
const l6 = call("request_lock", { quoteId: qb.id, lockDays: 45, acceptance: intent(), disclosureAcknowledgment: ack(qb.id) }, { "idempotency-key": "lock-6" });
report(l6.body.status === "ok", "intent: 5.95% is within the limit, so the agent locks it");
const l7 = call("request_lock", { quoteId: qc.id, lockDays: 45, acceptance: intent({ expiresAt: "2026-11-01T00:00:00Z" }), disclosureAcknowledgment: ack(qc.id) }, { "idempotency-key": "lock-7" });
report(codes(l7).includes("mandate.expired"), "intent: an expired mandate is rejected");
const l8 = call("request_lock", { quoteId: qc.id, lockDays: 45, acceptance: intent({ allowedOperations: ["estimate"] }), disclosureAcknowledgment: ack(qc.id) }, { "idempotency-key": "lock-8" });
report(codes(l8).includes("mandate.scope_mismatch"), "intent: a mandate that doesn't allow locking can't lock");
// a lock is bound to what the person signed: its length, the product, the agent, and a live quote not already locked
provider.receiveProviderQuote(providerQuote("example:q-d", 5.9));
const qd = provider.quotes.get("example:q-d")!;
const l9 = call("request_lock", { quoteId: qd.id, lockDays: 365, acceptance: accept(qd), disclosureAcknowledgment: ack(qd.id) }, { "idempotency-key": "lock-9" });
report(codes(l9).includes("mandate.scope_mismatch"), "lock: a 45-day acceptance can't be used to lock for 365 days");
const l10 = call("request_lock", { quoteId: qd.id, lockDays: 45, acceptance: intent({ scope: { providerIds: [conforming.institutionId], productIds: ["example:another-product"] } }), disclosureAcknowledgment: ack(qd.id) }, { "idempotency-key": "lock-10" });
report(codes(l10).includes("mandate.scope_mismatch"), "intent: a mandate for another product can't lock this one");
const l11 = call("request_lock", { quoteId: qd.id, lockDays: 45, acceptance: intent(), disclosureAcknowledgment: ack(qd.id) }, { "idempotency-key": "lock-11", "agent-id": "agent:someone-else" });
report(codes(l11).includes("mandate.scope_mismatch"), "intent: a mandate given to one agent doesn't work for another");
const l12 = call("request_lock", { quoteId: qb.id, lockDays: 45, acceptance: intent(), disclosureAcknowledgment: ack(qb.id) }, { "idempotency-key": "lock-12" });
report(codes(l12).includes("mandate.scope_mismatch") && (provider.quotes.get(qb.id)!.commitment as { lockDays?: number } | undefined)?.lockDays === 45, "lock: a locked quote can't be locked again to restart the lock");

// ---- 7a. Loan Estimate: intent to proceed, bound to the Loan Estimate's hash
const itp = (quoteId: string, hash: string, over: Partial<MandateClaimsT> = {}) => sign({ ...base("example:m-itp"), type: "intent_to_proceed", quoteId, loanEstimateHash: hash, ...over } as MandateClaimsT);
const i1 = call("indicate_intent_to_proceed", { quoteId: "example:q-a", mandate: itp("example:q-a", canonicalHash("other")) }, { "idempotency-key": "itp-1" });
report(codes(i1).includes("mandate.scope_mismatch"), "intent to proceed: for a different Loan Estimate is rejected");
const i2 = call("indicate_intent_to_proceed", { quoteId: "example:q-a", mandate: itp("example:q-a", leHash, { humanPresent: false }) }, { "idempotency-key": "itp-2" });
report(codes(i2).includes("mandate.scope_mismatch"), "intent to proceed: needs the person present");
const i3 = call("indicate_intent_to_proceed", { quoteId: "example:q-a", mandate: itp("example:q-a", leHash) }, { "idempotency-key": "itp-3" });
report(i3.body.status === "ok" && provider.quotes.get("example:q-a")!.loanEstimate!.intentToProceedAt === NOW, "intent to proceed: recorded on the Loan Estimate quote");
const i4 = call("indicate_intent_to_proceed", { quoteId: "example:q-a", mandate: itp("example:q-a", leHash, { id: "example:m-itp-2" }) }, { "idempotency-key": "itp-4" });
report(i4.body.status === "rejected" && provider.quotes.get("example:q-a")!.loanEstimate!.intentToProceedAt === NOW, "intent to proceed: indicated once; a second doesn't move the date");
{
  const after = provider.quotes.get("example:q-a")!, { intentToProceedAt: _i, ...le } = after.loanEstimate!;
  report(quoteTermsHash(after) === canonicalHash({ ...after, loanEstimate: le }), "lock: an acceptance of the quote as shown still holds after intent to proceed is recorded on it");
  const pq = providerQuote("example:q-unhashed", 6.1), unhashed = { ...pq, disclosures: [...pq.disclosures, { code: "privacy_notice", mustPresent: true }] };
  let refused = ""; try { provider.receiveProviderQuote(unhashed as never); } catch (e) { refused = String(e); }
  report(refused.includes("contentHash") && !provider.quotes.has("example:q-unhashed"), "lock: a quote whose must-present disclosure has no content hash is refused, since it could never be acknowledged");
}

// ---- 7b. withdrawing an intent to proceed (1.1.0): the provider is told, charges and the application stand, intent may come again
{
  const revoke = (names: string, over: Partial<MandateClaimsT> = {}) => sign({ ...base("example:m-itp-withdraw"), type: "revocation", revokesMandateId: names, humanPresent: false, ...over } as MandateClaimsT);
  const w0 = call("withdraw_intent_to_proceed", { quoteId: "example:q-a", revocation: revoke("example:m-other") }, { "idempotency-key": "itpw-0" });
  report(codes(w0).includes("mandate.scope_mismatch") && provider.quotes.get("example:q-a")!.loanEstimate!.intentToProceedAt === NOW, "intent to proceed: a revocation naming another mandate doesn't withdraw it");
  const appId = provider.quotes.get("example:q-a")!.applicationId!;
  const w1 = call("withdraw_intent_to_proceed", { quoteId: "example:q-a", revocation: revoke("example:m-itp", { providerId: provider.quotes.get("example:q-a")!.provider.institutionId }) }, { "idempotency-key": "itpw-1" });
  report(w1.body.status === "ok" && provider.quotes.get("example:q-a")!.loanEstimate!.intentToProceedAt === undefined && provider.withdrawnIntents.length === 1,
    "intent to proceed: withdrawn with the person's revocation, which an agent may deliver; the provider keeps the withdrawn one", JSON.stringify(w1.body).slice(0, 300));
  report(!provider.applications.get(appId)!.consent?.revokedAt, "intent to proceed: withdrawing it doesn't withdraw the application's consent");
  const w2 = call("withdraw_intent_to_proceed", { quoteId: "example:q-a", revocation: revoke("example:m-itp", { id: "example:m-itp-withdraw-2" }) }, { "idempotency-key": "itpw-2" });
  report(w2.body.status === "rejected", "intent to proceed: there's nothing left to withdraw a second time");
  const again = call("indicate_intent_to_proceed", { quoteId: "example:q-a", mandate: itp("example:q-a", leHash) }, { "idempotency-key": "itpw-3" });
  report(codes(again).includes("mandate.revoked"), "intent to proceed: the withdrawn mandate can't be presented again");
  const wrongProvider = call("indicate_intent_to_proceed", { quoteId: "example:q-a", mandate: itp("example:q-a", leHash, { id: "example:m-itp-wp", providerId: "example:inst_someone_else" }) }, { "idempotency-key": "itpw-3a" });
  report(codes(wrongProvider).includes("mandate.scope_mismatch"), "intent to proceed: one naming the quote and a different provider is refused");
  const wrongApp = call("indicate_intent_to_proceed", { quoteId: "example:q-a", mandate: itp("example:q-a", leHash, { id: "example:m-itp-wa", applicationId: "example:app_someone_else" }) }, { "idempotency-key": "itpw-3b" });
  report(codes(wrongApp).includes("mandate.scope_mismatch"), "intent to proceed: one naming the quote and a different application is refused");
  const fresh = call("indicate_intent_to_proceed", { quoteId: "example:q-a", mandate: itp("example:q-a", leHash, { id: "example:m-itp-3", providerId: provider.quotes.get("example:q-a")!.provider.institutionId, applicationId: appId }) }, { "idempotency-key": "itpw-4" });
  report(fresh.body.status === "ok" && provider.quotes.get("example:q-a")!.loanEstimate!.intentToProceedAt === NOW, "intent to proceed: stated again with a new mandate after a withdrawal, naming this quote's provider and application too");
  const outside = call("indicate_intent_to_proceed", { quoteId: "example:q-b", mandate: sign({ ...base("example:m-itp-out"), type: "intent_to_proceed", providerId: provider.quotes.get("example:q-a")!.provider.institutionId, loanEstimateHash: leHash } as MandateClaimsT) }, { "idempotency-key": "itpw-5" });
  report(outside.body.status === "rejected", "intent to proceed: one for a Loan Estimate delivered outside names no quote, so it can't be used on a quote here");
}

// ---- 7c. underwriting conditions: one request model, agents fulfill, the person attests
const cond = (key: string, kind: string, extra: object, requestedOf = "borrower") => ({ key, stage: "prior_to_approval", kind, reason: "Underwriting", requestedOf, status: "open",
  history: [{ status: "open", at: NOW, by: "underwriter" }], ...extra });
const opened = call("open_conditions", { applicationId: appId, conditions: [
  cond("pay-stubs", "document", { document: { kind: "pay_stub", count: 2 } }),
  cond("large-deposit", "explanation", { explanation: { topic: "The $8,000 deposit on 9/14" } }),
  cond("voe", "verification", { verification: { by: "employer", what: "Current employment and income" } }, "third_party"),
] }, { "idempotency-key": "cond-open-1" });
report(opened.body.status === "ok" && data<{ conditions: unknown[] }>(opened).conditions.length === 3, "conditions: the underwriter opens three (documents, an explanation, a verification)");
const preQuote = call("open_conditions", { applicationId: appId, conditions: [cond("late", "field", { field: "units", stage: "pre_quote" })] }, { "idempotency-key": "cond-open-2" });
report(preQuote.body.status === "rejected", "conditions: application conditions can't be pre-quote requests");
const stubs = { at: NOW, by: { kind: "agent", id: "agent:muse" }, documentIds: ["example:doc-stub-1", "example:doc-stub-2"] };
const docConsent = (kinds: string[] | null) => sign({ ...base("example:m-docs"), type: "data_sharing_consent", providerId: conforming.institutionId, applicationId: appId,
  fields: ["documents"], ssn: false, ...(kinds ? { documents: { kinds } } : {}) } as MandateClaimsT);
const c1 = call("fulfill_request", { applicationId: appId, key: "pay-stubs", fulfillment: stubs }, { "idempotency-key": "ful-1" });
report(c1.body.status === "rejected" && codes(c1).includes("request.not_fulfilled"), "conditions: documents without consent are refused");
const c1old = call("fulfil_request", { applicationId: appId, key: "pay-stubs", fulfilment: stubs }, { "idempotency-key": "ful-1-old" });
report(c1old.body.status === "rejected" && codes(c1old).includes("request.not_fulfilled"), "conditions: fulfil_request and fulfilment, the names before 0.65.0, still work as fulfill_request");
const c2 = call("fulfill_request", { applicationId: appId, key: "pay-stubs", fulfillment: stubs, consent: docConsent(["bank_statement"]) }, { "idempotency-key": "ful-2" });
report(codes(c2).includes("mandate.scope_mismatch"), "conditions: consent for bank statements doesn't cover pay stubs");
const c3 = call("fulfill_request", { applicationId: appId, key: "pay-stubs", fulfillment: stubs, consent: docConsent(["pay_stub"]) }, { "idempotency-key": "ful-3" });
report(data<{ condition: { status: string } }>(c3).condition.status === "submitted", "conditions: the agent sends the pay stubs under a documents consent");
const loe = "The $8,000 deposit on 9/14 was a gift from my sister for the down payment; a gift letter is attached.";
const loeFul = (text: string) => ({ at: NOW, by: { kind: "agent", id: "agent:muse" }, explanation: { text, textHash: canonicalHash(text), attestationMandateId: "example:m-attest" } });
const attest = (text: string, key = "large-deposit") => sign({ ...base("example:m-attest"), type: "attestation", applicationId: appId, requestKey: key, textHash: canonicalHash(text) } as MandateClaimsT);
const c4 = call("fulfill_request", { applicationId: appId, key: "large-deposit", fulfillment: loeFul(loe) }, { "idempotency-key": "ful-4" });
report(codes(c4).includes("request.attestation_required"), "conditions: an agent-drafted explanation needs the person's attestation");
const c5 = call("fulfill_request", { applicationId: appId, key: "large-deposit", fulfillment: loeFul(loe), attestation: attest("A different explanation.") }, { "idempotency-key": "ful-5" });
report(codes(c5).includes("request.attestation_required"), "conditions: attesting to different text doesn't count");
const c6 = call("fulfill_request", { applicationId: appId, key: "large-deposit", fulfillment: loeFul(loe), attestation: attest(loe) }, { "idempotency-key": "ful-6" });
report(data<{ condition: { status: string } }>(c6).condition.status === "submitted", "conditions: submitted once the person attests to the exact text");
// the hash is computed from the text sent: carrying the attested hash beside different text doesn't count
call("open_conditions", { applicationId: appId, conditions: [cond("deposit-2", "explanation", { explanation: { topic: "The $2,500 deposit on 10/2" } })] }, { "idempotency-key": "cond-open-3" });
const swapped = { ...loeFul(loe), explanation: { text: "A different statement the person never saw.", textHash: canonicalHash(loe), attestationMandateId: "example:m-attest" } };
const c7 = call("fulfill_request", { applicationId: appId, key: "deposit-2", fulfillment: swapped, attestation: attest(loe, "deposit-2") }, { "idempotency-key": "ful-7" });
report(c7.body.status === "rejected" && codes(c7).includes("request.not_fulfilled"), "conditions: different text filed under the attested hash is refused");
// a statement in the person's name needs their attestation on any kind of request, not just an explanation request
const c8 = call("fulfill_request", { applicationId: appId, key: "voe", fulfillment: { at: NOW, by: { kind: "third_party", id: "example:employer" }, explanation: { text: loe, textHash: canonicalHash(loe), attestationMandateId: "example:never-signed" } } }, { "idempotency-key": "ful-8" });
report(c8.body.status === "rejected" && codes(c8).includes("request.not_fulfilled"), "conditions: the borrower's side can't submit a third party's verification");
call("open_conditions", { applicationId: appId, conditions: [cond("w2", "document", { document: { kind: "w2" } })] }, { "idempotency-key": "cond-open-4" });
const c9 = call("fulfill_request", { applicationId: appId, key: "w2", consent: docConsent(["w2"]), fulfillment: { at: NOW, by: { kind: "agent", id: "agent:muse" }, documentIds: ["example:doc-w2"],
  explanation: { text: loe, textHash: canonicalHash(loe), attestationMandateId: "example:never-signed" } } }, { "idempotency-key": "ful-9" });
report(codes(c9).includes("request.attestation_required"), "conditions: an unattested statement can't ride along on a document request either");
const voe = call("review_request", { applicationId: appId, key: "voe", to: "cleared" }, { "idempotency-key": "rev-voe" });
report(data<{ condition: { status: string } }>(voe).condition.status === "cleared", "review: the provider records a third party's verification straight from open");
call("open_conditions", { applicationId: appId, conditions: [cond("two-stubs", "document", { document: { kind: "pay_stub", count: 2 } })] }, { "idempotency-key": "cond-open-5" });
const c10 = call("fulfill_request", { applicationId: appId, key: "two-stubs", consent: docConsent(["pay_stub"]), fulfillment: { at: NOW, by: { kind: "agent", id: "agent:muse" }, documentIds: ["example:doc-stub-3"] } }, { "idempotency-key": "ful-10" });
report(codes(c10).includes("request.not_fulfilled"), "conditions: a request for two pay stubs isn't met with one");
const waived = call("review_request", { applicationId: appId, key: "large-deposit", to: "waived" }, { "idempotency-key": "rev-waive" });
report(data<{ condition: { status: string } }>(waived).condition.status === "waived", "review: a submitted condition can still be waived");
const m1 = call("post_message", { applicationId: appId, key: "large-deposit", message: { id: "msg-1", at: NOW, from: { kind: "agent", id: "agent:muse" }, text: "Gift letter attached." } }, { "idempotency-key": "msg-1" });
report(m1.httpStatus === 400, "thread: an agent's message must say whom it acts for");
const m2 = call("post_message", { applicationId: appId, key: "large-deposit", message: { id: "msg-2", at: NOW, from: { kind: "agent", id: "agent:muse", onBehalfOf: HH }, text: "The gift letter is on its way." } }, { "idempotency-key": "msg-2" });
report(m2.body.status === "ok", "thread: the agent's message is posted, labeled with whom it acts for");
const m3 = call("post_message", { applicationId: appId, key: "large-deposit", message: { id: "msg-3", at: NOW, from: { kind: "agent", id: "agent:muse", onBehalfOf: HH }, text: "Gift letter attached.", documentIds: ["example:doc-gift"] } }, { "idempotency-key": "msg-3" });
report(codes(m3).includes("mandate.scope_mismatch"), "thread: documents don't go in a message without a consent that covers documents");
const m4 = call("post_message", { applicationId: appId, key: "large-deposit", message: { id: "msg-4", at: NOW, from: { kind: "agent", id: "agent:muse", onBehalfOf: "example:someone-else" }, text: "On behalf of another household." } }, { "idempotency-key": "msg-4" });
report(codes(m4).includes("mandate.scope_mismatch"), "thread: an agent's message is for the household the application belongs to");
const r1 = call("review_request", { applicationId: appId, key: "large-deposit", to: "rejected" }, { "idempotency-key": "rev-1" });
report(codes(r1).includes("request.invalid_transition"), "review: rejecting needs a note saying what's still needed");
const r2 = call("review_request", { applicationId: appId, key: "pay-stubs", to: "cleared" }, { "idempotency-key": "rev-2" });
const r3 = call("review_request", { applicationId: appId, key: "pay-stubs", to: "rejected", note: "too late" }, { "idempotency-key": "rev-3" });
report(data<{ condition: { status: string } }>(r2).condition.status === "cleared" && codes(r3).includes("request.invalid_transition"), "review: cleared, and a cleared condition can't be reopened by rejection");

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

// ---- deposits: searching for a 1-year CD for $10,000
const depositProvider = new ReferenceProvider({ requestSigning: "off", products: [], households: [], personKeys: {}, now: () => NOW,
  authenticate: () => ({ role: "shopper", subjectId: HH, scopes: ["finance:read"] }),
  depositProducts: JSON.parse(readFileSync("conformance/deposit-product.json", "utf8")).valid.map((c: { record: unknown }) => c.record) });
const cdSearch = depositProvider.handle("search_products", headers({ authorization: "Bearer shopper-token" }),
  { scenario: { id: "example:sc-cd-flow", asOf: "2026-11-17", family: "deposit", vertical: "cd", geo: { state: "IL" }, amountCents: 1000000, termMonths: 12, residency: "us_citizen" } });
const cdResults = (cdSearch.body as { data: { results: { productId: string; decision: string; deposit?: { apy: number; minDepositCents: number; earningsCents: number } }[] } }).data.results;
const lakeshoreCd = cdResults.find((x) => x.decision === "eligible");
report(cdSearch.httpStatus === 200 && !!lakeshoreCd && lakeshoreCd.deposit?.minDepositCents === 100000 && lakeshoreCd.deposit.apy === 4.25,
  "deposits: search returns eligible CDs with their APY and the minimum to open", JSON.stringify(lakeshoreCd));
report(cdResults.some((x) => x.decision === "ineligible"), "deposits: savings and checking accounts are screened out of a CD search");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
