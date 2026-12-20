/**
 * The shopper's side of a request, for two borrowers on one household (Pat and a coborrower, Sam):
 * notifications by email, text and their own agent's webhook; summaries; text throttling, quiet hours and STOP;
 * quotes they forward from lenders who reached them directly; and contact release and applications that need each
 * person's own consent.
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceRouter } from "../src/protocol/router";
import { signMandate } from "../src/protocol/mandates";
import { verifySignedLink } from "../src/protocol/email";
import { ShopperNotifications, ContactRelease, ForwardedQuote, verifyShopperLink, verifyForwardingAddress, forwardingAddress, quietUntil, TEXT_STOP } from "../src/protocol/shopper";
import { Household, Application } from "../src/core/shopper";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));

let clock = "2026-11-17T15:00:00Z";
const at = (minutes: number) => { clock = new Date(Date.parse("2026-11-17T15:00:00Z") + minutes * 60000).toISOString().replace(/\.\d{3}Z$/, "Z"); };

// ---- registry: two lenders on the network, and one off it that a borrower hears from directly
const L = load("licenses.json");
const A = "example:inst_first_bank", B = "example:inst_chicago_broker", E = "example:inst_direct_lender";
const institutions = [...L.institutions.map((i: { id: string }) => (i.id === A ? { ...i, domain: "bank.example" } : i)),
  { ...L.institutions.find((i: { id: string }) => i.id === B), id: E, legalName: "Direct Lender Inc", kind: "independent_mortgage_bank", identifiers: [{ scheme: "nmls", value: "0000009" }],
    domain: "directlender.example", manifestHost: "pfp.directlender.example" }];
const accepts = [{ requestType: "quote_request", verticals: ["mortgage"], purposes: ["purchase"], states: ["IL"], loanAmountCents: { min: 10000000, max: 200000000 }, minCreditScore: 620 }];
const profile = (id: string, host: string) => ({ institutionId: id, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts,
  delivery: { webhook: { url: `https://${host}/hooks`, signing: "standard-webhooks" }, fallback: { email: [`quotes@${host}`] } },
  responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } });

const HH = "example:hh_pat_sam", PAT = "example:pat", SAM = "example:sam";
const { privateKey: patKey, publicKey: patPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const { privateKey: samKey, publicKey: samPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const { privateKey: routerKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const lee = generateKeyPairSync("ec", { namedCurve: "P-256" });   // someone in another household
const sent: { url: string; headers: Record<string, string>; body: string }[] = [];
const notes: { channel: string; to: string; subject: string; body: string }[] = [];
let agentUp = false;
const router = new ReferenceRouter({
  profiles: [profile(A, "bank.example"), profile(B, "broker.example")] as never, institutions, licenses: L.licenses, products: [],
  webhookSecrets: { [A]: "secret-a-0123456789", [B]: "secret-b-0123456789" },
  personKeys: { "pat-key": { key: patPub, personId: PAT, householdRef: HH }, "sam-key": { key: samPub, personId: SAM, householdRef: HH }, "lee-key": { key: lee.publicKey, personId: "example:lee", householdRef: "example:hh_other" } },
  now: () => clock, transport: (url, headers, body) => { sent.push({ url, headers, body }); return url.includes("agent.example") && !agentUp ? 503 : 200; },
  notify: (channel, to, subject, body) => notes.push({ channel, to, subject, body }),
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
  deliveryKey: { key: routerKey, kid: "router-2026", agentId: "router:publisher" },
});

// ---- 1. the records
const sc = { id: "example:sc-ps", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" },
  amountCents: 40000000, termMonths: 360, creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary", borrowerCount: 2,
  collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 50000000 }] };
const req = { id: "example:qr-ps", scenario: sc, routing: { mode: "chosen", providerIds: [A, B] }, createdAt: clock, respondBy: "2026-11-17T19:00:00Z" };
report(router.submit(req as never).matched.length === 2, "setup: the request goes to both lenders");

const prefs = {
  requestId: req.id,
  recipients: [
    { personId: PAT, channels: [{ kind: "email", to: "pat@home.example" }, { kind: "sms", to: "+13125550111", textConsentAt: "2026-11-17T14:59:00Z" }, { kind: "webhook", url: "https://agent.example/pfp/events" }],
      forwardFrom: ["pat@work.example"] },
    { personId: SAM, channels: [{ kind: "email", to: "sam@home.example" }] },
  ],
};
report(ShopperNotifications.safeParse(prefs).success, "notifications: each borrower lists their own channels: email, text, and their agent's webhook");
report(!ShopperNotifications.safeParse({ ...prefs, recipients: [{ personId: PAT, channels: [{ kind: "sms", to: "+13125550111" }] }] }).success, "notifications: a text channel needs the person's consent to texts");
report(!ShopperNotifications.safeParse({ ...prefs, recipients: [prefs.recipients[1], prefs.recipients[1]] }).success, "notifications: each person once");
report(!ShopperNotifications.safeParse({ ...prefs, quietHours: { from: "21:00", to: "08:00", timeZone: "Mars/Olympus" } }).success, "notifications: quiet hours need a real time zone");
report(!ShopperNotifications.safeParse({ ...prefs, recipients: [{ personId: PAT, channels: [{ kind: "sms", to: "312-555-0111", textConsentAt: clock }] }] }).success, "notifications: phone numbers are E.164");

const household = { id: HH, schemaVersion: "0.61.1", people: [
  { id: PAT, roles: ["borrower"], name: { given: "Pat", family: "Shopper" }, contacts: [
    { id: "e1", kind: "email", value: "pat@home.example", preferred: true, verifiedAt: clock }, { id: "e2", kind: "email", value: "pat@work.example", label: "work" },
    { id: "p1", kind: "phone", value: "+13125550111", label: "mobile", textConsent: { grantedAt: clock, wordingHash: `sha256:${"a".repeat(64)}` } }] },
  { id: SAM, roles: ["coborrower"], name: { given: "Sam", family: "Shopper" }, contacts: [{ id: "e1", kind: "email", value: "sam@home.example" }] }],
  income: [], assets: [], accounts: [] };
report(Household.safeParse(household).success, "household: people have names and several emails and phones, with text consent per number", Household.safeParse(household).error?.message ?? "");
const twoPreferred = { ...household, people: [{ ...household.people[0], contacts: household.people[0].contacts.map((c) => (c.kind === "email" ? { ...c, preferred: true } : c)) }, household.people[1]] };
report(!Household.safeParse(twoPreferred).success, "household: at most one preferred email per person");

report(router.setShopperNotifications(prefs as never).length === 0, "notifications: set for the request");
report(!sent.some((s) => s.url.includes("bank.example") && s.body.includes("@home.example")), "notifications: providers never see them");

// ---- 2. a quote arrives: both borrowers hear, each at their own addresses
const quoteBase = load("quote.json").valid.find((c: { name: string }) => c.name === "providerQuote").record;
const quote = (id: string, provider: string, rate: number, apr: number) => ({ ...quoteBase, id, kind: "indicative", applicationId: undefined, lenderOfRecordId: undefined, scenarioId: sc.id,
  provider: { institutionId: provider, kindAtQuote: "bank", role: "lender", channel: "retail", affiliated: false, nmlsId: "0000002" }, documents: [], commitment: undefined,
  disclosures: [{ code: "indicative_not_binding" }], headline: { value: apr, unit: "pct", basis: "apr" }, detail: { family: "financing", noteRate: rate, apr, aprMethod: "reg_z_actuarial", discountPoints: 0 } });
const respond = (id: string, provider: string, rate: number, apr: number) => router.receive({ id, requestId: req.id, providerId: provider, respondedBy: { kind: "system", systemId: "ppe" },
  status: "quoted", channel: "api", entry: "manual", respondedAt: clock, quotes: [quote(`${id}-q`, provider, rate, apr)] } as never);
at(10);
report(respond("example:resp-a", A, 6.125, 6.19).length === 0, "quotes: Example Bank quotes");
const patMail = notes.find((n) => n.to === "pat@home.example"), patText = notes.find((n) => n.to === "+13125550111"), samMail = notes.find((n) => n.to === "sam@home.example");
report(!!patMail && !!patText && !!samMail, "quotes: Pat is emailed and texted, and Sam is emailed at Sam's own address");
report(patText!.body.includes("1 quote so far") && patText!.body.includes("Lowest 6.125% rate (6.19% APR)"), "quotes: the text summarizes: how many quotes, the lowest rate and its APR", patText?.body);
const link = patText!.body.match(/https:\/\/\S+/)![0];
report(verifyShopperLink("reply-secret", link, clock)?.personId === PAT && verifySignedLink("reply-secret", link, clock) === null, "links: each borrower gets their own link, which can't pass as a lender's");
report(!patText!.body.includes("Pat") && !patText!.body.includes("Example Bank"), "quotes: nothing about the shopper, and no lender named, in a text");
const toAgent = sent.filter((s) => s.url === "https://agent.example/pfp/events");
report(toAgent.length === 1 && !!toAgent[0].headers.signature && JSON.parse(toAgent[0].body).summary.quotes === 1, "agent: Pat's own agent gets the event, signed with the router's delivery key");
at(11); router.tick();
report(sent.filter((s) => s.url === "https://agent.example/pfp/events").length === 2, "agent: a failed delivery to the agent is retried");
agentUp = true;

// ---- 3. texts are throttled; email and webhooks aren't
at(15);
respond("example:resp-b", B, 6.0, 6.21);
const patTexts = () => notes.filter((n) => n.to === "+13125550111");
report(patTexts().length === 1 && notes.filter((n) => n.to === "pat@home.example").length === 2, "throttle: a second quote five minutes later is emailed, and the text waits");
at(25); router.tick();
report(patTexts().length === 2 && patTexts()[1].body.includes("2 quotes so far") && patTexts()[1].body.includes("Lowest 6% rate"), "throttle: the held text goes out after 15 minutes, with the latest summary", patTexts()[1]?.body);

// ---- 4. quiet hours
report(quietUntil("2026-11-18T04:00:00Z", { from: "21:00", to: "08:00", timeZone: "America/Chicago" }) === "2026-11-18T14:00:00Z", "quiet hours: at 10pm in Chicago, texts wait until 8am");
report(quietUntil("2026-11-17T15:00:00Z", { from: "21:00", to: "08:00", timeZone: "America/Chicago" }) === null, "quiet hours: at 9am, texts go");
const chi = { from: "21:00", to: "08:00", timeZone: "America/Chicago" };
report(quietUntil("2026-11-01T04:30:00Z", chi) === "2026-11-01T14:00:00Z", "quiet hours: on the night clocks go back (11:30pm CDT), texts wait until 8am CST, not 7am", String(quietUntil("2026-11-01T04:30:00Z", chi)));
report(quietUntil("2027-03-14T05:30:00Z", chi) === "2027-03-14T13:00:00Z", "quiet hours: on the night clocks go forward (11:30pm CST), until 8am CDT, not 9am", String(quietUntil("2027-03-14T05:30:00Z", chi)));
report(quietUntil("2026-11-18T04:00:00Z", { ...chi, timeZone: "Mars/Olympus_Mons" }) === null, "quiet hours: an unknown time zone doesn't throw");

// ---- 5. forwarding a quote from a lender who reached Pat directly
const fwd = router.forwardingAddressFor(req.id, PAT)!;
const fwdExpiry = new Date(Date.parse(req.respondBy) + 30 * 86400_000).toISOString().replace(/\.\d{3}Z$/, "Z"), issued = [{ requestId: req.id, personId: PAT, expiresAt: fwdExpiry }];
report(verifyForwardingAddress("reply-secret", fwd, clock, issued)?.personId === PAT, "forwarding: each borrower has a forwarding address for the request");
report(fwd.split("@")[0].length <= 64 && verifyForwardingAddress("reply-secret", fwd.toUpperCase(), clock, issued)?.personId === PAT,
  "forwarding: the address's local part fits SMTP's 64 octets and still works if a mail system changes its case", `${fwd.split("@")[0].length} characters`);
report(router.forwardingAddressFor(req.id, "example:stranger") === undefined, "forwarding: only for people on the request");
at(30);
report(router.receiveForward({ via: "email", to: fwd, from: "someone@else.example", text: "rate 5.875% APR 5.99%" }).some((x) => x.includes("isn't one of")), "forwarding: refused from an address the borrower didn't list");
report(router.receiveForward({ via: "email", to: fwd.replace(/fwd\+./, (m) => `fwd+${m.at(-1) === "a" ? "b" : "a"}`), from: "pat@home.example", text: "rate 5.875%" }).some((x) => x.includes("forwarding address")), "forwarding: refused at an altered address");
const expired = forwardingAddress("reply-secret", "reply.publisher.example", req.id, PAT, "2026-11-17T15:20:00Z");
report(router.receiveForward({ via: "email", to: expired, from: "pat@home.example", text: "rate 5.875%" }).length > 0, "forwarding: refused once the address expires");
const before = notes.length;
report(router.receiveForward({ via: "email", to: fwd, from: "Pat@Work.example", text: "Your rate 5.875% APR 5.99% with 0.5 points, 30-day lock", attachments: ["doc:le-direct.pdf"],
  original: { fromName: "Direct Lender", fromDomain: "directlender.example", dkimDomain: "pfp.directlender.example" } }).length === 0, "forwarding: Pat forwards an email from a second address of Pat's");
const f1 = router.forwarded.get(req.id)![0];
report(ForwardedQuote.safeParse(f1).success && f1.lender.verified && f1.lender.institutionId === E && f1.extracted.noteRate === 5.875 && f1.extracted.apr === 5.99 && f1.documents.length === 1,
  "forwarding: the original's DKIM matches the lender's manifest host, so it's verified as that lender; the rate, APR and attachment are kept", JSON.stringify(f1.lender));
const told = notes.slice(before);
report(told.some((n) => n.to === "pat@home.example" && n.body.includes("Direct Lender Inc")) && !told.some((n) => n.to === "sam@home.example"), "forwarding: Pat is told it arrived; Sam isn't");
report(!router.compare(req.id).some((r) => r.forwarded), "forwarding: not compared until a borrower confirms what was read");
report(router.confirmForwarded(req.id, f1.id, "example:stranger").length > 0 && router.confirmForwarded(req.id, f1.id, SAM).length === 0, "forwarding: either borrower on the request confirms it");
const row = router.compare(req.id).find((r) => r.forwarded);
report(!!row && row.providerId === E && row.forwarded!.lenderVerified && row.noteRate === 5.875, "forwarding: then it's in the comparison, labeled forwarded, as the verified lender");
router.receiveForward({ via: "email", to: fwd, from: "pat@home.example", text: "rate 5.75% APR 5.9%", original: { fromName: "Mystery Mortgage", fromDomain: "mystery.example" } });
const f2 = router.forwarded.get(req.id)![1];
report(!f2.lender.verified && !f2.lender.institutionId && f2.lender.domain === "mystery.example", "forwarding: an inline forward with no verifiable signature is kept as an unverified lender");
at(40);
report(router.receiveSms("+13125550111", "Got this: rate 5.99% APR 6.05%", ["doc:screenshot.png"]).length === 0 && router.forwarded.get(req.id)![2].via === "sms",
  "forwarding: a text (or screenshot) from Pat's number is forwarded to Pat's latest open request");
report(router.receiveSms("+15555550100", "rate 5.5%").some((x) => x.includes("reply code")), "forwarding: a text from a number nobody listed is refused");

// ---- 6. STOP and START
{ const { shopperMessage } = await import("../src/protocol/shopper");
  report(!shopperMessage("response.quoted", { quotes: 2, lowest: { noteRate: 6.25 } }, true, "https://x.example/s/a.b").body.includes("6.25") && shopperMessage("response.quoted", { quotes: 2, lowest: { noteRate: 6.25, apr: 6.41 } }, true, "https://x.example/s/a.b").body.includes("6.25% rate (6.41% APR)"),
    "summary: a rate is shown only with its APR; without one, only the count (0.90.0)"); }
report(["revoke", "Opt out", "opt-out", "OPTOUT", " stop "].every((w) => TEXT_STOP.test(w)) && !TEXT_STOP.test("please stop by"), "STOP: revoke and opt out withdraw consent too, as the FCC's revocation rule names them (0.90.0)");
const n0 = notes.length;
report(router.receiveSms("+13125550111", "STOP").length === 0 && notes.at(-1)!.body.includes("won't get more texts"), "STOP: one confirmation, then no more texts");
at(60);
report(router.confirmForwarded(req.id, f2.id, PAT, { noteRate: 5.9, lender: "anything" } as never).some((x) => x.includes("corrected")) && router.forwarded.get(req.id)!.find((x) => x.id === f2.id)!.status === "received",
  "forwarding: a correction is the four figures, nothing else");
router.confirmForwarded(req.id, f2.id, PAT);
respond("example:resp-a2", A, 5.95, 6.0);
report(!notes.slice(n0 + 1).some((n) => n.to === "+13125550111") && notes.slice(n0 + 1).some((n) => n.to === "pat@home.example"), "STOP: later updates still go by email, not text");
router.receiveSms("+13125550111", "START");
report(notes.at(-1)!.body.includes("again"), "START: texts resume");

// ---- 7. the deadline is near
at(181); router.tick();
report(notes.some((n) => n.to === "sam@home.example" && n.body.includes("minutes left")), "deadline: an hour before it closes, both borrowers are told");

// ---- 8. contact release needs each person's own consent
const consent = (key: typeof patKey, kid: string, personId: string, over: object = {}) => signMandate({ id: `example:m-${personId.split(":")[1]}-${kid}`, subject: HH, personId, issuedAt: clock,
  expiresAt: "2026-12-31T00:00:00Z", humanPresent: true, type: "data_sharing_consent", providerId: A, requestId: req.id, fields: ["contact"], ssn: false, ...over } as never, key, kid);
const release = { people: [
  { personId: PAT, role: "borrower", name: { given: "Pat", family: "Shopper" }, contacts: [{ kind: "email", value: "pat@home.example", preferred: true }, { kind: "phone", value: "+13125550111", textOk: true }], prefers: "text" },
  { personId: SAM, role: "coborrower", name: { given: "Sam", family: "Shopper" }, contacts: [{ kind: "email", value: "sam@home.example" }] }] };
report(ContactRelease.safeParse(release).success, "release: both borrowers, several contacts each, and how Pat prefers to be reached");
report(!ContactRelease.safeParse({ people: [release.people[1]] }).success, "release: one person is the borrower");
report(!ContactRelease.safeParse({ people: [{ ...release.people[0], contacts: [release.people[0].contacts[0]] }] }).success, "release: preferring texts needs a number cleared for texts");
{ // the router records who sent a request: the same id from someone else isn't a retry, and an anonymous request's
  // contact is released only by the household that sent it
  const anon = { ...req, id: "example:qr-sent", scenario: { ...sc, householdRef: undefined }, respondBy: "2026-11-18T19:00:00Z" };
  router.submit(anon as never, { role: "shopper", subjectId: HH });
  let other = ""; try { router.submit(anon as never, { role: "shopper", subjectId: "example:hh_other" }); } catch (e) { other = String(e); }
  report(other.includes("another caller's") && router.requestSender(anon.id)?.subjectId === HH && router.submit(anon as never, { role: "shopper", subjectId: HH }).matched.length === 2,
    "requests: the router records who sent a request; the same id from someone else is refused, from its sender a retry");
  report(router.releaseContact(anon.id, A, [], "example:hh_other", release as never).some((x) => x.includes("wasn't sent by this one")),
    "release: on a request naming no household, only the household that sent it can release contact");
}
report(router.releaseContact(req.id, A, [consent(patKey, "pat-key", PAT)], HH, release as never).some((x) => x.includes(`${SAM} hasn't consented`)), "release: Pat can't release Sam's contact details");
report(router.releaseContact(req.id, A, [consent(patKey, "pat-key", PAT), consent(patKey, "pat-key", SAM)], HH, release as never).some((x) => x.includes("different person")),
  "release: a consent naming Sam but signed with Pat's key is refused");
const s0 = sent.length;
report(router.releaseContact(req.id, A, [consent(patKey, "pat-key", PAT), consent(samKey, "sam-key", SAM)], HH, release as never).length === 0, "release: with each person's own consent, both are released");
const rel = sent.slice(s0).find((s) => s.url.includes("bank.example"));
report(!!rel && JSON.parse(rel.body).data.contact.people.length === 2 && !sent.slice(s0).some((s) => s.url.includes("broker.example")), "release: only the chosen lender receives both borrowers' details");
// withdrawing a contact consent after the release tells that lender to delete the details, and the consent is spent
const s1 = sent.length;
const withdrawContact = signMandate({ id: "example:m-rev-contact", subject: HH, personId: PAT, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: false,
  type: "revocation", revokesMandateId: "example:m-pat-pat-key" } as never, patKey, "pat-key");
report(router.revokeConsent(withdrawContact, HH).length === 0 && sent.slice(s1).some((s) => s.url.includes("bank.example") && JSON.parse(s.body).type === "consent.revoked" && JSON.parse(s.body).data.kind === "contact"),
  "release: withdrawing the consent tells the lender with the contact details to delete them");
report(router.releasedContact(req.id, A) === undefined, "release: and the router deletes its own copy at once");
report(router.releaseContact(req.id, A, [consent(patKey, "pat-key", PAT), consent(samKey, "sam-key", SAM)], HH, release as never).some((x) => x.includes("withdrawn")), "release: the withdrawn consent can't release them again");

// ---- 9. a joint application: each applicant's consent and intent to apply jointly
const appRec = { ...load("application.json").valid.find((c: { name: string }) => c.name === "deniedApplication").record, id: "example:app-joint", householdRef: HH, providerId: B,
  applicants: [{ personId: PAT, role: "primary" }, { personId: SAM, role: "coborrower" }] };
report(Application.safeParse(appRec).success, "application: lists its applicants", Application.safeParse(appRec).error?.message ?? "");
report(!Application.safeParse({ ...appRec, applicants: [{ personId: PAT, role: "primary" }, { personId: SAM, role: "primary" }] }).success, "application: exactly one primary applicant");
const appConsent = (key: typeof patKey, kid: string, personId: string, over: object = {}) => signMandate({ id: `example:m-app-${personId.split(":")[1]}`, subject: HH, personId, issuedAt: clock,
  expiresAt: "2026-12-31T00:00:00Z", humanPresent: true, type: "data_sharing_consent", providerId: B, applicationId: appRec.id, fields: ["income", "assets"], ssn: true, ...over } as never, key, kid);
report(router.shareApplication(appRec, B, [appConsent(patKey, "pat-key", PAT, { jointWith: [SAM] })]).some((x) => x.includes(`${SAM} hasn't consented`)), "application: Sam's data needs Sam's consent");
report(router.shareApplication(appRec, B, [appConsent(patKey, "pat-key", PAT), appConsent(samKey, "sam-key", SAM)]).some((x) => x.includes("intent to apply jointly")),
  "application: with two applicants, each states the intent to apply jointly (Regulation B)");
report(router.shareApplication(appRec, B, [appConsent(patKey, "pat-key", PAT, { jointWith: [SAM] }), appConsent(samKey, "sam-key", SAM, { jointWith: [PAT] })]).length === 0
  && router.getApplication(B, appRec.id)?.id === appRec.id, "application: shared once both consent and both state joint intent");
const revoke = (key: typeof patKey, kid: string, personId: string, revokes: string) => signMandate({ id: `example:m-rev-${personId.split(":")[1]}`, subject: HH, personId, issuedAt: clock,
  expiresAt: "2026-12-31T00:00:00Z", humanPresent: false, type: "revocation", revokesMandateId: revokes, applicationId: appRec.id } as never, key, kid);
report(router.revokeConsent(revoke(samKey, "sam-key", SAM, "example:m-app-pat"), HH).some((x) => x.includes("only the person")), "withdrawal: Sam can't withdraw Pat's consent");
report(router.revokeConsent(revoke(samKey, "sam-key", SAM, "example:m-app-sam"), HH).length === 0 && router.getApplication(B, appRec.id) === undefined,
  "withdrawal: when Sam withdraws Sam's own consent, the joint application can't be fetched");
// someone else reusing a consent's id can't take it over, and so can't withdraw it
const leeApp = { ...appRec, id: "example:app-lee", householdRef: "example:hh_other", applicants: undefined };
const reused = signMandate({ id: "example:m-app-pat", subject: "example:hh_other", personId: "example:lee", issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true,
  type: "data_sharing_consent", providerId: B, applicationId: leeApp.id, fields: ["income"], ssn: false } as never, lee.privateKey, "lee-key");
report(router.shareApplication(leeApp, B, [reused]).some((x) => x.includes("already in use")), "withdrawal: another household can't reuse Pat's consent id as its own");
const leeRevokes = signMandate({ id: "example:m-rev-lee", subject: "example:hh_other", personId: "example:lee", issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: false,
  type: "revocation", revokesMandateId: "example:m-app-pat" } as never, lee.privateKey, "lee-key");
report(router.revokeConsent(leeRevokes, "example:hh_other").length > 0, "withdrawal: so it can't withdraw Pat's consent either");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
