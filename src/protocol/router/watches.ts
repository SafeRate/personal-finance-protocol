/**
 * Watches: a shopper's price and eligibility watches, observed prices, and the alerts and digests they send.
 * Methods of ReferenceRouter (src/protocol/router.ts), kept in their own module; they share the router's state.
 */
import { z } from "zod";
import { canonicalHash } from "../mandates";
import { quietUntil } from "../shopper";
import { watchLink } from "../shopper";
import { RateWatch, RateObservation, observationMeets, better, watchAlert, type RateWatchT, type RateObservationT } from "../watches";
import { screenFinancingProduct } from "../../engine/evaluate";
import { screenDepositProduct } from "../../engine/deposits";
import type { ReferenceRouter } from "../router";
import { WATCH_NOT_YOURS } from "./shared";
import { addSeconds } from "./shared";
import { zodIssues } from "../../core/primitives";
import { instant } from "../../core/primitives";

export const watchMethods = {
  // ---------------------------------------------------------------- watches

  /** Products a scenario isn't ruled out of now (eligible, or eligible pending details), of its own family: what routing matches on too. */
  eligibleFor(this: ReferenceRouter, scenario: RateWatchT["scenario"]): Set<string> {
    const s = scenario as never;
    const list = scenario.family === "deposit" ? this.depositProducts.filter((p) => screenDepositProduct(p, { scenario: s }).decision !== "ineligible").map((p) => p.id)
      : this.products.filter((p) => screenFinancingProduct(p, { scenario: s }).decision !== "ineligible").map((p) => p.id);
    return new Set(list);
  },

  /**
   * A shopper sets a watch: a threshold on a rate, APY, payment or premium, or eligibility, for an anonymous scenario.
   * `owner` is who is setting it (the caller's subject): only they can then change its status through setWatchStatus.
   */
  createWatch(this: ReferenceRouter, input: z.input<typeof RateWatch>, owner?: string): string[] {
    const parsed = RateWatch.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    // the router's clock, not the caller's, starts the watch: the year a watch may last is counted from now
    const now = this.o.now(), w = { ...parsed.data, createdAt: now, status: "active" as const };
    if (this.watches.has(w.id)) return ["a watch with that id exists"];
    if (!(instant(w.expiresAt) > instant(now))) return ["expiresAt: a watch expires after now"];
    if (Date.parse(w.expiresAt) - Date.parse(now) > 366 * 86400_000) return ["expiresAt: a watch lasts at most a year from now; renew it"];
    this.watches.set(w.id, w);
    if (owner !== undefined) this.watchOwners.set(w.id, owner);
    if (w.watch.kind === "eligibility") this.watchEligible.set(w.id, this.eligibleFor(w.scenario));
    return [];
  },

  /**
   * Pause, resume, or stop a watch. With `by` (the caller's subject), only whoever set it may: a watch set without an
   * owner can then be changed only by a caller that names none (the watch's own signed link, say).
   */
  /**
   * 0.103.0: change a watch's preferences (channels, cadence, quiet hours, expiry), and its status, at once. The changed
   * watch is checked as a new one is (the schema, then the year from when it began), so no edit gets past create_watch.
   */
  updateWatch(this: ReferenceRouter, id: string, changes: { status?: "active" | "paused" | "cancelled"; channels?: unknown; frequency?: string; quietHours?: unknown; expiresAt?: string }, by?: string): string[] {
    const w = this.watches.get(id);
    if (!w) return ["unknown watch"];
    if (by !== undefined && this.watchOwners.get(id) !== by) return [WATCH_NOT_YOURS];
    this.watchLive(w);   // 0.103.1: past its expiry is expired, whether or not a tick has marked it yet
    if (w.status === "expired" || w.status === "cancelled") return [`the watch is ${w.status}`];
    const { status, ...prefs } = changes;
    const set = Object.fromEntries(Object.entries(prefs).filter(([, v]) => v !== undefined));
    const parsed = RateWatch.safeParse({ ...w, ...set });
    if (!parsed.success) return zodIssues(parsed.error);
    const now = this.o.now();
    if (set.expiresAt && !(instant(parsed.data.expiresAt) > instant(now))) return ["expiresAt: a watch expires after now"];
    Object.assign(w, { ...parsed.data, createdAt: w.createdAt, status: status ?? w.status });
    return [];
  },

  /** The watches set by `owner`, newest first. */
  watchesOf(this: ReferenceRouter, owner: string): RateWatchT[] {
    return [...this.watches.values()].filter((w) => this.watchOwners.get(w.id) === owner && (this.watchLive(w), true)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  setWatchStatus(this: ReferenceRouter, id: string, status: "active" | "paused" | "cancelled", by?: string): string[] {
    const w = this.watches.get(id);
    if (!w) return ["unknown watch"];
    if (by !== undefined && this.watchOwners.get(id) !== by) return [WATCH_NOT_YOURS];
    this.watchLive(w);   // 0.103.1: past its expiry is expired, whether or not a tick has marked it yet
    if (w.status === "expired" || w.status === "cancelled") return [`the watch is ${w.status}`];
    w.status = status;
    return [];
  },
   // watch|observation hash: alerted (or kept for a digest) already
  watchLive(this: ReferenceRouter, w: RateWatchT) {
    // 0.103.1: a paused watch expires too, so resuming it after its expiry can't bring it back
    if ((w.status === "active" || w.status === "paused") && instant(w.expiresAt) <= instant(this.o.now())) w.status = "expired";
    return w.status === "active";
  },

  /** Sends a watch's alert on each of its channels: texts respect STOP and quiet hours; webhooks carry the whole alert. */
  sendWatch(this: ReferenceRouter, w: RateWatchT, subject: string, body: string, payload: Record<string, unknown>) {
    const now = this.o.now();
    for (const c of w.channels) {
      if (c.kind === "email") { this.o.notify("email", c.to, subject, body); this.watchSent.push({ watchId: w.id, kind: "email", to: c.to, at: now, body }); continue; }
      if (c.kind === "webhook") {
        const id = `wch_${String(++this.seq).padStart(6, "0")}`;
        this.sendShopperWebhook(c.url, JSON.stringify({ id, type: "watch.triggered", occurredAt: now, watchId: w.id, ...payload }), id, 0, w.id);
        this.watchSent.push({ watchId: w.id, kind: "webhook", to: c.url, at: now, body }); continue;
      }
      if (this.textOptOuts.has(c.to)) continue;
      const quiet = quietUntil(now, w.quietHours);
      if (quiet) {
        // one held text per watch and number: a later alert overnight replaces it, so the morning brings one text, the latest
        const held = this.timers.find((t) => t.kind === "shopper_text" && t.watchId === w.id && t.text?.to === c.to);
        if (held) held.text = { to: c.to, subject, body, type: "response.quoted" };
        else this.timers.push({ at: quiet, kind: "shopper_text", requestId: w.id, providerId: "", watchId: w.id, text: { to: c.to, subject, body, type: "response.quoted" } });
        continue;
      }
      this.o.notify("sms", c.to, subject, body); this.watchSent.push({ watchId: w.id, kind: "sms", to: c.to, at: now, body });
    }
    this.watchSentAt.set(w.id, now);
    if (w.once && w.watch.kind !== "digest") w.status = "triggered";   // a digest keeps going (0.103.0)
  },

  alertFor(this: ReferenceRouter, w: RateWatchT, o: RateObservationT) {
    const { subject, body } = watchAlert(w, o, watchLink(this.o.replySecret, this.o.portalUrl, w.id, w.expiresAt));
    this.sendWatch(w, subject, body, { observation: o });
  },

  /**
   * Prices seen for watches' scenarios (from estimates, quotes, or rate sheets). Each is checked against the watches it
   * names: an immediate watch alerts at once; a daily watch keeps the best seen for its next digest.
   */
  observeRates(this: ReferenceRouter, input: z.input<typeof RateObservation>[]): string[] {
    const problems: string[] = [];
    for (const raw of input) {
      const parsed = RateObservation.safeParse(raw);
      if (!parsed.success) { problems.push(...zodIssues(parsed.error)); continue; }
      const o = parsed.data;
      if (o.asOf > addSeconds(this.o.now(), 300)) { problems.push(`asOf: an observation can't be dated after now (${o.asOf})`); continue; }
      if (!this.institutions.has(o.institutionId)) { problems.push(`institutionId: ${o.institutionId} isn't in the registry`); continue; }
      const seen = canonicalHash({ ...o, watchIds: [] });
      for (const id of o.watchIds) {
        const w = this.watches.get(id);
        // only prices seen since the watch began, and the same observation alerts once however often it arrives
        if (!w || !this.watchLive(w) || o.asOf < w.createdAt || !observationMeets(w, o)) continue;
        const key = `${w.id}|${seen}`;
        if (this.watchSeen.has(key)) continue;
        this.watchSeen.add(key);
        if (w.frequency === "immediate") this.alertFor(w, o);
        else { const prev = this.watchBest.get(w.id); this.watchBest.set(w.id, prev ? better(w, o, prev) : o); }
      }
    }
    return problems;
  },

  /** Sends the digests that are due: one a day, week or month per watch, with the best seen. Called from tick(). */
  sendDigests(this: ReferenceRouter) {
    const now = this.o.now();
    for (const [id, o] of this.watchBest) {
      const w = this.watches.get(id);
      if (!w || !this.watchLive(w)) { this.watchBest.delete(id); continue; }
      const last = this.watchSentAt.get(id);
      const days = w.frequency === "monthly" ? 30 : w.frequency === "weekly" ? 7 : 1;   // 0.103.0: weekly and monthly digests
      if (last && Date.parse(now) - Date.parse(last) < days * 24 * 3600_000) continue;
      this.watchBest.delete(id);
      this.alertFor(w, o);
    }
  },
};
