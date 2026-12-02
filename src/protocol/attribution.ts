/**
 * Signing attribution. The originating publisher signs the referral id, the subject it's attached to (a request,
 * application, or action), and a hash of the placements, with its own key listed in its manifest. A provider
 * verifies before acting on credit; anyone can check that the placements weren't edited after the fact.
 */
import { checkSigned, signClaims, unsignedFields, type SigningKey, type SignKey, type Signer } from "./signatures";
import type { AttributionT } from "../core/attribution";
import { canonicalHash, canonicalHashMatches } from "./mandates";

/** What the publisher signs: everything that decides who gets credit, so none of it can be edited afterwards. */
const claims = (a: AttributionT, subject: string) =>
  ({ referralId: a.referralId, subject, publisherId: a.originator.publisherId, originatorKind: a.originator.kind, placementsHash: canonicalHash(a.placements),
    touchesHash: canonicalHash(a.touches), campaign: a.campaign ?? null, firstTouchAt: a.firstTouchAt });

/** The publisher signs (ES256 or ML-DSA); `also` cosigns the same claims with more of its keys (a hybrid record). */
export function signAttribution(a: AttributionT, subject: string, key: SignKey, kid: string, also: Signer[] = []): AttributionT {
  const { signature: _s, cosignatures: _c, ...rest } = a;
  return { ...rest, ...signClaims("pf-attribution+jwt", claims(a, subject), { key, kid }, also) };
}

/**
 * Problems with an attribution's signature for this subject, or [] when it verifies against the keys of the publisher it
 * names as its originator. Pass that publisher's keys only (kid → key), never a pool of every publisher's: a key from
 * one publisher mustn't be able to claim credit for another.
 */
/** `received`, when given, is the attribution as it arrived, before parsing: a field the signature doesn't cover is refused. */
export function verifyAttribution(a: AttributionT, subject: string, originatorKeys: Record<string, SigningKey>, at: string = new Date().toISOString(), received?: unknown): string[] {
  if (!a.signature) return ["attribution isn't signed"];
  if (received !== undefined) { const extra = unsignedFields(received, a); if (extra.length) return [`the attribution carries fields its signature doesn't cover (${extra.join(", ")})`]; }
  // judged at the verifier's time, when given: a key the publisher retired or reported compromised signs nothing more.
  // checkSigned: every signature verifies, over the same claims, by different keys, covering each algorithm the keys require
  const r = checkSigned({ format: "jws", token: a.signature.token }, a.cosignatures, originatorKeys, at, `${a.originator.publisherId}'s`, "pf-attribution+jwt");
  if (!r.ok) {
    if (r.issue.startsWith("signed with a key")) return [`the attribution isn't signed with a key of ${a.originator.publisherId}`];
    if (r.issue === "a signature doesn't verify") return ["attribution signature doesn't verify"];
    if (r.issue === "a signature is malformed") return ["attribution signature is malformed"];
    if (r.issue.startsWith("a signature is a ")) return ["attribution signature isn't an attribution token"];
    return [/^key .* (wasn't valid yet|stopped being valid)/.test(r.issue) ? `the originator's ${r.issue}` : `attribution: ${r.issue}`];
  }
  if (a.signature.format === "jws-es256" && r.primary.alg !== "ES256") return ["attribution signature says jws-es256 but isn't ES256"];
  const got = r.primary.claims, want = claims(a, subject);
  // the placements' and touches' hashes are checked by the algorithm each signed claim names
  const same = (k: keyof typeof want) => k === "placementsHash" ? canonicalHashMatches(got[k], a.placements) : k === "touchesHash" ? canonicalHashMatches(got[k], a.touches) : got[k] === want[k];
  return (Object.keys(want) as (keyof typeof want)[]).filter((k) => !same(k)).map((k) => `attribution ${k} doesn't match what was signed`);
}
