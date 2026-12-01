/**
 * The shopper's side: notifications, forwarding addresses, forwarded quotes, summaries, and the shopper's webhook.
 * Methods of ReferenceRouter (src/protocol/router.ts), kept in their own module; they share the router's state.
 */
import { z } from "zod";
import { parseEmailReply } from "../email";
import { signRequest } from "../security";
import { ShopperNotifications, ForwardedQuote, forwardingAddress, verifyForwardingAddress, type ForwardedQuoteT } from "../shopper";
import type { ReferenceRouter } from "../router";
import { addSeconds, type Req } from "./shared";
import { zodIssues } from "../../core/primitives";

export const shopperMethods = {
  // ---------------------------------------------------------------- the shopper's side

  /**
   * Sets how a request's borrowers are kept informed: each person's email, texts (with their consent), or their own
   * agent's webhook. Replaces any earlier setting. Held by the router; providers never see it.
   */
  setShopperNotifications(this: ReferenceRouter, input: z.input<typeof ShopperNotifications>): string[] {
    const parsed = ShopperNotifications.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const n = parsed.data, r = this.requests.get(n.requestId);
    if (!r) return ["unknown request"];
    if (r.status === "withdrawn" || r.status === "expired") return [`the request is ${r.status}`];
    this.notifications.set(n.requestId, n);
    this.timers = this.timers.filter((t) => !(t.kind === "shopper_deadline_near" && t.requestId === n.requestId));
    if (r.respondBy && n.on.includes("quote_request.deadline_near")) {
      const at = addSeconds(r.respondBy, -3600);
      if (at > this.o.now()) this.timers.push({ at, kind: "shopper_deadline_near", requestId: n.requestId, providerId: "" });
    }
    return [];
  },

  /** Where a borrower forwards quotes for a request: open until 30 days after its deadline (or its creation). */
  forwardingAddressFor(this: ReferenceRouter, requestId: string, personId: string): string | undefined {
    const r = this.requests.get(requestId), n = this.notifications.get(requestId);
    if (!r || !n?.recipients.some((x) => x.personId === personId)) return undefined;
    return forwardingAddress(this.o.replySecret, this.o.replyDomain, requestId, personId, this.forwardingExpiry(r));
  },

  forwardingExpiry(this: ReferenceRouter, r: Req & { createdAt: string }) { return addSeconds(r.respondBy ?? r.createdAt, 30 * 86400); },

  /** Every forwarding address this router could have issued: each recipient of each request's notices. */
  *forwardingIssued(this: ReferenceRouter) {
    for (const [requestId, n] of this.notifications) {
      const r = this.requests.get(requestId);
      if (r) for (const x of n.recipients) yield { requestId, personId: x.personId, expiresAt: this.forwardingExpiry(r) };
    }
  },

  /** The summary borrowers see: quotes shown so far (lenders' and confirmed forwards), and the lowest rate with its APR. */
  shopperSummary(this: ReferenceRouter, requestId: string) {
    const rates: { noteRate: number; apr?: number }[] = [];
    for (const resp of this.visibleResponses(requestId)) for (const q of resp.quotes) {
      const d = q.detail as { noteRate?: number; apr?: number };
      if (typeof d.noteRate === "number") rates.push({ noteRate: d.noteRate, apr: d.apr });
    }
    for (const f of this.forwarded.get(requestId) ?? []) if (f.status === "confirmed" && f.extracted.noteRate != null) rates.push({ noteRate: f.extracted.noteRate, apr: f.extracted.apr });
    const quotes = this.visibleResponses(requestId).filter((x) => x.status === "quoted").length + (this.forwarded.get(requestId) ?? []).filter((f) => f.status === "confirmed").length;
    const lowest = rates.sort((a, b) => a.noteRate - b.noteRate || (a.apr ?? 99) - (b.apr ?? 99))[0];
    return { quotes, lowest };
  },

  /** @internal */ sendShopperWebhook(this: ReferenceRouter, url: string, body: string, id: string, attempt: number, requestId: string) {
    const created = Math.floor(Date.parse(this.o.now()) / 1000);
    const headers = this.o.deliveryKey
      ? signRequest({ method: "POST", path: new URL(url).pathname + new URL(url).search, authority: new URL(url).host, headers: { "content-type": "application/json", "agent-id": this.o.deliveryKey.agentId, "idempotency-key": id }, body }, this.o.deliveryKey.key, this.o.deliveryKey.kid, created)
      : { "content-type": "application/json", "idempotency-key": id };
    const status = this.o.transport(url, headers, body);
    if (status >= 200 && status < 300) return;
    const backoff = this.o.retryBackoffSeconds ?? [60, 300, 900];
    if (attempt < backoff.length) this.timers.push({ at: addSeconds(this.o.now(), backoff[attempt]), kind: "shopper_webhook", requestId, providerId: "", attempt: attempt + 1, webhook: { url, body, id } });
  },

  /**
   * A quote a borrower forwarded: an email to the request's forwarding address, or a text from one of their numbers.
   * It must come from an address or number the borrower listed. The lender is named only when the original email's
   * DKIM domain matches an institution's domain (or its manifest host); otherwise it's unverified. It's kept as received
   * until the borrower confirms what was read.
   */
  receiveForward(this: ReferenceRouter, input: { via: "email" | "sms"; to?: string; from: string; text: string; attachments?: string[];
    original?: { fromName?: string; fromDomain?: string; dkimDomain?: string | null }; requestId?: string; personId?: string }): string[] {
    const now = this.o.now();
    const bound = input.via === "email" ? (input.to ? verifyForwardingAddress(this.o.replySecret, input.to, now, this.forwardingIssued()) : null)
      : input.requestId && input.personId ? { requestId: input.requestId, personId: input.personId } : null;
    if (!bound) return ["not a valid forwarding address"];
    const r = this.requests.get(bound.requestId), n = this.notifications.get(bound.requestId);
    if (!r || r.status === "withdrawn") return [`the request is ${r?.status ?? "unknown"}`];
    const who = n?.recipients.find((x) => x.personId === bound.personId);
    if (!who) return ["that person isn't on the request"];
    const from = input.via === "email" ? input.from.toLowerCase() : input.from;
    const allowed = new Set([...who.channels.flatMap((c) => (c.kind === "webhook" ? [] : [c.kind === "email" ? c.to.toLowerCase() : c.to])), ...who.forwardFrom.map((x) => (x.includes("@") ? x.toLowerCase() : x))]);
    if (!allowed.has(from)) return [`${input.from} isn't one of this person's addresses or numbers`];
    const dkim = input.original?.dkimDomain?.toLowerCase();
    const inst = dkim ? [...this.institutions.values()].find((i) => [i.domain, i.manifestHost].some((d) => d && (dkim === d || dkim.endsWith(`.${d}`)))) : undefined;
    const list = this.forwarded.get(bound.requestId) ?? [];
    const read = (input.attachments ?? []).map((ref) => ({ ref, info: this.o.readDocument?.(ref) }));
    const le = read.find((x) => x.info?.kind === "loan_estimate")?.info;
    const fromText = parseEmailReply(input.text);
    const extracted = le ? Object.fromEntries(Object.entries({ ...fromText, noteRate: le.noteRate ?? fromText.noteRate, apr: le.apr ?? fromText.apr, discountPoints: le.discountPoints ?? fromText.discountPoints, lockDays: le.lockDays ?? fromText.lockDays }).filter(([, v]) => v != null)) : fromText;
    // a verified lender's Loan Estimate belongs with the application the household shared with that lender, if there is one
    const applicationId = le && inst ? [...this.shared.entries()].find(([k, s]) => k.endsWith(`|${inst.id}`) && !s.revokedAt && !!r.scenario.householdRef && s.application.householdRef === r.scenario.householdRef)?.[1].application.id : undefined;   // only an application of this request's own household
    const fq = ForwardedQuote.parse({ id: `${bound.requestId}-fwd-${list.length + 1}`, requestId: bound.requestId, personId: bound.personId, via: input.via, from: input.from, receivedAt: now,
      lender: { verified: !!inst, ...(inst ? { institutionId: inst.id } : {}), ...((dkim ?? input.original?.fromDomain) ? { domain: (dkim ?? input.original!.fromDomain!).toLowerCase() } : {}),
        ...(input.original?.fromName ? { name: input.original.fromName } : {}) },
      extracted, documents: read.map((x) => ({ ref: x.ref, kind: x.info?.kind ?? "other" })), ...(applicationId ? { applicationId } : {}), status: "received" });
    this.forwarded.set(bound.requestId, [...list, fq]);
    this.tellShopper("forward.received", bound.requestId, { lender: inst?.legalName ?? input.original?.fromName ?? fq.lender.domain, onlyPersonId: bound.personId });
    return [];
  },

  /** A borrower on the request confirms what was read from a forwarded quote (correcting it if needed); then it's compared. */
  confirmForwarded(this: ReferenceRouter, requestId: string, id: string, personId: string, corrected?: ForwardedQuoteT["extracted"]): string[] {
    const f = (this.forwarded.get(requestId) ?? []).find((x) => x.id === id);
    if (!f || f.status !== "received") return ["no forwarded quote waiting for confirmation"];
    if (!this.notifications.get(requestId)?.recipients.some((x) => x.personId === personId)) return ["that person isn't on the request"];
    if (corrected) {   // a correction is the same four figures, checked, never an arbitrary object
      const c = ForwardedQuote.shape.extracted.strict().safeParse(corrected);
      if (!c.success) return c.error.issues.map((i) => `corrected.${i.path.join(".")}: ${i.message}`);
      f.extracted = c.data;
    }
    if (f.extracted.noteRate == null) return ["say the rate before it's compared"];
    f.status = "confirmed"; f.confirmedAt = this.o.now();
    return [];
  },
};
