/**
 * Person keys: which key speaks for which person, and who says so.
 *
 * A passkey proves the person was present, but a provider trusts that a key belongs to Pat only because whoever
 * enrolled it says so. So the enroller signs a binding, a person-key-binding record: the key (a passkey's credential,
 * or a raw P-256 key), the person and household, the relying party and the origins allowed to collect signatures, the
 * identity check behind it, and when. Bindings can be superseded and revoked. A binding links a person to a household,
 * so it isn't published to a public registry: it travels with the mandates it vouches for, and the enroller answers for
 * its status. Every new or revoked binding is announced on every channel the person has, so a key bound by anyone
 * else is loud.
 *
 * A passkey is bound to one relying party (its rpId, a domain). Only that domain, or origins it lists (WebAuthn related
 * origins), can collect its signatures; other agents hand the person off to the enroller's page to sign.
 */
import { z } from "zod";
import { createHash, createSign, type KeyObject, createPublicKey } from "node:crypto";
import { Hostname, IsoDateTime, RecordId, SchemaVersion, zodIssues } from "../core/primitives";
import { didIssue, didProofIssues, didWebOnEnrollerDomain, isDid, withinRecoveryWindow, type DidProofClaims, type ResolvedDid } from "./did";
import { JwsMandate, canonicalHash, canonicalHashMatches, canonicalJson, mandateChallenge, type MandateClaimsT, type PersonKey } from "./mandates";
import { b64u } from "./es256";
import { EcJwk, checkSigned, signClaims, signedIssue, unsignedFields, Cosignatures, type SignKey, type Signer } from "./signatures";
import type { SigningKey } from "./registry";

export const IDENTITY_CHECKS = ["none", "email_verified", "phone_verified", "bank_account_verified", "document_and_selfie", "in_person"] as const;

export const PersonKeyBinding = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  enroller: z.object({ domain: Hostname, institutionId: RecordId.optional(), name: z.string().min(1) }),
  personId: RecordId,
  householdRef: z.string().min(1),
  key: z.object({
    format: z.enum(["webauthn", "jws"]),
    kid: z.string().min(1),                             // a passkey's credential id, or a key id
    jwk: EcJwk,                                          // passkeys and person keys are ES256
    rpId: Hostname.optional(),                          // a passkey's relying party
    origins: z.array(z.url()).optional(),               // where its signatures may be collected (default https://<rpId>)
  }),
  identityCheck: z.object({ level: z.enum(IDENTITY_CHECKS), at: IsoDateTime.optional(), method: z.string().optional() }),
  issuedAt: IsoDateTime,
  validUntil: IsoDateTime.optional(),
  supersedes: RecordId.optional(),                      // the binding this one replaces
  revokedAt: IsoDateTime.optional(),
  signature: JwsMandate,                                // the enroller's JWS over the binding
  /**
   * More signatures by the enroller over the same claims, with other keys (a hybrid record: ES256 and ML-DSA). Every
   * one must verify, and an enroller whose keyring requires ML-DSA must have signed with it here or in `signature`.
   */
  cosignatures: Cosignatures.optional(),
  /**
   * For a person identified by a DID (0.74.0): a JWS by the DID's `pfp_custodian` key over the binding (src/protocol/did.ts),
   * so only the DID's custodian can vouch for keys under it. The enroller's signature covers it.
   */
  didProof: z.string().min(1).optional(),
}).superRefine((b, ctx) => {
  // A DID person id gets every DID check whatever schemaVersion the binding states (0.74.1): a security check never
  // rests on a version the signer chose, or a binding marked 0.73.0 could vouch for a DID without its custodian.
  if (isDid(b.personId)) {
    const bad = didIssue(b.personId);
    if (bad) ctx.addIssue({ code: "custom", path: ["personId"], message: bad });
    else if (didWebOnEnrollerDomain(b.personId, b.enroller.domain)) ctx.addIssue({ code: "custom", path: ["personId"], message: "a did:web on the enroller's own domain names the custodian forever and can't move with the person: use did:plc" });
    if (!b.didProof && !b.revokedAt) ctx.addIssue({ code: "custom", path: ["didProof"], message: "a binding for a DID carries a didProof by the DID's custodian key" });
  } else if (b.didProof) ctx.addIssue({ code: "custom", path: ["didProof"], message: "only a binding for a person identified by a DID carries a didProof" });
  if (b.key.format === "webauthn" && !b.key.rpId) ctx.addIssue({ code: "custom", path: ["key", "rpId"], message: "a passkey names its relying party" });
  if (b.key.format === "jws" && (b.key.rpId || b.key.origins)) ctx.addIssue({ code: "custom", path: ["key"], message: "only a passkey has a relying party and origins" });
});
export type PersonKeyBinding = z.infer<typeof PersonKeyBinding>;
export type PersonKeyBindingT = z.infer<typeof PersonKeyBinding>;

/** The binding as signed: everything but its signatures. */
const bindingBody = (b: Omit<PersonKeyBindingT, "signature" | "cosignatures">) => ({ ...b, signature: undefined, cosignatures: undefined });
const bindingClaims = (b: Omit<PersonKeyBindingT, "signature" | "cosignatures">) => ({ typ: "pf-person-key-binding", id: b.id, personId: b.personId, hash: canonicalHash(bindingBody(b)) });

/** What a DID's custodian signs for a binding: the binding without its signatures or the proof itself. */
export const didProofClaims = (b: Omit<z.input<typeof PersonKeyBinding>, "signature" | "cosignatures" | "didProof">): DidProofClaims => ({
  typ: "pf-did-proof", did: b.personId, bindingId: b.id, enroller: b.enroller.domain,
  bindingHash: canonicalHash({ ...b, signature: undefined, cosignatures: undefined, didProof: undefined }),
});

/** The enroller signs a binding with a key its own domain lists (ES256 or ML-DSA); `also` cosigns it with more keys. */
export function signKeyBinding(b: Omit<z.input<typeof PersonKeyBinding>, "signature">, key: SignKey, kid: string, also: Signer[] = []): PersonKeyBindingT {
  const { cosignatures: _, ...normal } = PersonKeyBinding.parse({ ...b, signature: { format: "jws", token: "pending" }, cosignatures: undefined });
  return { ...normal, ...signClaims("pf-binding+jwt", bindingClaims(normal), { key, kid }, also) };
}

/**
 * Problems with a binding: signed by a key of the enroller's domain that was valid at `keysValidAt` (default `at`),
 * unaltered, and (if `at` is given) neither revoked nor expired then. A registry taking in a revocation checks the
 * enroller's key now, without `at`: the revocation is what it's recording.
 */
export function verifyKeyBinding(input: unknown, enrollerKeys: Record<string, SigningKey> | undefined, at?: string, keysValidAt: string = at ?? new Date().toISOString(), did?: ResolvedDid): string[] {
  const parsed = PersonKeyBinding.safeParse(input);
  if (!parsed.success) return zodIssues(parsed.error);
  const b = parsed.data;
  const extra = unsignedFields(input, b);   // the schema drops unknown members: none can ride along unsigned
  if (extra.length) return [`the binding carries fields the enroller's signature doesn't cover (${extra.join(", ")})`];
  if (!enrollerKeys) return [`no keys on file for the enroller ${b.enroller.domain}`];
  const r = checkSigned({ format: "jws", token: b.signature.token }, b.cosignatures, enrollerKeys, keysValidAt, `${b.enroller.domain}'s`, "pf-binding+jwt");
  if (!r.ok) return [signedIssue(r.issue, "the binding", b.enroller.domain, "the enroller's")];
  if (!canonicalHashMatches(r.primary.claims.hash, bindingBody(b))) return ["the binding changed after the enroller signed it"];
  if (at && b.revokedAt && Date.parse(b.revokedAt) <= Date.parse(at)) return [`the binding was revoked at ${b.revokedAt}`];
  if (at && b.validUntil && Date.parse(b.validUntil) <= Date.parse(at)) return [`the binding expired at ${b.validUntil}`];
  return didBindingIssues(b, did, at, keysValidAt);
}

/**
 * Problems with a binding's DID (0.74.0), against the DID as the verifier resolved it. A revocation needs no proof: the
 * enroller that made a binding can always withdraw it, even after it has handed the DID to another custodian.
 */
export function didBindingIssues(b: PersonKeyBindingT, did: ResolvedDid | undefined, at?: string, checkedAt?: string): string[] {
  // 0.89.0: only a binding already revoked when it's checked is exempt; one whose revokedAt is still to come is in force
  // then, so it needs its DID's proof like any other (or a revokedAt far off would vouch for a key with no proof at all)
  if (!isDid(b.personId) || revokedBy(b, at)) return [];
  if (!did) return [`resolve ${b.personId} first (resolveDid) and check the binding against what it says`];
  // resolved before the binding was made, the DID may have named another custodian key since: resolve it again. 0.89.0:
  // judged by the later of the binding's issuedAt and the verifier's own clock, so a backdated issuedAt can't let a
  // stale resolution through
  const since = Math.max(Date.parse(b.issuedAt), checkedAt ? Date.parse(checkedAt) : -Infinity);
  // 0.91.0: a time that isn't one fails closed, rather than comparing false and passing a stale resolution
  if (!Number.isFinite(since) || Number.isNaN(Date.parse(did.resolvedAt))) return [`${b.personId} was resolved at ${did.resolvedAt}, which can't be judged against ${checkedAt ?? b.issuedAt}: resolve it again`];
  if (Date.parse(did.resolvedAt) < since - 5 * 60_000) return [`${b.personId} was resolved at ${did.resolvedAt}, before ${new Date(since).toISOString()}: resolve it again`];
  if (did.did !== b.personId) return [`the DID resolved is ${did.did}, not the binding's ${b.personId}`];
  if (did.tombstoned) return [`${b.personId} was deactivated: it takes no new bindings`];
  const { signature: _s, cosignatures: _c, didProof, ...rest } = b;
  return didProofIssues(didProof, didProofClaims(rest), did.custodianKey);
}

/**
 * Whether a binding's DID changed less than 72 hours before the verifier checked it, when a key that ranked above the
 * custodian's could still undo the change (did:plc only). Such a binding is accepted provisionally and checked again
 * once the window has passed.
 */
export const didBindingProvisional = (b: PersonKeyBindingT, did: ResolvedDid | undefined, at: string) =>
  isDid(b.personId) && !revokedBy(b, at) && !!did && withinRecoveryWindow(did, at);

/** Whether a binding is revoked as of `at`; with no `at` (a registry taking in a revocation), whether it carries revokedAt at all. */
const revokedBy = (b: PersonKeyBindingT, at?: string) => !!b.revokedAt && (!at || Date.parse(b.revokedAt) <= Date.parse(at));

/** The person key a valid binding vouches for, keyed by its kid (a passkey's credential id). */
export function personKeyFromBinding(b: PersonKeyBindingT): [string, PersonKey] {
  return [b.key.kid, { key: createPublicKey({ key: b.key.jwk, format: "jwk" }), personId: b.personId, householdRef: b.householdRef, format: b.key.format,
    ...(b.key.rpId ? { rpId: b.key.rpId } : {}), ...(b.key.origins ? { origins: b.key.origins } : {}), bindingId: b.id }];
}

/**
 * A software authenticator, for tests and reference only: it produces what a browser's navigator.credentials.get()
 * returns for a passkey, over a mandate's challenge. Real passkeys sign on the person's device.
 */
export function signMandateWithPasskey(claims: MandateClaimsT, privateKey: KeyObject, o: { credentialId: string; rpId: string; origin: string; userVerified?: boolean }) {
  const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: mandateChallenge(claims), origin: o.origin, crossOrigin: false }));
  const flags = 0x01 | (o.userVerified === false ? 0 : 0x04);
  const authenticatorData = Buffer.concat([createHash("sha256").update(o.rpId).digest(), Buffer.from([flags]), Buffer.from([0, 0, 0, 1])]);
  const signature = createSign("SHA256").update(Buffer.concat([authenticatorData, createHash("sha256").update(clientDataJSON).digest()])).sign(privateKey);   // DER, as WebAuthn returns
  return { format: "webauthn" as const, claims: b64u(canonicalJson(claims)), credentialId: o.credentialId, authenticatorData: b64u(authenticatorData), clientDataJSON: b64u(clientDataJSON), signature: b64u(signature) };
}
