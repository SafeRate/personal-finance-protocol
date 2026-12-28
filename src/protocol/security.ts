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
import { signWith, verifyWith, keyObjectAlg } from "./signatures";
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
 * What a request signature covers. `@query` is always covered (RFC 9421 gives "?" for no query), so a signed GET's query
 * can't be changed in transit; `@authority` is covered whenever the host is known, so a request can't be replayed to another.
 */
export const COVERED = ["@method", "@authority", "@path", "@query", "content-digest", "agent-id", "idempotency-key"] as const;

/**
 * The RFC 9421 algorithms a request may be signed with (RFC 9421 sections 3.3.4 and 3.3.6, registry section 6.2.2):
 * ECDSA P-256 with SHA-256, the protocol's default, and Ed25519, which Web Bot Auth deployments use. Request signing
 * only: mandates, attestations, records and letters stay ES256 (or ML-DSA), and keyObjectAlg never calls an Ed25519
 * key ES256.
 */
export const REQUEST_SIGNATURE_ALGORITHMS = ["ecdsa-p256-sha256", "ed25519"] as const;
export type RequestSignatureAlg = (typeof REQUEST_SIGNATURE_ALGORITHMS)[number];

/** The RFC 9421 algorithm a KeyObject signs requests with, read from the key: a P-256 key or an Ed25519 key. Any other is undefined. */
export function requestKeyAlg(key: KeyObject): RequestSignatureAlg | undefined {
  if (keyObjectAlg(key) === "ES256") return "ecdsa-p256-sha256";
  return key.type !== "secret" && key.asymmetricKeyType === "ed25519" ? "ed25519" : undefined;
}
/** Signs a signature base: ECDSA through signWith (raw r||s), Ed25519 as RFC 8032's 64 bytes. Any other key throws. */
function signBase(base: string, key: KeyObject): { alg: RequestSignatureAlg; sig: Buffer } {
  if (requestKeyAlg(key) === "ed25519") return { alg: "ed25519", sig: nodeSign(null, Buffer.from(base), key) };
  try { return { alg: "ecdsa-p256-sha256", sig: signWith(base, key).sig }; }   // throws for anything but P-256
  catch (e) { throw new Error(`${e instanceof Error ? e.message : String(e)}; a request signature also takes an Ed25519 key`); }
}
/** Whether a signature over a base verifies, for the algorithm named and a key of that kind only. */
function verifyBase(alg: RequestSignatureAlg, base: string, sig: Uint8Array, key: KeyObject): boolean {
  try {
    if (alg === "ed25519") return requestKeyAlg(key) === "ed25519" && sig.length === 64 && nodeVerify(null, Buffer.from(base), key, sig);
    return verifyWith("ES256", base, sig, key);   // refuses a key that isn't P-256
  } catch { return false; }
}

/** RFC 9530 Content-Digest for a JSON body. */
export const contentDigest = (body: string) => `sha-256=:${createHash("sha256").update(body).digest("base64")}:`;

/** A request: its path may carry a query (?a=1), and `authority` is the host it was sent to, when known. */
type Req = { method: string; path: string; headers: Record<string, string>; body: string; authority?: string };

const authorityOf = (r: Req) => (r.authority ?? r.headers.host ?? "").toLowerCase();

/** A covered component as Signature-Input writes it (`id`), its name, and its dictionary key when it has one ("signature-agent";key="sig1"). */
type Component = { id: string; name: string; key?: string };
const LABEL = /^[a-z*][a-z0-9_.*-]*$/;
/**
 * A Dictionary header's member (RFC 8941 section 3.2) as RFC 9421 section 2.1.2 covers it: the member's value,
 * serialized. Only String members are read, as Web Bot Auth's Signature-Agent has them; a member with parameters is
 * ignored, as the draft says to.
 */
function dictionaryMember(header: string | undefined, key: string): string | undefined {
  if (header === undefined) return undefined;
  // 0.90.0: a key given twice takes its last value (RFC 8941 section 4.2.2)
  let found: string | undefined;
  for (const m of header.matchAll(/(?:^|,)\s*([a-z*][a-z0-9_.*-]*)=("(?:[^"\\]|\\.)*")\s*(;[^,]*)?(?=\s*,|\s*$)/g)) if (m[1] === key) found = m[3] ? undefined : m[2];
  return found;
}
/** The value RFC 9421 section 2 gives a component; undefined when the request doesn't have it. */
function componentValue(r: Req, c: Component): string | undefined {
  const q = r.path.indexOf("?"), path = q < 0 ? r.path : r.path.slice(0, q), query = q < 0 ? "?" : r.path.slice(q);
  switch (c.name) {
    case "@method": return r.method.toUpperCase();
    case "@path": return path;
    case "@query": return query;
    case "@authority": return authorityOf(r) || undefined;
    case "@target-uri": return authorityOf(r) ? `https://${authorityOf(r)}${path}${q < 0 ? "" : query}` : undefined;
  }
  if (c.key !== undefined) return dictionaryMember(r.headers[c.name], c.key);
  return r.headers[c.name]?.trim();
}
function signatureBase(r: Req, components: Component[], params: string): string {
  return [...components.map((c) => `${c.id}: ${componentValue(r, c) ?? ""}`), `"@signature-params": ${params}`].join("\n");
}
/** Signature-Input's inner list as components; undefined when an item has a parameter other than key (sf, bs, req and name aren't supported). */
function parseComponents(list: string): Component[] | undefined {
  const out: Component[] = [];
  let unsupported = false;
  const rest = list.replace(/"([^"]+)"((?:;[a-z][a-z0-9*_.-]*(?:=(?:"[^"]*"|[^;\s"]+))?)*)/g, (id: string, name: string, ps: string) => {
    const params = [...ps.matchAll(/;([a-z][a-z0-9*_.-]*)(?:=(?:"([^"]*)"|([^;\s"]+)))?/g)];
    if (params.length > 1 || params.some((p) => p[1] !== "key" || p[2] === undefined)) unsupported = true;
    else out.push({ id, name: name.toLowerCase(), ...(params.length ? { key: params[0][2] } : {}) });
    return "";
  });
  return rest.trim() || unsupported ? undefined : out;
}

/** What signRequest can add: Web Bot Auth's Signature-Agent and tag, an expiry, and a label other than sig1. */
export type SignOptions = {
  /** The https URL of the agent operator's key directory: sent as Signature-Agent, `<label>="<url>"`, and covered. */
  signatureAgent?: string;
  /** The tag signature parameter, e.g. "web-bot-auth" (RFC 9421 section 2.3). */
  tag?: string;
  /** The expires signature parameter, in seconds since the epoch. */
  expiresSeconds?: number;
  /** The signature's label in Signature-Input and Signature; sig1 by default. */
  label?: string;
};

/**
 * Adds content-digest, signature-input, and signature headers. Components absent from the request are left out. A P-256
 * key signs ecdsa-p256-sha256 and an Ed25519 key signs ed25519; any other key throws.
 */
export function signRequest(r: Req, key: KeyObject, keyid: string, createdSeconds: number, opts: SignOptions = {}): Record<string, string> {
  const label = opts.label ?? "sig1";
  if (!LABEL.test(label)) throw new Error(`${label} isn't a signature label`);
  if (opts.signatureAgent !== undefined && !/^https:\/\/[^\s"\\,;]+$/.test(opts.signatureAgent)) throw new Error("Signature-Agent is an https URL");
  if (opts.tag !== undefined && !/^[\x20\x21\x23-\x5b\x5d-\x7e]*$/.test(opts.tag)) throw new Error("a tag is printable ASCII without quotes or backslashes");
  const headers: Record<string, string> = { ...r.headers, "content-digest": contentDigest(r.body), ...(opts.signatureAgent ? { "signature-agent": `${label}="${opts.signatureAgent}"` } : {}) };
  const names = COVERED.filter((c) => (c === "@authority" ? !!authorityOf(r) : c.startsWith("@")) || headers[c] !== undefined);
  const components: Component[] = [...names.map((name) => ({ id: `"${name}"`, name })), ...(opts.signatureAgent ? [{ id: `"signature-agent";key="${label}"`, name: "signature-agent", key: label }] : [])];
  const alg = requestKeyAlg(key) ?? "ecdsa-p256-sha256";   // signBase throws for a key that's neither
  const params = `(${components.map((c) => c.id).join(" ")});created=${createdSeconds}${opts.expiresSeconds !== undefined ? `;expires=${opts.expiresSeconds}` : ""};keyid="${keyid}";alg="${alg}"${opts.tag !== undefined ? `;tag="${opts.tag}"` : ""}`;
  const { sig } = signBase(signatureBase({ ...r, headers }, components, params), key);
  return { ...headers, "signature-input": `${label}=${params}`, signature: `${label}=:${sig.toString("base64")}:` };
}

/** One signature read from Signature-Input and Signature: its label, components, parameters and bytes. */
type Parsed = { label: string; components: Component[]; params: string; created: number; expires?: number; keyid?: string; alg?: string; tag?: string; sig: Buffer };
function parseSignature(h: Record<string, string>): Parsed | string {
  const input = h["signature-input"]?.trim().match(/^([a-z*][a-z0-9_.*-]*)=(\(([^)]*)\)(.*))$/);
  const sigHdr = h.signature?.trim().match(/^([a-z*][a-z0-9_.*-]*)=:([A-Za-z0-9+/]+={0,2}):$/);
  if (!input || !sigHdr || sigHdr[1] !== input[1]) return "missing or malformed signature";
  const components = parseComponents(input[3]);
  if (!components) return "the signature covers a component this verifier doesn't support";
  // the signature base covers the whole value (the list and its parameters); 0.90.0: the parameters are read only from
  // after the list, so nothing inside it can pass for one
  const params = input[2], after = input[4];
  const num = (n: string) => { const v = after.match(new RegExp(`;${n}=(\\d+)(?=;|$)`))?.[1]; return v === undefined ? undefined : Number(v); };
  const str = (n: string) => after.match(new RegExp(`;${n}="([^"]*)"`))?.[1];
  return { label: input[1], components, params, created: num("created") ?? NaN, expires: num("expires"), keyid: str("keyid"), alg: str("alg"), tag: str("tag"), sig: Buffer.from(sigHdr[2], "base64") };
}
const algIssue = (alg: string | undefined) => alg !== undefined && !(REQUEST_SIGNATURE_ALGORITHMS as readonly string[]).includes(alg) ? `signature algorithm ${alg} isn't accepted; it's ${REQUEST_SIGNATURE_ALGORITHMS.join(" or ")}` : undefined;
/** Verifies a parsed signature with a key: the algorithm it names must be the key's (or it names none, and the key's is used). */
function verifyParsed(r: Req, p: Parsed, key: KeyObject): string[] {
  const own = requestKeyAlg(key);
  if (own && p.alg !== undefined && p.alg !== own) return [`the signature says ${p.alg}, but the key is ${own}`];
  // 0.90.0: every covered component is in the request; one that isn't wasn't signed as it is (RFC 9421 section 3.2)
  const missing = p.components.find((c) => componentValue(r, c) === undefined);
  if (missing) return [`the signature covers ${missing.id}, which the request doesn't carry`];
  return own && verifyBase(own, signatureBase(r, p.components, p.params), p.sig, key) ? [] : ["signature doesn't verify"];   // a key that signs neither never verifies
}
/** A covered dictionary member the request doesn't carry can't have been signed as present. */
const absentMember = (r: Req, p: Parsed) => p.components.find((c) => c.key !== undefined && componentValue(r, c) === undefined);

/**
 * Whether a request's RFC 9421 signature verifies with a key, and nothing else: no required components, dates, tag or
 * agent. verifyRequest and webBotAuthIssues add those; this is the cryptographic core, as RFC 9421 appendix B tests it.
 */
export function verifyHttpSignature(r: Req, key: KeyObject): string[] {
  const p = parseSignature(r.headers);
  if (typeof p === "string") return [p];
  const badAlg = algIssue(p.alg);
  if (badAlg) return [badAlg];
  const gone = absentMember(r, p);
  return gone ? [`the signature covers ${gone.id}, which the request doesn't carry`] : verifyParsed(r, p, key);
}

/** Problems with a request's signature; [] when it verifies, covers what it must, is fresh, and matches its agent. */
/**
 * `authority` is the host the request was sent to; when it's neither given nor in a Host header, @authority isn't
 * required (an in-process call). Over HTTP the Host header is always there, so it's covered. Agent keys can carry a
 * validity window, judged at `nowSeconds`. An agent key may be P-256 or Ed25519; the signature's alg, when given, must
 * be the key's. A signature with an expires parameter is refused after it.
 */
export function verifyRequest(r: Req, keys: Record<string, { key: KeyObject; agentId: string; validFrom?: string; validUntil?: string }>, nowSeconds: number, toleranceSeconds = 300): string[] {
  const p = parseSignature(r.headers);
  if (typeof p === "string") return [p];
  const covered = p.components.filter((c) => c.key === undefined).map((c) => c.name);
  const required = ["@method", "@path", "@query", "content-digest", "agent-id", ...(authorityOf(r) ? ["@authority"] : []), ...(r.headers["idempotency-key"] ? ["idempotency-key"] : [])];
  const missing = required.filter((c) => !covered.includes(c));
  if (missing.length) return [`signature must cover ${missing.join(", ")}`];
  const badAlg = algIssue(p.alg);
  if (badAlg) return [badAlg];
  if (!Number.isFinite(p.created) || Math.abs(nowSeconds - p.created) > toleranceSeconds) return ["signature is stale or undated"];
  if (p.expires !== undefined && nowSeconds > p.expires) return ["signature has expired"];
  const k = p.keyid && Object.hasOwn(keys, p.keyid) ? keys[p.keyid] : undefined;   // own keys only: not "constructor"
  if (!k) return ["unknown signing key"];
  const now = nowSeconds * 1000;
  if ((k.validFrom && now < Date.parse(k.validFrom)) || (k.validUntil && now >= Date.parse(k.validUntil))) return ["the signing key isn't valid now"];
  if (k.agentId !== r.headers["agent-id"]) return ["the signing key belongs to a different agent"];
  if (r.headers["content-digest"] !== contentDigest(r.body)) return ["content digest doesn't match the body"];
  const gone = absentMember(r, p);
  if (gone) return [`the signature covers ${gone.id}, which the request doesn't carry`];
  return verifyParsed(r, p, k.key);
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
export const WEB_BOT_AUTH_TAG = "web-bot-auth";
export const HTTP_SIGNATURES_DIRECTORY_PATH = "/.well-known/http-message-signatures-directory";
export const HTTP_SIGNATURES_DIRECTORY_MEDIA_TYPE = "application/http-message-signatures-directory+json";

/** A public key a directory lists: Ed25519 (OKP) or P-256 (EC), as a JWK. */
export type RequestJwk = { kty: "OKP"; crv: "Ed25519"; x: string } | { kty: "EC"; crv: "P-256"; x: string; y: string };
/** A JWK's RFC 7638 thumbprint: base64url SHA-256 of its required members, sorted, without whitespace (RFC 8037 appendix A.3 for OKP). */
export function jwkThumbprint(jwk: { kty: string; crv: string; x: string; y?: string }): string {
  const members = jwk.kty === "OKP" ? { crv: jwk.crv, kty: jwk.kty, x: jwk.x } : { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y };
  return createHash("sha256").update(JSON.stringify(members)).digest("base64url");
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
const isRequestJwk = (k: unknown): k is RequestJwk => {
  const j = k as Partial<{ kty: string; crv: string; x: unknown; y: unknown }> | null;
  return !!j && ((j.kty === "OKP" && j.crv === "Ed25519" && typeof j.x === "string") || (j.kty === "EC" && j.crv === "P-256" && typeof j.x === "string" && typeof j.y === "string"));
};

/**
 * A Web Bot Auth signature: signRequest with tag="web-bot-auth", the operator's directory as Signature-Agent, an expiry
 * (five minutes by default; the draft recommends no more than 24 hours), and the key's JWK thumbprint as keyid. The
 * request needs its authority, which the draft requires covered.
 */
export function signWebBotAuth(r: Req, key: KeyObject, o: { signatureAgent: string; createdSeconds: number; expiresSeconds?: number }): Record<string, string> {
  if (!authorityOf(r)) throw new Error("a Web Bot Auth signature covers @authority: give the request's authority");
  return signRequest(r, key, jwkThumbprint(requestJwk(key)), o.createdSeconds, { signatureAgent: o.signatureAgent, tag: WEB_BOT_AUTH_TAG, expiresSeconds: o.expiresSeconds ?? o.createdSeconds + 300 });
}

/** The directory URL a request's Signature-Agent names for its signature: the member keyed by its label, or the earlier bare string. */
export function signatureAgentUrl(headers: Record<string, string>): string | undefined {
  const p = parseSignature(headers), raw = headers["signature-agent"]?.trim();
  if (typeof p === "string" || raw === undefined) return undefined;
  const member = dictionaryMember(raw, p.label) ?? (/^"[^"\\]*"$/.test(raw) ? raw : undefined);
  const url = member?.slice(1, -1);
  return url && /^https:\/\/[^\s]+$/.test(url) ? url : undefined;
}

/** A key a directory serves: a JWK with its kid and, optionally, nbf and exp in seconds. */
export type DirectoryKey = RequestJwk & { kid: string; use: "sig"; nbf?: number; exp?: number };

/**
 * Problems with a Web Bot Auth request signature, checked against the keys of the directory its Signature-Agent names
 * (the caller fetches it, from signatureAgentUrl). [] when it's tagged web-bot-auth, dated and unexpired, covers its
 * authority and its Signature-Agent, names by thumbprint a directory key that's valid now, and verifies. The protocol's
 * own headers (agent-id, idempotency key) aren't required here: that's verifyRequest's job.
 */
export function webBotAuthIssues(r: Req, directory: { keys?: unknown[] }, nowSeconds: number, toleranceSeconds = 300): string[] {
  const p = parseSignature(r.headers);
  if (typeof p === "string") return [p];
  const out: string[] = [];
  const badAlg = algIssue(p.alg);
  if (badAlg) out.push(badAlg);
  if (p.tag !== WEB_BOT_AUTH_TAG) out.push(`the signature's tag is ${p.tag === undefined ? "missing" : `"${p.tag}"`}; Web Bot Auth's is "${WEB_BOT_AUTH_TAG}"`);
  if (!Number.isFinite(p.created) || p.expires === undefined) out.push("a Web Bot Auth signature has created and expires");
  else if (nowSeconds + toleranceSeconds < p.created) out.push("the signature was created in the future");
  else if (nowSeconds > p.expires) out.push("signature has expired");
  const target = p.components.some((c) => c.name === "@authority" || c.name === "@target-uri");
  if (!target) out.push("a Web Bot Auth signature covers @authority or @target-uri");
  else if (!authorityOf(r)) out.push("the request's authority isn't known, so @authority can't be checked");
  const sa = r.headers["signature-agent"]?.trim();
  if (sa === undefined) out.push("a Web Bot Auth request carries Signature-Agent");
  else if (!p.components.some((c) => c.name === "signature-agent" && (c.key === p.label || (c.key === undefined && /^"[^"\\]*"$/.test(sa))))) out.push(`the signature must cover "signature-agent";key="${p.label}"`);
  else if (!signatureAgentUrl(r.headers)) out.push("Signature-Agent doesn't name an https URL for this signature");
  const gone = absentMember(r, p);
  if (gone) out.push(`the signature covers ${gone.id}, which the request doesn't carry`);
  if (out.length) return out;
  const jwk = (directory.keys ?? []).find((k) => isRequestJwk(k) && jwkThumbprint(k) === p.keyid) as DirectoryKey | undefined;
  if (!jwk) return ["the directory has no key whose thumbprint is the signature's keyid"];
  if ((typeof jwk.nbf === "number" && nowSeconds < jwk.nbf) || (typeof jwk.exp === "number" && nowSeconds >= jwk.exp)) return ["the signing key isn't valid now"];
  const key = loadJwk(jwk);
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
