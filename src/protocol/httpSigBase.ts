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
