/**
 * `personal-finance-protocol/verify/webcrypto` (1.0.0): checking signed requests and webhooks on Web Crypto alone, for a
 * Worker that wants no curve code in its bundle. The async twins of /verify/edge/requests: the same checks
 * (protocol/httpSigBase), with the bytes verified by crypto.subtle (ECDSA P-256, Ed25519, HMAC-SHA256). No node:, no
 * @noble and no zod; the build refuses it if any creeps in.
 */
export {
  verifyRequestAsync, verifyHttpSignatureAsync, webBotAuthIssuesAsync, verifyWebhookAsync, contentDigestAsync, jwkThumbprintAsync,
  type WebCryptoRequestKey,
} from "./protocol/httpSigWebCrypto";
export { signatureAgentUrl, REQUEST_SIGNATURE_ALGORITHMS, WEB_BOT_AUTH_TAG, type RequestJwk, type DirectoryKey, type RequestSignatureAlg } from "./protocol/httpSigBase";
