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
export * from "./shopperSchema";
import { validTimeZone, type ShopperEvent } from "./shopperSchema";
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

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
