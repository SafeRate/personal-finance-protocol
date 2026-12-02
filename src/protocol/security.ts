/**
 * Who may call what, and proof of who called.
 *  - Roles and scopes: each operation names the roles allowed to call it and the OAuth scope it needs. Servers also
 *    check ownership: a shopper's agent acts only for its household; a provider only on its own applications.
 *  - Request signatures: RFC 9421 HTTP Message Signatures (ecdsa-p256-sha256) over the method, path, content digest
 *    (RFC 9530), agent id, and idempotency key, with a creation time to stop replays.
 */
import { createHash, type KeyObject } from "node:crypto";
import { signWith, verifyWith } from "./signatures";
import type { OperationName } from "./protocol";

/**
 * "shopper" covers the person and the agent acting for them. "publisher" is a shopping service for personal finance products, or a registry. "participant" is a party to a shopper's transaction (a
 * real estate agent, a settlement agent, a closing attorney): it sees only what the buyers grant it.
 *
 * There's no regulator role. A lender's compliance staff are the provider, under the finance:audit scope; a
 * regulator gets a signed exam package from the lender when it asks (audit.ts), and never a connection of its own.
 */
export type Role = "shopper" | "provider" | "publisher" | "participant";
export type Principal = { role: Role; subjectId: string; scopes: string[] };

/** open: anyone may call it without credentials (registry reads, so records can be read and mirrored freely). */
export const OPERATION_ACCESS: Record<OperationName, { roles: Role[]; scope: string; open?: true }> = {
  search_products: { roles: ["shopper", "publisher"], scope: "finance:read", open: true },   // the anonymous tier: never behind sign-in
  estimate: { roles: ["shopper", "publisher"], scope: "finance:read", open: true },
  create_application: { roles: ["shopper"], scope: "finance:apply" },
  submit_application: { roles: ["shopper"], scope: "finance:apply" },
  get_application: { roles: ["shopper", "provider"], scope: "finance:read" },
  list_quotes: { roles: ["shopper", "provider"], scope: "finance:read" },
  request_lock: { roles: ["shopper"], scope: "finance:lock" },
  create_quote_request: { roles: ["shopper", "publisher"], scope: "finance:apply" },
  list_quote_responses: { roles: ["shopper", "publisher"], scope: "finance:read" },
  update_quote_request: { roles: ["shopper", "publisher"], scope: "finance:apply" },
  assign_quote_request: { roles: ["provider"], scope: "finance:respond" },
  list_open_requests: { roles: ["provider"], scope: "finance:respond" },
  list_deliveries: { roles: ["provider"], scope: "finance:respond" },
  submit_quote_response: { roles: ["provider"], scope: "finance:respond" },
  confirm_quote_response: { roles: ["provider"], scope: "finance:respond" },
  release_contact: { roles: ["shopper"], scope: "finance:apply" },
  get_released_contact: { roles: ["provider"], scope: "finance:respond" },
  open_conditions: { roles: ["provider"], scope: "finance:underwrite" },
  fulfil_request: { roles: ["shopper"], scope: "finance:apply" },
  review_request: { roles: ["provider"], scope: "finance:underwrite" },
  post_message: { roles: ["shopper", "provider"], scope: "finance:message" },
  indicate_intent_to_proceed: { roles: ["shopper"], scope: "finance:apply" },
  put_provider_profile: { roles: ["provider", "publisher"], scope: "finance:profile" },
  revoke_consent: { roles: ["shopper"], scope: "finance:apply" },
  confirm_deletion: { roles: ["provider"], scope: "finance:privacy" },
  find_providers: { roles: ["shopper", "provider", "publisher", "participant"], scope: "finance:read", open: true },
  discover_products: { roles: ["shopper", "provider", "publisher", "participant"], scope: "finance:read", open: true },
  set_notifications: { roles: ["shopper", "publisher"], scope: "finance:apply" },
  confirm_forwarded_quote: { roles: ["shopper"], scope: "finance:apply" },
  request_prequalification: { roles: ["shopper"], scope: "finance:apply" },
  issue_prequalification: { roles: ["provider"], scope: "finance:respond" },
  request_letter: { roles: ["shopper"], scope: "finance:apply" },
  issue_letter: { roles: ["provider"], scope: "finance:respond" },
  verify_letter: { roles: ["shopper", "provider", "publisher", "participant"], scope: "finance:read", open: true },
  request_competing_offer: { roles: ["shopper"], scope: "finance:apply" },
  respond_competing_offer: { roles: ["provider"], scope: "finance:respond" },
  get_competing_offer: { roles: ["shopper", "provider"], scope: "finance:read" },
  // a lender's compliance staff: a provider credential with finance:audit reads the trail and exports for examiners,
  // and can't quote, respond, underwrite or message unless it's also given those scopes
  record_compliance_event: { roles: ["provider"], scope: "finance:underwrite" },
  get_audit_trail: { roles: ["provider"], scope: "finance:audit" },
  export_exam_package: { roles: ["provider"], scope: "finance:audit" },
  request_signatures: { roles: ["provider"], scope: "finance:sign" },
  give_esign_consent: { roles: ["shopper"], scope: "finance:sign" },
  sign_document: { roles: ["shopper"], scope: "finance:sign" },
  decline_signature: { roles: ["shopper"], scope: "finance:sign" },
  void_signature_request: { roles: ["provider"], scope: "finance:sign" },
  submit_signature_evidence: { roles: ["provider", "publisher"], scope: "finance:sign" },
  share_documents: { roles: ["shopper"], scope: "finance:apply" },
  fetch_document: { roles: ["provider", "participant"], scope: "finance:read" },
  list_document_access: { roles: ["shopper"], scope: "finance:read" },
  put_transaction: { roles: ["shopper"], scope: "finance:apply" },
  add_milestone: { roles: ["shopper", "provider", "participant"], scope: "finance:participate" },
  grant_participant: { roles: ["shopper"], scope: "finance:apply" },
  get_transaction: { roles: ["shopper", "participant"], scope: "finance:participate" },
  register_key_binding: { roles: ["publisher"], scope: "finance:apply" },
  create_watch: { roles: ["shopper", "publisher"], scope: "finance:apply" },   // they change state: not under a read scope
  update_watch: { roles: ["shopper", "publisher"], scope: "finance:apply" },
  observe_prices: { roles: ["publisher", "provider"], scope: "finance:publish" },
  issue_closing_disclosure: { roles: ["provider"], scope: "finance:underwrite" },
  record_changed_circumstance: { roles: ["provider"], scope: "finance:underwrite" },
  schedule_closing: { roles: ["provider"], scope: "finance:underwrite" },
  issue_wire_instructions: { roles: ["participant"], scope: "finance:participate" },
  get_closing: { roles: ["shopper", "provider"], scope: "finance:read" },
  authorize_credit: { roles: ["shopper"], scope: "finance:apply" },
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
const SIG_ALG = "ecdsa-p256-sha256";

/** RFC 9530 Content-Digest for a JSON body. */
export const contentDigest = (body: string) => `sha-256=:${createHash("sha256").update(body).digest("base64")}:`;

/** A request: its path may carry a query (?a=1), and `authority` is the host it was sent to, when known. */
type Req = { method: string; path: string; headers: Record<string, string>; body: string; authority?: string };

const authorityOf = (r: Req) => (r.authority ?? r.headers.host ?? "").toLowerCase();
function signatureBase(r: Req, components: string[], params: string): string {
  const q = r.path.indexOf("?"), path = q < 0 ? r.path : r.path.slice(0, q), query = q < 0 ? "?" : r.path.slice(q);
  const value = (c: string) => (c === "@method" ? r.method.toUpperCase() : c === "@path" ? path : c === "@query" ? query : c === "@authority" ? authorityOf(r) : r.headers[c] ?? "");
  return [...components.map((c) => `"${c}": ${value(c)}`), `"@signature-params": ${params}`].join("\n");
}

/** Adds content-digest, signature-input, and signature headers. Components absent from the request are left out. */
export function signRequest(r: Req, key: KeyObject, keyid: string, createdSeconds: number): Record<string, string> {
  const headers: Record<string, string> = { ...r.headers, "content-digest": contentDigest(r.body) };
  const components = COVERED.filter((c) => (c === "@authority" ? !!authorityOf(r) : c.startsWith("@")) || headers[c] !== undefined);
  const params = `(${components.map((c) => `"${c}"`).join(" ")});created=${createdSeconds};keyid="${keyid}";alg="${SIG_ALG}"`;
  const { sig } = signWith(signatureBase({ ...r, headers }, components, params), key);   // ES256 only: any other KeyObject throws
  return { ...headers, "signature-input": `sig1=${params}`, signature: `sig1=:${sig.toString("base64")}:` };
}

/** Problems with a request's signature; [] when it verifies, covers what it must, is fresh, and matches its agent. */
/**
 * `authority` is the host the request was sent to; when it's neither given nor in a Host header, @authority isn't
 * required (an in-process call). Over HTTP the Host header is always there, so it's covered. Agent keys can carry a
 * validity window, judged at `nowSeconds`.
 */
export function verifyRequest(r: Req, keys: Record<string, { key: KeyObject; agentId: string; validFrom?: string; validUntil?: string }>, nowSeconds: number, toleranceSeconds = 300): string[] {
  const input = r.headers["signature-input"]?.match(/^sig1=(\(([^)]*)\)(.*))$/), sigHdr = r.headers.signature?.match(/^sig1=:([^:]+):$/);
  if (!input || !sigHdr) return ["missing or malformed signature"];
  const params = input[1], components = input[2].split(" ").filter(Boolean).map((c) => c.replace(/"/g, ""));
  const created = Number(params.match(/;created=(\d+)/)?.[1]), keyid = params.match(/;keyid="([^"]+)"/)?.[1];
  const required = ["@method", "@path", "@query", "content-digest", "agent-id", ...(authorityOf(r) ? ["@authority"] : []), ...(r.headers["idempotency-key"] ? ["idempotency-key"] : [])];
  const missing = required.filter((c) => !components.includes(c));
  if (missing.length) return [`signature must cover ${missing.join(", ")}`];
  const alg = params.match(/;alg="([^"]+)"/)?.[1];
  if (alg !== undefined && alg !== SIG_ALG) return [`signature algorithm ${alg} isn't accepted; it's ${SIG_ALG}`];
  if (!Number.isFinite(created) || Math.abs(nowSeconds - created) > toleranceSeconds) return ["signature is stale or undated"];
  const k = keyid && Object.hasOwn(keys, keyid) ? keys[keyid] : undefined;   // own keys only: not "constructor"
  if (!k) return ["unknown signing key"];
  const now = nowSeconds * 1000;
  if ((k.validFrom && now < Date.parse(k.validFrom)) || (k.validUntil && now >= Date.parse(k.validUntil))) return ["the signing key isn't valid now"];
  if (k.agentId !== r.headers["agent-id"]) return ["the signing key belongs to a different agent"];
  if (r.headers["content-digest"] !== contentDigest(r.body)) return ["content digest doesn't match the body"];
  const ok = verifyWith("ES256", signatureBase(r, components, params), Buffer.from(sigHdr[1], "base64"), k.key);   // refuses a key that isn't P-256
  return ok ? [] : ["signature doesn't verify"];
}
