/**
 * Who may call what, and proof of who called.
 *  - Roles and scopes: each operation names the roles allowed to call it and the OAuth scope it needs. Servers also
 *    check ownership: a shopper's agent acts only for its household; a provider only on its own applications.
 *  - Request signatures: RFC 9421 HTTP Message Signatures (ecdsa-p256-sha256, or ed25519 for edge interop) over the
 *    method, path, content digest (RFC 9530), agent id, and idempotency key, with a creation time to stop replays.
 *  - Web Bot Auth: the same signatures with tag="web-bot-auth", a Signature-Agent header naming the operator's key
 *    directory, and that directory (/.well-known/http-message-signatures-directory), so a CDN or website that checks
 *    bot signatures can check a PFP agent's.
 */
import { createHash, createPublicKey, sign as nodeSign, verify as nodeVerify, type KeyObject } from "node:crypto";
import { signEs256, verifyEs256, keyObjectAlg } from "./es256";   // 0.118.0: not ./signatures, so request signatures carry no zod
import { authorityOf, signatureBase, prepareRequestSignature, finishRequestSignature, parseSignature, preVerifyIssue, httpSignaturePrecheck, requestPrecheck, webBotAuthPrecheck,
  isRequestJwk, thumbprintInput, REQUEST_SIGNATURE_ALGORITHMS, WEB_BOT_AUTH_TAG, type Req, type Parsed, type SignOptions, type RequestJwk, type DirectoryKey, type RequestSignatureAlg } from "./httpSigBase";
export { COVERED, prepareRequestSignature, finishRequestSignature, signatureAgentUrl, REQUEST_SIGNATURE_ALGORITHMS, WEB_BOT_AUTH_TAG, type SignOptions, type RequestJwk, type DirectoryKey, type RequestSignatureAlg } from "./httpSigBase";
import type { OperationName } from "./protocol";

/**
 * "shopper" covers the person and the agent acting for them. "publisher" is a shopping service for personal finance products, or a registry. "participant" is a party to a shopper's transaction (a
 * real estate agent, a settlement agent, a closing attorney): it sees only what the buyers grant it. "service" (0.75.0) is a data or
 * verification service, identified by its domain: a signing service, and identity, credit, income and property data services. It
 * submits what it signed and nothing else.
 *
 * There's no regulator role. A lender's compliance staff are the provider, under the finance:audit scope; a
 * regulator gets a signed exam package from the lender when it asks (audit.ts), and never a connection of its own.
 */
export type Role = "shopper" | "provider" | "publisher" | "participant" | "service";
export type Principal = { role: Role; subjectId: string; scopes: string[] };

/**
 * open: anyone may call it without credentials (registry reads, so records can be read and mirrored freely).
 * humanOnly (0.103.0): the act is the person's own. The call carries what they signed for it, present, and an agent
 * may carry that but never make the call on its own say-so: an MCP client asks the person before calling it.
 */
export const OPERATION_ACCESS: Record<OperationName, { roles: Role[]; scope: string; open?: true; humanOnly?: true }> = {
  search_products: { roles: ["shopper", "publisher"], scope: "finance:read", open: true },   // the anonymous tier: never behind sign-in
  estimate: { roles: ["shopper", "publisher"], scope: "finance:read", open: true },
  create_application: { roles: ["shopper"], scope: "finance:apply" },
  submit_application: { roles: ["shopper"], scope: "finance:apply", humanOnly: true },
  get_application: { roles: ["shopper", "provider"], scope: "finance:read" },
  list_quotes: { roles: ["shopper", "provider"], scope: "finance:read" },
  request_lock: { roles: ["shopper"], scope: "finance:lock", humanOnly: true },
  create_quote_request: { roles: ["shopper", "publisher"], scope: "finance:apply" },
  list_quote_responses: { roles: ["shopper", "publisher"], scope: "finance:read" },
  update_quote_request: { roles: ["shopper", "publisher"], scope: "finance:apply" },
  assign_quote_request: { roles: ["provider"], scope: "finance:respond" },
  list_open_requests: { roles: ["provider"], scope: "finance:respond" },
  list_deliveries: { roles: ["provider"], scope: "finance:respond" },
  submit_quote_response: { roles: ["provider"], scope: "finance:respond" },
  confirm_quote_response: { roles: ["provider"], scope: "finance:respond" },
  release_contact: { roles: ["shopper"], scope: "finance:apply", humanOnly: true },
  get_released_contact: { roles: ["provider"], scope: "finance:respond" },
  open_conditions: { roles: ["provider"], scope: "finance:underwrite" },
  fulfill_request: { roles: ["shopper"], scope: "finance:apply" },
  review_request: { roles: ["provider"], scope: "finance:underwrite" },
  post_message: { roles: ["shopper", "provider"], scope: "finance:message" },
  indicate_intent_to_proceed: { roles: ["shopper"], scope: "finance:apply", humanOnly: true },
  put_provider_profile: { roles: ["provider", "publisher"], scope: "finance:profile" },
  withdraw_intent_to_proceed: { roles: ["shopper"], scope: "finance:apply" },
  revoke_consent: { roles: ["shopper"], scope: "finance:apply" },
  confirm_deletion: { roles: ["provider"], scope: "finance:privacy" },
  find_providers: { roles: ["shopper", "provider", "publisher", "participant", "service"], scope: "finance:read", open: true },
  discover_products: { roles: ["shopper", "provider", "publisher", "participant", "service"], scope: "finance:read", open: true },
  search_instruments: { roles: ["shopper", "provider", "publisher", "participant", "service"], scope: "finance:read", open: true },   // 0.110.0
  search_investment_products: { roles: ["shopper", "provider", "publisher", "participant", "service"], scope: "finance:read", open: true },   // 0.110.0
  set_notifications: { roles: ["shopper", "publisher"], scope: "finance:apply" },
  confirm_forwarded_quote: { roles: ["shopper"], scope: "finance:apply" },
  request_prequalification: { roles: ["shopper"], scope: "finance:apply", humanOnly: true },
  issue_prequalification: { roles: ["provider"], scope: "finance:respond" },
  request_letter: { roles: ["shopper"], scope: "finance:apply" },
  issue_letter: { roles: ["provider"], scope: "finance:respond" },
  verify_letter: { roles: ["shopper", "provider", "publisher", "participant", "service"], scope: "finance:read", open: true },
  request_competing_offer: { roles: ["shopper"], scope: "finance:apply" },
  respond_competing_offer: { roles: ["provider"], scope: "finance:respond" },
  get_competing_offer: { roles: ["shopper", "provider"], scope: "finance:read" },
  // a lender's compliance staff: a provider credential with finance:audit reads the trail and exports for examiners,
  // and can't quote, respond, underwrite or message unless it's also given those scopes
  record_compliance_event: { roles: ["provider"], scope: "finance:underwrite" },
  get_audit_trail: { roles: ["provider"], scope: "finance:audit" },
  export_exam_package: { roles: ["provider"], scope: "finance:audit" },
  request_signatures: { roles: ["provider"], scope: "finance:sign" },
  give_esign_consent: { roles: ["shopper"], scope: "finance:sign", humanOnly: true },
  sign_document: { roles: ["shopper"], scope: "finance:sign", humanOnly: true },
  decline_signature: { roles: ["shopper"], scope: "finance:sign" },
  void_signature_request: { roles: ["provider"], scope: "finance:sign" },
  submit_signature_evidence: { roles: ["provider", "publisher", "service"], scope: "finance:sign" },
  share_documents: { roles: ["shopper"], scope: "finance:apply", humanOnly: true },
  fetch_document: { roles: ["provider", "participant"], scope: "finance:read" },
  list_document_access: { roles: ["shopper"], scope: "finance:read" },
  narrow_document_share: { roles: ["shopper"], scope: "finance:apply" },
  put_transaction: { roles: ["shopper"], scope: "finance:apply" },
  add_milestone: { roles: ["shopper", "provider", "participant"], scope: "finance:participate" },
  grant_participant: { roles: ["shopper"], scope: "finance:apply", humanOnly: true },
  get_transaction: { roles: ["shopper", "participant"], scope: "finance:participate" },
  register_key_binding: { roles: ["publisher"], scope: "finance:apply" },
  create_watch: { roles: ["shopper", "publisher"], scope: "finance:apply" },   // they change state: not under a read scope
  update_watch: { roles: ["shopper", "publisher"], scope: "finance:apply" },
  list_watches: { roles: ["shopper", "publisher"], scope: "finance:read" },
  observe_prices: { roles: ["publisher", "provider"], scope: "finance:publish" },
  observe_instrument_prices: { roles: ["publisher", "provider"], scope: "finance:publish" },   // 0.114.0
  issue_closing_disclosure: { roles: ["provider"], scope: "finance:underwrite" },
  record_changed_circumstance: { roles: ["provider"], scope: "finance:underwrite" },
  schedule_closing: { roles: ["provider"], scope: "finance:underwrite" },
  issue_wire_instructions: { roles: ["participant"], scope: "finance:participate" },
  get_closing: { roles: ["shopper", "provider"], scope: "finance:read" },
  authorize_credit: { roles: ["shopper"], scope: "finance:apply", humanOnly: true },
  record_credit_report: { roles: ["provider"], scope: "finance:underwrite" },
  record_verification: { roles: ["provider"], scope: "finance:underwrite" },
  record_findings: { roles: ["provider"], scope: "finance:underwrite" },
  update_appraisal: { roles: ["provider"], scope: "finance:underwrite" },
  update_application_status: { roles: ["provider"], scope: "finance:underwrite" },
  record_lock: { roles: ["provider"], scope: "finance:lock" },
  change_lock: { roles: ["provider"], scope: "finance:lock" },
  get_underwriting: { roles: ["shopper", "provider"], scope: "finance:read" },
  publish_record: { roles: ["provider", "publisher"], scope: "finance:publish" },
  get_record: { roles: ["shopper", "provider", "publisher"], scope: "finance:read", open: true },
  list_records: { roles: ["shopper", "provider", "publisher"], scope: "finance:read", open: true },
  record_history: { roles: ["shopper", "provider", "publisher"], scope: "finance:read", open: true },
};

/**
 * What a call must carry, by transport. Open operations need nothing. Otherwise: over REST, a bearer token and an
 * RFC 9421 request signature; over MCP, a user-delegated OAuth bearer stands in for the request signature (MCP clients
 * can't sign requests), since the token already says who's calling and for whom. Every state-changing call carries an
 * idempotency key, on either transport. Mandates are required for anything that commits the person, whatever the transport.
 */
export function callIssues(op: OperationName, transport: "rest" | "mcp", call: { principal: Principal | null; signatureVerified?: boolean; idempotencyKey?: string; mutating: boolean }): string[] {
  const out: string[] = [];
  const access = accessIssue(op, call.principal);
  if (access) out.push(access);
  if (!OPERATION_ACCESS[op].open && transport === "rest" && !call.signatureVerified) out.push(`${op} over REST needs an RFC 9421 request signature`);
  if (call.mutating && !call.idempotencyKey) out.push(`${op} changes state: send an idempotency key`);
  return out;
}

/** Role and scope check; ownership is checked by the operation, which knows the record. */
export function accessIssue(op: OperationName, p: Principal | null): string | null {
  const a = OPERATION_ACCESS[op];
  if (a.open) return null;
  if (!p) return "no credentials";
  if (!a.roles.includes(p.role)) return `${p.role}s can't call ${op}`;
  if (!p.scopes.includes(a.scope)) return `${op} needs the ${a.scope} scope`;
  return null;
}

// ---------------------------------------------------------------- RFC 9421 HTTP Message Signatures

/**
 * The RFC 9421 algorithms a request may be signed with (RFC 9421 sections 3.3.4 and 3.3.6, registry section 6.2.2):
 * ECDSA P-256 with SHA-256, the protocol's default, and Ed25519, which Web Bot Auth deployments use. Request signing
 * only: mandates, attestations, records and letters stay ES256 (or ML-DSA), and keyObjectAlg never calls an Ed25519
 * key ES256.
 */

/** The RFC 9421 algorithm a KeyObject signs requests with, read from the key: a P-256 key or an Ed25519 key. Any other is undefined. */
export function requestKeyAlg(key: KeyObject): RequestSignatureAlg | undefined {
  if (keyObjectAlg(key) === "ES256") return "ecdsa-p256-sha256";
  return key.type !== "secret" && key.asymmetricKeyType === "ed25519" ? "ed25519" : undefined;
}
/** Signs a signature base: ECDSA through signWith (raw r||s), Ed25519 as RFC 8032's 64 bytes. Any other key throws. */
function signBase(base: string, key: KeyObject): { alg: RequestSignatureAlg; sig: Buffer } {
  if (requestKeyAlg(key) === "ed25519") return { alg: "ed25519", sig: nodeSign(null, Buffer.from(base), key) };
  if (keyObjectAlg(key) !== "ES256") throw new Error(`a KeyObject signs requests as ecdsa-p256-sha256 (an EC key on P-256) or ed25519; this is a ${key.type === "secret" ? "secret" : key.asymmetricKeyType ?? "unknown"} key`);
  return { alg: "ecdsa-p256-sha256", sig: signEs256(base, key) };
}
/** Whether a signature over a base verifies, for the algorithm named and a key of that kind only. */
function verifyBase(alg: RequestSignatureAlg, base: string, sig: Uint8Array, key: KeyObject): boolean {
  try {
    if (alg === "ed25519") return requestKeyAlg(key) === "ed25519" && sig.length === 64 && nodeVerify(null, Buffer.from(base), key, sig);
    return keyObjectAlg(key) === "ES256" && verifyEs256(base, sig, key);   // refuses a key that isn't P-256
  } catch { return false; }
}

/** RFC 9530 Content-Digest for a JSON body. */
export const contentDigest = (body: string) => `sha-256=:${createHash("sha256").update(body).digest("base64")}:`;

/**
 * Adds content-digest, signature-input, and signature headers. Components absent from the request are left out. A P-256
 * key signs ecdsa-p256-sha256 and an Ed25519 key signs ed25519; any other key throws.
 */
export function signRequest(r: Req, key: KeyObject, keyid: string, createdSeconds: number, opts: SignOptions = {}): Record<string, string> {
  const alg = requestKeyAlg(key) ?? "ecdsa-p256-sha256";   // signBase throws for a key that's neither
  const prep = prepareRequestSignature(r, contentDigest(r.body), alg, keyid, createdSeconds, opts);
  return finishRequestSignature(prep, signBase(prep.base, key).sig);
}

/** Verifies a parsed signature with a key: the algorithm it names must be the key's (or it names none, and the key's is used). */
function verifyParsed(r: Req, p: Parsed, key: KeyObject): string[] {
  const own = requestKeyAlg(key);
  const pre = preVerifyIssue(r, p, own);
  if (pre) return [pre];
  return own && verifyBase(own, signatureBase(r, p.components, p.params), p.sig, key) ? [] : ["signature doesn't verify"];   // a key that signs neither never verifies
}

/**
 * Whether a request's RFC 9421 signature verifies with a key, and nothing else: no required components, dates, tag or
 * agent. verifyRequest and webBotAuthIssues add those; this is the cryptographic core, as RFC 9421 appendix B tests it.
 */
export function verifyHttpSignature(r: Req, key: KeyObject): string[] {
  const p = parseSignature(r.headers);
  if (typeof p === "string") return [p];
  const pre = httpSignaturePrecheck(r, p);
  return pre.length ? pre : verifyParsed(r, p, key);
}

/** Problems with a request's signature; [] when it verifies, covers what it must, is fresh, and matches its agent. */
/**
 * `authority` is the host the request was sent to; when it's neither given nor in a Host header, @authority isn't
 * required (an in-process call). Over HTTP the Host header is always there, so it's covered. Agent keys can carry a
 * validity window, judged at `nowSeconds`. An agent key may be P-256 or Ed25519; the signature's alg, when given, must
 * be the key's. A signature with an expires parameter is refused after it. (1.0.0: the checks before the bytes are
 * httpSigBase's requestPrecheck, shared with verifyRequestAsync.)
 */
export function verifyRequest(r: Req, keys: Record<string, { key: KeyObject; agentId: string; validFrom?: string; validUntil?: string }>, nowSeconds: number, toleranceSeconds = 300): string[] {
  const p = parseSignature(r.headers);
  if (typeof p === "string") return [p];
  const pre = requestPrecheck(r, p, keys, nowSeconds, toleranceSeconds, contentDigest(r.body));
  return "issues" in pre ? pre.issues : verifyParsed(r, p, keys[pre.kid].key);
}

// ---------------------------------------------------------------- Web Bot Auth

/**
 * Web Bot Auth: how a bot or agent proves who operates it to the sites it calls, with RFC 9421 signatures. Written
 * against draft-ietf-webbotauth-httpsig-protocol-01 (29 October 2026), the webbotauth working group's draft that
 * replaces draft-meunier-web-bot-auth-architecture and draft-meunier-http-message-signatures-directory, read 2026-12-02
 * at https://www.ietf.org/archive/id/draft-ietf-webbotauth-httpsig-protocol-01.txt. It is a moving draft:
 *  - section 5.2: a signature covers @authority or @target-uri, has created and expires, and tag="web-bot-auth"; its
 *    keyid is the key's base64url JWK SHA-256 thumbprint (RFC 7638; RFC 8037 appendix A.3 for Ed25519).
 *  - section 5.2.1: Signature-Agent is a Dictionary header whose member, keyed by the signature's label, is an https
 *    URL string, signed as "signature-agent";key="<label>". A verifier may accept the earlier bare-string form, and
 *    this one does.
 *  - section 5.5.1: the directory at /.well-known/http-message-signatures-directory is a JWK Set served as
 *    application/http-message-signatures-directory+json; its example keys carry nbf and exp.
 * The individual draft-meunier-webbotauth-httpsig-protocol-02 (August 2026) adds a type parameter to Signature-Agent
 * members; the working group's -01 doesn't, so neither does this. Signing the directory response itself (the draft's
 * appendix B, RECOMMENDED) isn't done here.
 */
export const HTTP_SIGNATURES_DIRECTORY_PATH = "/.well-known/http-message-signatures-directory";
export const HTTP_SIGNATURES_DIRECTORY_MEDIA_TYPE = "application/http-message-signatures-directory+json";

/** A JWK's RFC 7638 thumbprint: base64url SHA-256 of its required members, sorted, without whitespace (RFC 8037 appendix A.3 for OKP). */
export function jwkThumbprint(jwk: { kty: string; crv: string; x: string; y?: string }): string {
  return createHash("sha256").update(thumbprintInput(jwk)).digest("base64url");
}
/** A request-signing key's public JWK, from its private or public KeyObject (P-256 or Ed25519). */
export function requestJwk(key: KeyObject): RequestJwk {
  const alg = requestKeyAlg(key);
  if (!alg) throw new Error("a request-signing key is P-256 or Ed25519");
  const j = (key.type === "private" ? createPublicKey(key) : key).export({ format: "jwk" }) as { x: string; y?: string };
  return alg === "ed25519" ? { kty: "OKP", crv: "Ed25519", x: j.x } : { kty: "EC", crv: "P-256", x: j.x, y: j.y! };
}
const loadJwk = (j: RequestJwk): KeyObject | undefined => {
  try { return createPublicKey({ key: j.kty === "OKP" ? { kty: "OKP", crv: "Ed25519", x: j.x } : { kty: "EC", crv: "P-256", x: j.x, y: j.y }, format: "jwk" }); }
  catch { return undefined; }
};
/**
 * A request-signing public key from its JWK (0.118.0): Ed25519 (OKP) or P-256 (EC), as verifyRequest and
 * verifyHttpSignature take it. Typed, so a Worker needs no cast; it throws when the JWK is neither or isn't a point on
 * its curve. In verify/edge it reads the key with @noble, as Node reads it with node:crypto.
 */
export function requestKeyFromJwk(jwk: RequestJwk): KeyObject {
  if (!isRequestJwk(jwk)) throw new Error("a request-signing key is an Ed25519 (OKP) or P-256 (EC) public JWK");
  const k = loadJwk(jwk);
  if (!k) throw new Error("the JWK isn't a public key on its curve");
  return k;
}

/**
 * A Web Bot Auth signature: signRequest with tag="web-bot-auth", the operator's directory as Signature-Agent, an expiry
 * (five minutes by default; the draft recommends no more than 24 hours), and the key's JWK thumbprint as keyid. The
 * request needs its authority, which the draft requires covered.
 */
export function signWebBotAuth(r: Req, key: KeyObject, o: { signatureAgent: string; createdSeconds: number; expiresSeconds?: number }): Record<string, string> {
  if (!authorityOf(r)) throw new Error("a Web Bot Auth signature covers @authority: give the request's authority");
  return signRequest(r, key, jwkThumbprint(requestJwk(key)), o.createdSeconds, { signatureAgent: o.signatureAgent, tag: WEB_BOT_AUTH_TAG, expiresSeconds: o.expiresSeconds ?? o.createdSeconds + 300 });
}


/**
 * Problems with a Web Bot Auth request signature, checked against the keys of the directory its Signature-Agent names
 * (the caller fetches it, from signatureAgentUrl). [] when it's tagged web-bot-auth, dated and unexpired, covers its
 * authority and its Signature-Agent, names by thumbprint a directory key that's valid now, and verifies. The protocol's
 * own headers (agent-id, idempotency key) aren't required here: that's verifyRequest's job.
 */
export function webBotAuthIssues(r: Req, directory: { keys?: unknown[] }, nowSeconds: number, toleranceSeconds = 300): string[] {
  const p = parseSignature(r.headers);
  if (typeof p === "string") return [p];
  const pre = webBotAuthPrecheck(r, p, directory, nowSeconds, toleranceSeconds, contentDigest(r.body), jwkThumbprint);
  if ("issues" in pre) return pre.issues;
  const key = loadJwk(pre.jwk);
  return key ? verifyParsed(r, p, key) : ["the directory's key doesn't load"];
}

type KeyWindow = { validFrom?: string; validUntil?: string; compromised?: boolean };
type ListedKey = { jwk: { kty: string } } & KeyWindow;
/**
 * The JWK Set for /.well-known/http-message-signatures-directory, served as HTTP_SIGNATURES_DIRECTORY_MEDIA_TYPE.
 * Given a manifest, its deliveryKeys: the keys it signs RFC 9421 requests with (record keys sign records, not requests).
 * Given a list of keys, those, which may be Ed25519 too. Only keys that can sign now are listed, as ucpProfile does: a
 * retired, expired, not-yet-valid or compromised key is left out. Each kid is the RFC 7638 thumbprint the draft asks
 * for, and nbf and exp carry the key's window. ML-DSA keys aren't listed: RFC 9421 registers no ML-DSA algorithm.
 */
export function httpMessageSignaturesDirectory(input: { deliveryKeys?: readonly ListedKey[] } | readonly ListedKey[], now: string = new Date().toISOString()): { keys: DirectoryKey[] } {
  const list: readonly ListedKey[] = Array.isArray(input) ? input : ((input as { deliveryKeys?: readonly ListedKey[] }).deliveryKeys ?? []);
  const t = Date.parse(now), current = (k: KeyWindow) => !k.compromised && !(k.validFrom && Date.parse(k.validFrom) > t) && !(k.validUntil && Date.parse(k.validUntil) <= t);
  const secs = (iso: string) => Math.floor(Date.parse(iso) / 1000);
  const keys = list.filter(current).flatMap((k): DirectoryKey[] => {
    if (!isRequestJwk(k.jwk)) return [];
    const j: RequestJwk = k.jwk.kty === "OKP" ? { kty: "OKP", crv: "Ed25519", x: k.jwk.x } : { kty: "EC", crv: "P-256", x: k.jwk.x, y: k.jwk.y };
    return [{ ...j, kid: jwkThumbprint(j), use: "sig", ...(k.validFrom ? { nbf: secs(k.validFrom) } : {}), ...(k.validUntil ? { exp: secs(k.validUntil) } : {}) }];
  });
  return { keys: [...new Map(keys.map((k) => [k.kid, k])).values()] };
}

/** Problems with a fetched directory: a JWK Set of Ed25519 or P-256 keys that load, each kid (when given) its thumbprint, and one valid now. */
export function httpMessageSignaturesDirectoryIssues(doc: unknown, nowSeconds: number): string[] {
  const keys = (doc as { keys?: unknown } | null | undefined)?.keys;
  if (!Array.isArray(keys)) return ["a directory is a JWK Set: an object with a keys array"];
  const out: string[] = [];
  let usable = 0;
  keys.forEach((k, i) => {
    if (!isRequestJwk(k)) { out.push(`keys[${i}] isn't an Ed25519 or P-256 public key`); return; }
    if (!loadJwk(k)) { out.push(`keys[${i}] doesn't load`); return; }
    const w = k as { kid?: unknown; nbf?: unknown; exp?: unknown };
    if (w.kid !== undefined && w.kid !== jwkThumbprint(k)) out.push(`keys[${i}]'s kid isn't its JWK thumbprint`);
    if (!((typeof w.nbf === "number" && nowSeconds < w.nbf) || (typeof w.exp === "number" && nowSeconds >= w.exp))) usable++;
  });
  if (!keys.length) out.push("the directory lists no keys");
  else if (!usable && !out.length) out.push("no key in the directory is valid now");
  return out;
}
