/**
 * Host-vouched publishers: an on-ramp for small brokers and loan officers who can't prove a domain. A host that has
 * proved its own domain (a shopping service like Safe Rate) vouches that it checked the party (for example its NMLS
 * record, and a manual review of its claim), signing the vouch with a key its domain lists. The party is registered in
 * the host's namespace, its records are signed by the host on its behalf, and every view shows the lower trust level
 * ("host_vouched", with the host and how it checked) beside domain-verified publishers.
 */
import { z } from "zod";
import type { KeyObject } from "node:crypto";
import { IsoDateTime, RecordId } from "../core/primitives";
import { canonicalJson } from "./mandates";
import type { SigningKey } from "./registry";
import { checkJws, signJws, windowIssue } from "./signatures";

export const VOUCH_METHODS = ["nmls_verified", "nmls_and_manual_review", "state_license_verified", "in_person"] as const;

export const Vouch = z.object({
  publisherId: RecordId,                    // in the host's namespace
  hostPublisherId: RecordId,                // the vouching host, a domain-verified publisher
  method: z.enum(VOUCH_METHODS),
  nmlsId: z.string().regex(/^\d{1,12}$/).optional(),
  checkedAt: IsoDateTime,
  acceptLicense: z.literal("CC-BY-4.0"),
}).refine((v) => v.method === "in_person" || v.method === "state_license_verified" || !!v.nmlsId, { path: ["nmlsId"], message: "an NMLS check names the NMLS id" });
export type VouchT = z.infer<typeof Vouch>;


/** The host signs a vouch with one of its record keys: a JWS over the vouch's canonical JSON. */
export function signVouch(v: z.input<typeof Vouch>, key: KeyObject, kid: string): VouchT & { signature: string } {
  const vouch = Vouch.parse(v);
  return { ...vouch, signature: signJws({ typ: "pf-vouch+jwt", kid }, canonicalJson(vouch), key) };
}

/** Problems with a signed vouch: well formed, signed by one of the host's keys, and over exactly this vouch. */
export function verifyVouch(input: unknown, hostKeys: Record<string, SigningKey>, at: string = new Date().toISOString()): string[] {
  const { signature, ...rest } = (input ?? {}) as { signature?: string };
  const v = Vouch.safeParse(rest);
  if (!v.success) return v.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  if (typeof signature !== "string") return ["the vouch isn't signed"];
  const c = checkJws({ format: "jws-es256", token: signature }, hostKeys);
  if (!c.ok) return [c.why === "unknown_key" ? "the vouch isn't signed with a key of the host" : c.why === "bad_signature" ? "the vouch's signature doesn't verify" : "the vouch's signature is malformed"];
  const w = windowIssue(c.entry, c.kid, at);
  if (w) return [`the host's ${w}`];
  if (Buffer.from(c.payload, "base64url").toString() !== canonicalJson(v.data)) return ["the vouch changed after the host signed it"];
  return [];
}
