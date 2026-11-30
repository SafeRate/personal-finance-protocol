/**
 * A Slack relay for a lender: receives the protocol's signed webhooks and posts a short message to a Slack channel.
 *
 * Point a provider-profile route's webhook channel (or `delivery.webhook`) at wherever this runs. It checks the
 * Standard Webhooks signature and timestamp, then posts one line per event to a Slack incoming webhook, with a
 * link to open the request or application. It posts only what it needs: the event, ids, and the anonymous loan
 * shape (vertical, purpose, state, amount), never a whole event body.
 *
 * Self-contained (Web Crypto and fetch only), so it runs as a Cloudflare Worker, or under Bun or Deno, and can be
 * copied out of this repository as is. Apache-2.0, like the rest of the code here.
 *
 * Settings:
 *   PFP_WEBHOOK_SECRET  the secret exchanged with the router for this endpoint ("whsec_<base64>" or raw)
 *   SLACK_WEBHOOK_URL   a Slack incoming webhook (https://hooks.slack.com/services/...)
 *   PORTAL_URL          optional: where your team opens requests, e.g. https://lender.example/pfp
 *
 * If Slack fails, it answers 502, so the router retries and then tries the route's next channel (email, text).
 */

export type Env = { PFP_WEBHOOK_SECRET: string; SLACK_WEBHOOK_URL: string; PORTAL_URL?: string };
type PfpEvent = { id: string; type: string; occurredAt: string; subject: { requestId?: string; applicationId?: string; responseId?: string; providerId?: string }; data?: Record<string, unknown> };

const TOLERANCE_SECONDS = 300;
const seen = new Set<string>();   // delivery is at least once: skip repeats this instance has seen (use KV or a database to dedupe across instances)

const enc = new TextEncoder();
const b64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const secretBytes = (s: string) => (s.startsWith("whsec_") ? Uint8Array.from(atob(s.slice(6)), (c) => c.charCodeAt(0)) : enc.encode(s));

/** Standard Webhooks: v1,<base64 HMAC-SHA256 of "id.timestamp.body">, timestamp within five minutes. */
export async function verify(secret: string, headers: Headers, body: string, nowSeconds = Math.floor(Date.now() / 1000)): Promise<boolean> {
  const id = headers.get("webhook-id"), ts = Number(headers.get("webhook-timestamp")), sigs = headers.get("webhook-signature") ?? "";
  if (!id || !Number.isFinite(ts) || Math.abs(nowSeconds - ts) > TOLERANCE_SECONDS) return false;
  const key = await crypto.subtle.importKey("raw", secretBytes(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = `v1,${b64(await crypto.subtle.sign("HMAC", key, enc.encode(`${id}.${ts}.${body}`)))}`;
  return sigs.split(" ").some((s) => s.length === expected.length && timingSafeEqual(s, expected));
}
function timingSafeEqual(a: string, b: string) { let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }

const dollars = (cents: unknown) => (typeof cents === "number" ? `$${Math.round(cents / 100).toLocaleString("en-US")}` : undefined);

/** One Slack line for an event: what happened, the anonymous loan shape, and a link. */
export function message(ev: PfpEvent, portalUrl?: string): string {
  const d = ev.data ?? {}, sc = (d.scenario ?? {}) as Record<string, unknown>;
  const shape = [sc.vertical, sc.purpose, (sc.geo as { state?: string } | undefined)?.state, dollars(sc.amountCents)].filter(Boolean).join(", ");
  const id = ev.subject.requestId ?? ev.subject.applicationId ?? "";
  const what: Record<string, string> = {
    "quote_request.created": `New quote request${shape ? `: ${shape}` : ""}`,
    "quote_request.withdrawn": "A quote request was withdrawn",
    "quote_request.expired": "A quote request expired",
    "contact.released": "A shopper chose you and shared their contact details",
    "application.delivered": "An application was shared with you",
    "consent.revoked": `A shopper withdrew consent. Stop using the data${typeof d.deletionDueBy === "string" ? ` and delete it by ${d.deletionDueBy.slice(0, 10)}` : ""}`,
    "documents.shared": "A shopper shared documents with you",
    "documents.signed": "Documents were signed",
    "signature.declined": "A signer declined",
    "prequalification.requested": "A shopper asked to be prequalified",
    "letter.requested": "A shopper asked for a letter for an offer",
    "competing_offer.requested": `A shopper asked you to beat a Loan Estimate${typeof d.respondBy === "string" ? `, by ${d.respondBy.slice(0, 16).replace("T", " ")} UTC` : ""}`,
    "competing_offer.expired": "An offer to beat expired unanswered",
  };
  const link = typeof d.fetch === "string" ? d.fetch : typeof d.fetchApplication === "string" ? d.fetchApplication
    : portalUrl && id ? `${portalUrl.replace(/\/$/, "")}/${ev.subject.requestId ? "requests" : "applications"}/${encodeURIComponent(id)}` : undefined;
  return `${what[ev.type] ?? ev.type}${id ? ` (${id})` : ""}${link ? ` <${link}|Open>` : ""}`;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method !== "POST") return new Response("POST only", { status: 405 });
    const body = await req.text();
    if (!(await verify(env.PFP_WEBHOOK_SECRET, req.headers, body))) return new Response("bad signature", { status: 401 });
    const id = req.headers.get("webhook-id")!;
    if (seen.has(id)) return new Response(null, { status: 204 });
    const ev = JSON.parse(body) as PfpEvent;
    const slack = await fetch(env.SLACK_WEBHOOK_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: message(ev, env.PORTAL_URL) }) });
    if (!slack.ok) return new Response("slack failed", { status: 502 });
    seen.add(id);
    if (seen.size > 10000) seen.clear();
    return new Response(null, { status: 204 });
  },
};
