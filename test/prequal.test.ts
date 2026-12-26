/**
 * Prequalification, preapproval, and letters: Pat and Sam ask a broker to preapprove them, each sharing their data and
 * authorizing a credit pull; the broker preapproves them; they ask for a letter for one offer below their ceiling; the
 * broker signs it; anyone can check it against the broker's keys. Withdrawal, expiry, tampering, and a managed host.
 */
import { generateMlDsa } from "../src/protocol/signatures";
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceRouter } from "../src/protocol/router";
import { signMandate, MandateClaims } from "../src/protocol/mandates";
import { Prequalification, PrequalLetter, signLetter, verifyLetter } from "../src/protocol/prequal";
import { keysFromManifest, hostFromManifest, RecordKey } from "../src/protocol/registry";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
let clock = "2026-11-17T15:00:00Z";
const at = (minutes: number) => { clock = new Date(Date.parse("2026-11-17T15:00:00Z") + minutes * 60000).toISOString().replace(/\.\d{3}Z$/, "Z"); };

const L = load("licenses.json");
const B = "example:inst_chicago_broker";
const accepts = [{ requestType: "quote_request", verticals: ["mortgage"], purposes: ["purchase"], states: ["IL"], loanAmountCents: { min: 10000000, max: 200000000 }, minCreditScore: 620 }];
const profile = { institutionId: B, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts,
  delivery: { webhook: { url: "https://broker.example/hooks", signing: "standard-webhooks" }, fallback: { email: ["quotes@broker.example"] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } };
const HH = "example:hh_pat_sam", PAT = "example:pat", SAM = "example:sam";
const kp = () => generateKeyPairSync("ec", { namedCurve: "P-256" });
const patK = kp(), samK = kp(), brokerK = kp(), hostK = kp(), otherK = kp();
const jwk = (k: ReturnType<typeof kp>) => { const j = k.publicKey.export({ format: "jwk" }) as { x: string; y: string }; return { kty: "EC" as const, crv: "P-256" as const, x: j.x, y: j.y }; };
const brokerPq = generateMlDsa("ML-DSA-65"), BROKER_PQ = [{ key: brokerPq.secretKey, kid: "broker-pq-1" }];   // 0.68.0: hybrid
const brokerKeys = keysFromManifest([RecordKey.parse({ kid: "broker-1", jwk: jwk(brokerK) }), RecordKey.parse({ kid: "broker-pq-1", jwk: brokerPq.jwk })]);
const sent: { url: string; body: string }[] = [];
const notes: { to: string; body: string }[] = [];
const router = new ReferenceRouter({
  profiles: [profile] as never, institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { [B]: "secret-b-0123456789" },
  personKeys: { "pat-key": { key: patK.publicKey, personId: PAT, householdRef: HH }, "sam-key": { key: samK.publicKey, personId: SAM, householdRef: HH } },
  providerKeys: { [B]: { keys: brokerKeys } },
  now: () => clock, transport: (url, _h, body) => { sent.push({ url, body }); return 200; }, notify: (_c, to, _s, body) => notes.push({ to, body }),
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
});
let n = 0;
const m = (k: ReturnType<typeof kp>, kid: string, personId: string, claims: object) => signMandate({ id: `example:m-${++n}`, subject: HH, personId, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true, ...claims } as never, k.privateKey, kid);
const share = (k: ReturnType<typeof kp>, kid: string, personId: string, prequalificationId: string, over: object = {}) => m(k, kid, personId, { type: "data_sharing_consent", providerId: B, prequalificationId, fields: ["identity", "income", "assets"], ssn: true, ...over });
const pull = (k: ReturnType<typeof kp>, kid: string, personId: string, p: "soft" | "hard", over: object = {}) => m(k, kid, personId, { type: "credit_authorization", providerId: B, pull: p, purpose: "preapproval", ...over });

// a quote request whose channels tell Pat and Sam
const sc = { id: "example:sc-pq", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" }, amountCents: 40000000, termMonths: 360,
  creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 50000000 }] };
const qr = { id: "example:qr-pq", scenario: sc, routing: { mode: "chosen", providerIds: [B] }, createdAt: clock, respondBy: "2026-11-18T15:00:00Z" };
router.submit(qr as never);
router.setShopperNotifications({ requestId: qr.id, recipients: [{ personId: PAT, channels: [{ kind: "email", to: "pat@home.example" }] }, { personId: SAM, channels: [{ kind: "email", to: "sam@home.example" }] }] });

// ---- 1. asking for a preapproval
const PQ = "example:pq-1";
const ask = { id: PQ, providerId: B, householdRef: HH, people: [PAT, SAM], level: "preapproved" as const, requestId: qr.id };
report(router.requestPrequalification(ask, [share(patK, "pat-key", PAT, PQ), pull(patK, "pat-key", PAT, "hard")]).some((x) => x.includes(`${SAM} hasn't consented`)), "ask: each borrower shares their own data");
report(router.requestPrequalification(ask, [share(patK, "pat-key", PAT, "example:pq-other"), share(samK, "sam-key", SAM, PQ)]).some((x) => x.includes("different provider or prequalification")), "ask: consent names this prequalification");
report(router.requestPrequalification(ask, [share(patK, "pat-key", PAT, PQ), share(samK, "sam-key", SAM, PQ)]).some((x) => x.includes("authorize a credit pull")), "ask: a preapproval needs each borrower to authorize a credit pull");
report(router.requestPrequalification(ask, [share(patK, "pat-key", PAT, PQ), share(samK, "sam-key", SAM, PQ), pull(patK, "pat-key", PAT, "hard", { humanPresent: false }), pull(samK, "sam-key", SAM, "hard")]).some((x) => x.includes("hard pull needs")),
  "ask: a hard pull needs the person present");
{ // an agent acting alone can't share an SSN or raw transactions for a prequalification, though it may share income and assets
  const alone = [share(patK, "pat-key", PAT, PQ, { humanPresent: false }), share(samK, "sam-key", SAM, PQ), pull(patK, "pat-key", PAT, "soft"), pull(samK, "sam-key", SAM, "soft")];
  const tx = [share(patK, "pat-key", PAT, PQ, { humanPresent: false, ssn: false, fields: ["income", "transactions"], transactions: { months: 12 } }), share(samK, "sam-key", SAM, PQ), pull(patK, "pat-key", PAT, "soft"), pull(samK, "sam-key", SAM, "soft")];
  const ssnIssues = router.requestPrequalification(ask, alone), txIssues = router.requestPrequalification(ask, tx);
  report(ssnIssues.some((x) => x.includes("an SSN needs the person present")) && txIssues.some((x) => x.includes("raw transactions needs the person present")) && !router.prequalAsks.has(PQ),
    "ask: sharing an SSN or raw transactions needs the person present", JSON.stringify([ssnIssues, txIssues]));
  const plain = share(patK, "pat-key", PAT, PQ, { humanPresent: false, ssn: false, fields: ["income", "assets"] });
  report(MandateClaims.safeParse(JSON.parse(Buffer.from(plain.token.split(".")[1], "base64url").toString())).success, "ask: income and assets alone may be shared by the person's agent without them present (section 6)");
}
report(router.requestPrequalification(ask, [share(patK, "pat-key", PAT, PQ), share(samK, "sam-key", SAM, PQ), pull(samK, "sam-key", PAT, "hard")]).some((x) => x.includes("different person")), "ask: Sam can't authorize a pull of Pat's credit");
const s0 = sent.length;
report(router.requestPrequalification(ask, [share(patK, "pat-key", PAT, PQ), share(samK, "sam-key", SAM, PQ), pull(patK, "pat-key", PAT, "hard"), pull(samK, "sam-key", SAM, "soft")]).length === 0, "ask: Pat authorizes a hard pull and Sam a soft one");
const evAsk = sent.slice(s0).map((x) => JSON.parse(x.body)).find((e) => e.type === "prequalification.requested");
report(!!evAsk && evAsk.data.fetch.endsWith(encodeURIComponent(PQ)) && !sent.slice(s0).some((x) => x.body.includes("income")), "ask: the broker gets a link, not the borrowers' data");

// ---- 2. the broker preapproves them
const pq = { id: PQ, schemaVersion: "0.61.1", providerId: B, householdRef: HH, people: [PAT, SAM], requestId: qr.id, level: "preapproved",
  basis: { credit: "soft_pull", incomeVerified: true, assetsVerified: true, employmentVerified: true, automatedUnderwriting: { system: "desktop_underwriter", recommendation: "Approve/Eligible" } },
  maxLoanAmountCents: 48000000, maxPurchasePriceCents: 60000000, programs: ["Conventional 30-year fixed"], occupancy: "primary", assumptions: ["rate 6.25%", "taxes 2.1% of value"],
  conditions: ["satisfactory appraisal", "no material change in income"], issuedBy: { nmlsId: "0000001" }, issuedAt: clock, expiresAt: "2027-02-15T00:00:00Z" };
report(Prequalification.safeParse(pq).success, "preapproval: credit, verified income and assets, automated underwriting, a ceiling, assumptions and conditions", Prequalification.safeParse(pq).error?.message ?? "");
report(!Prequalification.safeParse({ ...pq, basis: { ...pq.basis, credit: "self_reported" } }).success, "preapproval: rests on a credit report, not self-reported credit");
report(!Prequalification.safeParse({ ...pq, basis: { ...pq.basis, incomeVerified: false } }).success, "preapproval: verifies income");
report(router.issuePrequalification({ ...pq, basis: { ...pq.basis, credit: "hard_pull" } as never } as never).some((x) => x.includes("hard pull wasn't authorized")), "preapproval: can't claim a hard pull Sam didn't authorize");
report(router.issuePrequalification({ ...pq, id: "example:pq-unasked" } as never).some((x) => x.includes("no prequalification was asked")), "preapproval: only one that was asked for");
const n0 = notes.length;
report(router.issuePrequalification(pq as never).length === 0 && notes.slice(n0).some((x) => x.to === "pat@home.example") && notes.slice(n0).some((x) => x.to === "sam@home.example"), "preapproval: issued, and both borrowers are told");
const PQ2 = "example:pq-2";
router.requestPrequalification({ ...ask, id: PQ2, level: "prequalified" }, [share(patK, "pat-key", PAT, PQ2), share(samK, "sam-key", SAM, PQ2)]);
report(router.issuePrequalification({ ...pq, id: PQ2 } as never).some((x) => x.includes("not a preapproval")), "preapproval: not issued where only a prequalification was asked for");

// ---- 3. a letter for one offer
at(60);
const L1 = "example:letter-1";
report(router.requestLetter(L1, PQ, { purchasePriceCents: 62000000, loanAmountCents: 46000000, property: "to_be_determined" }).some((x) => x.includes("price is over")), "letter: not above the approved price");
{ // 0.90.1: a loan above the price by a financed upfront fee goes through only when the prequalification says one is financed
  const q = router.prequalifications.get(PQ)! as { financedFeeCents?: number };
  const ask = (id: string) => router.requestLetter(id, PQ, { purchasePriceCents: 40000000, loanAmountCents: 40860000, property: "to_be_determined" });
  const without = ask("example:letter-va-1");
  q.financedFeeCents = 860000; const withFee = ask("example:letter-va-2"); delete q.financedFeeCents;
  report(without.some((x) => x.includes("exceed the price")) && withFee.length === 0, "letter: a VA loan $8,600 over the price is asked for when the prequalification finances that fee, not otherwise (0.90.1)", JSON.stringify([without, withFee]));
}
const s1 = sent.length;
report(router.requestLetter(L1, PQ, { purchasePriceCents: 52500000, loanAmountCents: 42000000, property: { line1: "123 Example St", city: "Chicago", state: "IL", postalCode: "60601" } }).length === 0
  && sent.slice(s1).some((x) => JSON.parse(x.body).type === "letter.requested"), "letter: Pat and Sam ask for a letter at their offer price, not their ceiling");
const letter = (over: object = {}) => ({ id: L1, schemaVersion: "0.61.1", prequalificationId: PQ, providerId: B, lender: { name: "Example Mortgage Brokers LLC", nmlsId: "0000001" },
  loanOfficer: { name: "Example Officer", nmlsId: "0000101" }, level: "preapproved", borrowers: [{ given: "Pat", family: "Shopper" }, { given: "Sam", family: "Shopper" }],
  property: { line1: "123 Example St", city: "Chicago", state: "IL", postalCode: "60601" }, purchasePriceCents: 52500000, loanAmountCents: 42000000, program: "Conventional 30-year fixed",
  occupancy: "primary", conditions: ["satisfactory appraisal"], issuedAt: clock, expiresAt: "2026-12-17T00:00:00Z", ...over });
report(!PrequalLetter.safeParse({ ...letter(), loanAmountCents: 60000000, signature: { format: "jws", token: "x.y.z" } }).success, "letter: the loan can't exceed the price");
{ // 0.90.0: a 100% VA purchase with its funding fee financed, or USDA with its guarantee fee: the loan exceeds the price by the fee
  const sig = { format: "jws" as const, token: "x.y.z" };
  const va = (over: object) => PrequalLetter.safeParse({ ...letter(), purchasePriceCents: 40000000, loanAmountCents: 40860000, program: "VA 30-year fixed", ...over, signature: sig });
  report(va({ financedFeeCents: 860000 }).success, "letter: a VA loan at 100% with a 2.15% funding fee financed ($408,600 on a $400,000 price) is valid (0.90.0)");
  report(!va({}).success, "letter: without the financed fee named, the loan still can't exceed the price (0.90.0)");
  report(!va({ loanAmountCents: 50000000, financedFeeCents: 10000000 }).success, "letter: a 'fee' of a quarter of the loan isn't an upfront fee (0.90.0)");
}
report(router.issueLetter(signLetter(letter() as never, otherK.privateKey, "broker-1")).some((x) => x.includes("doesn't verify")), "letter: refused when not signed with the broker's key");
report(router.issueLetter(signLetter(letter({ purchasePriceCents: 55000000 }) as never, brokerK.privateKey, "broker-1", BROKER_PQ)).some((x) => x.includes("amounts aren't the ones asked")), "letter: must say the price that was asked for");
report(router.issueLetter(signLetter(letter({ occupancy: "investment" }) as never, brokerK.privateKey, "broker-1", BROKER_PQ)).some((x) => x.includes("occupancy")), "letter: must fit the preapproval");
const signed = signLetter(letter() as never, brokerK.privateKey, "broker-1", BROKER_PQ);
report(router.issueLetter({ ...signed, guaranteed: true } as never).some((x) => x.includes("guaranteed")), "letter: a field added after signing is refused by the router");
const n1 = notes.length;
report(router.issueLetter(signed).length === 0 && notes.slice(n1).some((x) => x.body.includes("letter for an offer")), "letter: issued, signed by the broker, and the borrowers are told");

// a letter id is one letter: once issued it can't be asked again, nor asked under another prequalification or household
report(router.requestLetter(signed.id, PQ, { purchasePriceCents: 52500000, loanAmountCents: 42000000, property: "to_be_determined" }).some((x) => x.includes("already been issued")),
  "letter: an issued letter's id can't be asked for again (which would let it be overwritten)");
report(router.requestLetter("example:letter-new", PQ, { purchasePriceCents: 52500000, loanAmountCents: 42000000, property: "to_be_determined" }, "example:hh_other").some((x) => x.includes("another household's")),
  "letter: another household can't ask for a letter on this prequalification");

// ---- 4. anyone can check it
report(verifyLetter(signed, brokerKeys, undefined, clock).length === 0, "verify: a listing agent checks the letter against the broker's keys");
report(verifyLetter({ ...signed, purchasePriceCents: 60000000 }, brokerKeys, undefined, clock).some((x) => x.includes("changed after")), "verify: an edited price is caught");
report(verifyLetter({ ...signed, contingencyWaived: true }, brokerKeys, undefined, clock).some((x) => x.includes("no signature covers") && x.includes("contingencyWaived")), "verify: a field added after signing, which no signature covers, is refused");
report(verifyLetter(signed, brokerKeys, undefined, "2026-12-18T00:00:00Z").some((x) => x.includes("expired")), "verify: an expired letter fails");
report(verifyLetter(signed, brokerKeys, undefined, "2026-11-01T00:00:00Z").some((x) => x.includes("in the future")), "verify: checked before the date it states, a letter is dated in the future and fails");
const host = { name: "Example Host", domain: "host.example", keys: [RecordKey.parse({ kid: "host-1", jwk: jwk(hostK) })], kinds: ["provider-profile" as const], letters: false, quotes: false };
const hostSigned = signLetter({ ...letter(), host: "host.example" } as never, hostK.privateKey, "host-1");
report(verifyLetter(hostSigned, brokerKeys, hostFromManifest(host), clock).some((x) => x.includes("can't sign letters")), "verify: a managed host signs letters only if the lender lets it");
report(verifyLetter(hostSigned, brokerKeys, hostFromManifest({ ...host, letters: true }), clock).length === 0, "verify: and then its letters verify");

// ---- 5. withdrawn
router.withdrawPrequalification(PQ, B);
report(router.requestLetter("example:letter-2", PQ, { purchasePriceCents: 50000000, loanAmountCents: 40000000, property: "to_be_determined" }).some((x) => x.includes("withdrawn")), "withdrawn: no more letters from a withdrawn preapproval");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
