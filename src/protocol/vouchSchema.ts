/**
 * A managed host's vouch for a provider it hosts (0.117.0, moved from vouch.ts so the edge signer can sign one). No
 * node: imports.
 */
import { z } from "zod";
import { IsoDateTime, RecordId, Hostname } from "../core/primitives";

export const VOUCH_TYP = "pf-vouch+jwt";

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
