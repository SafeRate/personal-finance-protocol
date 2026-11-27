/**
 * Who may call what, and proof of who called.
 *  - Roles and scopes: each operation names the roles allowed to call it and the OAuth scope it needs. Servers also
 *    check ownership: a shopper's agent acts only for its household; a provider only on its own applications.
 *  - Request signatures: RFC 9421 HTTP Message Signatures (ecdsa-p256-sha256) over the method, path, content digest
 *    (RFC 9530), agent id, and idempotency key, with a creation time to stop replays.
 */
import { createHash, createSign, createVerify, type KeyObject } from "node:crypto";
import type { OperationName } from "./protocol";

export type Role = "shopper" | "provider" | "publisher";   // "shopper" covers the person and the agent acting for them
export type Principal = { role: Role; subjectId: string; scopes: string[] };

/** open: anyone may call it without credentials (registry reads, so records can be read and mirrored freely). */
export const OPERATION_ACCESS: Record<OperationName, { roles: Role[]; scope: string; open?: true }> = {
  search_products: { roles: ["shopper", "publisher"], scope: "finance:read" },
  estimate: { roles: ["shopper", "publisher"], scope: "finance:read" },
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
  open_conditions: { roles: ["provider"], scope: "finance:underwrite" },
  fulfil_request: { roles: ["shopper"], scope: "finance:apply" },
  review_request: { roles: ["provider"], scope: "finance:underwrite" },
  post_message: { roles: ["shopper", "provider"], scope: "finance:message" },
  indicate_intent_to_proceed: { roles: ["shopper"], scope: "finance:apply" },
  put_provider_profile: { roles: ["provider", "publisher"], scope: "finance:profile" },
  revoke_consent: { roles: ["shopper"], scope: "finance:apply" },
  confirm_deletion: { roles: ["provider"], scope: "finance:privacy" },
  publish_record: { roles: ["provider", "publisher"], scope: "finance:publish" },
  get_record: { roles: ["shopper", "provider", "publisher"], scope: "finance:read", open: true },
  list_records: { roles: ["shopper", "provider", "publisher"], scope: "finance:read", open: true },
  record_history: { roles: ["shopper", "provider", "publisher"], scope: "finance:read", open: true },
};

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

export const COVERED = ["@method", "@path", "content-digest", "agent-id", "idempotency-key"] as const;

/** RFC 9530 Content-Digest for a JSON body. */
export const contentDigest = (body: string) => `sha-256=:${createHash("sha256").update(body).digest("base64")}:`;

type Req = { method: string; path: string; headers: Record<string, string>; body: string };

function signatureBase(r: Req, components: string[], params: string): string {
  const value = (c: string) => (c === "@method" ? r.method.toUpperCase() : c === "@path" ? r.path : r.headers[c] ?? "");
  return [...components.map((c) => `"${c}": ${value(c)}`), `"@signature-params": ${params}`].join("\n");
}

/** Adds content-digest, signature-input, and signature headers. Components absent from the request are left out. */
export function signRequest(r: Req, key: KeyObject, keyid: string, createdSeconds: number): Record<string, string> {
  const headers: Record<string, string> = { ...r.headers, "content-digest": contentDigest(r.body) };
  const components = COVERED.filter((c) => c.startsWith("@") || headers[c] !== undefined);
  const params = `(${components.map((c) => `"${c}"`).join(" ")});created=${createdSeconds};keyid="${keyid}";alg="ecdsa-p256-sha256"`;
  const sig = createSign("SHA256").update(signatureBase({ ...r, headers }, components, params)).sign({ key, dsaEncoding: "ieee-p1363" });
  return { ...headers, "signature-input": `sig1=${params}`, signature: `sig1=:${sig.toString("base64")}:` };
}

/** Problems with a request's signature; [] when it verifies, covers what it must, is fresh, and matches its agent. */
export function verifyRequest(r: Req, keys: Record<string, { key: KeyObject; agentId: string }>, nowSeconds: number, toleranceSeconds = 300): string[] {
  const input = r.headers["signature-input"]?.match(/^sig1=(\(([^)]*)\)(.*))$/), sigHdr = r.headers.signature?.match(/^sig1=:([^:]+):$/);
  if (!input || !sigHdr) return ["missing or malformed signature"];
  const params = input[1], components = input[2].split(" ").filter(Boolean).map((c) => c.replace(/"/g, ""));
  const created = Number(params.match(/;created=(\d+)/)?.[1]), keyid = params.match(/;keyid="([^"]+)"/)?.[1];
  const required = ["@method", "@path", "content-digest", "agent-id", ...(r.headers["idempotency-key"] ? ["idempotency-key"] : [])];
  const missing = required.filter((c) => !components.includes(c));
  if (missing.length) return [`signature must cover ${missing.join(", ")}`];
  if (!Number.isFinite(created) || Math.abs(nowSeconds - created) > toleranceSeconds) return ["signature is stale or undated"];
  const k = keyid ? keys[keyid] : undefined;
  if (!k) return ["unknown signing key"];
  if (k.agentId !== r.headers["agent-id"]) return ["the signing key belongs to a different agent"];
  if (r.headers["content-digest"] !== contentDigest(r.body)) return ["content digest doesn't match the body"];
  const ok = createVerify("SHA256").update(signatureBase(r, components, params)).verify({ key: k.key, dsaEncoding: "ieee-p1363" }, Buffer.from(sigHdr[1], "base64"));
  return ok ? [] : ["signature doesn't verify"];
}
