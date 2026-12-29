/**
 * The edge signer (0.80.1): signs published records, pages of them (0.82.0), property facts and (0.104.0) quotes, hybrid (ES256 and
 * ML-DSA), in any runtime with Web Crypto, a Cloudflare Worker included, without nodejs_compat. It imports nothing from
 * node: and no Buffer.
 *
 *   import { createEdgeSigner, kidsFromManifest } from "personal-finance-protocol/signer";
 *   const signer = await createEdgeSigner(kidsFromManifest(secrets, manifest.recordKeys), manifest.recordKeys);
 *   const published = await signer.signRecord({ kind: "instrument-price", record, publisherId, publishedAt });
 *
 * The guardrails, the key checks and the error codes are in signer/core.ts. This entry adds property facts, read
 * through their schema (zod) so the hash matches what propertyFactsIssues expects. A publisher that signs only records
 * and pages imports `personal-finance-protocol/signer/records` instead, which carries no zod (0.92.0).
 */
import { createEdgeSigner as createRecordSigner, SignerError, type RecordSigner, type EdgeSignerKeys, type PublishedKey } from "./core";
import { propertyFactAttributeProblems, type AttributeDef } from "../protocol/propertyFactAttributes";
import { normalPropertyFacts, propertyFactsClaims, PROPERTY_FACTS_TYP, type PropertyFactsT, type PropertyFactsInput } from "../protocol/propertyFactsRecord";
import { normalQuote, quoteClaims, QUOTE_TYP, type QuoteToSign } from "../protocol/quoteClaims";
import type { Quote } from "../core/quote";
import { normalHandover, handoverClaims, HANDOVER_TYP, type HandoverPackage, type HandoverPackageInput } from "../protocol/handoverSchema";
import { MandateClaims, HostAttestation, attestationIssue, type HostAttestedMandate, type MandateClaimsT, type HostAttestationT } from "../protocol/mandatesSchema";
import { PersonKeyBinding, bindingClaims, type PersonKeyBindingT, type PersonKeyBindingInput } from "../protocol/keyBindingsSchema";
import { PrequalLetter, type PrequalLetterT } from "../protocol/prequalSchema";
import { letterClaims, LETTER_TYP } from "../protocol/letterClaims";
import { Attribution, type AttributionT } from "../core/attribution";
import { attributionClaims, ATTRIBUTION_TYP } from "../protocol/attributionClaims";
import { Vouch, VOUCH_TYP } from "../protocol/vouchSchema";
import { canonicalJson } from "../core/canonical";
import { payloadSigners } from "./internal";
import type { z } from "zod";

export * from "./core";
export { propertyFactsClaims, normalPropertyFacts, PROPERTY_FACTS_TYP, PropertyFacts, PropertyFact, MATCH_PRECISION, type PropertyFactsT, type MatchPrecision, type PropertyFactsInput } from "../protocol/propertyFactsRecord";
export { quoteClaims, quoteBody, normalQuote, QUOTE_TYP, type QuoteToSign } from "../protocol/quoteClaims";
export { handoverClaims, handoverBody, normalHandover, handoverSensitiveFields, mandateIdOf, HANDOVER_TYP, HandoverPackage, HandoverDocument, type HandoverPackageInput } from "../protocol/handoverSchema";   // 0.112.0
export { letterClaims, LETTER_TYP } from "../protocol/letterClaims";   // 0.117.0
export { attributionClaims, ATTRIBUTION_TYP } from "../protocol/attributionClaims";
export { Vouch, VOUCH_TYP, VOUCH_METHODS } from "../protocol/vouchSchema";
export { createRequestSigner, signWebhook, type RequestSigner, type RequestSigningKey } from "./requests";
export { propertyFactAttributeIssues, propertyFactAttributeProblems, REGISTERED_ATTRIBUTES, type AttributeDef, type AttributeProblem } from "../protocol/propertyFactAttributes";

export interface EdgeSigner extends RecordSigner {
  /**
   * Signs property facts, as signPropertyFacts does: read through the schema first, defaults filled in, so the hash
   * matches. 0.95.0: each fact must name a registered attribute with a value of its type (`bad-attribute` otherwise)
   * and, from 0.96.0, one of its listed values (`unregistered-value` otherwise); pass `attributes` (a newer registry's,
   * or this one's widened by a value its authority added) to sign those.
   */
  signPropertyFacts(r: PropertyFactsInput, opts?: { attributes?: readonly AttributeDef[] }): Promise<PropertyFactsT>;
  /**
   * Signs a quote (0.104.0), as signQuote does: read through the schema first, defaults filled in, so the hash matches
   * what quoteSignatureIssues checks. The signer is the provider the quote names; a quote that doesn't parse is a
   * SignerError `bad-quote`. A signed quote isn't a published record and never goes to a registry.
   */
  signQuote(q: QuoteToSign): Promise<Quote>;
  /**
   * Signs a custodian handover package (0.112.0), as signHandover does: read through the schema first, defaults filled
   * in, so the hash matches what handoverIssues checks. The signer is the exporting custodian the package names; a
   * package that doesn't parse is a SignerError `bad-handover`. Never published: it goes only to the receiving custodian.
   */
  signHandover(p: HandoverPackageInput): Promise<HandoverPackage>;
  /**
   * Signs a host-attested consent (0.113.0), as signHostAttested does in Node: the host signs, as itself, that the
   * person did this in its signed-in session, ES256 with an ML-DSA cosignature (pf-attested+jwt). The signer's keys are
   * the host's, listed in its manifest. Claims or an attestation that don't parse, or that verifyMandate would refuse
   * together (attestationIssue: an intent mandate, a present person the attestation doesn't show, a stale attestation, a
   * sensitive share without a fresh step-up), are a SignerError `bad-attestation`.
   */
  signHostAttested(claims: MandateClaimsT, attestation: HostAttestationT): Promise<HostAttestedMandate>;
  /**
   * Signs a person-key binding (0.113.0), as signKeyBinding does in Node: the enroller vouches that a passkey or key
   * belongs to a person (pf-binding+jwt), hybrid. A binding that doesn't parse is a SignerError `bad-binding`.
   */
  signKeyBinding(b: Omit<PersonKeyBindingInput, "signature" | "cosignatures">): Promise<PersonKeyBindingT>;
  /**
   * Signs a prequalification or preapproval letter (0.117.0), as signLetter does in Node: read through the schema, then
   * pf-letter+jwt over letterClaims, hybrid. The signer is the provider the letter names, or its managed host when the
   * letter names one in `host` and the provider's manifest lets the host sign letters. A letter that doesn't parse is a
   * SignerError `bad-letter`.
   */
  signLetter(l: Omit<z.input<typeof PrequalLetter>, "signature" | "cosignatures">): Promise<PrequalLetterT>;
  /**
   * Signs an attribution for a subject (a request, application or action) (0.117.0), as signAttribution does in Node:
   * pf-attribution+jwt over attributionClaims, hybrid. The signer is the originating publisher. An attribution that
   * doesn't parse, or a subject that isn't a string, is a SignerError `bad-attribution`.
   */
  signAttribution(a: z.input<typeof Attribution>, subject: string): Promise<AttributionT>;
  /**
   * Signs a host's vouch for a provider it hosts (0.117.0), as signVouch does in Node: pf-vouch+jwt over the vouch's
   * canonical JSON, the signature a bare JWS and the ML-DSA one a cosignature, for POST /v1/registry/publishers/vouched.
   * The signer's keys are the host's. A vouch that doesn't parse is a SignerError `bad-vouch`.
   */
  signVouch(v: z.input<typeof Vouch>): Promise<z.output<typeof Vouch> & { signature: string; cosignatures: { format: "jws"; token: string }[] }>;
}

/**
 * A hybrid signer for a publisher or data service, property facts included. `published` is the manifest's recordKeys:
 * each key must be listed there under its kid, with the same public key, valid now. `now` is for tests.
 */
export async function createEdgeSigner(keys: EdgeSignerKeys, published: readonly PublishedKey[], opts: { now?: () => Date } = {}): Promise<EdgeSigner> {
  const s = await createRecordSigner(keys, published, opts);
  return {
    ...s,
    async signPropertyFacts(r, o) {
      const normal = normalPropertyFacts(r);
      const bad = propertyFactAttributeProblems(normal.facts, o?.attributes, normal.schemaVersion);
      // 0.96.0: a registered attribute with an unlisted value has its own code, so a caller can tell a registry that's
      // behind the authority an attribute mirrors (sign with a wider `attributes` list) from a malformed fact
      if (bad.length && bad.every((b) => b.kind === "unregistered-value")) throw new SignerError("unregistered-value", `a fact's value isn't one its registered attribute lists: ${bad.map((b) => b.message).join("; ").slice(0, 600)}`);
      if (bad.length) throw new SignerError("bad-attribute", `property facts name an attribute the registry doesn't have, or a value of the wrong type: ${bad.map((b) => b.message).join("; ").slice(0, 600)}`);
      return { ...normal, ...(await s.signClaims(PROPERTY_FACTS_TYP, propertyFactsClaims(normal))) };
    },
    async signQuote(q) {
      let normal: ReturnType<typeof normalQuote>;
      try { normal = normalQuote(q); } catch (e) { throw new SignerError("bad-quote", `the quote isn't valid: ${String((e as Error).message).slice(0, 600)}`); }
      return { ...normal, ...(await s.signClaims(QUOTE_TYP, quoteClaims(normal))) };
    },
    async signHandover(p) {
      let normal: ReturnType<typeof normalHandover>;
      try { normal = normalHandover(p); } catch (e) { throw new SignerError("bad-handover", `the handover package isn't valid: ${String((e as Error).message).slice(0, 600)}`); }
      return { ...normal, ...(await s.signClaims(HANDOVER_TYP, handoverClaims(normal))) };
    },
    async signHostAttested(claims, attestation) {
      const c = MandateClaims.safeParse(claims), a = HostAttestation.safeParse(attestation);
      if (!c.success || !a.success) throw new SignerError("bad-attestation", `the ${!c.success ? "consent's claims" : "attestation"} aren't valid: ${String((!c.success ? c.error : a.error!).message).slice(0, 600)}`);
      const issue = attestationIssue(c.data, a.data);
      if (issue) throw new SignerError("bad-attestation", issue);
      // signed as Node signs it: the claims and attestation as given (a passkey's challenge, too, is over the claims as signed)
      const { signature, cosignatures } = await s.signClaims("pf-attested+jwt", { claims, attestation });
      return { format: "host-attested", token: signature.token, cosignatures: cosignatures.map((x) => x.token) };
    },
    async signKeyBinding(b) {
      let parsed: PersonKeyBindingT;
      try { parsed = PersonKeyBinding.parse({ ...b, signature: { format: "jws", token: "pending" }, cosignatures: undefined }); }
      catch (e) { throw new SignerError("bad-binding", `the binding isn't valid: ${String((e as Error).message).slice(0, 600)}`); }
      const { cosignatures: _c, ...normal } = parsed;
      return { ...normal, ...(await s.signClaims("pf-binding+jwt", bindingClaims(normal))) } as PersonKeyBindingT;
    },
    async signLetter(l) {
      let normal: PrequalLetterT;
      try { normal = PrequalLetter.parse({ ...l, signature: { format: "jws", token: "pending" }, cosignatures: undefined }); }
      catch (e) { throw new SignerError("bad-letter", `the letter isn't valid: ${String((e as Error).message).slice(0, 600)}`); }
      const { cosignatures: _c, ...rest } = normal;
      return { ...rest, ...(await s.signClaims(LETTER_TYP, letterClaims(normal))) } as PrequalLetterT;
    },
    async signAttribution(a, subject) {
      const p = Attribution.safeParse(a);
      if (!p.success || typeof subject !== "string" || !subject) throw new SignerError("bad-attribution", !p.success ? `the attribution isn't valid: ${String(p.error.message).slice(0, 600)}` : "an attribution is signed for a subject (a request, application or action id)");
      const { signature: _s, cosignatures: _c, ...rest } = p.data;
      return { ...rest, ...(await s.signClaims(ATTRIBUTION_TYP, attributionClaims(p.data, subject))) } as AttributionT;
    },
    async signVouch(v) {
      const p = Vouch.safeParse(v);
      if (!p.success) throw new SignerError("bad-vouch", `the vouch isn't valid: ${String(p.error.message).slice(0, 600)}`);
      // as Node's signVouch: the vouch's canonical JSON, under {typ, kid, alg}
      const signed = await payloadSigners.get(s)!(VOUCH_TYP, canonicalJson(p.data), (alg, kid) => ({ typ: VOUCH_TYP, kid, alg }));
      return { ...p.data, signature: signed.signature.token, cosignatures: signed.cosignatures };
    },
  };
}
