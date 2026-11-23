/**
 * Signing attribution. The originating publisher signs the referral id, the subject it's attached to (a request,
 * application, or action), and a hash of the placements, with its own key listed in its manifest. A provider
 * verifies before acting on credit; anyone can check that the placements weren't edited after the fact.
 */
import { createSign, createVerify, type KeyObject } from "node:crypto";
import type { AttributionT } from "../core/attribution";
import { canonicalHash } from "./mandates";

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const claims = (a: AttributionT, subject: string) =>
  ({ referralId: a.referralId, subject, publisherId: a.originator.publisherId, placementsHash: canonicalHash(a.placements), touchesHash: canonicalHash(a.touches) });

export function signAttribution(a: AttributionT, subject: string, key: KeyObject, kid: string): AttributionT {
  const h = b64u(JSON.stringify({ alg: "ES256", typ: "pf-attribution+jwt", kid })), p = b64u(JSON.stringify(claims(a, subject)));
  const sig = createSign("SHA256").update(`${h}.${p}`).sign({ key, dsaEncoding: "ieee-p1363" });
  return { ...a, signature: { format: "jws-es256", token: `${h}.${p}.${b64u(sig)}` } };
}

/** Problems with an attribution's signature for this subject, or [] when it verifies against the publisher's keys. */
export function verifyAttribution(a: AttributionT, subject: string, publisherKeys: Record<string, KeyObject>): string[] {
  if (!a.signature) return ["attribution isn't signed"];
  const [h, p, s] = a.signature.token.split(".");
  try {
    const header = JSON.parse(Buffer.from(h, "base64url").toString());
    const key = publisherKeys[header.kid];
    if (!key) return ["unknown publisher key"];
    if (!createVerify("SHA256").update(`${h}.${p}`).verify({ key, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"))) return ["attribution signature doesn't verify"];
    const got = JSON.parse(Buffer.from(p, "base64url").toString());
    const want = claims(a, subject);
    return (Object.keys(want) as (keyof typeof want)[]).filter((k) => got[k] !== want[k]).map((k) => `attribution ${k} doesn't match what was signed`);
  } catch { return ["attribution signature is malformed"]; }
}
