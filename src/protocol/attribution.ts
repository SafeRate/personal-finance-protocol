/**
 * Signing attribution. The originating publisher signs the referral id, the subject it's attached to (a request,
 * application, or action), and a hash of the placements, with its own key listed in its manifest. A provider
 * verifies before acting on credit; anyone can check that the placements weren't edited after the fact.
 */
import { type KeyObject } from "node:crypto";
import { signEs256, verifyEs256 } from "./es256";
import type { AttributionT } from "../core/attribution";
import { canonicalHash } from "./mandates";

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
/** What the publisher signs: everything that decides who gets credit, so none of it can be edited afterwards. */
const claims = (a: AttributionT, subject: string) =>
  ({ referralId: a.referralId, subject, publisherId: a.originator.publisherId, originatorKind: a.originator.kind, placementsHash: canonicalHash(a.placements),
    touchesHash: canonicalHash(a.touches), campaign: a.campaign ?? null, firstTouchAt: a.firstTouchAt });

export function signAttribution(a: AttributionT, subject: string, key: KeyObject, kid: string): AttributionT {
  const h = b64u(JSON.stringify({ alg: "ES256", typ: "pf-attribution+jwt", kid })), p = b64u(JSON.stringify(claims(a, subject)));
  const sig = signEs256(`${h}.${p}`, key);
  return { ...a, signature: { format: "jws-es256", token: `${h}.${p}.${b64u(sig)}` } };
}

/**
 * Problems with an attribution's signature for this subject, or [] when it verifies against the keys of the publisher it
 * names as its originator. Pass that publisher's keys only (kid → key), never a pool of every publisher's: a key from
 * one publisher mustn't be able to claim credit for another.
 */
export function verifyAttribution(a: AttributionT, subject: string, originatorKeys: Record<string, KeyObject>): string[] {
  if (!a.signature) return ["attribution isn't signed"];
  const [h, p, s, extra] = a.signature.token.split(".");
  if (!h || !p || !s || extra !== undefined) return ["attribution signature is malformed"];
  try {
    const header = JSON.parse(Buffer.from(h, "base64url").toString());
    if (header.alg !== "ES256" || header.typ !== "pf-attribution+jwt") return ["attribution signature isn't an ES256 attribution token"];
    const key = Object.hasOwn(originatorKeys, header.kid) ? originatorKeys[header.kid] : undefined;
    if (!key) return [`the attribution isn't signed with a key of ${a.originator.publisherId}`];
    if (!verifyEs256(`${h}.${p}`, Buffer.from(s, "base64url"), key)) return ["attribution signature doesn't verify"];
    const got = JSON.parse(Buffer.from(p, "base64url").toString());
    const want = claims(a, subject);
    return (Object.keys(want) as (keyof typeof want)[]).filter((k) => got[k] !== want[k]).map((k) => `attribution ${k} doesn't match what was signed`);
  } catch { return ["attribution signature is malformed"]; }
}
