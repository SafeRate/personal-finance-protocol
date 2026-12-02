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
}).superRefine((b, ctx) => {
  if (b.key.format === "webauthn" && !b.key.rpId) ctx.addIssue({ code: "custom", path: ["key", "rpId"], message: "a passkey names its relying party" });
  if (b.key.format === "jws" && (b.key.rpId || b.key.origins)) ctx.addIssue({ code: "custom", path: ["key"], message: "only a passkey has a relying party and origins" });
});
export type PersonKeyBindingT = z.infer<typeof PersonKeyBinding>;

/** The binding as signed: everything but its signatures. */
const bindingBody = (b: Omit<PersonKeyBindingT, "signature" | "cosignatures">) => ({ ...b, signature: undefined, cosignatures: undefined });
const bindingClaims = (b: Omit<PersonKeyBindingT, "signature" | "cosignatures">) => ({ typ: "pf-person-key-binding", id: b.id, personId: b.personId, hash: canonicalHash(bindingBody(b)) });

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
export function verifyKeyBinding(input: unknown, enrollerKeys: Record<string, SigningKey> | undefined, at?: string, keysValidAt: string = at ?? new Date().toISOString()): string[] {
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
  return [];
}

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
