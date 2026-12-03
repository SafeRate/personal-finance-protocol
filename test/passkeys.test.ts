/**
 * Passkeys and person-key bindings, the MCP binding, and minimal manifests.
 *  - Pat signs mandates with a passkey (Face ID): the challenge is the mandate's hash, only the enroller's domain can
 *    collect signatures, and user verification proves Pat was present.
 *  - The enroller vouches for Pat's key with a signed binding; a key bound by anyone else, or tampered, is refused;
 *    adding or removing a key tells Pat on every channel.
 *  - Over MCP, the OAuth bearer stands in for request signing; idempotency keys stay required.
 *  - A publisher listing only products and estimates needs no auth, mandates, or request signing.
 */
import { generateMlDsa } from "../src/protocol/signatures";
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceRouter } from "../src/protocol/router";
import { verifyMandate, signMandate, mandateChallenge, mandateBasics, type MandateClaimsT } from "../src/protocol/mandates";
import { signEs256 } from "../src/protocol/es256";
import { signVouch, verifyVouch } from "../src/protocol/vouch";
import { signKeyBinding, verifyKeyBinding, signMandateWithPasskey, PersonKeyBinding, personKeyFromBinding } from "../src/protocol/keyBindings";
import { keysFromManifest, RecordKey } from "../src/protocol/registry";
import { Manifest, mcpTools } from "../src/protocol/protocol";
import { callIssues } from "../src/protocol/security";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
let clock = "2026-11-17T15:00:00Z";
const kp = () => generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = (k: ReturnType<typeof kp>) => { const j = k.publicKey.export({ format: "jwk" }) as { x: string; y: string }; return { kty: "EC" as const, crv: "P-256" as const, x: j.x, y: j.y }; };

const HH = "example:hh_pat_sam", PAT = "example:pat", SAM = "example:sam";
const passkey = kp(), enroller = kp(), rogue = kp(), samPasskey = kp();
const enrollerPq = generateMlDsa("ML-DSA-65"), ENROLLER_PQ = [{ key: enrollerPq.secretKey, kid: "enroll-pq-1" }];   // 0.68.0: hybrid
const enrollerKeys = keysFromManifest([RecordKey.parse({ kid: "enroll-1", jwk: jwk(enroller) }), RecordKey.parse({ kid: "enroll-pq-1", jwk: enrollerPq.jwk })]);
const RP = "publisher.example", ORIGIN = "https://publisher.example";

// ---- 1. the binding
const binding = (over: object = {}, key = passkey, kid = "cred-pat-1") => signKeyBinding({ id: `example:bind-${kid}`, schemaVersion: "0.61.1", enroller: { domain: "publisher.example", name: "Example Publisher" },
  personId: PAT, householdRef: HH, key: { format: "webauthn", kid, jwk: jwk(key), rpId: RP }, identityCheck: { level: "document_and_selfie", at: clock }, issuedAt: clock, ...over } as never, enroller.privateKey, "enroll-1", ENROLLER_PQ);
const b1 = binding();
report(PersonKeyBinding.safeParse(b1).success && verifyKeyBinding(b1, enrollerKeys, clock).length === 0, "binding: the enroller vouches, with its signature, that this passkey is Pat's, and on what identity check");
report(verifyKeyBinding({ ...b1, personId: SAM }, enrollerKeys).some((x) => x.includes("changed after")), "binding: rebinding the key to Sam after signing is caught");
// a key the enroller (or a vouching host) has retired, or reported compromised, signs nothing from then on
const retiredRing = { "enroll-1": { key: enroller.publicKey, validUntil: "2026-11-01T00:00:00Z" }, "enroll-pq-1": { key: enrollerPq.publicKey } };
report(verifyKeyBinding(b1, retiredRing, undefined, clock).some((x) => x.includes("stopped being valid")), "binding: one signed with an enroller key retired before now is refused");
const vouch = signVouch({ publisherId: "example:lo_pat", hostPublisherId: "example:inst_host", method: "nmls_verified", nmlsId: "1000001", checkedAt: clock, acceptLicense: "CC-BY-4.0" } as never, enroller.privateKey, "enroll-1", ENROLLER_PQ);
report(verifyVouch(vouch, { "enroll-1": enroller.publicKey, "enroll-pq-1": { key: enrollerPq.publicKey } }, clock).length === 0 && verifyVouch(vouch, retiredRing, clock).some((x) => x.includes("stopped being valid")),
  "vouch: verifies with the host's key, and not once that key is retired");
report(verifyKeyBinding(signKeyBinding({ ...b1, signature: undefined } as never, rogue.privateKey, "enroll-1"), enrollerKeys).some((x) => x.includes("doesn't verify")), "binding: one not signed by the enroller's key is refused");
report(!PersonKeyBinding.safeParse({ ...b1, key: { ...b1.key, rpId: undefined } }).success, "binding: a passkey names its relying party");
const offCurve = { kty: "EC" as const, crv: "P-256" as const, x: "AAAA", y: "AAAA" };
report(!PersonKeyBinding.safeParse({ ...b1, key: { ...b1.key, jwk: offCurve } }).success && !RecordKey.safeParse({ kid: "k", jwk: offCurve }).success,
  "keys: a JWK that isn't a point on P-256 is refused when parsed, so it can't stop later checks by throwing on load");
report(!RecordKey.safeParse({ kid: "k", jwk: { ...b1.key.jwk, y: b1.key.jwk.x } }).success, "keys: a full-length x and y that aren't on the curve are refused too");

// ---- 2. passkey mandates
const [kid, personKey] = personKeyFromBinding(b1);
const keys = { [kid]: personKey };
const claims = (over: object = {}) => ({ id: "example:m-pk-1", type: "data_sharing_consent", subject: HH, personId: PAT, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true,
  providerId: "example:inst_chicago_broker", applicationId: "example:app-1", fields: ["income"], ssn: false, ...over }) as MandateClaimsT;
const signed = signMandateWithPasskey(claims(), passkey.privateKey, { credentialId: kid, rpId: RP, origin: ORIGIN });

// JWS mandates: the wire format's typ, exactly three segments, and an issue/expiry window that makes sense
const jwsKey = generateKeyPairSync("ec", { namedCurve: "P-256" }), jwsRing = { "jws-1": jwsKey.publicKey };
const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const withHeader = (header: object) => { const h = enc(header), p = enc(claims()); return { format: "jws" as const, token: `${h}.${p}.${Buffer.from(signEs256(`${h}.${p}`, jwsKey.privateKey)).toString("base64url")}` }; };
const good = signMandate(claims(), jwsKey.privateKey, "jws-1");
report(verifyMandate(good, jwsRing).ok, "jws: a mandate signed as pf-mandate+jwt verifies");
report(!verifyMandate(withHeader({ alg: "ES256", typ: "pf-attested+jwt", kid: "jws-1" }), jwsRing).ok && !verifyMandate(withHeader({ alg: "ES256", kid: "jws-1" }), jwsRing).ok,
  "jws: a token signed by the right key but with another typ, or none, isn't taken as a mandate");
report(!verifyMandate({ ...good, token: `${good.token}.extra` }, jwsRing).ok, "jws: a token with a trailing fourth segment is refused");
report(!verifyMandate(withHeader({ alg: "ES256", typ: "pf-mandate+jwt", kid: "constructor" }), jwsRing).ok, "jws: a kid naming an inherited property finds no key");
report(mandateBasics(claims({ issuedAt: "2031-01-01T00:00:00Z", expiresAt: "2030-01-01T00:00:00Z" }), ["data_sharing_consent"], HH, clock).some((m) => m.code === "mandate.expired"),
  "basics: a mandate that expires before it was issued is refused");
report(mandateBasics(claims({ issuedAt: "2026-11-20T00:00:00Z" }), ["data_sharing_consent"], HH, clock).some((m) => m.content?.includes("in the future")),
  "basics: a mandate dated after now is refused");
report(mandateBasics(claims(), ["data_sharing_consent"], HH, clock).length === 0, "basics: a mandate in force now passes");
const noDefault = claims({ documents: { kinds: ["paystub"] } });   // "updates" left out: the schema fills in "none"
report(verifyMandate(signMandateWithPasskey(noDefault, passkey.privateKey, { credentialId: kid, rpId: RP, origin: ORIGIN }), keys).ok,
  "passkey: the challenge is checked over the claims as signed, so leaving out a field with a default still verifies");
const v = verifyMandate(signed, keys);
report(v.ok && v.claims.personId === PAT, "passkey: Pat's consent, signed with Face ID, verifies", v.ok ? "" : v.message.content);
report(JSON.parse(Buffer.from(signed.clientDataJSON, "base64url").toString()).challenge === mandateChallenge(claims()), "passkey: the WebAuthn challenge is the mandate's hash");
const forged = { ...signed, claims: Buffer.from(JSON.stringify(claims({ ssn: true }))).toString("base64url") };
const fv = verifyMandate(forged, keys);
report(!fv.ok && fv.message.content.includes("different mandate"), "passkey: swapping in different claims is caught");
const elsewhere = signMandateWithPasskey(claims(), passkey.privateKey, { credentialId: kid, rpId: RP, origin: "https://other-agent.example" });
const ev = verifyMandate(elsewhere, keys);
report(!ev.ok && ev.message.content.includes("collected only at https://publisher.example"), "passkey: only the enroller's domain collects its signatures; other agents hand the person off");
const wrongRp = signMandateWithPasskey(claims(), passkey.privateKey, { credentialId: kid, rpId: "evil.example", origin: ORIGIN });
report(!verifyMandate(wrongRp, keys).ok, "passkey: a passkey of another site doesn't count");
const unverified = signMandateWithPasskey(claims(), passkey.privateKey, { credentialId: kid, rpId: RP, origin: ORIGIN, userVerified: false });
const uv = verifyMandate(unverified, keys);
report(!uv.ok && uv.message.content.includes("wasn't verified"), "passkey: without Face ID, a fingerprint or a PIN, a person-present mandate fails");
const related = { [kid]: { ...personKey, origins: [ORIGIN, "https://partner.example"] } };
report(verifyMandate(signMandateWithPasskey(claims(), passkey.privateKey, { credentialId: kid, rpId: RP, origin: "https://partner.example" }), related).ok, "passkey: origins the enroller lists (WebAuthn related origins) can collect too");
const asSam = signMandateWithPasskey(claims({ personId: SAM }), passkey.privateKey, { credentialId: kid, rpId: RP, origin: ORIGIN });
report(!verifyMandate(asSam, keys).ok, "passkey: Pat's passkey can't consent for Sam");
report(!verifyMandate(signMandate(claims(), passkey.privateKey, kid), keys).ok, "passkey: a passkey binding takes WebAuthn mandates, not a JWS");

// ---- 3. the router: bindings registered, alerts, revocation
const notes: { channel: string; to: string; subject: string; body: string }[] = [];
const L = load("licenses.json");
const router = new ReferenceRouter({
  profiles: [{ institutionId: "example:inst_chicago_broker", version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts: [{ requestType: "quote_request", verticals: ["mortgage"], states: ["IL"] }],
    delivery: { webhook: { url: "https://broker.example/hooks", signing: "standard-webhooks" }, fallback: { email: ["quotes@broker.example"] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } }] as never,
  institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { "example:inst_chicago_broker": "secret-b-0123456789" },
  enrollerKeys: { "publisher.example": enrollerKeys },
  now: () => clock, transport: () => 200, notify: (channel, to, subject, body) => notes.push({ channel, to, subject, body }),
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
});
const sc = { id: "example:sc-pk", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" }, amountCents: 40000000, termMonths: 360,
  creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 50000000 }] };
router.submit({ id: "example:qr-pk", scenario: sc, routing: { mode: "chosen", providerIds: ["example:inst_chicago_broker"] }, createdAt: clock, respondBy: "2026-11-18T15:00:00Z" } as never);
router.setShopperNotifications({ requestId: "example:qr-pk", recipients: [{ personId: PAT, channels: [{ kind: "email", to: "pat@home.example" }, { kind: "sms", to: "+13125550111", textConsentAt: clock }] }] });
// the enroller registers where Pat's security alerts go when Pat signs in
router.setAlertChannels(PAT, HH, [{ kind: "email", to: "pat@home.example" }, { kind: "sms", to: "+13125550111", textConsentAt: clock }] as never);
// someone else's request names Pat's person id with their own address: that isn't one of Pat's alert channels
router.submit({ id: "example:qr-stranger", scenario: { id: "example:sc-stranger", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" }, amountCents: 30000000, householdRef: "example:hh_stranger" },
  routing: { mode: "chosen", providerIds: ["example:inst_chicago_broker"] }, createdAt: clock, respondBy: "2026-11-18T15:00:00Z" } as never);
router.setShopperNotifications({ requestId: "example:qr-stranger", recipients: [{ personId: PAT, channels: [{ kind: "email", to: "watcher@elsewhere.example" }] }] });
report(router.registerKeyBinding(signKeyBinding({ ...b1, signature: undefined } as never, rogue.privateKey, "enroll-1")).some((x) => x.includes("doesn't verify")), "router: a binding not signed by a known enroller is refused");
const n0 = notes.length;
report(router.registerKeyBinding(b1).length === 0, "router: the enroller registers Pat's passkey");
const alerts = notes.slice(n0);
report(alerts.some((x) => x.to === "pat@home.example" && x.body.includes("If this wasn't you")) && alerts.some((x) => x.to === "+13125550111"), "router: Pat is told at once, by email and text, that a new key can sign for them");
report(!alerts.some((x) => x.to === "watcher@elsewhere.example"), "router: another household's request that lists Pat's person id doesn't get Pat's security alerts");
report(router.registerKeyBinding(binding({ id: "example:bind-steal", personId: SAM }, passkey, kid)).some((x) => x.includes("already bound to someone else")), "router: Pat's key can't also be bound to Sam");
const app = { ...load("application.json").valid.find((c: { name: string }) => c.name === "deniedApplication").record, id: "example:app-1", householdRef: HH, providerId: "example:inst_chicago_broker" };
report(router.shareApplication(app, "example:inst_chicago_broker", signed).length === 0, "router: Pat shares the application with a passkey-signed consent");
const n1 = notes.length;
// a "revocation" that swaps in another key, or names a future revokedAt, isn't a revocation
const swapKey = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" }) as { x: string; y: string };
const swap = signKeyBinding({ ...b1, signature: undefined, key: { ...b1.key, jwk: { ...b1.key.jwk, x: swapKey.x, y: swapKey.y } }, revokedAt: "2026-11-17T15:30:00Z" } as never, enroller.privateKey, "enroll-1", ENROLLER_PQ);
report(router.registerKeyBinding(swap).some((x) => x.includes("no such binding")), "router: a revocation carrying another key is refused, so it can't swap Pat's key");
const notYet = signKeyBinding({ ...b1, signature: undefined, revokedAt: "2027-01-01T00:00:00Z" } as never, enroller.privateKey, "enroll-1", ENROLLER_PQ);
report(router.registerKeyBinding(notYet).some((x) => x.includes("future")), "router: a revocation dated in the future is refused, not reported as done");
const revoked = signKeyBinding({ ...b1, signature: undefined, revokedAt: "2026-11-17T16:00:00Z" } as never, enroller.privateKey, "enroll-1", ENROLLER_PQ);
clock = "2026-11-17T16:30:00Z";
report(router.registerKeyBinding(revoked).length === 0 && notes.slice(n1).some((x) => x.body.includes("removed a signing key")), "router: the key is revoked, and Pat is told");
const late = signMandateWithPasskey(claims({ id: "example:m-pk-2", applicationId: "example:app-2" }), passkey.privateKey, { credentialId: kid, rpId: RP, origin: ORIGIN });
report(router.shareApplication({ ...app, id: "example:app-2" }, "example:inst_chicago_broker", late).length > 0, "router: after revocation, the passkey signs nothing");

// ---- 4. the MCP binding
const shopper = { role: "shopper" as const, subjectId: HH, scopes: ["finance:apply", "finance:read"] };
report(callIssues("search_products", "mcp", { principal: null, mutating: false }).length === 0 && callIssues("estimate", "rest", { principal: null, mutating: false }).length === 0, "MCP: search and estimates are open, signed out, on either transport");
report(callIssues("create_quote_request", "mcp", { principal: shopper, idempotencyKey: "idem-0001", mutating: true }).length === 0, "MCP: with an OAuth bearer, no request signature is needed");
report(callIssues("create_quote_request", "rest", { principal: shopper, idempotencyKey: "idem-0001", mutating: true }).some((x) => x.includes("RFC 9421")), "REST: a credentialed call still needs a request signature");
report(callIssues("create_quote_request", "mcp", { principal: shopper, mutating: true }).some((x) => x.includes("idempotency key")), "MCP: state changes still need an idempotency key");
report(callIssues("create_quote_request", "mcp", { principal: null, idempotencyKey: "idem-0001", mutating: true }).some((x) => x.includes("credentials")), "MCP: and credentials");
{
  const { canonicalHash: ch } = await import("../src/protocol/mandates");
  const refuses = (v: unknown) => { try { ch(v); return false; } catch { return true; } };
  report(refuses({ at: new Date(0) }) && refuses({ m: new Map() }) && refuses({ x: NaN }) && refuses({ x: Infinity }) && refuses({ n: 1n }) && ch({ b: 1, a: [1, null] }) === ch({ a: [1, null], b: 1 }),
    "canonical hash: values JSON can't hold (a Date, a Map, NaN, Infinity, a BigInt) are refused, not hashed as {} or null");
}
const tools = mcpTools();
const ownRequestId = tools.find((t) => t.name === "list_quote_responses")!.inputSchema as { properties: Record<string, { description?: string }>; required?: string[] };
report(!!ownRequestId.required?.includes("requestId") && ownRequestId.properties.requestId.description !== "Echoed in the result.", "mcp: an operation's own requestId (the quote request) isn't overwritten by the echoed call id");
const create = tools.find((t) => t.name === "create_quote_request")!.inputSchema as { required?: string[] }, search = tools.find((t) => t.name === "search_products")!.inputSchema as { required?: string[] };
report(!!create.required?.includes("idempotencyKey") && !search.required?.includes("idempotencyKey"), "MCP: state-changing tools take an idempotency key argument; read-only ones don't");

// ---- 5. minimal manifests
const minimal = { protocol: "personal-finance", schemaVersion: "0.61.1", publisher: { name: "Example Publisher", url: "https://publisher.example" },
  capabilities: [{ name: "org.personalfinanceprotocol.products", version: "2026-11-18", spec: "https://personalfinanceprotocol.org/spec/2026-11-18/products" },
    { name: "org.personalfinanceprotocol.estimates", version: "2026-11-18", spec: "https://personalfinanceprotocol.org/spec/2026-11-18/estimates" }],
  bindings: [{ transport: "mcp", endpoint: "https://publisher.example/mcp" }, { transport: "rest", endpoint: "https://publisher.example/pfp" }] };
report(Manifest.safeParse(minimal).success, "manifest: listing only products and estimates needs no auth, mandates, or request signing", Manifest.safeParse(minimal).error?.message ?? "");
const withApps = { ...minimal, capabilities: [...minimal.capabilities, { name: "org.personalfinanceprotocol.applications", version: "2026-11-18", spec: "https://personalfinanceprotocol.org/spec/2026-11-18/applications" }] };
const r = Manifest.safeParse(withApps);
report(!r.success && ["auth", "mandates", "requestSigning"].every((f) => r.error.issues.some((i) => i.path[0] === f)), "manifest: listing applications needs auth, mandates, and (with REST) request signing");
const mcpOnly = { ...withApps, bindings: [minimal.bindings[0]], auth: { scopes: ["finance:apply"] }, mandates: { formats: ["webauthn"], keyDiscovery: "person-key-binding" } };
report(Manifest.safeParse(mcpOnly).success, "manifest: over MCP alone, no request signing block; passkey mandates can be the only format");

{
  // a superseded key stays superseded; only its own enroller can replace a binding; one key id names one key
  const other = generateKeyPairSync("ec", { namedCurve: "P-256" }), third = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const enroller2 = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const r2 = new ReferenceRouter({ profiles: [], institutions: L.institutions, licenses: L.licenses, products: [],
    enrollerKeys: { "publisher.example": enrollerKeys, "enroller2.example": keysFromManifest([RecordKey.parse({ kid: "e2-1", jwk: jwk(enroller2) })]) },
    now: () => clock, transport: () => 200, notify: () => {}, replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example" } as never);
  const k1 = binding({ id: "example:bind-r1" }, passkey, "cred-r1");
  const k2 = binding({ id: "example:bind-r2", supersedes: "example:bind-r1" }, other, "cred-r2");
  report(r2.registerKeyBinding(k1).length === 0 && r2.registerKeyBinding(k2).length === 0, "rotation: Pat rotates from one passkey to another");
  const k2revoked = signKeyBinding({ ...k2, signature: undefined, revokedAt: clock } as never, enroller.privateKey, "enroll-1", ENROLLER_PQ);
  r2.registerKeyBinding(k2revoked);
  report(!Object.hasOwn(r2.liveKeyring() ?? {}, "cred-r1") && !Object.hasOwn(r2.liveKeyring() ?? {}, "cred-r2"), "rotation: revoking the new key doesn't bring the old, rotated-out key back");
  const k3 = binding({ id: "example:bind-r3" }, third, "cred-r3");
  r2.registerKeyBinding(k3);
  const hijack = signKeyBinding({ id: "example:bind-r4", schemaVersion: k3.schemaVersion, enroller: { domain: "enroller2.example", name: "Another Enroller" }, personId: PAT, householdRef: HH,
    key: { format: "webauthn", kid: "cred-r4", jwk: jwk(generateKeyPairSync("ec", { namedCurve: "P-256" })), rpId: RP }, identityCheck: { level: "none", at: clock }, issuedAt: clock, supersedes: "example:bind-r3" } as never, enroller2.privateKey, "e2-1");
  report(r2.registerKeyBinding(hijack).some((x) => x.includes("can supersede it")), "rotation: another enroller can't supersede a binding it didn't make");
  const dupKid = binding({ id: "example:bind-r5" }, generateKeyPairSync("ec", { namedCurve: "P-256" }), "cred-r3");
  report(r2.registerKeyBinding(dupKid).some((x) => x.includes("already bound")), "keys: a second key under a key id already bound is refused");
}

report(verifyKeyBinding({ ...b1, note: "added after signing" }, enrollerKeys, clock).some((x) => x.includes("note")), "binding: a field added after signing is refused");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
