/**
 * Key pinning: a registry keeps the keys it verified for a publisher, and adopts a change only when the publisher's
 * pinned keys sign for it, or the registry's operator approves it after checking with the publisher out of band.
 *
 * Why: a registry finds a publisher's keys by fetching its manifest over TLS, and TLS certificates are ECC or RSA today.
 * Requiring ML-DSA on every signature (0.68.0) stops a record being stripped back to ES256, but someone able to forge a
 * TLS certificate could serve a manifest listing their own keys, ML-DSA included, or cutting the publisher's keys down
 * until it can sign nothing. So no manifest is believed on its own word about its keys (0.70.0; 0.69.0 let narrowing
 * through unsigned, which a forged manifest could use to lock a publisher out).
 *
 *   - Every change to the signing set (record keys, the managed host, delivery keys) needs a `keyChange` in the new
 *     manifest: the hash of the pinned set and of the new one, signed by keys valid in the pinned set at the registry's
 *     own time.
 *   - A change that only narrows (a key removed, retired, reported compromised, a host's grant cut back or ended) may
 *     be signed by any one valid pinned key, so a publisher that has lost one of its keys can still revoke it. A change
 *     that adds or widens anything needs the hybrid signature every other record does.
 *   - 0.91.0: a narrowing that changes or removes a valid ML-DSA-65/87 key, or a valid required key, must also be signed
 *     by an ML-DSA-65 or ML-DSA-87 pinned key it leaves unchanged. Otherwise a forged ES256 signature could shorten the
 *     last post-quantum key to expire a second later, or drop the key whose algorithm the publisher requires.
 *   - The keys that authorize are the publisher's own record keys. A managed host's keys authorize only for a publisher
 *     with no record keys, and then only changes to the host's own keys: never the publisher's record keys, the host's
 *     kinds, letters, domain or term, which would let a host grant itself more.
 *   - No change may leave a publisher with record keys but no valid ML-DSA-65 or ML-DSA-87 key among them, which would
 *     leave it unable to sign anything, this keyChange included.
 *   - Anything else is held: the registry keeps the pinned set and its operator decides.
 *   - Every adopted set is kept, append-only, with when and how it was adopted.
 *
 * The first set is trusted on first use, as every registration is, and the operator's approval of the publisher (a
 * person checking its identity and domain) is what anchors it.
 */
import { z } from "zod";
import { IsoDateTime, RecordId, Digest } from "../core/primitives";
import { canonicalHash } from "./mandates";
import { checkSigned, checkJws, BAD_KEY_HINT, windowIssue, signClaims, signedIssue, keyFromJwk, Cosignatures, Jws, PQ_ACCEPTED, type SignKey, type Signer, type SigningKey, type SignatureAlg } from "./signatures";
import type { RecordKey, ManagedHostT } from "./registryRecords";

type RecordKeyT = z.infer<typeof RecordKey>;
/**
 * The part of a manifest that says what may sign for the publisher (its record keys, managed host and webhook delivery
 * keys) and where the registry alerts it about key changes (0.71.0), pinned with them so a forged manifest can't redirect it.
 */
export type SigningSet = { recordKeys?: RecordKeyT[]; host?: ManagedHostT; deliveryKeys?: RecordKeyT[]; keyAlerts?: { webhook: string } };

/** A public key's identity, whatever its kid: an EC key's coordinates or an ML-DSA key's bytes. */
export const publicKeyId = (k: { jwk: unknown }) => { const j = k.jwk as { x?: string; y?: string; pub?: string }; return j.pub ?? `${j.x}.${j.y}`; };

/** The canonical hash of a signing set: every key with its id, public key and window, the managed host's grant, and the delivery keys. */
export function signingSetHash(m: SigningSet): string {
  const key = (k: RecordKeyT) => ({ kid: k.kid, key: publicKeyId(k), validFrom: k.validFrom ?? null, validUntil: k.validUntil ?? null, compromised: k.compromised ?? false, required: k.required ?? false });
  const byKid = (a: { kid: string }, b: { kid: string }) => (a.kid < b.kid ? -1 : a.kid > b.kid ? 1 : 0);
  return canonicalHash({
    recordKeys: (m.recordKeys ?? []).map(key).sort(byKid),
    host: m.host ? { domain: m.host.domain, keys: m.host.keys.map(key).sort(byKid), kinds: [...m.host.kinds].sort(), letters: m.host.letters ?? false, validUntil: m.host.validUntil ?? null } : null,
    deliveryKeys: (m.deliveryKeys ?? []).map(key).sort(byKid),
    keyAlerts: m.keyAlerts?.webhook ?? null,
  });
}

/** The publisher's statement, in its new manifest, that its pinned keys authorize the new signing set. */
export const KeyChange = z.object({
  publisherId: RecordId,
  /** The signing set the registry has pinned, by signingSetHash. */
  from: Digest,
  /** The signing set this manifest lists, by signingSetHash. */
  to: Digest,
  /** When the publisher made it. Informational: the registry judges the pinned keys at its own time. */
  issuedAt: IsoDateTime,
  /** By a key valid in the pinned set: its record keys, or its managed host's only when it has none of its own. */
  signature: Jws,
  /** The same claims signed by the pinned set's other keys: hybrid (an ML-DSA-65 or ML-DSA-87 signature) for any change that widens. */
  cosignatures: Cosignatures.optional(),
}).strict();
export type KeyChangeT = z.infer<typeof KeyChange>;

const changeClaims = (c: Omit<KeyChangeT, "signature" | "cosignatures">) => ({ typ: "pf-keychange", publisherId: c.publisherId, from: c.from, to: c.to, issuedAt: c.issuedAt });

/** Signs a key change with keys from the pinned set: the primary and `also` (an ML-DSA key, which widening needs). */
export function signKeyChange(c: Omit<KeyChangeT, "signature" | "cosignatures">, key: SignKey, kid: string, also: Signer[] = []): KeyChangeT {
  return { ...c, ...signClaims("pf-keychange+jwt", changeClaims(c), { key, kid }, also) };
}

// 0.89.0: a key reported compromised authorizes nothing, whatever its window says
const ringOf = (keys: RecordKeyT[]): Record<string, SigningKey> => Object.fromEntries(keys.filter((k) => !k.compromised).map((k) => [k.kid, { key: keyFromJwk(k.jwk), validFrom: k.validFrom, validUntil: k.validUntil, required: k.required }]));
/** The keys that may authorize a change: the pinned record keys, or the managed host's when the publisher has none. */
const authorizers = (pinned: SigningSet) => (pinned.recordKeys?.length ? { by: "record" as const, keys: pinned.recordKeys } : { by: "host" as const, keys: pinned.host?.keys ?? [] });

/**
 * Problems with a key change, judged at the registry's time `at`; [] when the pinned keys authorize `fresh`. `hybrid`
 * (for a change that widens) needs the full signature rule; otherwise one valid pinned key's signature is enough, and
 * every signature present must still verify.
 */
/**
 * `pqKids` (0.91.0), for a narrowing that touches post-quantum keys: the pinned ML-DSA keys it leaves unchanged, one of
 * which must have signed it.
 */
export function keyChangeIssues(change: unknown, publisherId: string, pinned: SigningSet, fresh: SigningSet, at: string, hybrid = true, pqKids?: string[]): string[] {
  const p = KeyChange.safeParse(change);
  if (!p.success) return ["the key change isn't valid: " + p.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")];
  const c = p.data, out: string[] = [];
  if (c.publisherId !== publisherId) out.push(`the key change is for ${c.publisherId}, not ${publisherId}`);
  if (c.from !== signingSetHash(pinned)) out.push("the key change starts from a signing set the registry hasn't pinned");
  if (c.to !== signingSetHash(fresh)) out.push("the key change names a different signing set from the one the manifest lists");
  if (out.length) return out;
  const ring = ringOf(authorizers(pinned).keys);
  let claims: Record<string, unknown>;
  if (hybrid) {
    const r = checkSigned(c.signature, c.cosignatures, ring, at, "the pinned", "pf-keychange+jwt");
    if (!r.ok) return [signedIssue(r.issue, "the key change", publisherId, "the pinned")];
    claims = r.primary.claims;
  } else {
    // narrowing: any one valid pinned key, but every signature present verifies, by a distinct key, over one payload
    const all = [c.signature, ...(c.cosignatures ?? [])].map((s) => checkJws(s, ring));
    const bad = all.find((x) => !x.ok);
    if (bad && !bad.ok && bad.why === "bad_key") return [`the pinned keyring's entry for ${bad.kid} isn't a signing key: ${BAD_KEY_HINT}`];
    if (bad && !bad.ok) return [bad.why === "unknown_key" ? `the key change isn't signed with a key ${publisherId} has pinned` : bad.why === "bad_signature" ? "the key change's signature doesn't verify" : "the key change's signature is malformed"];
    const good = all.filter((x): x is Extract<typeof x, { ok: true }> => x.ok);
    if (good.some((x) => x.header.typ !== "pf-keychange+jwt")) return ["a signature isn't a pf-keychange+jwt token"];
    if (new Set(good.map((x) => x.payload)).size !== 1 || new Set(good.map((x) => x.kid)).size !== good.length) return ["the key change's signatures aren't by distinct keys over one payload"];
    const w = good.map((x) => windowIssue(x.entry, x.kid, at)).find(Boolean);
    if (w) return [`the pinned ${w}`];
    if (pqKids && !good.some((x) => pqKids.includes(x.kid)))
      return ["the change alters or removes a post-quantum or required key, so it must also be signed by an ML-DSA-65 or ML-DSA-87 pinned key it leaves unchanged"];
    claims = good[0].claims;
  }
  const got = claims as ReturnType<typeof changeClaims>;
  return got.typ === "pf-keychange" && got.publisherId === c.publisherId && got.from === c.from && got.to === c.to && got.issuedAt === c.issuedAt ? [] : ["the key change was altered after it was signed"];
}

const t = (s: string | undefined, open: number) => (s === undefined ? open : Date.parse(s));
/** Whether a key in the new set is one pinned key, the same public key under the same id, with a window no wider. */
function keyNarrows(k: RecordKeyT, pinned: RecordKeyT[]): boolean {
  const p = pinned.find((x) => x.kid === k.kid);
  if (!p || publicKeyId(p) !== publicKeyId(k)) return false;
  if (t(k.validFrom, -Infinity) < t(p.validFrom, -Infinity)) return false;
  if (t(k.validUntil, Infinity) > t(p.validUntil, Infinity)) return false;
  if (p.compromised && !k.compromised) return false;
  if (p.required && !k.required) return false;   // dropping `required` would let an older verifier accept ES256 alone
  return true;
}

/** Whether a host grant is the pinned one or cut back: same domain, no new kind, no letters it didn't have, no later end. */
const grantNarrows = (ph: ManagedHostT, fh: ManagedHostT) => ph.domain === fh.domain && fh.kinds.every((k) => ph.kinds.includes(k))
  && !(fh.letters && !ph.letters) && t(fh.validUntil, Infinity) <= t(ph.validUntil, Infinity);

/** Whether `fresh` lets nothing sign that `pinned` didn't: every key and grant is one pinned, cut back or removed. */
export function narrows(pinned: SigningSet, fresh: SigningSet): boolean {
  if ((fresh.keyAlerts?.webhook ?? null) !== (pinned.keyAlerts?.webhook ?? null)) return false;   // where alerts go never changes as "narrowing"
  if (!(fresh.recordKeys ?? []).every((k) => keyNarrows(k, pinned.recordKeys ?? []))) return false;
  if (!(fresh.deliveryKeys ?? []).every((k) => keyNarrows(k, pinned.deliveryKeys ?? []))) return false;
  if (!fresh.host) return true;
  const ph = pinned.host;
  if (!ph || !grantNarrows(ph, fresh.host)) return false;
  return fresh.host.keys.every((k) => keyNarrows(k, ph.keys));
}

/** Whether a set's record keys, if it has any, include an ML-DSA-65 or ML-DSA-87 key valid at `at`. */
export function hasLivePqKey(keys: RecordKeyT[], at: string): boolean {
  const now = Date.parse(at);
  return keys.some((k) => !k.compromised && (k.jwk as { kty?: string }).kty === "AKP" && PQ_ACCEPTED.includes((k.jwk as { alg: SignatureAlg }).alg)
    && t(k.validFrom, -Infinity) <= now && now < t(k.validUntil, Infinity));
}

const keyJson = (k: RecordKeyT) => JSON.stringify({ kid: k.kid, key: publicKeyId(k), validFrom: k.validFrom ?? null, validUntil: k.validUntil ?? null, compromised: k.compromised ?? false, required: k.required ?? false });
const isPq = (k: RecordKeyT) => (k.jwk as { kty?: string }).kty === "AKP" && PQ_ACCEPTED.includes((k.jwk as { alg: SignatureAlg }).alg);
const liveAt = (k: RecordKeyT, now: number) => !k.compromised && t(k.validFrom, -Infinity) <= now && now < t(k.validUntil, Infinity);
const keptIn = (k: RecordKeyT, fresh: RecordKeyT[]) => fresh.some((f) => keyJson(f) === keyJson(k));
const keyLists = (m: SigningSet) => [m.recordKeys ?? [], m.host?.keys ?? [], m.deliveryKeys ?? []];

/**
 * 0.91.0: whether a change alters or removes a key that's valid at `at` and is either ML-DSA-65/87 or required, in the
 * record keys, the managed host's keys or the delivery keys. A narrowing that does needs a post-quantum signature.
 */
export function touchesPqKeys(pinned: SigningSet, fresh: SigningSet, at: string): boolean {
  const now = Date.parse(at), f = keyLists(fresh);
  return keyLists(pinned).some((list, i) => list.some((k) => liveAt(k, now) && (isPq(k) || k.required) && !keptIn(k, f[i])));
}

/** 0.91.0: the authorizing pinned ML-DSA-65/87 keys valid at `at` that a change leaves exactly as they were. */
export function unchangedPqAuthorizers(pinned: SigningSet, fresh: SigningSet, at: string): string[] {
  const now = Date.parse(at), auth = authorizers(pinned), kept = auth.by === "record" ? fresh.recordKeys ?? [] : fresh.host?.keys ?? [];
  return auth.keys.filter((k) => isPq(k) && liveAt(k, now) && keptIn(k, kept)).map((k) => k.kid);
}

/** One adopted signing set in a publisher's pinned history. */
export const PinnedSet = z.object({
  set: Digest,
  recordKeys: z.array(z.unknown()).default([]),
  host: z.unknown().optional(),
  adoptedAt: IsoDateTime,
  deliveryKeys: z.array(z.unknown()).optional(),
  keyAlerts: z.object({ webhook: z.string() }).optional(),
  verification: z.object({ method: z.string(), checkedAt: z.string() }).optional(),
  note: z.string().optional(),
  /** registered: first use; narrowed: cut back, signed by a pinned key; signed: widened, signed hybrid by the pinned keys; approved: the operator approved it. */
  how: z.enum(["registered", "narrowed", "signed", "approved"]),
});
export type PinnedSetT = { set: string; recordKeys: RecordKeyT[]; host?: ManagedHostT; deliveryKeys?: RecordKeyT[]; keyAlerts?: { webhook: string }; adoptedAt: string;
  how: "registered" | "narrowed" | "signed" | "approved";
  /** For an approved change: how the operator verified it with the publisher, and when (public); who approved (kept private by a registry). */
  verification?: { method: string; checkedAt: string }; approvedBy?: string; note?: string };

export const pinSet = (m: SigningSet, at: string, how: PinnedSetT["how"]): PinnedSetT =>
  ({ set: signingSetHash(m), recordKeys: m.recordKeys ?? [], ...(m.host ? { host: m.host } : {}), ...(m.deliveryKeys?.length ? { deliveryKeys: m.deliveryKeys } : {}), ...(m.keyAlerts ? { keyAlerts: m.keyAlerts } : {}), adoptedAt: at, how });

/**
 * What a registry does with a freshly fetched manifest, given the set it has pinned: keep it (unchanged), adopt it (a
 * keyChange the pinned keys signed: `narrowed` or `signed`), or hold it for the operator, with why.
 */
export function keyTransition(publisherId: string, pinned: SigningSet, fresh: SigningSet & { keyChange?: unknown }, at: string):
  { action: "unchanged" } | { action: "adopt"; pinned: PinnedSetT } | { action: "hold"; set: string; reasons: string[] } {
  const to = signingSetHash(fresh), hold = (reasons: string[]) => ({ action: "hold" as const, set: to, reasons });
  if (to === signingSetHash(pinned)) return { action: "unchanged" };
  // 0.89.0: removing every record key isn't a narrowing one classical key may sign: it leaves the publisher unable to
  // sign, or hands its keys' authority to its managed host. Only the operator adopts it.
  if (pinned.recordKeys?.length && !fresh.recordKeys?.length) return hold(["the new set removes every record key, which would leave the publisher unable to sign or give its managed host authority over its keys; only the registry operator can approve that"]);
  // a set with record keys keeps a live post-quantum key among them, or it couldn't sign anything again, this included
  if (fresh.recordKeys?.length && !hasLivePqKey(fresh.recordKeys, at)) return hold(["the new record keys include no ML-DSA-65 or ML-DSA-87 key valid now, so the publisher could sign nothing"]);
  // the same for a publisher whose managed host is its only signer (0.70.1)
  if (!fresh.recordKeys?.length && fresh.host && !hasLivePqKey(fresh.host.keys, at)) return hold(["the managed host's keys, the publisher's only signers, include no ML-DSA-65 or ML-DSA-87 key valid now, so nothing could be signed"]);
  const narrowing = narrows(pinned, fresh), auth = authorizers(pinned);
  if (auth.by === "host" && !narrowing) {
    // a host signs for a publisher with no keys of its own, but can't grant itself more: only its own keys may change
    if (fresh.recordKeys?.length) return hold(["record keys for a publisher that had none can be added only with the registry operator's approval; a managed host's keys can't authorize them"]);
    if (!fresh.host || !pinned.host || !grantNarrows(pinned.host, fresh.host) || !(fresh.deliveryKeys ?? []).every((k) => keyNarrows(k, pinned.deliveryKeys ?? []))
      || (fresh.keyAlerts?.webhook ?? null) !== (pinned.keyAlerts?.webhook ?? null))
      return hold(["a managed host's keys can authorize changes only to its own keys, not its grant (domain, kinds, letters, term) or other keys"]);
  }
  if (fresh.keyChange === undefined) return hold([`the manifest changes its signing keys without a keyChange signed by the pinned keys${narrowing ? " (any one valid pinned key may sign a change that only narrows)" : ""}`]);
  // 0.91.0: a narrowing that alters a post-quantum or required key is signed by a post-quantum key it leaves unchanged
  const pqKids = narrowing && touchesPqKeys(pinned, fresh, at) ? unchangedPqAuthorizers(pinned, fresh, at) : undefined;
  if (pqKids && !pqKids.length) return hold(["the change alters or removes the publisher's last valid post-quantum keys, or a required key, and leaves no ML-DSA-65 or ML-DSA-87 pinned key unchanged to sign for it; only the registry operator can approve that"]);
  const issues = keyChangeIssues(fresh.keyChange, publisherId, pinned, fresh, at, !narrowing, pqKids);
  return issues.length ? hold(issues) : { action: "adopt", pinned: pinSet(fresh, at, narrowing ? "narrowed" : "signed") };
}

/** The pinned set in force at a time: the last adopted at or before it. Verify a record against it, at its received time. */
export const pinnedAt = (history: PinnedSetT[], at: string): PinnedSetT | undefined =>
  [...history].filter((h) => Date.parse(h.adoptedAt) <= Date.parse(at)).sort((a, b) => Date.parse(a.adoptedAt) - Date.parse(b.adoptedAt)).at(-1);
