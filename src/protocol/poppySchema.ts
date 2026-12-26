/**
 * The schemas from poppy.ts (0.102.0), with nothing from node:, so personal-finance-protocol/schemas loads them in a
 * Worker or browser. poppy.ts re-exports them.
 */
import { z } from "zod";
import { HttpsUrl } from "../core/primitives";
import { MandateClaims, SignedMandate } from "./mandatesSchema";
/** The extension's name and version, as Poppy writes them: a domain this protocol controls, then a path. */
export const POPPY_MANDATE_EXTENSION = "personalfinanceprotocol.org/mandate";
export const POPPY_MANDATE_VERSION = "1";
/** The HTTP header that carries a signed mandate beside Poppy-Approval on an API call: base64url of the mandate's JSON. */
export const PFP_MANDATE_HEADER = "PFP-Mandate";

/** The provider's entry under "extensions" in its poppy.json: which mandate formats it takes, and its PFP manifest. */
export const PoppyMandateExtensionEntry = z.object({
  version: z.literal(POPPY_MANDATE_VERSION),
  formats: z.array(z.enum(["jws", "webauthn", "host-attested"])).min(1),
  /** The provider's PFP manifest, where its keys and mandate rules are. https, as Poppy requires of every URL in poppy.json. */
  manifest: HttpsUrl,
});

/**
 * The extension's content, as Poppy requires every extension to publish a schema for: in an operation's terms, the
 * claims to sign; in an approval or a conversation message, the signed mandate. One or the other, never both.
 */
export const PoppyMandateContent = z.union([
  z.object({ claims: MandateClaims }).strict(),
  z.object({ mandate: SignedMandate }).strict(),
]);
export type PoppyMandateContent = z.infer<typeof PoppyMandateContent>;
export type PoppyMandateExtensionEntry = z.infer<typeof PoppyMandateExtensionEntry>;
