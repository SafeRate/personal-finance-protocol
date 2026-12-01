/**
 * Email binding. A request email carries a signed reply address; a reply (or an attached Loan Estimate) becomes a
 * DRAFT QuoteResponse with entry "extracted". It is shown to the shopper only after the provider confirms it,
 * so a parsing mistake never becomes a quote. Parsing here is a reference heuristic; production should use the
 * provider's confirmation step regardless of how good the parser is.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const enc = (s: string) => Buffer.from(s).toString("base64url");
const dec = (s: string) => Buffer.from(s, "base64url").toString();

/** Lower-case base32 (RFC 4648 alphabet, lower-cased, no padding): survives mail systems that change a local part's case. */
const base32 = (b: Buffer) => { let bits = 0, v = 0, out = ""; for (const x of b) { v = (v << 8) | x; bits += 8; while (bits >= 5) { out += "abcdefghijklmnopqrstuvwxyz234567"[(v >>> (bits - 5)) & 31]; bits -= 5; } } return bits ? out + "abcdefghijklmnopqrstuvwxyz234567"[(v << (5 - bits)) & 31] : out; };
const replyCodeFor = (secret: string, requestId: string, providerId: string, expiresAt: string) =>
  base32(createHmac("sha256", `respond:${secret}`).update(JSON.stringify([requestId, providerId, expiresAt])).digest().subarray(0, 20));

/**
 * respond+<code>@domain, binding a reply to one request, one provider, and an expiry. The code is 32 lower-case
 * characters, so the local part fits SMTP's 64 octets (RFC 5321 section 4.5.3.1.1) and still matches after a mail
 * system changes its case; it carries nothing readable, and the router that issued it checks it against those it gave out.
 */
export function replyAddress(secret: string, domain: string, requestId: string, providerId: string, expiresAt: string): string {
  return `respond+${replyCodeFor(secret, requestId, providerId, expiresAt)}@${domain}`;
}

/** The request and provider a reply address was issued for, among those given, if it's one of them and hasn't expired. */
export function verifyReplyAddress(secret: string, address: string, now: string, issued: Iterable<{ requestId: string; providerId: string; expiresAt: string }>): { requestId: string; providerId: string } | null {
  const code = address.toLowerCase().match(/^respond\+([a-z2-7]{32})@/)?.[1];
  if (!code) return null;
  for (const i of issued) {
    const want = replyCodeFor(secret, i.requestId, i.providerId, i.expiresAt);
    if (want.length === code.length && timingSafeEqual(Buffer.from(want), Buffer.from(code))) return i.expiresAt > now ? { requestId: i.requestId, providerId: i.providerId } : null;
  }
  return null;
}

/** Pulls rate, APR, points, and lock days out of a reply. Anything missing stays missing; the provider confirms. */
export function parseEmailReply(text: string): { noteRate?: number; apr?: number; discountPoints?: number; lockDays?: number } {
  const num = (re: RegExp) => { const m = text.match(re); return m ? Number(m[1]) : undefined; };
  return {
    noteRate: num(/\brate\b[^0-9]{0,20}(\d{1,2}\.\d{1,3})\s*%/i),
    apr: num(/\bAPR\b[^0-9]{0,20}(\d{1,2}\.\d{1,3})\s*%/i),
    discountPoints: num(/(\d(?:\.\d{1,3})?)\s*(?:discount\s+)?points?\b/i),
    lockDays: num(/(\d{2,3})[- ]day lock/i),
  };
}

/** A link for texts and emails, binding a portal page to one request, one provider, and an expiry: no login, no request data. */
export function signedLink(secret: string, baseUrl: string, requestId: string, providerId: string, expiresAt: string): string {
  const payload = enc(JSON.stringify({ r: requestId, p: providerId, e: expiresAt }));
  return `${baseUrl}/r/${payload}.${createHmac("sha256", `link:${secret}`).update(payload).digest("base64url").slice(0, 22)}`;
}

/** The request and provider a signed link is for, or null if it's forged, altered, or expired. */
export function verifySignedLink(secret: string, url: string, now: string): { requestId: string; providerId: string } | null {
  const m = url.match(/\/r\/([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/);
  if (!m) return null;
  const expected = createHmac("sha256", `link:${secret}`).update(m[1]).digest("base64url").slice(0, 22);
  if (expected.length !== m[2].length || !timingSafeEqual(Buffer.from(expected), Buffer.from(m[2]))) return null;
  const p = JSON.parse(dec(m[1])) as { r: string; p: string; e: string };
  return p.e > now ? { requestId: p.r, providerId: p.p } : null;
}

/** A six-character code a provider puts in a text reply, binding it to one request and one provider. */
export function replyCode(secret: string, requestId: string, providerId: string): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";   // no 0/O or 1/I/L, so it survives being typed on a phone
  const h = createHmac("sha256", `sms:${secret}`).update(`${requestId}|${providerId}`).digest();
  return [...h.subarray(0, 6)].map((b) => alphabet[b % alphabet.length]).join("");
}
