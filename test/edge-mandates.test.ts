/**
 * 0.113.0: mandates in a Worker. The edge signer signs host-attested consents (signHostAttested) and person-key
 * bindings (signKeyBinding); verify/edge checks them, a person's JWS and passkey mandates, and passkey challenges
 * (verifyMandate, mandateChallenge, verifyKeyBinding), each the same as in Node, either way round.
 */
import { readFileSync } from "node:fs";
import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { keysFromManifest, RecordKey } from "../src/protocol/registry";
import { mlDsaFromSeed } from "../src/protocol/signatures";
import { signHostAttested, signMandate, verifyMandate, mandateChallenge, hostKeyRing, personKeyFromJwk, type MandateClaimsT, type HostAttestationT } from "../src/protocol/mandates";
import { signKeyBinding, verifyKeyBinding, signMandateWithPasskey } from "../src/protocol/keyBindings";
import { createEdgeSigner, SignerError } from "../src/signer";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const code = async (f: () => Promise<unknown>) => { try { await f(); return "none"; } catch (e) { return e instanceof SignerError ? e.code : "other"; } };

// ---- keys: the signing vectors' test keys, as an attesting host's and an enroller's manifest keys
const v = JSON.parse(readFileSync("conformance/signing.json", "utf8"));
const HOST = "publisher.example", clock = "2026-12-27T15:00:00Z";
const ring = keysFromManifest(v.keys.recordKeys.map((k: unknown) => RecordKey.parse(k)));
const edge = await createEdgeSigner({ es256: { kid: v.keys.es256.kid, jwk: v.keys.es256.privateJwk }, mlDsa: { kid: v.keys.mlDsa65.kid, alg: "ML-DSA-65", seed: v.keys.mlDsa65.seed } }, v.keys.recordKeys, { now: () => new Date(clock) });
const ecKey = createPrivateKey({ key: v.keys.es256.privateJwk, format: "jwk" });
const ml = mlDsaFromSeed("ML-DSA-65", Buffer.from(v.keys.mlDsa65.seed, "base64url"));
const edgeVerify = await import("../dist/verify-edge.mjs" as string) as typeof import("../src/verify");
const eRing = edgeVerify.keysFromManifest(v.keys.recordKeys);

const HH = "example:hh_pat", PAT = "example:pat";
let n = 0;
const claims = (over: object = {}) => ({ id: `example:m-edge-${++n}`, subject: HH, personId: PAT, issuedAt: clock, expiresAt: "2027-01-31T00:00:00Z", humanPresent: true,
  type: "data_sharing_consent", providerId: "example:inst_first_bank", applicationId: "example:app-edge", fields: ["income"], ssn: false, ...over }) as MandateClaimsT;
const att = (over: Partial<HostAttestationT> = {}): HostAttestationT => ({ host: { domain: HOST, name: "Example Publisher" }, sessionId: "sess-edge", verifiedBy: "email_verified", at: clock,
  personPresent: true, screenSha256: `sha256:${"5".repeat(64)}`, ...over });

// ---- host-attested consents
const nodeHosts = hostKeyRing(HOST, ring, clock), edgeHosts = edgeVerify.hostKeyRing(HOST, eRing, clock);
const edgeAttested = await edge.signHostAttested(claims(), att());
const n1 = verifyMandate(edgeAttested, nodeHosts, clock);
report(n1.ok && n1.assurance === "host_attested", "attested: the edge signer's consent verifies in Node", n1.ok ? "" : n1.message.content);
const e1 = edgeVerify.verifyMandate(edgeAttested, edgeHosts, clock);
report(e1.ok && e1.assurance === "host_attested", "attested: and in verify/edge", e1.ok ? "" : e1.message.content);
const nodeAttested = signHostAttested(claims(), att(), ecKey, v.keys.es256.kid, [{ key: ml.secretKey, kid: v.keys.mlDsa65.kid }]);
report(edgeVerify.verifyMandate(nodeAttested, edgeHosts, clock).ok, "attested: a consent the node signer made verifies in verify/edge");
report(edgeAttested.token.split(".")[1] === signHostAttested(JSON.parse(Buffer.from(edgeAttested.token.split(".")[1], "base64url").toString()).claims, att(), ecKey, v.keys.es256.kid).token.split(".")[1],
  "attested: the edge signer signs the same payload as the node signer");
const tampered = { ...edgeAttested, token: edgeAttested.token.replace(/\.([^.]+)\./, (_m, p) => `.${Buffer.from(Buffer.from(p, "base64url").toString().replace("income", "assets")).toString("base64url")}.`) };
report(!edgeVerify.verifyMandate(tampered, edgeHosts, clock).ok, "attested: verify/edge refuses a consent changed after signing");
report(!edgeVerify.verifyMandate({ ...edgeAttested, cosignatures: undefined }, edgeHosts, clock).ok, "attested: verify/edge refuses ES256 alone (hybrid required)");
report(!edgeVerify.verifyMandate(edgeAttested, edgeVerify.hostKeyRing("other.example", eRing, clock), clock).ok, "attested: verify/edge refuses an attestation naming another host");
report(await code(() => edge.signHostAttested(claims({ type: "intent" }), att())) === "bad-attestation", "attested: the edge signer refuses what verifyMandate would (bad-attestation)");
report(await code(() => edge.signHostAttested(claims(), att({ at: "2026-12-27T14:00:00Z" }))) === "bad-attestation", "attested: the edge signer refuses an attestation not made when the consent was issued");
report(await code(() => edge.signHostAttested(claims({ ssn: true }), att())) === "bad-attestation", "attested: the edge signer refuses an SSN share with no fresh step-up");
report(await code(() => edge.signHostAttested({ id: "x" } as never, att())) === "bad-attestation", "attested: the edge signer refuses claims that don't parse");

// ---- a person's own mandates: JWS and passkey, checked in verify/edge with a key from its JWK
const person = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pj = person.publicKey.export({ format: "jwk" }) as { x: string; y: string };
const pjwk = { kty: "EC" as const, crv: "P-256" as const, x: pj.x, y: pj.y };
const jws = signMandate(claims(), person.privateKey, "pat-key");
const eJws = edgeVerify.verifyMandate(jws, { "pat-key": edgeVerify.personKeyFromJwk(pjwk, { personId: PAT, householdRef: HH }) }, clock);
report(eJws.ok && eJws.assurance === "person_key", "person: a JWS mandate verifies in verify/edge with personKeyFromJwk");
report(!edgeVerify.verifyMandate(jws, { "pat-key": edgeVerify.personKeyFromJwk(pjwk, { personId: "example:sam", householdRef: HH }) }, clock).ok, "person: verify/edge refuses a mandate signed with another person's key");
report(verifyMandate(jws, { "pat-key": personKeyFromJwk(pjwk, { personId: PAT, householdRef: HH }) }, clock).ok, "person: personKeyFromJwk works in Node too");
const c = claims();
report(edgeVerify.mandateChallenge(c) === mandateChallenge(c), "passkey: mandateChallenge is the same in verify/edge as in Node");
const RP = "publisher.example";
const pk = signMandateWithPasskey(c, person.privateKey, { credentialId: "cred-pat", rpId: RP, origin: `https://${RP}` });
const passKeys = { "cred-pat": edgeVerify.personKeyFromJwk(pjwk, { personId: PAT, householdRef: HH, format: "webauthn", rpId: RP }) };
report(edgeVerify.verifyMandate(pk, passKeys, clock).ok, "passkey: a passkey mandate verifies in verify/edge");
report(!edgeVerify.verifyMandate(signMandateWithPasskey(c, person.privateKey, { credentialId: "cred-pat", rpId: RP, origin: "https://evil.example" }), passKeys, clock).ok, "passkey: verify/edge refuses one collected at another origin");

// ---- person-key bindings
const bindingInput = { id: "example:bind-edge", schemaVersion: "0.113.0", enroller: { domain: HOST, name: "Example Publisher" }, personId: PAT, householdRef: HH,
  key: { format: "webauthn", kid: "cred-pat", jwk: pjwk, rpId: RP }, identityCheck: { level: "document_and_selfie", at: clock }, issuedAt: clock };
const edgeBinding = await edge.signKeyBinding(bindingInput as never);
report(verifyKeyBinding(edgeBinding, ring, clock).length === 0, "binding: the edge signer's binding verifies in Node", verifyKeyBinding(edgeBinding, ring, clock).join("; "));
report(edgeVerify.verifyKeyBinding(edgeBinding, eRing, clock).length === 0, "binding: and in verify/edge");
const nodeBinding = signKeyBinding(bindingInput as never, ecKey, v.keys.es256.kid, [{ key: ml.secretKey, kid: v.keys.mlDsa65.kid }]);
report(nodeBinding.signature.token.split(".")[1] === edgeBinding.signature.token.split(".")[1], "binding: the edge signer signs the same claims as the node signer");
report(edgeVerify.verifyKeyBinding({ ...edgeBinding, personId: "example:sam" }, eRing, clock).length > 0, "binding: verify/edge refuses a binding changed after signing");
report(await code(() => edge.signKeyBinding({ ...bindingInput, personId: "not an id" } as never)) === "bad-binding", "binding: the edge signer refuses a binding that isn't valid (bad-binding)");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
