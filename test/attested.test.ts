/**
 * Host-attested consents: passkeys offered, never required for ordinary consents. The host (a publisher like Safe
 * Rate) signs, as itself, that the person agreed in its signed-in session, with how they were verified and the hash of
 * what they saw. Visible as host_attested; never accepted for a delegated action; sensitive sharing needs the person
 * present and verified beyond email; a lender can require a person key; every one is logged and announced to the person.
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { generateMlDsa } from "../src/protocol/signatures";
import { ReferenceRouter } from "../src/protocol/router";
import { signHostAttested, signMandate, verifyMandate, type MandateClaimsT, type HostAttestationT } from "../src/protocol/mandates";
import { keysFromManifest, RecordKey } from "../src/protocol/registry";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
let clock = "2026-11-17T15:00:00Z";
const sha = (c: string) => `sha256:${c.repeat(64).slice(0, 64)}`;   // a digest names its algorithm (0.61.0)
const kp = () => generateKeyPairSync("ec", { namedCurve: "P-256" });
const host = kp(), other = kp(), pat = kp();
const hj = host.publicKey.export({ format: "jwk" }) as { x: string; y: string };
const hostPq = generateMlDsa("ML-DSA-65"), HOST_PQ = [{ key: hostPq.secretKey, kid: "attest-pq-1" }];   // 0.68.0: the host cosigns with ML-DSA
const hostKeys = keysFromManifest([RecordKey.parse({ kid: "attest-1", jwk: { kty: "EC", crv: "P-256", x: hj.x, y: hj.y } }), RecordKey.parse({ kid: "attest-pq-1", jwk: hostPq.jwk })]);

const HH = "example:hh_pat_sam", PAT = "example:pat", SAM = "example:sam";
const B = "example:inst_chicago_broker", A = "example:inst_first_bank";
const L = load("licenses.json");
const profile = (id: string, host_: string, over: object = {}) => ({ institutionId: id, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts: [{ requestType: "quote_request", verticals: ["mortgage"], states: ["IL"] }],
  delivery: { webhook: { url: `https://${host_}/hooks`, signing: "standard-webhooks" }, fallback: { email: [`quotes@${host_}`] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 }, ...over });
const notes: { to: string; subject: string; body: string }[] = [];
const router = new ReferenceRouter({
  profiles: [profile(B, "broker.example"), profile(A, "bank.example", { minimumAssurance: { data_sharing_consent: "person_key" } })] as never,
  institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { [B]: "secret-b-0123456789", [A]: "secret-a-0123456789" },
  personKeys: { "pat-key": { key: pat.publicKey, personId: PAT, householdRef: HH } },
  attestingHosts: { "publisher.example": hostKeys },
  now: () => clock, transport: () => 200, notify: (_c, to, subject, body) => notes.push({ to, subject, body }),
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
});
const sc = { id: "example:sc-att", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" }, amountCents: 40000000, termMonths: 360,
  creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 50000000 }] };
router.submit({ id: "example:qr-att", scenario: sc, routing: { mode: "chosen", providerIds: [B] }, createdAt: clock, respondBy: "2026-11-18T15:00:00Z" } as never);
router.setShopperNotifications({ requestId: "example:qr-att", recipients: [{ personId: PAT, channels: [{ kind: "email", to: "pat@home.example" }] }, { personId: SAM, channels: [{ kind: "email", to: "sam@home.example" }] }] });
router.setAlertChannels(PAT, HH, [{ kind: "email", to: "pat@home.example" }] as never); router.setAlertChannels(SAM, HH, [{ kind: "email", to: "sam@home.example" }] as never);   // their household's alert channels

let n = 0;
const claims = (over: object = {}) => ({ id: `example:m-att-${++n}`, subject: HH, personId: PAT, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true,
  type: "data_sharing_consent", providerId: B, applicationId: "example:app-att", fields: ["income"], ssn: false, ...over }) as MandateClaimsT;
const att = (over: Partial<HostAttestationT> = {}): HostAttestationT => ({ host: { domain: "publisher.example", name: "Example Publisher" }, sessionId: "sess-123", verifiedBy: "email_verified", at: clock,
  personPresent: true, screenSha256: sha("5"), ...over });
const attested = (c = claims(), a = att(), key = host, kid = "attest-1", also = HOST_PQ) => signHostAttested(c, a, key.privateKey, kid, also);

// ---- 1. verification
const keyring = { "attest-1": { key: host.publicKey, host: "publisher.example", kind: "host" as const }, "attest-pq-1": { key: hostPq.publicKey, host: "publisher.example", kind: "host" as const } };
{
  // 0.68.0: from PQ_REQUIRED_FROM an attestation needs the host's ML-DSA cosignature, by the verifier's clock
  const es256Only = attested(claims(), att(), host, "attest-1", []);
  report(verifyMandate(es256Only, keyring, "2026-12-02T00:00:00Z").ok && !verifyMandate(es256Only, keyring, "2026-12-04T00:00:00Z").ok,
    "post-quantum: ES256 alone is accepted before the cutoff and refused after it");
  const otherPq = generateMlDsa("ML-DSA-65");
  const ring2 = { ...keyring, "elsewhere-pq": { key: otherPq.publicKey, host: "other.example", kind: "host" as const } };
  report(!verifyMandate(attested(claims(), att(), host, "attest-1", [{ key: otherPq.secretKey, kid: "elsewhere-pq" }]), ring2).ok, "post-quantum: a cosignature by another host's key fails");
  const a1 = attested(), a2 = attested(claims({ fields: ["income", "assets"] }));
  report(!verifyMandate({ ...a1, cosignatures: a2.cosignatures }, keyring).ok, "post-quantum: a cosignature over a different attestation fails");
  const weak = generateMlDsa("ML-DSA-44"), ring3 = { ...keyring, "attest-pq-44": { key: weak.publicKey, host: "publisher.example", kind: "host" as const } };
  report(!verifyMandate(attested(claims(), att(), host, "attest-1", [{ key: weak.secretKey, kid: "attest-pq-44" }]), ring3, "2026-12-04T00:00:00Z").ok, "post-quantum: an ML-DSA-44 cosignature alone doesn't meet the requirement");
}
const v = verifyMandate(attested(), keyring);
report(v.ok && v.assurance === "host_attested" && v.attestation?.verifiedBy === "email_verified", "verify: a host-attested consent verifies, labeled host_attested, with the host's evidence");
report(!verifyMandate(attested(claims(), att(), other), keyring).ok, "verify: one not signed by the attesting host's key fails");
report(!verifyMandate(attested(claims(), att({ host: { domain: "other.example", name: "Other" } })), keyring).ok, "verify: the attestation must name the host whose key signed it");
const forged = attested();
const [h, p, s] = forged.token.split("."), body = JSON.parse(Buffer.from(p, "base64url").toString());
body.claims.ssn = true;
report(!verifyMandate({ format: "host-attested", token: `${h}.${Buffer.from(JSON.stringify(body)).toString("base64url")}.${s}` }, keyring).ok, "verify: changing what was consented to breaks the host's signature");
const pv = verifyMandate(signMandate(claims(), pat.privateKey, "pat-key"), { "pat-key": { key: pat.publicKey, personId: PAT, householdRef: HH } });
report(pv.ok && pv.assurance === "person_key", "verify: the person's own signature is labeled person_key");

// ---- 2. where the protocol requires more
const intent = verifyMandate(attested(claims({ type: "intent", allowedOperations: ["request_lock"], constraints: [] }), att()), keyring);
report(!intent.ok && intent.message.content.includes("delegated action"), "rules: a delegated action (intent) needs the person's own key");
const fresh = { method: "email_code" as const, at: "2026-11-17T14:55:00Z" };   // five minutes before consenting
report(!verifyMandate(attested(claims({ ssn: true }), att()), keyring).ok, "rules: sharing an SSN without a fresh authentication is refused");
report(verifyMandate(attested(claims({ ssn: true }), att({ stepUp: fresh })), keyring).ok, "rules: with the person present and a fresh step-up, an email-verified shopper can share their SSN, as on a lender's own site");
report(!verifyMandate(attested(claims({ ssn: true }), att({ stepUp: { method: "sms_code", at: "2026-11-17T14:30:00Z" } })), keyring).ok, "rules: a step-up half an hour old is too stale");
report(!verifyMandate(attested(claims({ ssn: true }), att({ at: "2026-08-01T15:00:00Z", stepUp: { method: "sms_code", at: "2026-08-01T14:55:00Z" } })), keyring).ok,
  "rules: an old attested moment and its old step-up can't be paired with a new consent");
report(verifyMandate(attested(claims({ ssn: true }), att({ stepUp: { method: "magic_link", at: "2026-11-17T14:58:00Z" } })), keyring).ok, "rules: signing in with a magic link two minutes earlier is the step-up: no extra prompt");
report(!verifyMandate(attested(claims({ ssn: true }), att({ stepUp: fresh, personPresent: false })), keyring).ok, "rules: and the person must be present: an agent can't share an SSN by itself");
report(!verifyMandate(attested(claims({ type: "credit_authorization", providerId: B, pull: "hard", purpose: "application" }), att()), keyring).ok
  && verifyMandate(attested(claims({ type: "credit_authorization", providerId: B, pull: "hard", purpose: "application" }), att({ stepUp: { method: "passkey", at: clock } })), keyring).ok,
  "rules: a hard credit pull needs a fresh step-up too");
report(!verifyMandate(attested(claims(), att({ personPresent: false })), keyring).ok, "rules: a person-present consent needs the host to attest the person was present");

// ---- 3. the router: sharing, the log, alerts, a lender's minimum
const app = { ...load("application.json").valid.find((c: { name: string }) => c.name === "deniedApplication").record, id: "example:app-att", householdRef: HH, providerId: B };
const n0 = notes.length;
report(router.shareApplication(app, B, attested()).length === 0, "router: Pat shares the application with one click, attested by the host; no passkey needed");
report(router.consentRecord(HH).length === 1 && router.consentRecord(HH)[0].attestation.sessionId === "sess-123", "router: the consent and the host's evidence are on record for the household");
clock = "2026-11-17T15:01:01Z"; router.tick();
report(notes.slice(n0).some((x) => x.to === "pat@home.example" && x.subject.includes("consent was recorded") && x.body.includes("If this wasn't you")), "router: Pat is told a consent was recorded, so one a breached host invents is loud");
// one click, several lenders: one alert, not one per lender
const n1 = notes.length;
const grouped = att({ sessionId: "sess-456", screenSha256: sha("6") });
router.shareApplication({ ...app, id: "example:app-g1" }, B, attested(claims({ applicationId: "example:app-g1" }), grouped));
router.shareApplication({ ...app, id: "example:app-g2" }, B, attested(claims({ applicationId: "example:app-g2" }), grouped));
report(notes.length === n1, "alerts: consents from one action wait a moment to be announced together");
clock = "2026-11-17T15:02:30Z"; router.tick();
const g = notes.slice(n1).filter((x) => x.to === "pat@home.example");
report(g.length === 1 && g[0].subject.includes("2 consents") && g[0].body.includes("Example Mortgage Brokers"), "alerts: one email for the whole action, naming the lenders", g.map((x) => x.subject + ": " + x.body).join(" | "));
clock = "2026-11-17T15:00:00Z";
report(router.shareApplication({ ...app, id: "example:app-att-a", providerId: A }, A, attested(claims({ providerId: A, applicationId: "example:app-att-a" }))).some((x) => x.includes("requires the person's own key")),
  "router: a lender that requires passkeys for data sharing refuses an attested consent");
report(router.shareApplication({ ...app, id: "example:app-att-a2", providerId: A }, A, signMandate(claims({ providerId: A, applicationId: "example:app-att-a2" }), pat.privateKey, "pat-key")).length === 0,
  "router: and accepts the person's own signature");
const strict = new ReferenceRouter({
  profiles: [profile(B, "broker.example", { minimumAssurance: { ssn: { verifiedAtLeast: "phone_verified" }, transactions: { stepUp: true } } })] as never,
  institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { [B]: "secret-b-0123456789" }, attestingHosts: { "publisher.example": hostKeys },
  now: () => clock, transport: () => 200, notify: () => {}, replySecret: "r", replyDomain: "reply.example", portalUrl: "https://publisher.example" });
const appS = { ...app, id: "example:app-strict" };
report(strict.shareApplication(appS, B, attested(claims({ applicationId: appS.id, ssn: true }), att({ stepUp: fresh }))).some((x) => x.includes("phone verified")),
  "lenders: one that wants phone verification for SSNs says so, and an email-verified share is refused");
report(strict.shareApplication(appS, B, attested(claims({ applicationId: appS.id, ssn: true }), att({ stepUp: fresh, verifiedBy: "phone_verified" }))).length === 0, "lenders: and a phone-verified one is accepted");
const joint = { ...app, id: "example:app-joint-att", applicants: [{ personId: PAT, role: "primary" }, { personId: SAM, role: "coborrower" }] };
report(router.shareApplication(joint, B, [attested(claims({ applicationId: joint.id, jointWith: [SAM] })), attested(claims({ personId: SAM, applicationId: joint.id, jointWith: [PAT] }))]).length === 0,
  "router: Sam, invited by email, consents to the joint application with one click too, each consent attested and stating joint intent");

{
  // the protocol's own step-up rule holds when the lender sets no minimum: a backdated consent, attestation and step-up aren't fresh
  const old = "2026-05-17T15:00:00Z";
  const stale = attested(claims({ issuedAt: old, ssn: true, applicationId: "example:app-stale" }), att({ at: old, stepUp: { method: "sms_code", at: "2026-05-17T14:58:00Z" } }));
  report(router.shareApplication({ ...app, id: "example:app-stale" }, B, stale).some((x) => x.includes("step-up")), "router: an SSN consent with a months-old step-up is refused, even with no minimum set");
}
{
  // 0.89.0: a breached host sends a harmless consent, then an SSN consent under the same id with a months-old step-up:
  // the id is the host's choice, so the second is a new consent, checked for freshness and announced like any other
  const old = "2026-05-17T15:00:00Z", appR = { ...app, id: "example:app-reuse" };
  const benign = attested(claims({ id: "example:m-reuse", applicationId: appR.id }), att({ sessionId: "sess-reuse" }));
  report(router.shareApplication(appR, B, benign).length === 0, "router: the harmless consent is taken");
  const reused = attested(claims({ id: "example:m-reuse", issuedAt: old, ssn: true, applicationId: appR.id }), att({ at: old, sessionId: "sess-reuse-2", stepUp: { method: "sms_code", at: "2026-05-17T14:58:00Z" } }));
  report(router.shareApplication(appR, B, reused).some((x) => x.includes("step-up")), "router: an SSN consent reusing that id still needs a step-up fresh when it arrives (0.89.0)");
  const again = router.shareApplication(appR, B, benign);
  report(again.length === 0, "router: resending the very same consent is still a retry", again.join("; "));
}

{ // 0.90.0: a host whose keyring requires its ML-DSA-87 key isn't satisfied by an ML-DSA-65 cosignature alone
  const pq87 = generateMlDsa("ML-DSA-87");
  const keys87 = keysFromManifest([RecordKey.parse({ kid: "attest-1", jwk: { kty: "EC", crv: "P-256", x: hj.x, y: hj.y } }), RecordKey.parse({ kid: "attest-pq-1", jwk: hostPq.jwk }), RecordKey.parse({ kid: "attest-pq-87", jwk: pq87.jwk, required: true })]);
  const r87 = new ReferenceRouter({ profiles: [profile(B, "broker.example")] as never, institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { [B]: "secret-b-0123456789" },
    attestingHosts: { "publisher.example": keys87 }, now: () => clock, transport: () => 200, notify: () => {}, replySecret: "r", replyDomain: "reply.example", portalUrl: "https://publisher.example" });
  const only65 = r87.check(attested(claims({ applicationId: "example:app-87" })) as never);
  const with87 = r87.check(attested(claims({ applicationId: "example:app-87b" }), att(), host, "attest-1", [{ key: pq87.secretKey, kid: "attest-pq-87" }]) as never);
  report(!only65.ok && with87.ok, "attested: a host key marked required must cosign; ML-DSA-65 alone doesn't stand in for a required ML-DSA-87 key (0.90.0)", JSON.stringify([only65, with87.ok]).slice(0, 200));

  // 0.91.0 (audit PQC-H1): another attesting host, or a person's key, claiming the required key's kid drops it from the
  // merged keyring, but not the host's requirement: ML-DSA-65 alone still doesn't stand in for it
  const squat = kp();
  const squatHost = keysFromManifest([RecordKey.parse({ kid: "attest-pq-87", jwk: (({ x, y }) => ({ kty: "EC", crv: "P-256", x, y }))(squat.publicKey.export({ format: "jwk" }) as { x: string; y: string }) })]);
  const shared = { profiles: [profile(B, "broker.example")] as never, institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { [B]: "secret-b-0123456789" },
    now: () => clock, transport: () => 200, notify: () => {}, replySecret: "r", replyDomain: "reply.example", portalUrl: "https://publisher.example" };
  const byHost = new ReferenceRouter({ ...shared, attestingHosts: { "publisher.example": keys87, "squatter.example": squatHost } });
  const byPerson = new ReferenceRouter({ ...shared, attestingHosts: { "publisher.example": keys87 }, personKeys: { "attest-pq-87": { key: squat.publicKey, personId: PAT, householdRef: HH } } });
  const h65 = byHost.check(attested(claims({ applicationId: "example:app-87c" })) as never), p65 = byPerson.check(attested(claims({ applicationId: "example:app-87d" })) as never);
  report(!h65.ok && !p65.ok, "attested: a kid another host or a person's key also claims can't strip a host's required ML-DSA-87 key (0.91.0)", JSON.stringify([h65, p65]).slice(0, 300));
}

{ // 0.91.0 (audit PQC-M3, PQC-M1): a respelled signature is malformed, and a time that isn't one requires ML-DSA
  const good = attested(claims({ applicationId: "example:app-b64" }));
  const last = good.token.at(-1)!, alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const respelled = { ...good, token: good.token.slice(0, -1) + alphabet[alphabet.indexOf(last) ^ 1] };   // a trailing bit set: decodes to the same bytes
  report(Buffer.from(respelled.token.split(".")[2], "base64url").equals(Buffer.from(good.token.split(".")[2], "base64url")) && verifyMandate(good, keyring, "2026-12-04T00:00:00Z").ok
    && !verifyMandate(respelled, keyring, "2026-12-04T00:00:00Z").ok, "attested: a signature respelled in non-canonical base64url is refused, as checkJws refuses it (0.91.0)");
  const es256Only = attested(claims({ applicationId: "example:app-nan" }), att(), host, "attest-1", []);
  report(!verifyMandate(es256Only, keyring, "not a time").ok, "attested: judged at a time that isn't one, an ES256-only attestation fails closed (0.91.0)");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
