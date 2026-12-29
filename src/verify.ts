/**
 * The verifier (0.92.0): the checks a registry runs on what a publisher sends it, imported on their own as
 * `personal-finance-protocol/verify`, so a publisher can test its records, pages and key changes against exactly those
 * checks without reaching into the main entry's `protocol` namespace.
 *
 * It uses node:crypto (KeyObject), as the registry does, so it runs in Node and Bun. A Worker signs with
 * `personal-finance-protocol/signer` instead, which imports nothing from node:. That's why this entry, like
 * `reference` and `registry-data`, has no `workerd` condition.
 */
export {
  checkPublish, verifyRecord, verifyPublished, expandPage, keysFromManifest, hostFromManifest, onPublisherDomain,
  hostedRecordsUrl, hostedRecordList, hostedListing, hostedPage, pageKindIssue, recordIdOf, namespaceOf,
} from "./protocol/registry";
export { RECORD_TYP, PAGE_TYP, publishedRecordClaims, pageClaims, pageEnvelope, pageRoot, recordLeaf } from "./protocol/recordClaims";
export { verifyRegistryIndex } from "./protocol/registryIndex";
export { propertyFactsIssues, normalPropertyFacts, propertyFactsClaims, PROPERTY_FACTS_TYP } from "./protocol/propertyFacts";
export { keyChangeIssues, keyTransition, narrows, hasLivePqKey, publicKeyId, signingSetHash, pinSet, KeyChange, PinnedSet } from "./protocol/keyPinning";
export {
  checkSigned, checkJws, signedIssue, windowIssue, requiredAlgs, keyFromJwk, canonicalB64u, BAD_KEY_HINT,
  PQ_REQUIRED_FROM, PQ_ACCEPTED, type SigningKey, type JwsCheck, type VerifyKey,
} from "./protocol/signatures";
export { verifyLetter } from "./protocol/prequal";
// 0.113.0: a person's signed mandates, a host's attestations and passkey challenges, checked in a Worker as in Node
export { verifyMandate, mandateChallenge, attestationIssue, hostKeyRing, personKeyFromJwk, mandateBasics, type PersonKey, type HostKey } from "./protocol/mandates";
export { verifyKeyBinding } from "./protocol/keyBindings";
export { handoverIssues, handoverSensitiveFields, safePath, handoverClaims, handoverBody, normalHandover, mandateIdOf, HANDOVER_TYP, HandoverPackage, HandoverDocument, type HandoverFiles, type HandoverCheck, type HandoverPackageInput } from "./protocol/handover";   // 0.112.0
// 0.114.0: an instrument watch's crossing, checked against the publisher's signed prices and benchmark
export { instrumentCrossingIssues } from "./protocol/instrumentWatch";
export { crossed, InstrumentCrossing } from "./protocol/watchesSchema";
export { benchmarkMemberOn, endOfDayFigure, InstrumentBenchmark, InstrumentPrice } from "./core/instrument";
// 0.117.0: RFC 9421 request signatures, Web Bot Auth (Ed25519 or P-256) and Standard Webhooks, checked in a Worker as in Node
export { requestKeyFromJwk, verifyRequest, verifyHttpSignature, webBotAuthIssues, signatureAgentUrl, httpMessageSignaturesDirectoryIssues, jwkThumbprint, contentDigest, REQUEST_SIGNATURE_ALGORITHMS, WEB_BOT_AUTH_TAG, HTTP_SIGNATURES_DIRECTORY_PATH, HTTP_SIGNATURES_DIRECTORY_MEDIA_TYPE, type RequestJwk, type DirectoryKey } from "./protocol/security";
export { verifyWebhook } from "./protocol/webhookSig";
export { verifyAttribution } from "./protocol/attribution";
export { verifyVouch, Vouch, type SignedVouch } from "./protocol/vouch";
export { PrequalLetter } from "./protocol/prequal";
// 0.116.0: a registry's signed key-change notice, checked where it arrives (a Worker included)
export { verifyRegistryNotice, registryNoticeIssues, RegistryKeyNotice, REGISTRY_AGENT_ID, REGISTRY_DELIVERY_KEYS_URL, type DeliveryKey, type NoticeRequest, type RegistryNoticeCheck, type RegistryNoticeOptions } from "./protocol/registryNotice";
export { quoteSignatureIssues, quoteClaims, quoteBody, normalQuote, QUOTE_TYP, type QuoteToSign } from "./protocol/quoteSignature";
export { evidenceSignatureIssues, evidenceIssues } from "./protocol/signing";
export { unsafeTextIssues } from "./core/primitives";
export { canonicalJson, canonicalHash } from "./core/canonical";
export { validateRecord, RECORD_KINDS, type ValidateResult, type ValidateRecordResult, type RecordKind, type RecordOf, type RecordInputOf } from "./validate";
export { validateWith, type ValidateWithResult } from "./validateWith";
