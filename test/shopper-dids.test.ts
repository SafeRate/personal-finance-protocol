/**
 * A person identified by a DID (src/protocol/did.ts, 0.74.0): did:plc and did:web syntax, did:key decoding, resolving
 * each method within the fetch limits, the custodian's didProof on a binding, and the router's 72-hour provisional check.
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync, ECDH } from "node:crypto";
const b58 = (s: string) => { const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"; let n = 0n; for (const c of s) n = n * 58n + BigInt(A.indexOf(c)); const out: number[] = []; while (n > 0n) { out.unshift(Number(n & 255n)); n >>= 8n; } return Uint8Array.from(out); };
import { generateMlDsa } from "../src/protocol/signatures";
import { keysFromManifest, RecordKey } from "../src/protocol/registry";
import { PersonKeyBinding, signKeyBinding, verifyKeyBinding, didProofClaims, didBindingIssues } from "../src/protocol/keyBindings";
import { didIssue, didKeyToJwk, jwkToDidKey, resolveDid, resolvedFromPlcLog, resolvedFromWebDocument, signDidProof, didWebOnEnrollerDomain, type ResolvedDid } from "../src/protocol/did";
import { ReferenceRouter } from "../src/protocol/router";
import { signMandate, signHostAttested, type MandateClaimsT } from "../src/protocol/mandates";
import { ProviderProfile } from "../src/protocol/providers";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
const rejects = async (p: Promise<unknown>) => { try { await p; return false; } catch { return true; } };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));

const kp = () => generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = (k: ReturnType<typeof kp>) => { const j = k.publicKey.export({ format: "jwk" }) as { x: string; y: string }; return { kty: "EC" as const, crv: "P-256" as const, x: j.x, y: j.y }; };
const DID = "did:plc:abcdefghijklmnopqrstuvwx", HH = "example:hh_pat", ENROLLER = "publisher.example";
let clock = "2026-12-10T12:00:00Z";

// ---- 1. which DIDs a person may be
report(!didIssue(DID) && !didIssue("did:web:pat-lee.example.com"), "syntax: did:plc and a did:web on a bare domain are accepted");
for (const [bad, why] of [["did:plc:short", "a short did:plc"], ["did:plc:ABCDEFGHIJKLMNOPQRSTUVWX", "an upper-case did:plc"], ["did:web:pat.example.com%3A8443", "a did:web with a port"],
  ["did:web:pat.example.com:people:pat", "a did:web with a path"], ["did:web:127.0.0.1", "a did:web on an IP address"], ["did:web:localhost", "a did:web on localhost"],
  ["did:web:intranet", "a did:web on a single label"], ["did:key:zDnaerDaTF5BXEavCrfRZEk316dpbLsfPDZ3WJ5hRTPFU2169", "a did:key"]] as const)
  report(!!didIssue(bad), `syntax: ${why} is refused`);
report(didWebOnEnrollerDomain("did:web:people.publisher.example", ENROLLER) && didWebOnEnrollerDomain("did:web:publisher.example", "app.publisher.example") && !didWebOnEnrollerDomain("did:web:pat-lee.example.com", ENROLLER),
  "syntax: a did:web on the enroller's own registrable domain is recognized, subdomains included");

// ---- 2. did:key, P-256 only
const custodian = kp(), custodianJwk = jwk(custodian), custodianDidKey = jwkToDidKey(custodianJwk);
report(custodianDidKey.startsWith("did:key:zDn") && JSON.stringify(didKeyToJwk(custodianDidKey)) === JSON.stringify(custodianJwk), "did:key: a P-256 key round-trips");
{
  // the hand-written decompression agrees with Node's own, for keys of both y parities
  let agree = 0;
  for (let i = 0; i < 50; i++) {
    const k = kp(), j = jwk(k), dk = jwkToDidKey(j);
    const ecdh = ECDH.convertKey(Buffer.concat([Buffer.from([4]), Buffer.from(j.x, "base64url"), Buffer.from(j.y, "base64url")]), "prime256v1", undefined, undefined, "compressed") as Buffer;
    if (JSON.stringify(didKeyToJwk(dk)) === JSON.stringify(j) && Buffer.from(b58(dk.slice(9))).subarray(2).equals(ecdh)) agree++;
  }
  report(agree === 50, "did:key: 50 random keys round-trip, and their compressed form matches Node's", `${agree}/50`);
}
const ed = "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK";   // an Ed25519 did:key
report(throws(() => didKeyToJwk(ed)), "did:key: an Ed25519 key isn't taken as a custodian key");
const raw = Buffer.from(custodianDidKey.slice(9));
report(throws(() => didKeyToJwk(`did:key:z${"1".repeat(10)}`)) && throws(() => didKeyToJwk(`did:key:${raw}`)), "did:key: garbage and a key without multibase are refused");

// ---- 3. resolving
const plcOp = (methods: Record<string, string>, over: object = {}) => ({ type: "plc_operation", rotationKeys: ["did:key:zQ3sh"], verificationMethods: methods, alsoKnownAs: [], services: {}, prev: null, sig: "x", ...over });
const log = (...entries: [object, string, boolean?][]) => entries.map(([operation, createdAt, nullified]) => ({ did: DID, operation, cid: "bafy", nullified: !!nullified, createdAt }));
const other = kp();
let r = resolvedFromPlcLog(DID, log([plcOp({ pfp_custodian: jwkToDidKey(jwk(other)) }), "2026-12-01T00:00:00Z"], [plcOp({ pfp_custodian: custodianDidKey }), "2026-12-09T00:00:00Z"]), clock);
report(JSON.stringify(r.custodianKey) === JSON.stringify(custodianJwk) && r.opAt === "2026-12-09T00:00:00Z" && !r.tombstoned, "plc: the operation in force is the last one, with when the directory accepted it");
r = resolvedFromPlcLog(DID, log([plcOp({ pfp_custodian: custodianDidKey }), "2026-12-01T00:00:00Z"], [plcOp({ pfp_custodian: jwkToDidKey(jwk(other)) }), "2026-12-09T00:00:00Z", true]), clock);
report(JSON.stringify(r.custodianKey) === JSON.stringify(custodianJwk) && r.opAt === "2026-12-01T00:00:00Z", "plc: an operation a recovery undid (nullified) isn't in force");
r = resolvedFromPlcLog(DID, log([plcOp({ pfp_custodian: custodianDidKey }), "2026-12-01T00:00:00Z"], [{ type: "plc_tombstone", prev: "bafy", sig: "x" }, "2026-12-05T00:00:00Z"]), clock);
report(r.tombstoned && !r.custodianKey, "plc: a tombstoned DID is deactivated");
report(!resolvedFromPlcLog(DID, log([plcOp({ atproto: custodianDidKey }), "2026-12-01T00:00:00Z"]), clock).custodianKey, "plc: an atproto signing key isn't a custodian key");
report(throws(() => resolvedFromPlcLog(DID, [], clock)) && throws(() => resolvedFromPlcLog(DID, { not: "a list" }, clock)), "plc: an empty or malformed log resolves to nothing");

const WEB = "did:web:pat-lee.example.com";
const webDoc = (vm: object[]) => ({ "@context": ["https://www.w3.org/ns/did/v1"], id: WEB, verificationMethod: vm });
report(JSON.stringify(resolvedFromWebDocument(WEB, webDoc([{ id: `${WEB}#pfp_custodian`, type: "JsonWebKey2020", controller: WEB, publicKeyJwk: custodianJwk }]), clock).custodianKey) === JSON.stringify(custodianJwk)
  && JSON.stringify(resolvedFromWebDocument(WEB, webDoc([{ id: "#pfp_custodian", type: "Multikey", controller: WEB, publicKeyMultibase: custodianDidKey.slice(8) }]), clock).custodianKey) === JSON.stringify(custodianJwk),
  "web: the custodian key is read as a JWK or as multibase");
report(!resolvedFromWebDocument(WEB, webDoc([{ id: "#pfp_custodian", publicKeyJwk: { ...custodianJwk, d: "secret" } }]), clock).custodianKey, "web: a JWK with a private part isn't taken");
report(!resolvedFromWebDocument(WEB, webDoc([{ id: "#pfp_custodian", publicKeyJwk: { kty: "OKP", crv: "Ed25519", x: "AAAA" } }]), clock).custodianKey, "web: a key that isn't P-256 isn't taken");
report(throws(() => resolvedFromWebDocument(WEB, { ...webDoc([]), id: "did:web:someone-else.example.com" }, clock)), "web: a document for another DID is refused");

const asked: string[] = [];
const fake = (answer: (url: string) => Response) => (async (input: string, init?: RequestInit) => { asked.push(`${input} ${init?.redirect}`); return answer(String(input)); }) as typeof fetch;
const json = (o: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" }, ...init });
r = await resolveDid(DID, { fetch: fake(() => json(log([plcOp({ pfp_custodian: custodianDidKey }), "2026-12-01T00:00:00Z"]))), now: () => clock });
report(r.method === "plc" && asked.at(-1) === `https://plc.directory/${DID}/log/audit manual`, "resolve: a did:plc is read from the directory's audit log, without following redirects");
r = await resolveDid(WEB, { fetch: fake(() => json(webDoc([{ id: "#pfp_custodian", publicKeyJwk: custodianJwk }]))), now: () => clock });
report(r.method === "web" && asked.at(-1) === "https://pat-lee.example.com/.well-known/did.json manual", "resolve: a did:web is read from its domain's .well-known/did.json");
report(await rejects(resolveDid(WEB, { fetch: fake(() => new Response(null, { status: 302, headers: { location: "https://evil.example/did.json" } })) })), "resolve: a redirect is refused, not followed");
report(await rejects(resolveDid(WEB, { fetch: fake(() => new Response("x".repeat(70_000), { status: 200 })) })), "resolve: a document over 64 KB is refused");
report(await rejects(resolveDid(WEB, { fetch: fake(() => new Response("x", { status: 200, headers: { "content-length": "999999" } })) })), "resolve: a declared length over 64 KB is refused before reading");
report(await rejects(resolveDid(WEB, { fetch: fake(() => new Response("{}", { status: 404 })) })) && await rejects(resolveDid("did:web:localhost")), "resolve: a 404, or a DID that isn't accepted, resolves to nothing");

// ---- 4. the binding and its didProof
const enroller = kp(), enrollerPq = generateMlDsa("ML-DSA-65"), ALSO = [{ key: enrollerPq.secretKey, kid: "enroll-pq-1" }];
const enrollerKeys = keysFromManifest([RecordKey.parse({ kid: "enroll-1", jwk: jwk(enroller) }), RecordKey.parse({ kid: "enroll-pq-1", jwk: enrollerPq.jwk })]);
const passkey = kp();
const body = (over: object = {}) => ({ id: "example:bind-did-1", schemaVersion: "0.74.0", enroller: { domain: ENROLLER, name: "Example Publisher" }, personId: DID, householdRef: HH,
  key: { format: "jws", kid: "pat-key-1", jwk: jwk(passkey) }, identityCheck: { level: "phone_verified" }, issuedAt: clock, ...over });
const bind = (over: object = {}, custodianKey = custodian.privateKey) => { const b = body(over); return signKeyBinding({ ...b, didProof: signDidProof(didProofClaims(b as never), custodianKey) } as never, enroller.privateKey, "enroll-1", ALSO); };
const resolved = (over: Partial<ResolvedDid> = {}): ResolvedDid => ({ did: DID, method: "plc", custodianKey: custodianJwk, opAt: "2026-12-01T00:00:00Z", tombstoned: false, resolvedAt: clock, ...over });
const b1 = bind();
report(PersonKeyBinding.safeParse(b1).success && verifyKeyBinding(b1, enrollerKeys, clock, clock, resolved()).length === 0, "binding: a DID's custodian vouches for a key, with the enroller's hybrid signature and the DID's custodian key");
report(!PersonKeyBinding.safeParse({ ...b1, didProof: undefined }).success && throws(() => signKeyBinding(body() as never, enroller.privateKey, "enroll-1", ALSO)), "binding: one for a DID without a didProof is refused (0.74.0), and can't be signed");
// 0.74.1: the DID checks don't rest on a version the signer chose
report(throws(() => signKeyBinding(body({ schemaVersion: "0.73.0" }) as never, enroller.privateKey, "enroll-1", ALSO))
  && !PersonKeyBinding.safeParse({ ...b1, schemaVersion: "0.73.0", didProof: undefined }).success,
  "downgrade: a binding for a DID marked 0.73.0 without a didProof is refused, not taken under older rules");
const downgraded = bind({ schemaVersion: "0.73.0" });
report(verifyKeyBinding(downgraded, enrollerKeys, clock, clock).some((x) => x.includes("resolve")) && verifyKeyBinding(bind({ schemaVersion: "0.73.0" }, other.privateKey), enrollerKeys, clock, clock, resolved()).some((x) => x.includes("custodian key")),
  "downgrade: one marked 0.73.0 still needs the DID resolved and the custodian's own proof");
report(verifyKeyBinding(b1, enrollerKeys, clock, clock, resolved({ resolvedAt: "2026-12-01T00:00:00Z" })).some((x) => x.includes("resolve it again")), "binding: a DID resolved before the binding was issued is resolved again first");
report(throws(() => didKeyToJwk(`did:key:z${"2".repeat(5000)}`)), "did:key: an overlong string is refused before any big-number work");
report(!PersonKeyBinding.safeParse({ ...b1, personId: "example:pat" }).success, "binding: only a binding for a DID carries a didProof");
report(throws(() => bind({ personId: "did:web:people.publisher.example" })) && !PersonKeyBinding.safeParse({ ...b1, personId: "did:web:people.publisher.example" }).success, "binding: a did:web on the enroller's own domain is refused, since it could never move");
report(verifyKeyBinding(b1, enrollerKeys, clock, clock).some((x) => x.includes("resolve")), "binding: a verifier must resolve the DID before it can accept a binding for it");
report(verifyKeyBinding(bind({}, other.privateKey), enrollerKeys, clock, clock, resolved()).some((x) => x.includes("custodian key")), "binding: a proof by any key but the DID's custodian key is refused");
report(verifyKeyBinding(b1, enrollerKeys, clock, clock, resolved({ custodianKey: jwk(other) })).some((x) => x.includes("custodian key")), "binding: once the DID names another custodian, a fresh binding by the old one fails");
report(verifyKeyBinding(b1, enrollerKeys, clock, clock, resolved({ tombstoned: true })).some((x) => x.includes("deactivated")), "binding: a deactivated DID takes no new bindings");
report(verifyKeyBinding(b1, enrollerKeys, clock, clock, resolved({ did: "did:plc:zzzzzzzzzzzzzzzzzzzzzzzz" })).some((x) => x.includes("not the binding's")), "binding: the DID resolved must be the binding's");
const proofForOther = signDidProof(didProofClaims(body({ householdRef: "example:hh_other" }) as never), custodian.privateKey);
const swapped = signKeyBinding({ ...body(), didProof: proofForOther } as never, enroller.privateKey, "enroll-1", ALSO);
report(verifyKeyBinding(swapped, enrollerKeys, clock, clock, resolved()).some((x) => x.includes("different binding")), "binding: a proof the custodian made for another binding doesn't carry over");
const revocation = signKeyBinding({ ...body(), revokedAt: clock } as never, enroller.privateKey, "enroll-1", ALSO);
report(PersonKeyBinding.safeParse(revocation).success && verifyKeyBinding(revocation, enrollerKeys, undefined, clock).length === 0, "binding: an enroller revokes its own binding without a proof, even after handing the DID on");
{ // 0.89.0: a revokedAt still to come isn't a revocation yet, so it can't stand in for the DID's proof
  const { didProof: _p, ...noProof } = body() as { didProof?: string };
  const farOff = signKeyBinding({ ...noProof, revokedAt: "2099-01-01T00:00:00Z" } as never, enroller.privateKey, "enroll-1", ALSO);
  const asActive = verifyKeyBinding(farOff, enrollerKeys, clock, clock, resolved()), noDidAtAll = verifyKeyBinding(farOff, enrollerKeys, clock, clock);
  report(asActive.some((x) => x.includes("didProof")) && noDidAtAll.some((x) => x.includes("resolve")), "binding: one revoked only in 2099 is in force now, so it needs the DID resolved and its custodian's proof (0.89.0)", [...asActive, ...noDidAtAll].join("; "));
  // and a backdated issuedAt doesn't let a resolution older than the verifier's clock through
  const backdated = bind({ issuedAt: "2026-11-01T00:00:00Z" });
  report(verifyKeyBinding(backdated, enrollerKeys, clock, clock, resolved({ resolvedAt: "2026-11-01T00:01:00Z" })).some((x) => x.includes("resolve it again")), "binding: a backdated issuedAt can't make a stale resolution look fresh (0.89.0)");
}

{ // 0.90.0: a "null" header, a key on another curve, and an unparseable operation time
  const { didProofIssues, withinRecoveryWindow } = await import("../src/protocol/did");
  const claims = didProofClaims(body() as never);
  const p384 = generateKeyPairSync("ec", { namedCurve: "P-384" }).publicKey.export({ format: "jwk" });
  report(didProofIssues("bnVsbA.bnVsbA.AAAA", claims, custodianJwk).length === 1 && didProofIssues(signDidProof(claims, custodian.privateKey), claims, p384 as never).some((x) => x.includes("P-256"))
    && withinRecoveryWindow(resolved({ opAt: "not a time" }), clock), "didProof: a null header is refused, not a crash; a P-384 key isn't the custodian key; an unparseable time counts as inside the window (0.90.0)");
}

{ // 0.91.0 (audit PQC-M3, REG-M2): a respelled proof, and resolution or checking times that aren't times
  const { didProofIssues } = await import("../src/protocol/did");
  const claims = didProofClaims(body() as never), proof = signDidProof(claims, custodian.privateKey);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_", respelled = proof.slice(0, -1) + alphabet[alphabet.indexOf(proof.at(-1)!) ^ 1];
  report(didProofIssues(proof, claims, custodianJwk).length === 0 && didProofIssues(respelled, claims, custodianJwk).length === 1, "didProof: one respelled in non-canonical base64url is refused (0.91.0)");
  report(verifyKeyBinding(b1, enrollerKeys, clock, clock, resolved({ resolvedAt: "not a time" })).some((x) => x.includes("resolve it again"))
    && didBindingIssues(b1, resolved(), clock, "not a time").some((x) => x.includes("resolve it again")), "binding: a resolution time or checking time that isn't a time fails closed (0.91.0)");
}

// ---- 5. the router: provisional within 72 hours, checked again after
const L = load("licenses.json"), notes: { to: string; subject: string }[] = [];
const PROVIDER = "example:inst_chicago_broker";
const profile = (minimumAssurance?: object) => ProviderProfile.parse({ institutionId: PROVIDER, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry",
  accepts: [{ requestType: "quote_request", verticals: ["mortgage"], states: ["IL"] }], delivery: { webhook: { url: "https://broker.example/hooks", signing: "standard-webhooks" }, fallback: { email: ["q@broker.example"] } },
  responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 }, ...(minimumAssurance ? { minimumAssurance } : {}) });
report(ProviderProfile.safeParse({ ...profile(), minimumAssurance: { data_sharing_consent: { finalizedDid: true } } }).success, "profile: a provider may require a finalized DID");
const dids = new Map<string, ResolvedDid>();
const routerFor = (min?: object) => new ReferenceRouter({ profiles: [profile(min)], institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { [PROVIDER]: "secret-b-0123456789" },
  enrollerKeys: { [ENROLLER]: enrollerKeys }, didDocuments: (d: string) => dids.get(d), now: () => clock, transport: () => 200,
  notify: (_c: string, to: string, subject: string) => notes.push({ to, subject }), replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example" } as never);
const consent = (id: string) => signMandate({ id, type: "data_sharing_consent", subject: HH, personId: DID, issuedAt: clock, expiresAt: "2027-01-31T00:00:00Z", humanPresent: true,
  providerId: PROVIDER, applicationId: "example:app-1", fields: ["income"], ssn: false } as MandateClaimsT, passkey.privateKey, "pat-key-1");

dids.set(DID, resolved({ opAt: "2026-12-09T12:00:00Z" }));   // the custodian took the DID a day ago: still inside the window
const open = routerFor(), strict = routerFor({ data_sharing_consent: { finalizedDid: true } });
open.setAlertChannels(DID, HH, [{ kind: "email", to: "pat@home.example" }] as never);
report(routerFor().registerKeyBinding(b1).length === 0 && open.registerKeyBinding(b1).length === 0 && strict.registerKeyBinding(b1).length === 0, "router: a binding for a DID changed a day ago is accepted");
report(open.didChecks.get(b1.id)?.provisional === true && open.didChecks.get(b1.id)?.didOpAt === "2026-12-09T12:00:00Z", "router: it's recorded as provisional, with the DID operation it was checked against");
report(open.check(consent("example:m-did-1")).ok, "router: the person isn't locked out for three days: their key signs at once");
report(!strict.check(consent("example:m-did-2")).ok, "router: a provider that requires a finalized DID refuses it until the window has passed");
const noDid = routerFor();
dids.delete(DID);
report(noDid.registerKeyBinding(bind({ id: "example:bind-did-x", key: { format: "jws", kid: "pat-key-x", jwk: jwk(kp()) } })).some((x) => x.includes("resolve")), "router: without the DID resolved, a binding for it is refused");

clock = "2026-12-12T13:00:00Z";   // past the 72 hours
dids.set(DID, resolved({ opAt: "2026-12-09T12:00:00Z" }));
report(open.recheckDids().length === 0 && strict.recheckDids().length === 0 && open.didChecks.get(b1.id)?.provisional === false, "router: after 72 hours, the same operation still in force makes the binding final");
report(strict.check(consent("example:m-did-3")).ok, "router: and the provider that wanted a finalized DID now accepts the key");

// the custodian took the DID, and a higher key undid it within the window: the DID now names another custodian key
clock = "2026-12-10T12:00:00Z";
dids.set(DID, resolved({ opAt: "2026-12-10T00:00:00Z" }));
const rolled = routerFor();
rolled.setAlertChannels(DID, HH, [{ kind: "email", to: "pat@home.example" }] as never);
report(rolled.registerKeyBinding(b1).length === 0 && rolled.didChecks.get(b1.id)?.provisional === true, "rollback: a binding taken in while the DID's change was fresh is provisional");
clock = "2026-12-13T13:00:00Z";
dids.set(DID, resolved({ opAt: "2026-12-01T00:00:00Z", custodianKey: jwk(other) }));
const before = notes.length;
report(JSON.stringify(rolled.recheckDids()) === JSON.stringify([b1.id]) && rolled.didChecks.get(b1.id)?.suspended === true, "rollback: when the change was undone, the binding is suspended");
report(!rolled.check(consent("example:m-did-4")).ok, "rollback: a suspended binding's key signs nothing");
report(notes.slice(before).some((n) => n.to === "pat@home.example" && n.subject.includes("suspended")), "rollback: the person is told");

// ---- 6. the audit of 0.74.0
// a DID binding's revocation, with no proof, is taken by the router
clock = "2026-12-14T12:00:00Z";
dids.set(DID, resolved({ opAt: "2026-12-01T00:00:00Z", resolvedAt: "2026-12-10T12:00:00Z" }));
const stale = routerFor();
report(stale.registerKeyBinding(b1).some((x) => x.includes("resolve it again")), "binding: a router taking in a binding resolves its DID again when its copy is older than its own clock, whatever the binding's issuedAt (0.89.0)");
dids.set(DID, resolved({ opAt: "2026-12-01T00:00:00Z", resolvedAt: clock }));
const rv = routerFor();
report(rv.registerKeyBinding(b1).length === 0, "revoke: the router holds Pat's DID binding");
const { signature: _s1, cosignatures: _c1, didProof: _d1, ...b1Fields } = b1;
const revokeNow = signKeyBinding({ ...b1Fields, revokedAt: clock } as never, enroller.privateKey, "enroll-1", ALSO);
const rvIssues = rv.registerKeyBinding(revokeNow);
report(rvIssues.length === 0 && !!rv.keyBindings.get(b1.id)?.revokedAt, "revoke: the enroller's revocation without a didProof is taken, after the handover too", rvIssues.join("; "));

// a finalized DID is required whoever signs: a host's attestation for a DID changed within 72 hours is refused too
const host = kp(), hostPq = generateMlDsa("ML-DSA-65"), HOST_PQ = [{ key: hostPq.secretKey, kid: "attest-pq-1" }];
const hostKeys = keysFromManifest([RecordKey.parse({ kid: "attest-1", jwk: jwk(host) }), RecordKey.parse({ kid: "attest-pq-1", jwk: hostPq.jwk })]);
const attRouter = (min: object) => new ReferenceRouter({ profiles: [profile(min)], institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { [PROVIDER]: "secret-b-0123456789" },
  enrollerKeys: { [ENROLLER]: enrollerKeys }, attestingHosts: { [ENROLLER]: hostKeys }, didDocuments: (d: string) => dids.get(d), now: () => clock, transport: () => 200,
  notify: () => {}, replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example" } as never);
const hostConsent = (id: string) => signHostAttested({ id, type: "data_sharing_consent", subject: HH, personId: DID, issuedAt: clock, expiresAt: "2027-01-31T00:00:00Z", humanPresent: true,
  providerId: PROVIDER, applicationId: "example:app-1", fields: ["income"], ssn: false } as MandateClaimsT,
  { host: { domain: ENROLLER, name: "Example Publisher" }, sessionId: "sess-1", verifiedBy: "email_verified", at: clock, personPresent: true, screenSha256: "sha256:" + "5".repeat(64) } as never, host.privateKey, "attest-1", HOST_PQ);
dids.set(DID, resolved({ opAt: "2026-12-14T00:00:00Z", resolvedAt: clock }));
const fin = attRouter({ data_sharing_consent: { finalizedDid: true } });
report(!fin.check(hostConsent("example:m-att-1")).ok, "finalized: a host's attestation for a DID changed within 72 hours is refused where a finalized DID is required");
dids.set(DID, resolved({ opAt: "2026-12-01T00:00:00Z", resolvedAt: clock }));
report(fin.check(hostConsent("example:m-att-2")).ok, "finalized: and taken once the DID's change is older than 72 hours");
dids.set(DID, resolved({ opAt: "2026-12-01T00:00:00Z", resolvedAt: "2026-12-01T12:00:00Z" }));   // cached from inside the window, never refreshed
report(!fin.check(hostConsent("example:m-att-2b")).ok, "finalized: a cached resolution from inside the window doesn't show the change stood");
report(!attRouter({ data_sharing_consent: { assurance: "person_key", finalizedDid: true } }).check(hostConsent("example:m-att-3")).ok,
  "finalized: a provider can require the person's own key and a finalized DID together");

// re-checking: a stale cache can't finalize, and a benign later operation doesn't suspend
clock = "2026-12-10T12:00:00Z";
dids.set(DID, resolved({ opAt: "2026-12-10T00:00:00Z", resolvedAt: clock }));
const rc = routerFor();
report(rc.registerKeyBinding(b1).length === 0 && rc.didChecks.get(b1.id)?.provisional === true, "recheck: provisional when taken in");
clock = "2026-12-14T12:00:00Z";   // past the window, but the cache still holds the resolution from when it was taken in
report(rc.recheckDids().length === 0 && rc.didChecks.get(b1.id)?.provisional === true, "recheck: a resolution from before the window closed can't make it final");
dids.set(DID, resolved({ opAt: "2026-12-12T00:00:00Z", resolvedAt: clock }));   // a later operation that kept the custodian key
report(rc.recheckDids().length === 0 && rc.didChecks.get(b1.id)?.provisional === true && rc.didChecks.get(b1.id)?.didOpAt === "2026-12-12T00:00:00Z" && !rc.didChecks.get(b1.id)?.suspended,
  "recheck: a later operation that kept the custodian key isn't suspended; its window starts again");
clock = "2026-12-16T12:00:00Z";
dids.set(DID, resolved({ opAt: "2026-12-12T00:00:00Z", resolvedAt: clock }));
report(rc.recheckDids().length === 0 && rc.didChecks.get(b1.id)?.provisional === false, "recheck: final once the operation in force is 72 hours old");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
