/**
 * Signing attribution. The originating publisher signs the referral id, the subject it's attached to (a request,
 * application, or action), and a hash of the placements, with its own key listed in its manifest. A provider
 * verifies before acting on credit; anyone can check that the placements weren't edited after the fact.
 */
import { type KeyObject } from "node:crypto";
import { checkJws, signJws, windowIssue, unsignedFields, type SigningKey } from "./signatures";
import type { AttributionT } from "../core/attribution";
import { canonicalHash } from "./mandates";

/** What the publisher signs: everything that decides who gets credit, so none of it can be edited afterwards. */
const claims = (a: AttributionT, subject: string) =>
  ({ referralId: a.referralId, subject, publisherId: a.originator.publisherId, originatorKind: a.originator.kind, placementsHash: canonicalHash(a.placements),
    touchesHash: canonicalHash(a.touches), campaign: a.campaign ?? null, firstTouchAt: a.firstTouchAt });

export function signAttribution(a: AttributionT, subject: string, key: KeyObject, kid: string): AttributionT {
  return { ...a, signature: { format: "jws", token: signJws({ typ: "pf-attribution+jwt", kid }, JSON.stringify(claims(a, subject)), key) } };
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
  const c = checkJws({ format: "jws", token: a.signature.token }, originatorKeys);
  if (!c.ok) return [c.why === "unknown_key" ? `the attribution isn't signed with a key of ${a.originator.publisherId}` : c.why === "bad_signature" ? "attribution signature doesn't verify" : "attribution signature is malformed"];
  if (a.signature.format === "jws-es256" && c.alg !== "ES256") return ["attribution signature says jws-es256 but isn't ES256"];
  if (c.header.typ !== "pf-attribution+jwt") return ["attribution signature isn't an attribution token"];
  // judged at the verifier's time, when given: a key the publisher retired or reported compromised signs nothing more
  const w = windowIssue(c.entry, c.kid, at);
  if (w) return [`the originator's ${w}`];
  const got = c.claims, want = claims(a, subject);
  return (Object.keys(want) as (keyof typeof want)[]).filter((k) => got[k] !== want[k]).map((k) => `attribution ${k} doesn't match what was signed`);
}
