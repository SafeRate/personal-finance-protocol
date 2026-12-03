/**
 * Key pinning (0.69.0): a registry keeps the keys it first verified for a publisher, and adopts new ones only when the
 * publisher's pinned keys sign for them, or the registry's operator approves the change after checking it out of band.
 *
 * Why: a registry finds a publisher's keys by fetching its manifest over TLS, and TLS certificates are ECC or RSA today.
 * Requiring ML-DSA on every signature (0.68.0) stops a record being stripped back to ES256, but someone able to forge a
 * TLS certificate could serve a manifest listing their own keys, ML-DSA included. Pinning closes that: a manifest that
 * adds or widens keys isn't believed on its own word.
 *
 *   - A change that only narrows what can sign (a key removed, retired, reported compromised, a host's grant ended or
 *     cut back) is adopted at once. It can't let anyone sign anything they couldn't before, and a publisher whose key
 *     leaked must be able to say so quickly.
 *   - A change that adds or widens anything (a new key, a later validUntil, a new managed host or kind) needs a
 *     `keyChange` in the new manifest: the hash of the pinned signing set and of the new one, signed hybrid by keys
 *     valid in the pinned set. Without it the registry keeps the pinned keys and holds the change for its operator.
 *   - Every adopted set is kept, append-only, with when and how it was adopted, so anyone can see a publisher's key
 *     history and verify a record against the keys pinned when it was received.
 *
 * The first set is trusted on first use, as every registration is, and the operator's approval of the publisher (a
 * person checking its identity and domain) is what anchors it.
 */
import { z } from "zod";
import { IsoDateTime, RecordId, Digest } from "../core/primitives";
import { canonicalHash } from "./mandates";
import { checkSigned, signClaims, signedIssue, keyFromJwk, Cosignatures, Jws, type SignKey, type Signer, type SigningKey } from "./signatures";
import type { RecordKey, ManagedHostT } from "./registryRecords";

type RecordKeyT = z.infer<typeof RecordKey>;
/** The part of a manifest that says what may sign for the publisher. */
export type SigningSet = { recordKeys?: RecordKeyT[]; host?: ManagedHostT };

/** A public key's identity, whatever its kid: an EC key's coordinates or an ML-DSA key's bytes. */
export const publicKeyId = (k: { jwk: unknown }) => { const j = k.jwk as { x?: string; y?: string; pub?: string }; return j.pub ?? `${j.x}.${j.y}`; };

/** The canonical hash of a signing set: every key with its id, public key and window, and the managed host's grant. */
export function signingSetHash(m: SigningSet): string {
  const key = (k: RecordKeyT) => ({ kid: k.kid, key: publicKeyId(k), validFrom: k.validFrom ?? null, validUntil: k.validUntil ?? null, compromised: k.compromised ?? false, required: k.required ?? false });
  const byKid = (a: { kid: string }, b: { kid: string }) => (a.kid < b.kid ? -1 : a.kid > b.kid ? 1 : 0);
  return canonicalHash({
    recordKeys: (m.recordKeys ?? []).map(key).sort(byKid),
    host: m.host ? { domain: m.host.domain, keys: m.host.keys.map(key).sort(byKid), kinds: [...m.host.kinds].sort(), letters: m.host.letters ?? false, validUntil: m.host.validUntil ?? null } : null,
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
  /** By a key valid in the pinned set (its record keys; a managed host's keys only when it has none of its own). */
  signature: Jws,
  /** The same claims signed by the pinned set's other keys: from 0.68.0 at least one is ML-DSA-65 or ML-DSA-87. */
  cosignatures: Cosignatures.optional(),
}).strict();
export type KeyChangeT = z.infer<typeof KeyChange>;

const changeClaims = (c: Omit<KeyChangeT, "signature" | "cosignatures">) => ({ typ: "pf-keychange", publisherId: c.publisherId, from: c.from, to: c.to, issuedAt: c.issuedAt });

/** Signs a key change with keys from the pinned set: the primary and `also` (an ML-DSA key, as 0.68.0 requires). */
export function signKeyChange(c: Omit<KeyChangeT, "signature" | "cosignatures">, key: SignKey, kid: string, also: Signer[] = []): KeyChangeT {
  return { ...c, ...signClaims("pf-keychange+jwt", changeClaims(c), { key, kid }, also) };
}

/** The keys that may authorize a change: the pinned record keys, or the managed host's when the publisher has none. */
const authorizers = (pinned: SigningSet): Record<string, SigningKey> => Object.fromEntries((pinned.recordKeys?.length ? pinned.recordKeys : pinned.host?.keys ?? [])
  .map((k) => [k.kid, { key: keyFromJwk(k.jwk), validFrom: k.validFrom, validUntil: k.validUntil, required: k.required }]));

/** Problems with a key change, judged at the registry's time `at`; [] when the pinned keys authorize `fresh`. */
export function keyChangeIssues(change: unknown, publisherId: string, pinned: SigningSet, fresh: SigningSet, at: string): string[] {
  const p = KeyChange.safeParse(change);
  if (!p.success) return ["the key change isn't valid: " + p.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")];
  const c = p.data, out: string[] = [];
  if (c.publisherId !== publisherId) out.push(`the key change is for ${c.publisherId}, not ${publisherId}`);
  if (c.from !== signingSetHash(pinned)) out.push("the key change starts from a signing set the registry hasn't pinned");
  if (c.to !== signingSetHash(fresh)) out.push("the key change names a different signing set from the one the manifest lists");
  if (out.length) return out;
  const r = checkSigned(c.signature, c.cosignatures, authorizers(pinned), at, "the pinned", "pf-keychange+jwt");
  if (!r.ok) return [signedIssue(r.issue, "the key change", publisherId, "the pinned")];
  const got = r.primary.claims as ReturnType<typeof changeClaims>;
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

/** Whether `fresh` lets nothing sign that `pinned` didn't: every key and grant is one pinned, cut back or removed. */
export function narrows(pinned: SigningSet, fresh: SigningSet): boolean {
  if (!(fresh.recordKeys ?? []).every((k) => keyNarrows(k, pinned.recordKeys ?? []))) return false;
  if (!fresh.host) return true;
  const ph = pinned.host;
  if (!ph || ph.domain !== fresh.host.domain) return false;
  if (!fresh.host.kinds.every((k) => ph.kinds.includes(k))) return false;
  if (fresh.host.letters && !ph.letters) return false;
  if (t(fresh.host.validUntil, Infinity) > t(ph.validUntil, Infinity)) return false;
  return fresh.host.keys.every((k) => keyNarrows(k, ph.keys));
}

/** One adopted signing set in a publisher's pinned history. */
export const PinnedSet = z.object({
  set: Digest,
  recordKeys: z.array(z.unknown()).default([]),
  host: z.unknown().optional(),
  adoptedAt: IsoDateTime,
  /** registered: first use; narrowed: only cut back; signed: the pinned keys signed a keyChange; approved: the operator approved it. */
  how: z.enum(["registered", "narrowed", "signed", "approved"]),
});
export type PinnedSetT = { set: string; recordKeys: RecordKeyT[]; host?: ManagedHostT; adoptedAt: string; how: "registered" | "narrowed" | "signed" | "approved" };

export const pinSet = (m: SigningSet, at: string, how: PinnedSetT["how"]): PinnedSetT =>
  ({ set: signingSetHash(m), recordKeys: m.recordKeys ?? [], ...(m.host ? { host: m.host } : {}), adoptedAt: at, how });

/**
 * What a registry does with a freshly fetched manifest, given the set it has pinned: keep it (unchanged), adopt it
 * (narrowed, or a valid keyChange signed by the pinned keys), or hold it for the operator, with why.
 */
export function keyTransition(publisherId: string, pinned: SigningSet, fresh: SigningSet & { keyChange?: unknown }, at: string):
  { action: "unchanged" } | { action: "adopt"; pinned: PinnedSetT } | { action: "hold"; set: string; reasons: string[] } {
  const to = signingSetHash(fresh);
  if (to === signingSetHash(pinned)) return { action: "unchanged" };
  if (narrows(pinned, fresh)) return { action: "adopt", pinned: pinSet(fresh, at, "narrowed") };
  if (fresh.keyChange === undefined) return { action: "hold", set: to, reasons: ["the manifest adds or widens signing keys without a keyChange signed by the pinned keys"] };
  const issues = keyChangeIssues(fresh.keyChange, publisherId, pinned, fresh, at);
  return issues.length ? { action: "hold", set: to, reasons: issues } : { action: "adopt", pinned: pinSet(fresh, at, "signed") };
}

/** The pinned set in force at a time: the last adopted at or before it. Verify a record against it, at its received time. */
export const pinnedAt = (history: PinnedSetT[], at: string): PinnedSetT | undefined =>
  [...history].filter((h) => Date.parse(h.adoptedAt) <= Date.parse(at)).sort((a, b) => Date.parse(a.adoptedAt) - Date.parse(b.adoptedAt)).at(-1);
