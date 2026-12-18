/**
 * The reference provider's routed operations (src/protocol/routed/requests.ts): each through ReferenceProvider.handle,
 * with headers, role, scope and ownership, against a ReferenceRouter (and ReferenceRegistry) it routes to.
 *
 * Pat and Sam (one household) send a quote request to First Bank and a broker; the broker answers, they release their
 * contact details to it, ask it to prequalify them and for a letter, and ask it to beat another offer. Another
 * household, another lender and a publisher try to act on what isn't theirs.
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceProvider } from "../src/protocol/reference";
import { ReferenceRouter } from "../src/protocol/router";
import { ReferenceRegistry, keysFromManifest, signRecord, RecordKey } from "../src/protocol/registry";
import { signMandate } from "../src/protocol/mandates";
import { signLetter } from "../src/protocol/prequal";
import { LoanEstimateFigures, totals } from "../src/protocol/competing";
import { monthlyPrincipalAndInterestCents } from "../src/engine/options";
import { CAPABILITY_VERSION } from "../src/protocol/protocol";
import type { Principal } from "../src/protocol/security";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
let clock = "2026-11-17T15:00:00Z";
const V = "0.50.2";

// ---- the setting: First Bank (pulls its quote requests) and a broker (webhook; prequalifies, writes letters, beats offers)
const L = load("licenses.json");
const A = "example:inst_first_bank", B = "example:inst_chicago_broker", HH = "example:hh_pat_sam", OTHER_HH = "example:hh_other", PUB = "example:pub_market";
const PAT = "example:pat", SAM = "example:sam", JANE = "example:lo_jane";
const institutions = L.institutions.map((i: { id: string }) => (i.id === A ? { ...i, domain: "bank.example" } : i.id === B ? { ...i, domain: "broker.example" } : i));
const mortgage = { verticals: ["mortgage"], purposes: ["purchase"], states: ["IL"], loanAmountCents: { min: 10000000, max: 200000000 }, minCreditScore: 620 };
const profileA = { institutionId: A, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts: [{ requestType: "quote_request", ...mortgage }],
  delivery: { webhook: { url: "https://bank.example/hooks", signing: "standard-webhooks" }, fallback: { email: ["mortgage@bank.example"] } },
  routes: [{ key: "pull-requests", on: ["quote_request.created"], channels: [{ kind: "pull" }] }], responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } };
const profileB = { institutionId: B, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry",
  accepts: ["quote_request", "prequalification", "application", "competing_offer"].map((requestType) => ({ requestType, ...mortgage })),
  delivery: { webhook: { url: "https://broker.example/hooks", signing: "standard-webhooks" }, fallback: { email: ["quotes@broker.example"] } },
  responseChannels: ["api", "portal"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 }, features: { letters: true } };
const kp = () => generateKeyPairSync("ec", { namedCurve: "P-256" });
const patK = kp(), samK = kp(), brokerK = kp();
const jwk = (k: ReturnType<typeof kp>) => { const j = k.publicKey.export({ format: "jwk" }) as { x: string; y: string }; return { kty: "EC" as const, crv: "P-256" as const, x: j.x, y: j.y }; };
const conforming = load("financing-product.json").valid.find((c: { name: string }) => c.name === "wholesaleConforming").record;
const savings = load("deposit-product.json").valid.find((c: { name: string }) => c.name === "sweepSavings").record;
const sent: { url: string; body: string }[] = [];
const router = new ReferenceRouter({
  profiles: [profileA, profileB] as never, institutions, licenses: L.licenses, products: [conforming], depositProducts: [savings],
  relationships: [{ id: "example:rel-b-jane", principalId: B, agentId: JANE, kind: "employment", scope: {}, status: "active", effectiveFrom: "2026-01-01", source: "nmls_sponsorship", verifiedAt: "2026-11-01T00:00:00Z" }] as never,
  webhookSecrets: { [A]: "secret-a-0123456789", [B]: "secret-b-0123456789" },
  personKeys: { "pat-key": { key: patK.publicKey, personId: PAT, householdRef: HH }, "sam-key": { key: samK.publicKey, personId: SAM, householdRef: HH } },
  providerKeys: { [B]: { keys: keysFromManifest([RecordKey.parse({ kid: "broker-1", jwk: jwk(brokerK) })]) } },
  now: () => clock, transport: (url, _h, body) => { sent.push({ url, body }); return 200; }, notify: () => {},
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
});
const registry = new ReferenceRegistry({ now: () => clock });

// ---- callers (in production, from OAuth tokens)
const ALL = ["finance:read", "finance:apply", "finance:respond", "finance:profile"];
const tokens: Record<string, Principal> = {
  shopper: { role: "shopper", subjectId: HH, scopes: ALL }, "other-shopper": { role: "shopper", subjectId: OTHER_HH, scopes: ALL },
  publisher: { role: "publisher", subjectId: PUB, scopes: ALL },
  bank: { role: "provider", subjectId: A, scopes: ALL }, broker: { role: "provider", subjectId: B, scopes: ALL },
};
const provider = new ReferenceProvider({ products: [], households: [], personKeys: {}, now: () => clock, requestSigning: "off",
  authenticate: (h) => tokens[(h.authorization ?? "").replace("Bearer ", "")] ?? null, routing: { router, registry } });
let seq = 0;
const H = (token: string | null) => ({ "agent-id": "agent:muse", "signature-input": "x", signature: "x", "request-id": `r${++seq}`, "idempotency-key": `k${seq}`,
  "protocol-version": CAPABILITY_VERSION, ...(token ? { authorization: `Bearer ${token}` } : {}) });
type Res = { httpStatus: number; body: { status?: string; data?: any; messages?: { content: string }[]; error?: { detail: string } } };
const call = (op: string, token: string | null, body: unknown, target?: { method: string; path: string }) => provider.handle(op, H(token), body, target) as Res;
const ok = (r: Res) => r.httpStatus === 200 && r.body.status === "ok";
const rejected = (r: Res, re: RegExp) => r.httpStatus === 200 && r.body.status === "rejected" && (r.body.messages ?? []).some((m) => re.test(m.content));
const show = (r: Res) => `${r.httpStatus} ${r.body.status ?? ""} ${JSON.stringify(r.body.data ?? r.body.error ?? r.body.messages ?? "").slice(0, 300)}`;

let n = 0;
const mandate = (who: "pat" | "sam", claims: object) => signMandate({ id: `example:m-${++n}`, subject: HH, personId: who === "pat" ? PAT : SAM, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true, ...claims } as never,
  who === "pat" ? patK.privateKey : samK.privateKey, `${who}-key`);

// ---- 1. quote requests
const scenario = { id: "example:sc-1", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" }, amountCents: 40000000, termMonths: 360,
  creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 50000000 }] };
const QR = "example:qr-1", QR_A = "example:qr-bank-only", QR_OPEN = "example:qr-open";
const qr = { id: QR, schemaVersion: V, scenario: { ...scenario, householdRef: HH }, routing: { mode: "chosen", providerIds: [A, B] }, createdAt: clock, respondBy: "2026-11-18T15:00:00Z" };
{
  const r = call("create_quote_request", "shopper", { request: qr });
  report(ok(r) && r.body.data.requestId === QR && [A, B].every((x) => r.body.data.matched.includes(x)), "create_quote_request: the household's agent sends it; both lenders receive it", show(r));
  report(call("create_quote_request", "other-shopper", { request: { ...qr, id: "example:qr-theirs" } }).httpStatus === 403, "create_quote_request: another household can't send one for this household's scenario");
  report(call("create_quote_request", "other-shopper", { request: { ...qr, scenario } }).httpStatus === 403, "create_quote_request: nor reuse this household's request id");
  const again = call("create_quote_request", "shopper", { request: qr });
  report(ok(again) && JSON.stringify(again.body.data.matched) === JSON.stringify(r.body.data.matched), "create_quote_request: the same request again is the owner's retry", show(again));
  report(rejected(call("create_quote_request", "shopper", { request: { ...qr, id: "example:qr-soon", respondBy: "2026-11-17T15:30:00Z", createdAt: "2026-11-17T14:00:00Z" } }), /at least 60 minutes/),
    "create_quote_request: the router's refusal (too short a window) comes back as rejected");
  report(ok(call("create_quote_request", "shopper", { request: { ...qr, id: QR_A, routing: { mode: "exclusive", providerIds: [A] } } })), "create_quote_request: one for First Bank only");
  const open = call("create_quote_request", "publisher", { request: { id: QR_OPEN, schemaVersion: V, scenario: { ...scenario, id: "example:sc-open" }, routing: { mode: "open" }, createdAt: clock, respondBy: "2026-11-18T15:00:00Z" } });
  report(ok(open) && open.body.data.requestId === QR_OPEN, "create_quote_request: a publisher sends an open request", show(open));
}

// ---- 2. the lenders' side
{
  const mine = call("list_deliveries", "bank", {});
  report(ok(mine) && mine.body.data.events.some((e: any) => e.type === "quote_request.created" && e.subject.requestId === QR), "list_deliveries: First Bank pulls the requests queued for it", show(mine));
  const theirs = call("list_deliveries", "broker", {});
  report(ok(theirs) && theirs.body.data.events.length === 0, "list_deliveries: the broker's queue is its own: none of First Bank's events", show(theirs));
  const after = call("list_deliveries", "bank", { after: mine.body.data.next });
  report(ok(after) && after.body.data.events.length === 0, "list_deliveries: after the last one seen, nothing new");

  const openList = call("list_open_requests", "bank", {});
  const listed = openList.body.data?.requests ?? [];
  report(ok(openList) && listed.some((x: any) => x.requestId === QR_OPEN) && !listed.some((x: any) => x.requestId === QR) && listed.every((x: any) => !x.scenario.householdRef),
    "list_open_requests: open requests only, anonymous", show(openList));
}
const resp = (id: string, providerId: string, over: object = {}) => ({ id, schemaVersion: V, requestId: QR, providerId, respondedBy: { kind: "system", systemId: "engine-1" },
  status: "acknowledged", channel: "api", entry: "manual", respondedAt: clock, ...over });
{
  const r = call("submit_quote_response", "broker", { response: resp("example:resp-b1", B) });
  report(ok(r) && r.body.data.responseId === "example:resp-b1" && r.body.data.visible === true, "submit_quote_response: the broker answers, shown to the shopper", show(r));
  report(call("submit_quote_response", "bank", { response: resp("example:resp-forged", B) }).httpStatus === 403, "submit_quote_response: First Bank can't answer as the broker");
  report(call("submit_quote_response", "broker", { response: { ...resp("example:resp-x", B), requestId: "example:qr-none" } }).httpStatus === 404, "submit_quote_response: an unknown request is 404");
  const draft = call("submit_quote_response", "bank", { response: resp("example:resp-a1", A, { status: "draft", entry: "extracted", channel: "email" }) });
  report(ok(draft) && draft.body.data.visible === false, "submit_quote_response: a draft parsed from email stays hidden", show(draft));
  report(call("confirm_quote_response", "broker", { requestId: QR, responseId: "example:resp-a1" }).httpStatus === 403, "confirm_quote_response: the broker can't confirm First Bank's draft");
  report(call("confirm_quote_response", "bank", { requestId: QR, responseId: "example:resp-none" }).httpStatus === 404, "confirm_quote_response: an unknown response is 404");
  const conf = call("confirm_quote_response", "bank", { requestId: QR, responseId: "example:resp-a1" });
  report(ok(conf) && conf.body.data.visible === true && router.responses.get(QR)!.find((x) => x.id === "example:resp-a1")!.confirmedBy === A, "confirm_quote_response: First Bank confirms its own; confirmed by it", show(conf));

  const asg = call("assign_quote_request", "broker", { requestId: QR, personId: JANE });
  report(ok(asg) && asg.body.data.personId === JANE && asg.body.data.assignedAt === clock, "assign_quote_request: the broker hands its copy to its loan officer", show(asg));
  report(call("assign_quote_request", "broker", { requestId: QR_A, personId: JANE }).httpStatus === 403, "assign_quote_request: not a request it wasn't sent");
  report(rejected(call("assign_quote_request", "bank", { requestId: QR, personId: JANE }), /doesn't work for/), "assign_quote_request: nor someone who doesn't work for it (the router's check)");
  const mismatch = call("assign_quote_request", "broker", { requestId: QR, personId: JANE }, { method: "PUT", path: `/quote-requests/${encodeURIComponent(QR_A)}/assignment` });
  report(mismatch.httpStatus === 400 && /path's requestId/.test(mismatch.body.error?.detail ?? ""), "path: a path naming a different request from the body is 400", show(mismatch));
  // an id the path takes from inside a record ({response.requestId}): matched like any other, and checked against the body
  const nested = call("submit_quote_response", "broker", { response: resp("example:resp-b1", B) }, { method: "POST", path: `/quote-requests/${encodeURIComponent(QR)}/responses` });
  report(nested.httpStatus === 200, "path: an id taken from inside a record is matched", show(nested));
  const nestedWrong = call("submit_quote_response", "broker", { response: resp("example:resp-b1", B) }, { method: "POST", path: `/quote-requests/${encodeURIComponent(QR_A)}/responses` });
  report(nestedWrong.httpStatus === 400 && /path's response\.requestId/.test(nestedWrong.body.error?.detail ?? ""), "path: and a path naming a different request from the record is 400", show(nestedWrong));
}

// ---- 3. the shopper sees, extends, keeps informed
{
  const r = call("list_quote_responses", "shopper", { requestId: QR });
  report(ok(r) && r.body.data.responses.length === 2 && r.body.data.responses.every((x: any) => x.status !== "draft"), "list_quote_responses: the household sees both answers", show(r));
  report(call("list_quote_responses", "other-shopper", { requestId: QR }).httpStatus === 403, "list_quote_responses: another household can't");
  report(call("list_quote_responses", "publisher", { requestId: QR }).httpStatus === 403, "list_quote_responses: nor a publisher that didn't send it");
  report(ok(call("list_quote_responses", "publisher", { requestId: QR_OPEN })), "list_quote_responses: the publisher reads its own request");
  report(call("list_quote_responses", "shopper", { requestId: "example:qr-none" }).httpStatus === 404, "list_quote_responses: an unknown request is 404");

  const ext = call("update_quote_request", "shopper", { requestId: QR, action: "extend", respondBy: "2026-11-19T15:00:00Z" });
  report(ok(ext) && ext.body.data.status === "open" && ext.body.data.respondBy === "2026-11-19T15:00:00Z", "update_quote_request: the household gives the lenders longer", show(ext));
  report(call("update_quote_request", "other-shopper", { requestId: QR, action: "withdraw" }).httpStatus === 403, "update_quote_request: another household can't withdraw it");
  report(rejected(call("update_quote_request", "shopper", { requestId: QR, action: "extend", respondBy: "2026-11-18T16:00:00Z" }), /later than the current/), "update_quote_request: the router's refusal comes back");

  const notifications = { requestId: QR, recipients: [{ personId: PAT, channels: [{ kind: "email", to: "pat@home.example" }] }, { personId: SAM, channels: [{ kind: "email", to: "sam@home.example" }] }] };
  report(call("set_notifications", "other-shopper", { notifications }).httpStatus === 403, "set_notifications: another household can't redirect this request's notices");
  const set = call("set_notifications", "shopper", { notifications });
  report(ok(set) && set.body.data.requestId === QR && router.notifications.get(QR)?.recipients.length === 2, "set_notifications: the household chooses how it's told", show(set));

  const to = router.forwardingAddressFor(QR, PAT)!;
  router.receiveForward({ via: "email", to, from: "pat@home.example", text: "Another lender offered rate 6.125% with APR 6.302%." });
  const fwd = router.forwarded.get(QR)![0].id;
  report(call("confirm_forwarded_quote", "other-shopper", { requestId: QR, forwardedId: fwd, personId: PAT }).httpStatus === 403, "confirm_forwarded_quote: another household can't confirm it");
  report(call("confirm_forwarded_quote", "shopper", { requestId: QR, forwardedId: "example:fwd-none", personId: PAT }).httpStatus === 404, "confirm_forwarded_quote: an unknown forward is 404");
  const cf = call("confirm_forwarded_quote", "shopper", { requestId: QR, forwardedId: fwd, personId: PAT, corrected: { noteRate: 6.125, apr: 6.302 } });
  report(ok(cf) && cf.body.data.forwardedId === fwd && cf.body.data.confirmedAt === clock, "confirm_forwarded_quote: Pat confirms what was read", show(cf));

  const wd = call("update_quote_request", "publisher", { requestId: QR_OPEN, action: "withdraw" });
  report(ok(wd) && wd.body.data.status === "withdrawn", "update_quote_request: the publisher withdraws its own request", show(wd));
}

// ---- 4. contact details
{
  const consent = mandate("pat", { type: "data_sharing_consent", providerId: B, requestId: QR, fields: ["contact"], ssn: false });
  const contact = { people: [{ personId: PAT, role: "borrower", name: { given: "Pat", family: "Shopper" }, contacts: [{ kind: "email", value: "pat@home.example" }] }] };
  report(call("release_contact", "other-shopper", { requestId: QR, providerId: B, householdRef: HH, consents: [consent], contact }).httpStatus === 403, "release_contact: another household can't release for this one");
  report(call("release_contact", "other-shopper", { requestId: QR, providerId: B, householdRef: OTHER_HH, consents: [consent], contact }).httpStatus === 403, "release_contact: nor on this household's request");
  const r = call("release_contact", "shopper", { requestId: QR, providerId: B, householdRef: HH, consents: [consent], contact });
  report(ok(r) && r.body.data.released === true, "release_contact: Pat releases their contact details to the broker", show(r));
  const got = call("get_released_contact", "broker", { requestId: QR });
  report(ok(got) && got.body.data.contact.people[0].personId === PAT, "get_released_contact: the broker reads them", show(got));
  report(call("get_released_contact", "bank", { requestId: QR }).httpStatus === 404, "get_released_contact: First Bank, also sent the request, wasn't released anything");
  report(call("get_released_contact", "broker", { requestId: QR_A }).httpStatus === 403, "get_released_contact: not on a request the broker wasn't sent");
}

// ---- 5. prequalification and a letter
const PQ = "example:pq-1", L1 = "example:letter-1";
{
  const share = (who: "pat" | "sam") => mandate(who, { type: "data_sharing_consent", providerId: B, prequalificationId: PQ, fields: ["identity", "income", "assets"], ssn: false });
  const ask = { prequalificationId: PQ, providerId: B, householdRef: HH, people: [PAT, SAM], level: "prequalified", requestId: QR };
  report(call("request_prequalification", "other-shopper", { ...ask, consents: [share("pat"), share("sam")] }).httpStatus === 403, "request_prequalification: another household can't ask for this one");
  report(call("request_prequalification", "other-shopper", { ...ask, householdRef: OTHER_HH, consents: [share("pat")] }).httpStatus === 403, "request_prequalification: nor tie its ask to this household's request");
  const r = call("request_prequalification", "shopper", { ...ask, consents: [share("pat"), share("sam")] });
  report(ok(r) && r.body.data.prequalificationId === PQ && r.body.data.status === "requested", "request_prequalification: Pat and Sam ask the broker", show(r));

  const pq = { id: PQ, schemaVersion: V, providerId: B, householdRef: HH, people: [PAT, SAM], requestId: QR, level: "prequalified",
    basis: { credit: "self_reported", incomeVerified: false, assetsVerified: false, employmentVerified: false }, maxLoanAmountCents: 48000000, maxPurchasePriceCents: 60000000,
    programs: ["Conventional 30-year fixed"], occupancy: "primary", issuedBy: { nmlsId: "0000001" }, issuedAt: clock, expiresAt: "2027-02-15T00:00:00Z" };
  report(call("issue_prequalification", "bank", { prequalification: pq }).httpStatus === 403, "issue_prequalification: First Bank can't issue the broker's");
  report(rejected(call("issue_prequalification", "bank", { prequalification: { ...pq, providerId: A } }), /isn't the prequalification asked/), "issue_prequalification: nor one it wasn't asked for (the router's check)");
  const iss = call("issue_prequalification", "broker", { prequalification: pq });
  report(ok(iss) && iss.body.data.prequalificationId === PQ && router.prequalifications.has(PQ), "issue_prequalification: the broker issues it", show(iss));

  const offer = { letterId: L1, prequalificationId: PQ, purchasePriceCents: 52500000, loanAmountCents: 42000000, property: "to_be_determined" };
  report(call("request_letter", "other-shopper", offer).httpStatus === 403, "request_letter: another household can't ask for a letter on this prequalification");
  report(call("request_letter", "shopper", { ...offer, prequalificationId: "example:pq-none" }).httpStatus === 404, "request_letter: an unknown prequalification is 404");
  const lr = call("request_letter", "shopper", offer);
  report(ok(lr) && lr.body.data.letterId === L1, "request_letter: they ask for a letter at their offer price", show(lr));

  const letter = signLetter({ id: L1, schemaVersion: V, prequalificationId: PQ, providerId: B, lender: { name: "Example Mortgage Brokers LLC", nmlsId: "0000001" }, level: "prequalified",
    borrowers: [{ given: "Pat", family: "Shopper" }, { given: "Sam", family: "Shopper" }], property: "to_be_determined", purchasePriceCents: 52500000, loanAmountCents: 42000000,
    program: "Conventional 30-year fixed", occupancy: "primary", issuedAt: clock, expiresAt: "2026-12-17T00:00:00Z" } as never, brokerK.privateKey, "broker-1");
  report(call("issue_letter", "bank", { letter }).httpStatus === 403, "issue_letter: First Bank can't issue the broker's letter");
  const il = call("issue_letter", "broker", { letter });
  report(ok(il) && il.body.data.letterId === L1 && router.letters.has(L1), "issue_letter: the broker issues it, signed", show(il));

  const v = call("verify_letter", null, { letter });
  report(ok(v) && v.body.data.valid === true && v.body.data.issues.length === 0, "verify_letter: anyone checks it, without credentials", show(v));
  const bad = call("verify_letter", null, { letter: { ...letter, purchasePriceCents: 60000000 } });
  report(ok(bad) && bad.body.data.valid === false && bad.body.data.issues.some((x: string) => x.includes("changed after")), "verify_letter: an edited price is caught", show(bad));
  const extra = call("verify_letter", null, { letter: { ...letter, cashBackCents: 500000 } });
  report(ok(extra) && extra.body.data.valid === false, "verify_letter: a field the signature doesn't cover is caught, though the schema would drop it", show(extra));
  const stranger = call("verify_letter", null, { letter: { ...letter, providerId: "example:inst_unknown" } });
  report(ok(stranger) && stranger.body.data.valid === false && stranger.body.data.issues.some((x: string) => x.includes("no keys")), "verify_letter: a lender with no keys on file doesn't verify");
  router.withdrawPrequalification(PQ, B);
  const gone = call("verify_letter", null, { letter });
  report(ok(gone) && gone.body.data.valid === false && gone.body.data.issues.some((x: string) => x.includes("withdrawn")), "verify_letter: a withdrawn prequalification stops its letters", show(gone));
}

// ---- 6. an offer to beat (figures only)
const CO = "example:co-1", APP = "example:app_1";
{
  const aprPct = (amountFinancedCents: number, paymentCents: number, months: number) => {
    let lo = 0, hi = 0.05;
    for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2, pv = paymentCents * (1 - (1 + m) ** -months) / m; pv > amountFinancedCents ? (lo = m) : (hi = m); }
    return Math.round(((lo + hi) / 2) * 12 * 100 * 1000) / 1000;
  };
  const loan = 42000000, s = { A: 210000, B: 95000, C: 180000 }, pi = monthlyPrincipalAndInterestCents(loan, 6.5, 360);
  const sections = { ...s, E: 45000, F: 380000, G: 290000, H: 150000 };
  const figures = LoanEstimateFigures.parse({ loanAmountCents: loan, termMonths: 360, product: "30 Year Fixed Rate", loanType: "conventional", purpose: "purchase", noteRate: 6.5,
    apr: aprPct(loan - s.A - s.B, pi, 360), monthlyPrincipalInterestCents: pi, rateLockedUntil: "2026-12-30T00:00:00Z", sections, lenderCreditsCents: 0,
    cashToCloseCents: 10500000 + totals({ sections, lenderCreditsCents: 0 }).J });
  const app = { ...load("application.json").valid.find((c: { name: string }) => c.name === "deniedApplication").record, householdRef: HH, providerId: A,
    applicants: [{ personId: PAT, role: "primary" }, { personId: SAM, role: "coborrower" }] };
  const consent = (who: "pat" | "sam") => mandate(who, { type: "data_sharing_consent", providerId: B, applicationId: APP, fields: ["application"], ssn: false, jointWith: [who === "pat" ? SAM : PAT] });
  const request = { id: CO, schemaVersion: V, householdRef: HH, applicationId: APP, providerId: B, createdAt: clock, respondBy: "2026-11-19T15:00:00Z", offer: { redacted: true, figures } };
  report(call("request_competing_offer", "other-shopper", { request, consents: [consent("pat"), consent("sam")], application: app }).httpStatus === 403, "request_competing_offer: another household can't send this household's");
  report(call("request_competing_offer", "shopper", { request: { ...request, id: "example:co-x" }, consents: [consent("pat")], application: { ...app, householdRef: OTHER_HH } }).httpStatus === 403,
    "request_competing_offer: nor share another household's application");
  const r = call("request_competing_offer", "shopper", { request, consents: [consent("pat"), consent("sam")], application: app });
  report(ok(r) && r.body.data.competingOfferId === CO && r.body.data.status === "open", "request_competing_offer: Pat and Sam ask the broker to beat an offer", show(r));

  const g = call("get_competing_offer", "shopper", { competingOfferId: CO });
  report(ok(g) && g.body.data.status === "open" && g.body.data.provenance === "figures_only" && !("comparison" in g.body.data), "get_competing_offer: the household sees it, open", show(g));
  report(ok(call("get_competing_offer", "broker", { competingOfferId: CO })), "get_competing_offer: the lender asked sees it");
  report(call("get_competing_offer", "other-shopper", { competingOfferId: CO }).httpStatus === 403, "get_competing_offer: another household can't");
  report(call("get_competing_offer", "bank", { competingOfferId: CO }).httpStatus === 403, "get_competing_offer: nor a lender that wasn't asked");
  report(call("get_competing_offer", "shopper", { competingOfferId: "example:co-none" }).httpStatus === 404, "get_competing_offer: an unknown one is 404");

  const answer = { requestId: CO, providerId: B, outcome: "decline", declineReason: "cannot_beat", respondedAt: clock };
  report(call("respond_competing_offer", "bank", { response: answer }).httpStatus === 403, "respond_competing_offer: First Bank can't answer as the broker");
  report(call("respond_competing_offer", "bank", { response: { ...answer, providerId: A } }).httpStatus === 403, "respond_competing_offer: nor answer an offer it wasn't asked to beat");
  const a = call("respond_competing_offer", "broker", { response: answer });
  report(ok(a) && a.body.data.competingOfferId === CO && a.body.data.status === "answered", "respond_competing_offer: the broker declines, saying why", show(a));
  report(call("get_competing_offer", "shopper", { competingOfferId: CO }).body.data?.status === "answered", "get_competing_offer: now answered");
}

// ---- 7. profiles and discovery
{
  const v2 = { ...profileB, version: 2, updatedAt: "2026-11-17T15:00:00Z", delivery: { ...profileB.delivery, webhook: { url: "https://hooks.broker.example/v2", signing: "standard-webhooks" } } };
  report(call("put_provider_profile", "bank", { profile: v2 }).httpStatus === 403, "put_provider_profile: First Bank can't replace the broker's profile");
  report(call("put_provider_profile", "publisher", { profile: v2 }).httpStatus === 403, "put_provider_profile: nor can a publisher");
  report(rejected(call("put_provider_profile", "broker", { profile: { ...v2, delivery: { ...v2.delivery, webhook: { url: "https://elsewhere.example/hooks", signing: "standard-webhooks" } } } }), /isn't .*domain/),
    "put_provider_profile: events go only to the provider's own domain");
  const r = call("put_provider_profile", "broker", { profile: v2 });
  report(ok(r) && r.body.data.institutionId === B && r.body.data.version === 2 && router.profiles.get(B)!.version === 2, "put_provider_profile: the broker replaces its own", show(r));
  report(rejected(call("put_provider_profile", "broker", { profile: profileB }), /older/), "put_provider_profile: never with an older version");

  const pre = call("find_providers", null, { requestType: "prequalification", vertical: "mortgage", state: "IL" });
  report(ok(pre) && pre.body.data.providers.length === 1 && pre.body.data.providers[0].institutionId === B, "find_providers: who prequalifies in Illinois, without credentials", show(pre));
  const quotes = call("find_providers", "shopper", { requestType: "quote_request", vertical: "mortgage", state: "IL", amountCents: 40000000, creditScore: 700, purpose: "purchase" });
  report(ok(quotes) && [A, B].every((x) => quotes.body.data.providers.some((p: any) => p.institutionId === x)), "find_providers: both take quote requests at this amount and score");
  const letters = call("find_providers", null, { requestType: "quote_request", vertical: "mortgage", state: "IL", feature: "letters" });
  report(ok(letters) && letters.body.data.providers.map((p: any) => p.institutionId).join() === B, "find_providers: only the broker writes letters");
  report(call("find_providers", null, { requestType: "quote_request", vertical: "mortgage", state: "WI" }).body.data?.providers.length === 0, "find_providers: nobody in Wisconsin");

  // a minimum on the FICO SBSS scale: only an SBSS score meets it
  const v3 = { ...v2, version: 3, updatedAt: "2026-11-17T15:05:00Z", accepts: [...v2.accepts, { requestType: "quote_request", verticals: ["small_business"], states: ["IL"], minCreditScore: 160, minCreditScoreModel: "fico_sbss" }] };
  report(ok(call("put_provider_profile", "broker", { profile: v3 })), "put_provider_profile: the broker takes small-business quote requests from an SBSS score of 160");
  const biz = (creditScore: number, creditModel?: string) => call("find_providers", null, { requestType: "quote_request", vertical: "small_business", state: "IL", creditScore, ...(creditModel ? { creditModel } : {}) }).body.data?.providers.map((p: any) => p.institutionId).join();
  report(biz(180, "fico_sbss") === B && biz(150, "fico_sbss") === "", "find_providers: an SBSS score meets an SBSS minimum, at or above it");
  report(biz(720) === "" && biz(720, "fico_8") === "", "find_providers: a consumer score never meets an SBSS minimum, however high");
  report(call("find_providers", null, { requestType: "quote_request", vertical: "mortgage", state: "IL", creditScore: 250, creditModel: "fico_sbss" }).body.data?.providers.length === 0,
    "find_providers: nor does an SBSS score meet a consumer minimum");

  const d = call("discover_products", null, { scenario });
  report(ok(d) && d.body.data.results.some((x: any) => x.productId === conforming.id && x.institutionId === conforming.institutionId) && !d.body.data.results.some((x: any) => x.productId === savings.id),
    "discover_products: the router's financing products, screened", show(d));
  const dep = call("discover_products", null, { scenario, kinds: ["deposit-product"] });
  report(ok(dep) && dep.body.data.results.length === 1 && dep.body.data.results[0].productId === savings.id, "discover_products: deposit products when asked", show(dep));
  report(call("discover_products", null, { scenario, kinds: ["financing-product", "deposit-product"], limit: 1 }).body.data?.results.length === 1, "discover_products: up to the limit");
  // insurance products: the registry's signed policies, screened as screenInsuranceProduct screens them
  const policy = load("insurance-product.json").valid.find((c: { name: string }) => c.name === "homeowners").record, insurerK = kp();
  registry.registerPublisher({ publisherId: policy.institutionId, domain: "insurer.example", keys: keysFromManifest([RecordKey.parse({ kid: "ins-1", jwk: jwk(insurerK) })]), domainVerified: true });
  const pub = registry.publish(signRecord({ kind: "insurance-product", record: policy, publisherId: policy.institutionId, publishedAt: clock }, insurerK.privateKey, "ins-1"));
  const home = { id: "example:sc_home", asOf: "2026-11-17", family: "insurance", vertical: "homeowners", geo: { state: "IL" } };
  const ins = call("discover_products", null, { scenario: home });
  report(pub.ok && ok(ins) && ins.body.data.results.length === 1 && ins.body.data.results[0].productId === policy.id && ins.body.data.results[0].decision === "needs_info",
    "discover_products: an insurance scenario finds the registry's insurance products, screened", show(ins));
  const auto = call("discover_products", null, { scenario: { ...home, vertical: "auto" }, kinds: ["insurance-product"] });
  report(ok(auto) && auto.body.data.results[0]?.decision === "ineligible", "discover_products: a homeowners policy isn't for an auto scenario", show(auto));
  report(!call("discover_products", null, { scenario }).body.data.results.some((x: any) => x.productId === policy.id), "discover_products: a loan scenario doesn't search policies unless asked");
  report(call("discover_products", null, { scenario: home, kinds: ["investment-product"] }).httpStatus === 400, "discover_products: investment products have no screening engine, so they aren't searched");
  // 0.83.0: down payment assistance programs, from the registry, screened, with the mortgages that name them
  const program = load("down-payment-assistance.json").valid[0].record, hfaK = kp();
  registry.registerPublisher({ publisherId: program.institutionId, domain: "hfa.example", keys: keysFromManifest([RecordKey.parse({ kid: "hfa-1", jwk: jwk(hfaK) })]), domainVerified: true });
  const pubDpa = registry.publish(signRecord({ kind: "down-payment-assistance", record: program, publisherId: program.institutionId, publishedAt: clock } as never, hfaK.privateKey, "hfa-1"));
  const dpa = call("discover_products", null, { scenario, kinds: ["down-payment-assistance"] });
  const dpaHit = dpa.body.data?.results.find((x: any) => x.productId === program.id);
  report(pubDpa.ok && ok(dpa) && !!dpaHit && dpaHit.assistance?.form === "forgivable_second" && Array.isArray(dpaHit.participatingProducts) && !dpa.body.data.results.some((x: any) => x.productId === conforming.id),
    "discover_products: down payment assistance programs when asked, each with what it gives and who offers it", show(dpa));
  report(!call("discover_products", null, { scenario }).body.data.results.some((x: any) => x.productId === program.id), "discover_products: a loan scenario doesn't list programs unless asked");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
