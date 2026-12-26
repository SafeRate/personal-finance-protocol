/**
 * Person profiles: the public page for one of a provider's people a shopper deals with, such as a loan officer or an
 * insurance agent. The employer publishes it, signed with its own keys, so the profile is the employer's statement that
 * this person works for it. A person is addressed two ways:
 *
 *   - the record id, in the employer's namespace (acme:jane-doe), as licenses and preferredOriginators already use;
 *   - a typed public identifier, nmls:<digits> or npn:<digits>, which follows the person from one employer to the next.
 *
 * NMLS ids and NPNs are separate numbering systems, so the same digits can be two different people: an identifier is
 * always its scheme and its value, never the bare number. One identifier can appear on profiles from more than one
 * employer at once, since a person can be sponsored by more than one company; a lookup returns each, with the employer
 * that signed it. The states a person may serve come from their published license records, never from the profile.
 */
import { z } from "zod";
import { RecordId, SchemaVersion, LanguageTag, IsoDate, HttpsUrl, RecordMeta, digestsNameAlgorithm, PlainText } from "../core/primitives";
import { Phone } from "../core/shopper";

/** A person's public identifier: an NMLS unique identifier or a National Producer Number, as digits. */
export const PersonIdentifier = z.object({
  scheme: z.enum(["nmls", "npn"]),
  value: z.string().regex(/^\d{1,12}$/, "an identifier is digits"),
});
export type PersonIdentifierT = z.infer<typeof PersonIdentifier>;

/** An identifier written as one string: nmls:0000001 or npn:0000001. */
export const personAddress = (i: PersonIdentifierT) => `${i.scheme}:${i.value}`;
/** Reads nmls:0000001 or npn:0000001; undefined for anything else, including a bare number. */
export function parsePersonAddress(s: string): PersonIdentifierT | undefined {
  const m = /^(nmls|npn):(\d{1,12})$/.exec(s.trim());
  return m ? { scheme: m[1] as "nmls" | "npn", value: m[2] } : undefined;
}

export const PersonProfile = z.object({
  /** The person's id in the employer's namespace: the id their licenses and preferredOriginators name. */
  id: RecordId,
  schemaVersion: SchemaVersion,
  /** The employer, which publishes and signs this profile. */
  institutionId: RecordId,
  name: PlainText(200, 1),
  title: PlainText(200, 1).optional(),
  /** 0.103.0: real estate and insurance roles. A state license is a license record of its own, as for loan officers. */
  role: z.enum(["loan_officer", "agent", "manager", "processor", "real_estate_agent", "real_estate_broker", "insurance_agent", "insurance_broker"]),
  /** Public identifiers, at most one per scheme. */
  identifiers: z.array(PersonIdentifier).max(2).default([]),
  languages: z.array(LanguageTag).min(1).optional(),
  photoUrl: HttpsUrl.optional(),
  bio: PlainText(1000, 1).optional(),
  /** The person's page on the employer's site. */
  pageUrl: HttpsUrl.optional(),
  /** Where a shopper starts an application with this person. */
  applyUrl: HttpsUrl.optional(),
  /** Business contact details, published for shoppers. */
  contact: z.object({ email: z.email().optional(), phone: Phone.optional() }).optional(),
  /** When the person started with this employer, and when they left. A profile past activeUntil is shown as former. */
  activeFrom: IsoDate,
  activeUntil: IsoDate.optional(),
  meta: RecordMeta,
}).superRefine((p, ctx) => {
  digestsNameAlgorithm(p, ["meta.sources[].hash"], ctx);   // 0.61.0: a digest names its algorithm
  const schemes = p.identifiers.map((i) => i.scheme);
  if (new Set(schemes).size !== schemes.length) ctx.addIssue({ code: "custom", path: ["identifiers"], message: "at most one identifier per scheme" });
  if (p.activeUntil && p.activeUntil < p.activeFrom) ctx.addIssue({ code: "custom", path: ["activeUntil"], message: "activeUntil is before activeFrom" });
  if (p.id.split(":")[0] !== p.institutionId.split(":")[0]) ctx.addIssue({ code: "custom", path: ["id"], message: "a person's id is in their employer's namespace" });
});
export type PersonProfile = z.infer<typeof PersonProfile>;
export type PersonProfileT = z.infer<typeof PersonProfile>;

/** Whether a profile is current on a date: started, and not yet past activeUntil. */
export const personActive = (p: Pick<PersonProfileT, "activeFrom" | "activeUntil">, on: string) => p.activeFrom <= on && (!p.activeUntil || on <= p.activeUntil);
