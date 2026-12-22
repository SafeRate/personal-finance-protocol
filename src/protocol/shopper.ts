/**
 * The shopper's side of a quote request: how the router tells each borrower what's happening (email, text, or their
 * own agent's webhook), what a borrower's contact details look like when released to a provider they chose, and quotes
 * a borrower forwards from lenders who reached them directly.
 *
 * None of this travels to providers except a ContactRelease, and only under each person's own signed consent.
 */
import { z } from "zod";
import { createHmac, timingSafeEqual } from "node:crypto";
import { Hostname, IsoDateTime, RecordId, digestShapeIssues, instant } from "../core/primitives";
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
    name: z.object({ given: z.string().min(1), family: z.string().min(1) }),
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
    ])).min(1),
    /** How the person would like to be reached first, if they said. */
    prefers: z.enum(["email", "call", "text"]).optional(),
  })).min(1),
}).superRefine((r, ctx) => {
  const ids = r.people.map((p) => p.personId);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", path: ["people"], message: "each person is listed once" });
  if (!r.people.some((p) => p.role === "borrower")) ctx.addIssue({ code: "custom", path: ["people"], message: "one person is the borrower" });
  r.people.forEach((p, i) => {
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

// ---------------------------------------------------------------- addresses, links, and texts

const enc = (s: string) => Buffer.from(s).toString("base64url");
const dec = (s: string) => Buffer.from(s, "base64url").toString();
const mac = (secret: string, purpose: string, payload: string) => createHmac("sha256", `${purpose}:${secret}`).update(payload).digest("base64url").slice(0, 22);
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Lower-case base32 (RFC 4648 alphabet, lower-cased, no padding): survives mail systems that change a local part's case. */
const base32 = (b: Buffer) => { let bits = 0, v = 0, out = ""; for (const x of b) { v = (v << 8) | x; bits += 8; while (bits >= 5) { out += "abcdefghijklmnopqrstuvwxyz234567"[(v >>> (bits - 5)) & 31]; bits -= 5; } } return bits ? out + "abcdefghijklmnopqrstuvwxyz234567"[(v << (5 - bits)) & 31] : out; };
const forwardCode = (secret: string, requestId: string, personId: string, expiresAt: string) =>
  base32(createHmac("sha256", `fwd:${secret}`).update(JSON.stringify([requestId, personId, expiresAt])).digest().subarray(0, 20));

/**
 * fwd+<code>@domain: where one borrower forwards quotes for one request, until it expires. The code is 32 lower-case
 * characters keyed to the request, the person and the expiry, so the local part fits SMTP's 64 octets (RFC 5321
 * section 4.5.3.1.1) and still matches if a mail system changes its case. It carries nothing readable: the router,
 * which issued it, checks it against the addresses it gave out.
 */
export function forwardingAddress(secret: string, domain: string, requestId: string, personId: string, expiresAt: string): string {
  return `fwd+${forwardCode(secret, requestId, personId, expiresAt)}@${domain}`;
}
/** The request and person a forwarding address was issued for, among those given, if it's one of them and hasn't expired. */
export function verifyForwardingAddress(secret: string, address: string, now: string, issued: Iterable<{ requestId: string; personId: string; expiresAt: string }>): { requestId: string; personId: string } | null {
  const code = address.toLowerCase().match(/^fwd\+([a-z2-7]{32})@/)?.[1];
  if (!code) return null;
  for (const i of issued) if (same(forwardCode(secret, i.requestId, i.personId, i.expiresAt), code)) return instant(i.expiresAt) > instant(now) ? { requestId: i.requestId, personId: i.personId } : null;
  return null;
}

/** A link to the borrower's own view of a request. Separate from providers' links: one can't be used as the other. */
export function shopperLink(secret: string, baseUrl: string, requestId: string, personId: string, expiresAt: string): string {
  const payload = enc(JSON.stringify({ r: requestId, u: personId, e: expiresAt }));
  return `${baseUrl}/s/${payload}.${mac(secret, "shopper-link", payload)}`;
}
export function verifyShopperLink(secret: string, url: string, now: string): { requestId: string; personId: string } | null {
  const m = url.match(/\/s\/([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/);
  if (!m || !same(mac(secret, "shopper-link", m[1]), m[2])) return null;
  const p = JSON.parse(dec(m[1])) as { r: string; u: string; e: string };
  return p.e > now ? { requestId: p.r, personId: p.u } : null;
}

/** The message for a shopper event: what happened, a summary when asked for, and the link. */
export function shopperMessage(type: ShopperEvent, s: { quotes: number; lowest?: { noteRate: number; apr?: number }; lender?: string; minutesLeft?: number; step?: string }, summaries: boolean, link: string): { subject: string; body: string } {
  const pct = (n: number) => `${n}%`;
  // 0.90.0: a rate only with its APR beside it, as Regulation Z has a rate stated (12 CFR 1026.24(c), for advertising; the
  // same plainness here): without the APR the summary gives the count alone
  const lowest = summaries && s.lowest && s.lowest.apr != null ? ` Lowest ${pct(s.lowest.noteRate)} rate (${pct(s.lowest.apr)} APR).` : "";
  const count = summaries ? ` ${s.quotes} quote${s.quotes === 1 ? "" : "s"} so far.` : "";
  const subjects: Record<ShopperEvent, string> = {
    "response.quoted": "A new quote for your request",
    "response.needs_info": "A lender needs something before it can quote",
    "response.declined": "A lender can't quote your request",
    "quote_request.deadline_near": "Your request closes soon",
    "quote_request.expired": "Your request has closed",
    "quote_request.closed": "Your request has all the quotes it asked for",
    "forward.received": "We got the quote you forwarded",
    "signature.requested": "A lender sent documents for you to sign",
    "prequalification.issued": "A lender prequalified you",
    "letter.issued": "Your letter for an offer is ready",
    "application.status_changed": "Your loan moved forward",
    "wire_instructions.issued": "Wire instructions for your closing",
    "wire_instructions.changed": "WARNING: your wire instructions changed",
  };
  const lead: Record<ShopperEvent, string> = {
    "response.quoted": "A lender sent a quote.",
    "response.needs_info": "A lender asked a question before it can quote.",
    "response.declined": "A lender said it can't quote this one.",
    "quote_request.deadline_near": `Lenders have ${s.minutesLeft ?? 60} minutes left to respond.`,
    "quote_request.expired": "The deadline passed.",
    "quote_request.closed": "Enough lenders quoted that the request closed.",
    "forward.received": `We read the quote you forwarded${s.lender ? ` from ${s.lender}` : ""}. Check what we read before it's added.`,
    "signature.requested": `${s.lender ?? "A lender"} sent documents for you to sign.`,
    "prequalification.issued": `${s.lender ?? "A lender"} sent your prequalification.`,
    "letter.issued": `${s.lender ?? "A lender"} sent your letter for an offer.`,
    "application.status_changed": `Your loan reached a new step${s.step ? `: ${s.step}` : ""}.`,
    "wire_instructions.issued": `${s.lender ?? "Your settlement agent"} sent signed wire instructions. Check them in your account before sending money, and call the settlement agent at a number you already have.`,
    "wire_instructions.changed": `The wire instructions from ${s.lender ?? "your settlement agent"} changed. Changed instructions are how wire fraud works: don't send money until you've confirmed by phone, at a number you already have.`,
  };
  const withSummary = ["forward.received", "signature.requested", "prequalification.issued", "letter.issued", "application.status_changed", "wire_instructions.issued", "wire_instructions.changed"].includes(type) ? "" : `${count}${lowest}`;
  return { subject: subjects[type], body: `${lead[type]}${withSummary} See it: ${link}` };
}

/** When quiet hours end next, as an ISO time, or null if `at` isn't in quiet hours. */
export function quietUntil(at: string, q: { from: string; to: string; timeZone: string } | undefined): string | null {
  if (!q || !validTimeZone(q.timeZone)) return null;
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: q.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const localAt = (ms: number) => { const parts = fmt.formatToParts(new Date(ms)); return Number(parts.find((p) => p.type === "hour")!.value) * 60 + Number(parts.find((p) => p.type === "minute")!.value); };
  const min = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const from = min(q.from), to = min(q.to), start = Date.parse(at), local = localAt(start);
  const quiet = from <= to ? local >= from && local < to : local >= from || local < to;
  if (!quiet) return null;
  // the wall-clock wait, then corrected for a clock change in between, so it ends at the local time quiet hours end
  let t = start + ((to - local + 1440) % 1440) * 60000;
  for (let i = 0; i < 2; i++) { let d = (to - localAt(t) + 1440) % 1440; if (d > 720) d -= 1440; if (!d) break; t += d * 60000; }
  return new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** An IANA time zone this runtime knows ("America/Chicago"), not an abbreviation or a made-up name. */
export function validTimeZone(tz: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

/** Words that stop or restart texts, as carriers expect them. */
/**
 * Replies that withdraw consent to texts. 0.90.0: "revoke" and "opt out" too, which the FCC's consent-revocation rule
 * names beside stop, quit, end, cancel and unsubscribe (47 CFR 64.1200(a)(10), in force from April 2025; checked as the
 * rule's word list, 2026-12-20, from memory of the rule, not a fresh reading of the CFR text).
 */
export const TEXT_STOP = /^\s*(stop|stopall|unsubscribe|cancel|end|quit|revoke|opt[ -]?out)\s*$/i;
export const TEXT_START = /^\s*(start|unstop|yes)\s*$/i;

/** A link to a participant's view of a transaction (an agent, a settlement agent): separate from shoppers' and providers' links. */
export function participantLink(secret: string, baseUrl: string, transactionId: string, participantId: string, expiresAt: string): string {
  const payload = enc(JSON.stringify({ t: transactionId, u: participantId, e: expiresAt }));
  return `${baseUrl}/t/${payload}.${mac(secret, "participant-link", payload)}`;
}
export function verifyParticipantLink(secret: string, url: string, now: string): { transactionId: string; participantId: string } | null {
  const m = url.match(/\/t\/([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/);
  if (!m || !same(mac(secret, "participant-link", m[1]), m[2])) return null;
  const p = JSON.parse(dec(m[1])) as { t: string; u: string; e: string };
  return p.e > now ? { transactionId: p.t, participantId: p.u } : null;
}

/** A link to manage one watch (see what was seen, pause, or stop it). Separate from every other kind of link. */
export function watchLink(secret: string, baseUrl: string, watchId: string, expiresAt: string): string {
  const payload = enc(JSON.stringify({ w: watchId, e: expiresAt }));
  return `${baseUrl}/w/${payload}.${mac(secret, "watch-link", payload)}`;
}
export function verifyWatchLink(secret: string, url: string, now: string): { watchId: string } | null {
  const m = url.match(/\/w\/([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/);
  if (!m || !same(mac(secret, "watch-link", m[1]), m[2])) return null;
  const p = JSON.parse(dec(m[1])) as { w: string; e: string };
  return p.e > now ? { watchId: p.w } : null;
}
