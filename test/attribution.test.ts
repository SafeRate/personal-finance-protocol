/**
 * Attribution end to end: an AI assistant sends a shopper to Example Publisher, which recommends Example Bank (rank 1, under its
 * published methodology) and the shopper also picks a broker. Placements travel with each delivery; the shopper chooses
 * Example Bank; outcomes flow back under the referral id. Plus account openings and deposit bonus progress.
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { generateMlDsa } from "../src/protocol/signatures";
import { Attribution, Placement } from "../src/core/attribution";
import { signAttribution, verifyAttribution } from "../src/protocol/attribution";
import { signMandate } from "../src/protocol/mandates";
import { ReferenceRouter } from "../src/protocol/router";
import { Application, Household } from "../src/core/shopper";
import { DepositProduct } from "../src/core/depositProduct";
import { bonusProgress } from "../src/engine/bonus";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const NOW = "2026-11-17T15:00:00Z";
const A = "example:inst_first_bank", B = "example:inst_chicago_broker", D = "example:inst_wi_lender";
const PUB = "example:publisher";

// ---- 1. placements: the record that makes a recommendation provable
const rec = { providerId: A, basis: "recommended", rank: 1, shownWith: 4, methodology: { id: "example:methodology", version: "2026.11" }, paid: false, compensationAffectedPlacement: false, affiliated: false, at: NOW };
report(Placement.safeParse(rec).success, "placement: a neutral recommendation with rank and methodology");
report(!Placement.safeParse({ ...rec, methodology: undefined }).success, "placement: a recommendation must name its methodology");
report(!Placement.safeParse({ ...rec, affiliated: true }).success, "placement: an affiliated provider needs the affiliation disclosure");
report(!Placement.safeParse({ ...rec, paid: true, compensationAffectedPlacement: true }).success, "placement: paid placement must be disclosed as paid");
report(Placement.safeParse({ ...rec, paid: true, compensationAffectedPlacement: true, disclosures: ["paid_placement"] }).success, "placement: disclosed paid placement is representable");
report(!Placement.safeParse({ ...rec, compensationAffectedPlacement: true, disclosures: ["paid_placement"] }).success, "placement: compensation can't affect an unpaid placement");

// ---- 2. attribution, signed by the originating publisher
const { privateKey: pubKey, publicKey: pubPublic } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const { privateKey: otherKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const attr = Attribution.parse({
  referralId: "ref_9f2c4a1b7e3d", originator: { publisherId: PUB, kind: "publisher" }, firstTouchAt: NOW, campaign: "agent-referrals",
  touches: [{ kind: "agent", id: "agent:example-assistant", platform: "example-assistant", channel: "mcp", at: NOW }, { kind: "publisher", id: PUB, channel: "mcp", at: NOW }],
  placements: [rec, { providerId: B, basis: "shopper_selected", paid: true, compensationAffectedPlacement: false, affiliated: false, at: NOW }],
});
const pubPq = generateMlDsa("ML-DSA-65");   // 0.68.0: every signature is hybrid
const signed = signAttribution(attr, "example:qr-attr", pubKey, "pub-1", [{ key: pubPq.secretKey, kid: "pub-pq-1" }]);
const keys = { "pub-1": pubPublic, "pub-pq-1": { key: pubPq.publicKey } };   // the originating publisher's keys, kid → key
report(verifyAttribution(signed, "example:qr-attr", keys).length === 0, "signature: verifies against the publisher's published key");
report(verifyAttribution({ ...signed, placements: signed.placements.map((p) => (p.providerId === B ? { ...p, basis: "recommended", rank: 2, methodology: rec.methodology } : p)) }, "example:qr-attr", keys).some((x) => x.includes("placementsHash")),
  "signature: editing a placement afterwards is detected");
report(verifyAttribution(signed, "example:other-request", keys).some((x) => x.includes("subject")), "signature: can't be moved to another request");
report(verifyAttribution(signAttribution(attr, "example:qr-attr", otherKey, "pub-1"), "example:qr-attr", keys).length > 0, "signature: another party can't sign as the publisher");
report(verifyAttribution({ ...signed, campaign: "paid-partner-x" }, "example:qr-attr", keys).some((x) => x.includes("campaign")), "signature: the campaign can't be changed after signing");
report(verifyAttribution({ ...signed, firstTouchAt: "2026-01-01T00:00:00Z", originator: { ...signed.originator, kind: "agent_platform" } }, "example:qr-attr", keys).length > 0, "signature: nor the first touch or the originator's kind");
// another publisher's key, even one the router knows, can't sign as this publisher
const { privateKey: pub2Key, publicKey: pub2Public } = generateKeyPairSync("ec", { namedCurve: "P-256" });
report(verifyAttribution(signAttribution(attr, "example:qr-attr", pub2Key, "pub2-1"), "example:qr-attr", { "pub-1": pubPublic }).some((x) => x.includes("isn't signed with a key of")),
  "signature: a key of another publisher isn't one of the originator's");
void pub2Public;
report(!Attribution.safeParse({ ...attr, placements: [rec, rec] }).success, "attribution: one placement per provider");

// ---- 3. the router carries referral and placement to each provider
const L = load("licenses.json");
const sent: { url: string; body: string }[] = [];
const profile = (id: string, url: string) => ({ institutionId: id, version: 1, updatedAt: NOW, hostedBy: "registry",
  accepts: [{ requestType: "quote_request", verticals: ["mortgage"], states: ["IL"] }],
  delivery: { webhook: { url, signing: "standard-webhooks" }, fallback: { email: [`q@${url.split("/")[2]}`] } }, responseChannels: ["api"],
  commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } });
const { privateKey: personKey, publicKey: personPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const router = new ReferenceRouter({
  profiles: [profile(A, "https://bank.example/h"), profile(B, "https://broker.example/h")] as never, institutions: L.institutions, licenses: L.licenses, products: [],
  webhookSecrets: { [A]: "s1", [B]: "s2" }, transport: (url, _h, body) => { sent.push({ url, body }); return 200; }, notify: () => {},
  now: () => NOW, replySecret: "r", replyDomain: "reply.example", portalUrl: "https://publisher.example", publisherKeys: { [PUB]: keys }, personKeys: { "p-1": personPub },
});
const scenario = load("quote-request.json").valid[0].record.scenario;
const req = { id: "example:qr-attr", scenario, routing: { mode: "chosen", providerIds: [A, B] }, createdAt: NOW, attribution: signed };
const out = router.submit(req as never);
const delivered = (url: string) => JSON.parse(sent.find((s) => s.url.includes(url))!.body);
report(out.matched.length === 2, "router: both providers receive the request");
report(delivered("bank.example").data.referralId === attr.referralId && delivered("bank.example").data.placement.basis === "recommended" && delivered("bank.example").data.placement.rank === 1,
  "router: Example Bank learns it was recommended, rank 1, under which methodology");
report(delivered("broker.example").data.placement.basis === "shopper_selected", "router: the broker learns the shopper picked it");
let threw = "";
try { router.submit({ ...req, id: "example:qr-attr-2" } as never); } catch (e) { threw = String(e); }
report(threw.includes("subject"), "router: attribution signed for another request is refused");

// ---- 4. the shopper chooses; outcomes flow back
const quote = { ...load("quote.json").valid.find((c: { name: string }) => c.name === "indicative").record };
router.receive({ id: "example:resp-attr", requestId: req.id, providerId: A, respondedBy: { kind: "system", systemId: "ppe" }, status: "quoted", channel: "api", entry: "manual", respondedAt: NOW, quotes: [quote] } as never);
const consent = signMandate({ id: "example:m-c", subject: "example:hh_attr", personId: "example:pat", issuedAt: NOW, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true,
  type: "data_sharing_consent", providerId: A, requestId: req.id, fields: ["contact"], ssn: false } as never, personKey, "p-1");
report(router.releaseContact(req.id, A, [consent], "example:hh_attr", { people: [{ personId: "example:pat", role: "borrower", name: { given: "Pat", family: "Shopper" }, contacts: [{ kind: "email", value: "pat@example.com" }] }] }).length === 0, "engagement: the shopper chooses the recommended lender");
const engaged = JSON.parse(sent.filter((s) => s.url.includes("bank.example")).pop()!.body);
report(engaged.type === "contact.released" && engaged.data.engagement.basis === "shopper_selected" && engaged.data.engagement.placement.basis === "recommended",
  "engagement: recorded as a shopper's choice of a provider the publisher recommended");
const outcome = (type: string, providerId: string, referralId: string | undefined, data: object = {}) =>
  ({ id: `evt_out_${type}_${providerId.slice(-4)}`, type, occurredAt: NOW, subject: { requestId: req.id, providerId }, data: { ...(referralId ? { referralId } : {}), ...data } });
report(router.recordOutcome(outcome("application.decided", A, attr.referralId, { decision: "approved" }) as never).length === 0, "outcome: Example Bank reports the decision with the referral id");
report(router.recordOutcome(outcome("loan.funded", A, attr.referralId, { amountCents: 40000000 }) as never).length === 0, "outcome: and the funding");
report(router.recordOutcome(outcome("loan.funded", D, attr.referralId) as never).some((x) => x.includes("no referral")), "outcome: a lender that wasn't sent the referral can't claim it");
report(router.recordOutcome(outcome("loan.funded", A, undefined) as never).some((x) => x.includes("referral id")), "outcome: outcomes must carry the referral id");
const trail = router.attributionReport(attr.referralId).map((x) => `${x.type}${x.placement ? `(${x.placement})` : ""}`);
report(trail.includes("quote_request.created(recommended)") && trail.includes("contact.released(shopper_selected)") && trail.includes("loan.funded"),
  "report: one referral, from recommendation to funded loan", trail.join(" → "));

// ---- 5. account openings
const hh = (id: string) => Household.parse(load("household.json").valid.find((c: { record: { id: string } }) => c.record.id === id).record);
const opening = { id: "example:app-open", householdRef: "example:hh_w2", scenarioRef: "example:sc-1", providerId: A, kind: "account_opening",
  accountOpening: { productId: "example:lakeshore-checking-bonus", applicants: [{ personId: "example:pa", role: "primary" }], funding: { method: "ach_from_external", amountCents: 50000 }, bonusKey: "bonus-300" },
  consent: { fields: ["identity"], grantedAt: NOW, ssn: true }, attribution: signed, status: "delivered", deliveredAt: NOW, export: { format: "pdf", documentRef: "example:doc-open" },
  events: [{ status: "delivered", at: NOW, by: "publisher" }] };
report(Application.safeParse(opening).success, "account opening: an application of kind account_opening, with attribution");
report(!Application.safeParse({ ...opening, accountOpening: undefined }).success, "account opening: must say which product, who, and how it's funded");
report(!Application.safeParse({ ...opening, accountOpening: { ...opening.accountOpening, applicants: [{ personId: "example:pa", role: "primary" }, { personId: "example:pb", role: "primary" }] } }).success, "account opening: exactly one primary applicant");
const opened = { ...opening, status: "opened", events: [...opening.events, { status: "opened", at: NOW, by: "provider" }], outcome: { decision: "opened", accountId: "example:acct-new", decidedAt: NOW } };
report(Application.safeParse(opened).success, "account opening: opened, naming the new account");
report(!Application.safeParse({ ...opened, outcome: { ...opened.outcome, accountId: undefined } }).success, "account opening: opened without the account is refused");
report(!Application.safeParse({ ...opened, status: "approved", events: [...opening.events, { status: "approved", at: NOW, by: "provider" }], outcome: { decision: "approved", decidedAt: NOW } }).success,
  "account opening: 'approved' is a loan decision, not an account outcome");
const deniedOpen = { ...opening, status: "denied", events: [...opening.events, { status: "denied", at: NOW, by: "provider" }], outcome: { decision: "denied", usedConsumerReport: true, reasons: [{ code: "screening", text: "Deposit screening report" }], decidedAt: NOW } };
report(!Application.safeParse(deniedOpen).success, "account opening: a denial based on a screening report needs the adverse action notice");

// ---- 6. deposit bonus progress, from transactions
const checking = DepositProduct.parse(load("deposit-product.json").valid.find((c: { name: string }) => c.name === "bonusChecking").record);
const key = checking.bonuses[0].key;
const p1 = bonusProgress(checking, key, { household: hh("example:hh_w2") }, "2026-09-01", "2026-11-17");
report(p1.status === "met" && p1.fieldsUsed.some((u) => u.field === "directDepositCents"), "bonus: the W-2 earner's direct deposits meet the requirement", JSON.stringify({ status: p1.status }));
report(p1.notChecked?.newCustomersOnly === true && p1.notChecked.mustRemainOpenDays === 180 && p1.notChecked.mustRemainOpenUntil === "2027-02-28",
  "bonus: terms it doesn't judge (new customers only, stay open 180 days, until 2027-02-28) come back for the caller to show", JSON.stringify(p1.notChecked));
const p2 = bonusProgress(checking, key, { household: hh("example:hh_card") }, "2026-11-01", "2026-11-17");
report(p2.status === "in_progress", "bonus: a card-only household is still in progress", p2.status);
const p3 = bonusProgress(checking, key, { household: hh("example:hh_card") }, "2026-01-01", "2026-11-17");
report(p3.status === "expired", "bonus: past the window and not met, it's expired", p3.status);
const p4 = bonusProgress(checking, key, { household: hh("example:hh_w2") }, "2026-11-16", "2026-11-17");
report(p4.status === "in_progress", "bonus: paychecks from before the account opened don't count toward it", p4.status);
{
  const twoReqs = DepositProduct.parse({ ...checking, bonuses: [{ ...checking.bonuses[0], requirements: [...checking.bonuses[0].requirements,
    { key: "no-overdrafts", when: { field: "nsfCount12mo", checks: [{ op: "eq", value: 0 }] }, note: "no overdrafts" }] }] });
  const p5 = bonusProgress(twoReqs, key, { household: hh("example:hh_w2") }, "2026-09-01", "2026-11-17");
  // nsfCount12mo looks back 12 whole months, which a 90-day window can't cover: it needs data, rather than counting
  // the household's history from before the account opened as if it were the bonus window's
  report(p5.status === "needs_data", "bonus: a requirement whose lookback is longer than the window needs data, not pre-opening history", JSON.stringify({ status: p5.status }));
}
const w2 = hh("example:hh_w2") as { transactions: { date: string }[] };
const p5 = bonusProgress(checking, key, { household: { ...w2, transactions: w2.transactions.filter((t) => t.date >= "2026-05-01") } }, "2026-01-01", "2026-11-17");
report(p5.status === "expired" && p5.window?.to === "2026-04-01", "bonus: deposits after the deadline don't meet it late", JSON.stringify({ status: p5.status, window: p5.window }));

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
