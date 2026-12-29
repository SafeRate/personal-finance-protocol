/**
 * 0.116.0: a registry's key-change notice, checked where it arrives. The registry posts `registry.key_change` to a
 * publisher's `keyAlerts.webhook`, signed with RFC 9421 by its delivery key (PROTOCOL, key pinning, Alerts).
 * `verifyRegistryNotice` checks one with the keys the registry lists in `deliveryKeys`, in Node and, through
 * `personal-finance-protocol/verify/edge`, in a Worker: the same `verifyRequest` either way, so a receiver can check
 * a notice before it pages anyone. A notice that passes still only says something changed; the public list at its
 * `keys` link is the record.
 */
import { z } from "zod";
import { verifyRequest } from "./security";
import { keyFromJwk } from "./signatures";
import { PublicJwk } from "./jwk";
import { IsoDateTime, RecordId } from "../core/primitives";
import type { KeyObject } from "node:crypto";

/** The agent-id the registry signs its notices as. */
export const REGISTRY_AGENT_ID = "registry.personalfinanceprotocol.org";
/** Where the registry lists its delivery keys: `deliveryKeys` in the project's manifest. */
export const REGISTRY_DELIVERY_KEYS_URL = "https://personalfinanceprotocol.org/.well-known/personal-finance.json";

/** What a registry posts: a change to a publisher's pinned keys, held for the operator or adopted. */
export const RegistryKeyNotice = z.object({
  type: z.literal("registry.key_change"),
  status: z.enum(["held", "adopted"]),
  publisherId: RecordId,
  /** The signing set's hash. */
  set: z.string().min(1),
  /** How an adopted set was adopted (unchanged, narrowed, signed, approved). */
  how: z.string().optional(),
  /** Why a held set was held. */
  reasons: z.array(z.string()).optional(),
  at: IsoDateTime,
  /** The publisher's key history and notices at the registry: the record a receiver checks. */
  keys: z.string().url(),
});
export type RegistryKeyNotice = z.infer<typeof RegistryKeyNotice>;

/** A delivery key as a manifest lists it. */
export type DeliveryKey = { kid: string; jwk: z.input<typeof PublicJwk>; validFrom?: string; validUntil?: string; compromised?: boolean };
/** A notice as received: a Fetch `Request`, or its parts. */
export type NoticeRequest = { method: string; url: string; headers: Record<string, string> | { forEach(cb: (value: string, key: string) => void): void }; body: string };
type FetchLike = { method: string; url: string; headers: { forEach(cb: (value: string, key: string) => void): void }; text(): Promise<string> };

export type RegistryNoticeCheck = { ok: true; notice: RegistryKeyNotice } | { ok: false; issues: string[] };

export type RegistryNoticeOptions = {
  /** The registry's `deliveryKeys`, from its manifest (REGISTRY_DELIVERY_KEYS_URL). */
  deliveryKeys: DeliveryKey[];
  /** Your own publisher id: a notice about another publisher is refused. */
  publisherId?: string;
  /** When it's checked; now by default. */
  now?: Date;
  /** How far the signature's created time may be from now, in seconds; 300 by default. */
  toleranceSeconds?: number;
  /** The agent the keys belong to; the registry's by default. A mirror or a staging registry may sign as another. */
  agentId?: string;
};

const headerMap = (h: NoticeRequest["headers"]): Record<string, string> => {
  const out: Record<string, string> = {};
  if (typeof (h as { forEach?: unknown }).forEach === "function") (h as { forEach(cb: (v: string, k: string) => void): void }).forEach((v, k) => { out[k.toLowerCase()] = v; });
  else for (const [k, v] of Object.entries(h)) out[k.toLowerCase()] = v;
  return out;
};

/** Checks a notice's parts, synchronously: the signature, digest and freshness, then the body. */
export function registryNoticeIssues(r: NoticeRequest, opts: RegistryNoticeOptions): RegistryNoticeCheck {
  let url: URL;
  try { url = new URL(r.url); } catch { return { ok: false, issues: ["the request's url isn't a URL"] }; }
  if (r.method.toUpperCase() !== "POST") return { ok: false, issues: ["a notice is a POST"] };
  const agentId = opts.agentId ?? REGISTRY_AGENT_ID, keys: Record<string, { key: KeyObject; agentId: string; validFrom?: string; validUntil?: string }> = {};
  for (const k of opts.deliveryKeys) {
    const jwk = PublicJwk.safeParse(k.jwk);
    if (!jwk.success || jwk.data.kty !== "EC") continue;   // a request signature is P-256 here; an ML-DSA key never signs one
    if (k.compromised) continue;   // 0.117.0: a compromised delivery key verifies no live alert, whatever its window
    try { keys[k.kid] = { key: keyFromJwk(jwk.data) as KeyObject, agentId, ...(k.validFrom ? { validFrom: k.validFrom } : {}), ...(k.validUntil ? { validUntil: k.validUntil } : {}) }; } catch { /* not a key */ }
  }
  if (!Object.keys(keys).length) return { ok: false, issues: ["no usable delivery key: pass the registry's deliveryKeys"] };
  const headers = headerMap(r.headers);
  const now = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  // authority is where it arrived: a notice signed for another receiver's address doesn't verify here
  const sig = verifyRequest({ method: r.method, path: url.pathname + url.search, authority: url.host, headers, body: r.body }, keys, now, opts.toleranceSeconds ?? 300);
  if (sig.length) return { ok: false, issues: sig };
  let json: unknown;
  try { json = JSON.parse(r.body); } catch { return { ok: false, issues: ["the body isn't JSON"] }; }
  const p = RegistryKeyNotice.safeParse(json);
  if (!p.success) return { ok: false, issues: p.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`) };
  const n = p.data, issues: string[] = [];
  if (opts.publisherId && n.publisherId !== opts.publisherId) issues.push(`the notice is about ${n.publisherId}, not ${opts.publisherId}`);
  // the idempotency key is signed: it names this status and set, so a signed notice can't be replayed as another
  if (headers["idempotency-key"] !== `${n.status}:${n.set}`) issues.push("the idempotency key doesn't name this notice's status and set");
  let keysUrl: URL | undefined;
  try { keysUrl = new URL(n.keys); } catch { /* the schema checked it */ }
  if (!keysUrl || keysUrl.protocol !== "https:" || keysUrl.pathname !== `/v1/registry/publishers/${encodeURIComponent(n.publisherId)}/keys`)
    issues.push("keys isn't this publisher's key history at a registry");
  return issues.length ? { ok: false, issues } : { ok: true, notice: n };
}

/**
 * Checks a notice as it arrives, from a Fetch `Request` (a Worker's, Bun's or Node's) or its parts. It reads the body:
 * pass a clone if you need it again. Returns the notice, or why it isn't one the registry sent.
 */
export async function verifyRegistryNotice(r: FetchLike | NoticeRequest, opts: RegistryNoticeOptions): Promise<RegistryNoticeCheck> {
  const parts: NoticeRequest = "text" in r && typeof r.text === "function" ? { method: r.method, url: r.url, headers: r.headers, body: await r.text() } : (r as NoticeRequest);
  return registryNoticeIssues(parts, opts);
}
