/**
 * The schemas from keyBindings.ts (0.102.0), with nothing from node:, so personal-finance-protocol/schemas loads them in a
 * Worker or browser. keyBindings.ts re-exports them.
 */
import { z } from "zod";
import { canonicalHash } from "../core/canonical";
import { Hostname, IsoDateTime, RecordId, SchemaVersion } from "../core/primitives";
import { didIssue, didWebOnEnrollerDomain, isDid } from "./didSchema";
import { JwsMandate, Cosignatures } from "./jws";
import { EcJwk } from "./jwk";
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
export type PersonKeyBindingInput = z.input<typeof PersonKeyBinding>;

// 0.113.0: here, with no node: import, so the edge signer signs a binding as signKeyBinding does
/** The binding as signed: everything but its signatures. */
export const bindingBody = (b: Omit<PersonKeyBindingT, "signature" | "cosignatures">) => ({ ...b, signature: undefined, cosignatures: undefined });
/** The claims an enroller signs over a binding (pf-binding+jwt). */
export const bindingClaims = (b: Omit<PersonKeyBindingT, "signature" | "cosignatures">) => ({ typ: "pf-person-key-binding", id: b.id, personId: b.personId, hash: canonicalHash(bindingBody(b)) });
