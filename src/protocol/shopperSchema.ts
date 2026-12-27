/**
 * The schemas from shopper.ts (0.102.0), with nothing from node:, so personal-finance-protocol/schemas loads them in a
 * Worker or browser. shopper.ts re-exports them.
 */
import { z } from "zod";
import { Hostname, IsoDateTime, RecordId, UsState, digestShapeIssues } from "../core/primitives";
import { Phone } from "../core/shopper";
/** What a borrower can be told about. Lenders' own events stay with lenders. */
export const SHOPPER_EVENTS = [
  "response.quoted", "response.needs_info", "response.declined",
  "quote_request.deadline_near", "quote_request.expired", "quote_request.closed",
  "forward.received", "signature.requested", "prequalification.issued", "letter.issued", "application.status_changed", "wire_instructions.issued", "wire_instructions.changed",
] as const;
export type ShopperEvent = (typeof SHOPPER_EVENTS)[number];

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "24-hour HH:MM");

export const ShopperChannel = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("email"), to: z.email() }),
  /** Texts need the person's express consent to be texted at this number, given before the first text. */
  z.object({ kind: z.literal("sms"), to: Phone, textConsentAt: IsoDateTime }),
  /** The person's own agent (Poppy or any other): signed with the router's delivery key (RFC 9421), carrying the whole event. */
  z.object({ kind: z.literal("webhook"), url: z.url() }),
]);

/**
 * How the router keeps the borrowers on a request informed. Held by the router for the request; never sent to providers.
 * Each borrower lists their own channels, so coborrowers hear about the same request at their own addresses.
 */
export const ShopperNotifications = z.object({
  requestId: RecordId,
  recipients: z.array(z.object({
    personId: RecordId,
    channels: z.array(ShopperChannel).min(1),
    /** More of this person's addresses or numbers allowed to forward quotes to the request, beside the channels above. */
    forwardFrom: z.array(z.union([z.email(), Phone])).default([]),
  })).min(1),
  on: z.array(z.enum(SHOPPER_EVENTS)).min(1).default([...SHOPPER_EVENTS]),
  /** A short summary (how many quotes, the lowest rate and its APR) beside the link. Never anything about the shopper. */
  summaries: z.boolean().default(true),
  /** Texts wait until the end of quiet hours in the person's time zone; email and webhooks go at once. */
  quietHours: z.object({ from: HHMM, to: HHMM, timeZone: z.string().min(1) }).optional(),
  /** At most one text per request in this many minutes; the link always shows the latest. Deadlines and requests for information aren't held back. */
  textEveryMinutes: z.number().int().min(0).default(15),
}).superRefine((n, ctx) => {
  const ids = n.recipients.map((r) => r.personId);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", path: ["recipients"], message: "each person is listed once" });
  if (n.quietHours) try { new Intl.DateTimeFormat("en-US", { timeZone: n.quietHours.timeZone }); } catch {
    ctx.addIssue({ code: "custom", path: ["quietHours", "timeZone"], message: "an IANA time zone, e.g. America/Chicago" });
  }
});
export type ShopperNotifications = z.infer<typeof ShopperNotifications>;
export type ShopperNotificationsT = z.infer<typeof ShopperNotifications>;

/**
 * 0.87.0: what the person agreed to for one email address or number, for the provider's own consent records (a calling
 * or texting law, a Do Not Call list): when they agreed, and a digest of the exact wording they were shown, which names
 * this provider and the one way it covers (email, texts or calls), so a texting consent is never read as a calling one. The wording itself stays with the shopper's custodian, which can show it.
 */
export const ChannelConsent = z.strictObject({ grantedAt: IsoDateTime, wordingHash: z.string().min(1) });

/**
 * Contact details released to a provider the shopper chose, for each person who agreed. Every person listed needs
 * their own signed data-sharing consent naming the provider and the request.
 */
export const ContactRelease = z.object({
  people: z.array(z.object({
    personId: RecordId,
    role: z.enum(["borrower", "coborrower", "cosigner", "guarantor"]),
    /**
     * 0.103.0: optional when the person has a verified email or phone below, as when they signed in with a magic link
     * and never gave a name: a provider gets no made-up placeholder.
     */
    name: z.object({ given: z.string().min(1), family: z.string().min(1) }).optional(),
    contacts: z.array(z.discriminatedUnion("kind", [
      /** verifiedAt (0.88.0): when the shopper's custodian last confirmed the person controls this address or number, as the household records it. */
      z.object({ kind: z.literal("email"), value: z.email(), preferred: z.boolean().default(false), verifiedAt: IsoDateTime.optional(),
        /** 0.87.0: when the person agreed to email from this provider, and the wording they agreed to. */
        consent: ChannelConsent.optional() }),
      /**
       * textOk: the person agreed to be texted at this number by this provider. callOk (0.87.0): true, they agreed to
       * be called at it by this provider; false, the number is for texts or checking who they are, not for calls;
       * absent, they weren't asked (as in every release before 0.87.0), and the provider follows its own rules.
       */
      z.object({ kind: z.literal("phone"), value: Phone, preferred: z.boolean().default(false), verifiedAt: IsoDateTime.optional(), textOk: z.boolean().default(false), callOk: z.boolean().optional(),
        /** 0.87.0: when the person agreed to texts (with textOk) and to calls (with callOk), each with the wording they agreed to. */
        textConsent: ChannelConsent.optional(), callConsent: ChannelConsent.optional() }),
    ])).default([]),   // 0.109.1: may be empty when the person releases an address alone (at least one of the two)
    /** How the person would like to be reached first, if they said. */
    prefers: z.enum(["email", "call", "text"]).optional(),
    /** 0.109.0: addresses, each under a consent that names its kind: the property's, the person's home, or both. */
    addresses: z.array(z.strictObject({ kind: z.enum(["property", "residential"]),
      line1: z.string().min(1).max(200), line2: z.string().min(1).max(200).optional(), city: z.string().min(1).max(100), state: UsState, postalCode: z.string().regex(/^\d{5}(-\d{4})?$/) })).min(1).max(2).optional(),
  })).min(1),
}).superRefine((r, ctx) => {
  const ids = r.people.map((p) => p.personId);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", path: ["people"], message: "each person is listed once" });
  if (!r.people.some((p) => p.role === "borrower")) ctx.addIssue({ code: "custom", path: ["people"], message: "one person is the borrower" });
  r.people.forEach((p, i) => {
    if (!p.contacts.length && !p.addresses?.length) ctx.addIssue({ code: "custom", path: ["people", i, "contacts"], message: "a person releases an email or phone, or an address" });
    else if (!p.name && p.contacts.length && !p.contacts.some((c) => c.verifiedAt)) ctx.addIssue({ code: "custom", path: ["people", i, "name"], message: "a person without a name has a verified email or phone (verifiedAt)" });
    if (p.addresses && new Set(p.addresses.map((a) => a.kind)).size !== p.addresses.length) ctx.addIssue({ code: "custom", path: ["people", i, "addresses"], message: "one address of each kind" });
    if (p.prefers === "text" && !p.contacts.some((c) => c.kind === "phone" && c.textOk)) ctx.addIssue({ code: "custom", path: ["people", i, "prefers"], message: "prefers text, but no number is cleared for texts" });
    // 0.87.0: these rules read only fields 0.87.0 added, so every earlier release stays valid
    const phones = p.contacts.filter((c) => c.kind === "phone");
    if (p.prefers === "call" && phones.length && phones.every((c) => c.callOk === false)) ctx.addIssue({ code: "custom", path: ["people", i, "prefers"], message: "prefers calls, but every number is marked not for calls" });
    p.contacts.forEach((c, j) => {
      if (c.kind === "phone" && c.textConsent && !c.textOk) ctx.addIssue({ code: "custom", path: ["people", i, "contacts", j, "textConsent"], message: "text consent goes with a number cleared for texts (textOk)" });
      if (c.kind === "phone" && c.callConsent && c.callOk !== true) ctx.addIssue({ code: "custom", path: ["people", i, "contacts", j, "callConsent"], message: "call consent goes with a number cleared for calls (callOk)" });
    });
  });
  digestShapeIssues(r, ["people[].contacts[].consent.wordingHash", "people[].contacts[].textConsent.wordingHash", "people[].contacts[].callConsent.wordingHash"], (path, message) => ctx.addIssue({ code: "custom", path, message }));   // a new field, so its digest names its algorithm
});
export type ContactRelease = z.infer<typeof ContactRelease>;
export type ContactReleaseT = z.infer<typeof ContactRelease>;

/**
 * A quote a borrower forwarded from a lender who reached them directly: an email (or a text or screenshot) sent to the
 * request's forwarding address. It joins the borrower's comparison only once they confirm what was read from it, and
 * always labeled as forwarded. It names a lender only when the original email's DKIM signature matches the domain on
 * that lender's institution record; otherwise the lender is unverified.
 */
export const ForwardedQuote = z.object({
  id: RecordId,
  requestId: RecordId,
  personId: RecordId,                                    // who forwarded it
  via: z.enum(["email", "sms"]),
  from: z.string().min(1),                               // the borrower's address or number it came from
  receivedAt: IsoDateTime,
  lender: z.object({
    verified: z.boolean(),
    institutionId: RecordId.optional(),                  // set only when verified
    domain: Hostname.optional(),                         // the original sender's domain: DKIM-verified, or only claimed
    name: z.string().optional(),                         // as it appeared, unverified
  }),
  extracted: z.object({ noteRate: z.number().optional(), apr: z.number().optional(), discountPoints: z.number().optional(), lockDays: z.number().optional() }),
  /** Attachments kept as documents. A Loan Estimate is marked so, and its figures are read from it when the router can read it. */
  documents: z.array(z.object({ ref: z.string().min(1), kind: z.enum(["loan_estimate", "other"]) })).default([]),
  /** When the lender is verified and the shopper shared an application with it: the application this Loan Estimate belongs to. */
  applicationId: RecordId.optional(),
  status: z.enum(["received", "confirmed", "dismissed"]),
  confirmedAt: IsoDateTime.optional(),                   // the borrower checked what was read
}).superRefine((f, ctx) => {
  if (f.lender.verified && !f.lender.institutionId) ctx.addIssue({ code: "custom", path: ["lender", "institutionId"], message: "a verified lender names its institution" });
  if (!f.lender.verified && f.lender.institutionId) ctx.addIssue({ code: "custom", path: ["lender", "institutionId"], message: "an unverified lender can't be named as an institution" });
  if (f.status === "confirmed" && !f.confirmedAt) ctx.addIssue({ code: "custom", path: ["confirmedAt"], message: "confirmed by the borrower, with when" });
});
export type ForwardedQuote = z.infer<typeof ForwardedQuote>;
export type ForwardedQuoteT = z.infer<typeof ForwardedQuote>;


/** An IANA time zone this runtime knows ("America/Chicago"), not an abbreviation or a made-up name. */
export function validTimeZone(tz: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}
export type ShopperChannel = z.infer<typeof ShopperChannel>;
export type ShopperNotificationsInput = z.input<typeof ShopperNotifications>;
export type ChannelConsent = z.infer<typeof ChannelConsent>;
export type ContactReleaseInput = z.input<typeof ContactRelease>;
export type ForwardedQuoteInput = z.input<typeof ForwardedQuote>;
