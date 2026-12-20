/**
 * Host-vouched publishers: an on-ramp for small brokers and loan officers who can't prove a domain. A host that has
 * proved its own domain (a shopping service, say) vouches that it checked the party (for example its NMLS
 * record, and a manual review of its claim), signing the vouch with a key its domain lists. The party is registered in
 * the host's namespace, its records are signed by the host on its behalf, and every view shows the lower trust level
 * ("host_vouched", with the host and how it checked) beside domain-verified publishers. A host can also give the party
 * its own address under the host's domain (manifestHost), where the party's manifest, poppy.json and endpoints live.
 */
/** Whether a vouched party's address is under the host's verified domain: a strict subdomain of it. */
export const underHostDomain = (manifestHost: string, hostDomain: string) => manifestHost.endsWith(`.${hostDomain}`);
import { z } from "zod";
import { IsoDateTime, RecordId, Hostname, zodIssues } from "../core/primitives";
import { canonicalJson } from "./mandates";
import type { SigningKey } from "./registry";
import { checkSigned, signJws, signedIssue, unsignedFields, Cosignatures, type JwsT, type SignKey, type Signer } from "./signatures";

export const VOUCH_METHODS = ["nmls_verified", "nmls_and_manual_review", "state_license_verified", "in_person"] as const;

export const Vouch = z.object({
  publisherId: RecordId,                    // in the host's namespace
  hostPublisherId: RecordId,                // the vouching host, a domain-verified publisher
  method: z.enum(VOUCH_METHODS),
  nmlsId: z.string().regex(/^\d{1,12}$/).optional(),
  checkedAt: IsoDateTime,
  acceptLicense: z.literal("CC-BY-4.0"),
  /**
   * Where the party's own manifest is served: a subdomain of the host's verified domain, such as
   * acme.hosted.host.example. The registry checks it's under the host's domain and that the manifest there names the
   * party and the host as its managed host. Optional: without it, the party is served from the host's own manifest.
   */
  manifestHost: Hostname.optional(),
}).refine((v) => v.method === "in_person" || v.method === "state_license_verified" || !!v.nmlsId, { path: ["nmlsId"], message: "an NMLS check names the NMLS id" });
export type VouchT = z.infer<typeof Vouch>;


/** A signed vouch: the vouch, the host's compact JWS over its canonical JSON, and any cosignatures over the same payload. */
export type SignedVouch = VouchT & { signature: string; cosignatures?: JwsT[] };

/**
 * The host signs a vouch with one of its record keys (ES256 or ML-DSA): a JWS over the vouch's canonical JSON. `also`
 * cosigns the same payload with more of its keys (a hybrid record), so a host whose keyring requires ML-DSA can vouch.
 */
export function signVouch(v: z.input<typeof Vouch>, key: SignKey, kid: string, also: Signer[] = []): SignedVouch {
  const vouch = Vouch.parse(v), payload = canonicalJson(vouch);
  const one = (s: Signer) => signJws({ typ: "pf-vouch+jwt", kid: s.kid }, payload, s.key);
  return { ...vouch, signature: one({ key, kid }), ...(also.length ? { cosignatures: also.map((s) => ({ format: "jws" as const, token: one(s) })) } : {}) };
}

/**
 * Problems with a signed vouch: well formed, signed by the host's keys valid at `at` (every signature verifying, over
 * the same payload, by different keys, and covering every algorithm the host's keyring requires), and over exactly
 * this vouch.
 */
export function verifyVouch(input: unknown, hostKeys: Record<string, SigningKey>, at: string = new Date().toISOString()): string[] {
  const { signature, cosignatures, ...rest } = (input ?? {}) as { signature?: string; cosignatures?: unknown };
  const v = Vouch.safeParse(rest);
  if (!v.success) return zodIssues(v.error);
  if (typeof signature !== "string") return ["the vouch isn't signed"];
  const co = Cosignatures.optional().safeParse(cosignatures);
  if (!co.success) return zodIssues(co.error).map((m) => `cosignatures.${m}`);
  // the schemas drop unknown members, in the vouch and in each cosignature entry: none can ride along unsigned
  const extra = [...unsignedFields(rest, v.data), ...unsignedFields(cosignatures, co.data, "cosignatures")];
  if (extra.length) return [`the vouch carries fields the host's signature doesn't cover (${extra.join(", ")})`];
  const r = checkSigned({ format: "jws", token: signature }, co.data, hostKeys, at, "the host's", "pf-vouch+jwt");
  if (!r.ok) return [signedIssue(r.issue, "the vouch", "the host", "the host's")];
  if (Buffer.from(r.primary.payload, "base64url").toString() !== canonicalJson(v.data)) return ["the vouch changed after the host signed it"];
  // 0.90.0: checked here as the registry checks it, for anyone verifying a vouch: the party lives in its host's
  // namespace, and the host can't say it checked the party later than now
  const ns = (id: string) => id.split(":")[0];
  const d = v.data as { publisherId: string; hostPublisherId: string; checkedAt: string };
  if (ns(d.publisherId) !== ns(d.hostPublisherId)) return [`a vouched party lives in its host's namespace (${ns(d.hostPublisherId)}:...)`];
  if (Date.parse(d.checkedAt) > Date.parse(at) + 5 * 60_000) return [`the vouch says it was checked at ${d.checkedAt}, after ${at}`];
  return [];
}
