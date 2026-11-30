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
import { createHash, createSign, KeyObject, createPublicKey } from "node:crypto";
import { Hostname, IsoDateTime, RecordId, SchemaVersion } from "../core/primitives";
import { JwsMandate, canonicalHash, canonicalJson, mandateChallenge, type MandateClaimsT, type PersonKey } from "./mandates";
import { RecordKey } from "./registryRecords";
import { signEs256 } from "./es256";
import { EcJwk, verifyWith, windowIssue } from "./signatures";
import type { SigningKey } from "./registry";

export const IDENTITY_CHECKS = ["none", "email_verified", "phone_verified", "bank_account_verified", "document_and_selfie", "in_person"] as const;

export const PersonKeyBinding = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  enroller: z.object({ domain: Hostname, institutionId: RecordId.optional(), name: z.string().min(1) }),
  personId: RecordId,
  householdRef: z.string().min(1),
  key: z.object({
    format: z.enum(["webauthn-es256", "jws-es256"]),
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
}).superRefine((b, ctx) => {
  if (b.key.format === "webauthn-es256" && !b.key.rpId) ctx.addIssue({ code: "custom", path: ["key", "rpId"], message: "a passkey names its relying party" });
  if (b.key.format === "jws-es256" && (b.key.rpId || b.key.origins)) ctx.addIssue({ code: "custom", path: ["key"], message: "only a passkey has a relying party and origins" });
});
export type PersonKeyBindingT = z.infer<typeof PersonKeyBinding>;

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const bindingClaims = (b: Omit<PersonKeyBindingT, "signature">) => ({ typ: "pf-person-key-binding", id: b.id, personId: b.personId, hash: canonicalHash({ ...b, signature: undefined }) });

/** The enroller signs a binding with a key its own domain lists. */
export function signKeyBinding(b: Omit<z.input<typeof PersonKeyBinding>, "signature">, key: KeyObject, kid: string): PersonKeyBindingT {
  const normal = PersonKeyBinding.parse({ ...b, signature: { format: "jws-es256", token: "pending" } });
  const h = b64u(JSON.stringify({ alg: "ES256", typ: "pf-binding+jwt", kid })), c = b64u(JSON.stringify(bindingClaims(normal)));
  return { ...normal, signature: { format: "jws-es256", token: `${h}.${c}.${b64u(signEs256(`${h}.${c}`, key))}` } };
}

/**
 * Problems with a binding: signed by a key of the enroller's domain that was valid at `keysValidAt` (default `at`),
 * unaltered, and (if `at` is given) neither revoked nor expired then. A registry taking in a revocation checks the
 * enroller's key now, without `at`: the revocation is what it's recording.
 */
export function verifyKeyBinding(input: unknown, enrollerKeys: Record<string, SigningKey> | undefined, at?: string, keysValidAt: string | undefined = at): string[] {
  const parsed = PersonKeyBinding.safeParse(input);
  if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  const b = parsed.data;
  if (!enrollerKeys) return [`no keys on file for the enroller ${b.enroller.domain}`];
  const [h, c, s] = b.signature.token.split(".");
  try {
    const header = JSON.parse(Buffer.from(h, "base64url").toString()), entry = enrollerKeys[header.kid];
    if (!entry || header.alg !== "ES256") return [`the binding isn't signed with a key of ${b.enroller.domain}`];
    const w = keysValidAt ? windowIssue(entry, header.kid, keysValidAt) : undefined;
    if (w) return [`the enroller's ${w}`];
    if (!verifyWith("ES256", `${h}.${c}`, Buffer.from(s, "base64url"), entry instanceof KeyObject ? entry : entry.key)) return ["the binding's signature doesn't verify"];
    if (JSON.parse(Buffer.from(c, "base64url").toString()).hash !== bindingClaims(b).hash) return ["the binding changed after the enroller signed it"];
  } catch { return ["the binding's signature is malformed"]; }
  if (at && b.revokedAt && b.revokedAt <= at) return [`the binding was revoked at ${b.revokedAt}`];
  if (at && b.validUntil && b.validUntil <= at) return [`the binding expired at ${b.validUntil}`];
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
  return { format: "webauthn-es256" as const, claims: b64u(canonicalJson(claims)), credentialId: o.credentialId, authenticatorData: b64u(authenticatorData), clientDataJSON: b64u(clientDataJSON), signature: b64u(signature) };
}
