/**
 * RFC 9421 HTTP Message Signatures, the part that needs no crypto (0.117.0, moved from security.ts): which components a
 * request signature covers, their values, the signature base and Signature-Input. security.ts signs and verifies with
 * it in Node and verify/edge; personal-finance-protocol/signer signs with it on Web Crypto. One builder, so the string
 * a Worker signs is the one Node verifies. Imports nothing from node:.
 */

/**
 * What a request signature covers. `@query` is always covered (RFC 9421 gives "?" for no query), so a signed GET's query
 * can't be changed in transit; `@authority` is covered whenever the host is known, so a request can't be replayed to another.
 */
export const COVERED = ["@method", "@authority", "@path", "@query", "content-digest", "agent-id", "idempotency-key"] as const;

/** A request: its path may carry a query (?a=1), and `authority` is the host it was sent to, when known. */
export type Req = { method: string; path: string; headers: Record<string, string>; body: string; authority?: string };

export const authorityOf = (r: Req) => (r.authority ?? r.headers.host ?? "").toLowerCase();

/** A covered component as Signature-Input writes it (`id`), its name, and its dictionary key when it has one ("signature-agent";key="sig1"). */
export type Component = { id: string; name: string; key?: string };
export const LABEL = /^[a-z*][a-z0-9_.*-]*$/;
/**
 * A Dictionary header's member (RFC 8941 section 3.2) as RFC 9421 section 2.1.2 covers it: the member's value,
 * serialized. Only String members are read, as Web Bot Auth's Signature-Agent has them; a member with parameters is
 * ignored, as the draft says to.
 */
export function dictionaryMember(header: string | undefined, key: string): string | undefined {
  if (header === undefined) return undefined;
  // 0.90.0: a key given twice takes its last value (RFC 8941 section 4.2.2)
  let found: string | undefined;
  for (const m of header.matchAll(/(?:^|,)\s*([a-z*][a-z0-9_.*-]*)=("(?:[^"\\]|\\.)*")\s*(;[^,]*)?(?=\s*,|\s*$)/g)) if (m[1] === key) found = m[3] ? undefined : m[2];
  return found;
}
/** The value RFC 9421 section 2 gives a component; undefined when the request doesn't have it. */
export function componentValue(r: Req, c: Component): string | undefined {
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
export function signatureBase(r: Req, components: Component[], params: string): string {
  return [...components.map((c) => `${c.id}: ${componentValue(r, c) ?? ""}`), `"@signature-params": ${params}`].join("\n");
}
/** Signature-Input's inner list as components; undefined when an item has a parameter other than key (sf, bs, req and name aren't supported). */
export function parseComponents(list: string): Component[] | undefined {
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

/** A request signature ready to sign: its headers (content-digest added), signature base, Signature-Input value and label. */
export type PreparedSignature = { headers: Record<string, string>; base: string; params: string; label: string };

/**
 * Everything signRequest does before it signs: checks the options, adds content-digest (computed by the caller, which
 * has the hash) and Signature-Agent, chooses the components, and builds the parameters and the base. Components absent
 * from the request are left out.
 */
export function prepareRequestSignature(r: Req, digest: string, alg: "ecdsa-p256-sha256" | "ed25519", keyid: string, createdSeconds: number, opts: SignOptions = {}): PreparedSignature {
  const label = opts.label ?? "sig1";
  if (!LABEL.test(label)) throw new Error(`${label} isn't a signature label`);
  if (opts.signatureAgent !== undefined && !/^https:\/\/[^\s"\\,;]+$/.test(opts.signatureAgent)) throw new Error("Signature-Agent is an https URL");
  if (opts.tag !== undefined && !/^[\x20\x21\x23-\x5b\x5d-\x7e]*$/.test(opts.tag)) throw new Error("a tag is printable ASCII without quotes or backslashes");
  const headers: Record<string, string> = { ...r.headers, "content-digest": digest, ...(opts.signatureAgent ? { "signature-agent": `${label}="${opts.signatureAgent}"` } : {}) };
  const names = COVERED.filter((c) => (c === "@authority" ? !!authorityOf(r) : c.startsWith("@")) || headers[c] !== undefined);
  const components: Component[] = [...names.map((name) => ({ id: `"${name}"`, name })), ...(opts.signatureAgent ? [{ id: `"signature-agent";key="${label}"`, name: "signature-agent", key: label }] : [])];
  const params = `(${components.map((c) => c.id).join(" ")});created=${createdSeconds}${opts.expiresSeconds !== undefined ? `;expires=${opts.expiresSeconds}` : ""};keyid="${keyid}";alg="${alg}"${opts.tag !== undefined ? `;tag="${opts.tag}"` : ""}`;
  return { headers, base: signatureBase({ ...r, headers }, components, params), params, label };
}

/** The headers to send: the prepared ones with Signature-Input and Signature, given the signature's bytes. */
export function finishRequestSignature(p: PreparedSignature, sig: Uint8Array): Record<string, string> {
  let bin = "";
  for (const b of sig) bin += String.fromCharCode(b);
  return { ...p.headers, "signature-input": `${p.label}=${p.params}`, signature: `${p.label}=:${btoa(bin)}:` };
}

// ---------------------------------------------------------------- checking, with no crypto (1.0.0)
// Everything a request-signature check decides before it verifies the bytes: parsing, required components, algorithm,
// dates, key choice and window, agent, digest. security.ts (node:crypto, or @noble in verify/edge) and
// protocol/httpSigWebCrypto.ts (Web Crypto, no @noble) both call these, so the two can't decide differently.

/** The RFC 9421 algorithms a request may be signed with: ECDSA P-256 with SHA-256, and Ed25519 (RFC 9421 sections 3.3.4, 3.3.6). */
export const REQUEST_SIGNATURE_ALGORITHMS = ["ecdsa-p256-sha256", "ed25519"] as const;
export type RequestSignatureAlg = (typeof REQUEST_SIGNATURE_ALGORITHMS)[number];
export const WEB_BOT_AUTH_TAG = "web-bot-auth";

/** A public key a directory lists: Ed25519 (OKP) or P-256 (EC), as a JWK. */
export type RequestJwk = { kty: "OKP"; crv: "Ed25519"; x: string } | { kty: "EC"; crv: "P-256"; x: string; y: string };
/** A key a directory serves: a JWK with its kid and, optionally, nbf and exp in seconds. */
export type DirectoryKey = RequestJwk & { kid: string; use: "sig"; nbf?: number; exp?: number };
export const isRequestJwk = (k: unknown): k is RequestJwk => {
  const j = k as Partial<{ kty: string; crv: string; x: unknown; y: unknown }> | null;
  return !!j && ((j.kty === "OKP" && j.crv === "Ed25519" && typeof j.x === "string") || (j.kty === "EC" && j.crv === "P-256" && typeof j.x === "string" && typeof j.y === "string"));
};
/** The algorithm a request JWK signs with. */
export const jwkRequestAlg = (j: RequestJwk): RequestSignatureAlg => (j.kty === "OKP" ? "ed25519" : "ecdsa-p256-sha256");
/** A JWK's RFC 7638 thumbprint input: its required members, sorted, without whitespace (RFC 8037 appendix A.3 for OKP). */
export const thumbprintInput = (jwk: { kty: string; crv: string; x: string; y?: string }) =>
  JSON.stringify(jwk.kty === "OKP" ? { crv: jwk.crv, kty: jwk.kty, x: jwk.x } : { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });

/** One signature read from Signature-Input and Signature: its label, components, parameters and bytes. */
export type Parsed = { label: string; components: Component[]; params: string; created: number; expires?: number; keyid?: string; alg?: string; tag?: string; sig: Uint8Array };
const fromB64 = (s: string): Uint8Array | undefined => { try { const b = atob(s); const out = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i); return out; } catch { return undefined; } };
export function parseSignature(h: Record<string, string>): Parsed | string {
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
  const sig = fromB64(sigHdr[2]);
  if (!sig) return "missing or malformed signature";
  return { label: input[1], components, params, created: num("created") ?? NaN, expires: num("expires"), keyid: str("keyid"), alg: str("alg"), tag: str("tag"), sig };
}
export const algIssue = (alg: string | undefined) => alg !== undefined && !(REQUEST_SIGNATURE_ALGORITHMS as readonly string[]).includes(alg) ? `signature algorithm ${alg} isn't accepted; it's ${REQUEST_SIGNATURE_ALGORITHMS.join(" or ")}` : undefined;
/** A covered dictionary member the request doesn't carry can't have been signed as present. */
export const absentMember = (r: Req, p: Parsed) => p.components.find((c) => c.key !== undefined && componentValue(r, c) === undefined);
/** Before the bytes: the algorithm the signature names must be the key's, and every covered component present (RFC 9421 section 3.2). */
export function preVerifyIssue(r: Req, p: Parsed, keyAlg: RequestSignatureAlg | undefined): string | undefined {
  if (keyAlg && p.alg !== undefined && p.alg !== keyAlg) return `the signature says ${p.alg}, but the key is ${keyAlg}`;
  const missing = p.components.find((c) => componentValue(r, c) === undefined);
  return missing ? `the signature covers ${missing.id}, which the request doesn't carry` : undefined;
}

/** The checks verifyHttpSignature makes before the bytes. */
export function httpSignaturePrecheck(r: Req, p: Parsed): string[] {
  const badAlg = algIssue(p.alg);
  if (badAlg) return [badAlg];
  const gone = absentMember(r, p);
  return gone ? [`the signature covers ${gone.id}, which the request doesn't carry`] : [];
}

/** A request key's agent and window, without the key itself. */
export type KeyMeta = { agentId: string; validFrom?: string; validUntil?: string };
/** The checks verifyRequest makes before the bytes, given the body's Content-Digest; on success, the kid to verify with. */
export function requestPrecheck(r: Req, p: Parsed, keys: Record<string, KeyMeta>, nowSeconds: number, toleranceSeconds: number, digest: string): { issues: string[] } | { kid: string } {
  const covered = p.components.filter((c) => c.key === undefined).map((c) => c.name);
  const required = ["@method", "@path", "@query", "content-digest", "agent-id", ...(authorityOf(r) ? ["@authority"] : []), ...(r.headers["idempotency-key"] ? ["idempotency-key"] : [])];
  const missing = required.filter((c) => !covered.includes(c));
  if (missing.length) return { issues: [`signature must cover ${missing.join(", ")}`] };
  const badAlg = algIssue(p.alg);
  if (badAlg) return { issues: [badAlg] };
  if (!Number.isFinite(p.created) || Math.abs(nowSeconds - p.created) > toleranceSeconds) return { issues: ["signature is stale or undated"] };
  if (p.expires !== undefined && nowSeconds > p.expires) return { issues: ["signature has expired"] };
  const k = p.keyid && Object.hasOwn(keys, p.keyid) ? keys[p.keyid] : undefined;   // own keys only: not "constructor"
  if (!k) return { issues: ["unknown signing key"] };
  const now = nowSeconds * 1000;
  if ((k.validFrom && now < Date.parse(k.validFrom)) || (k.validUntil && now >= Date.parse(k.validUntil))) return { issues: ["the signing key isn't valid now"] };
  if (k.agentId !== r.headers["agent-id"]) return { issues: ["the signing key belongs to a different agent"] };
  if (r.headers["content-digest"] !== digest) return { issues: ["content digest doesn't match the body"] };
  const gone = absentMember(r, p);
  if (gone) return { issues: [`the signature covers ${gone.id}, which the request doesn't carry`] };
  return { kid: p.keyid! };
}

/** The directory URL a request's Signature-Agent names for its signature: the member keyed by its label, or the earlier bare string. */
export function signatureAgentUrl(headers: Record<string, string>): string | undefined {
  const p = parseSignature(headers), raw = headers["signature-agent"]?.trim();
  if (typeof p === "string" || raw === undefined) return undefined;
  const member = dictionaryMember(raw, p.label) ?? (/^"[^"\\]*"$/.test(raw) ? raw : undefined);
  const url = member?.slice(1, -1);
  return url && /^https:\/\/[^\s]+$/.test(url) ? url : undefined;
}

/**
 * The checks webBotAuthIssues makes before the bytes (see security.ts for the draft it follows), given the body's
 * Content-Digest and each directory key's thumbprint; on success, the directory key to verify with.
 */
export function webBotAuthPrecheck(r: Req, p: Parsed, directory: { keys?: unknown[] }, nowSeconds: number, toleranceSeconds: number, digest: string, thumbprint: (k: RequestJwk) => string): { issues: string[] } | { jwk: DirectoryKey } {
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
  // 0.118.0: a signed Content-Digest is checked against the body, so a body swapped under a signed digest header fails
  if (p.components.some((c) => c.name === "content-digest" && c.key === undefined) && r.headers["content-digest"] !== undefined && r.headers["content-digest"] !== digest)
    out.push("content digest doesn't match the body");
  if (out.length) return { issues: out };
  const jwk = (directory.keys ?? []).find((k) => isRequestJwk(k) && thumbprint(k) === p.keyid) as DirectoryKey | undefined;
  if (!jwk) return { issues: ["the directory has no key whose thumbprint is the signature's keyid"] };
  if ((typeof jwk.nbf === "number" && nowSeconds < jwk.nbf) || (typeof jwk.exp === "number" && nowSeconds >= jwk.exp)) return { issues: ["the signing key isn't valid now"] };
  return { jwk };
}
