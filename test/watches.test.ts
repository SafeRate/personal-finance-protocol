/**
 * Watches across product families: a 30-year fixed at 6% or less, a 12-month CD paying 4.5% or more, and "tell me when
 * I qualify". Observations come from whoever prices; alerts say what was seen, from whom, as of when, what it is, and
 * whether the provider is affiliated. Once, daily digests, pause, expiry, STOP, and quiet hours.
 */
import { readFileSync } from "node:fs";
import { ReferenceRouter } from "../src/protocol/router";
import { RateWatch, RateObservation } from "../src/protocol/watches";
import { WATCH_NOT_YOURS } from "../src/protocol/router/shared";
import { verifyWatchLink } from "../src/protocol/shopper";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
let clock = "2026-11-17T15:00:00Z";
const at = (minutes: number) => { clock = new Date(Date.parse("2026-11-17T15:00:00Z") + minutes * 60000).toISOString().replace(/\.\d{3}Z$/, "Z"); };

const L = load("licenses.json");
const fin = load("financing-product.json").valid;
const strict = fin.find((c: { name: string }) => c.name === "wholesaleConforming").record;
const notes: { channel: string; to: string; subject: string; body: string }[] = [];
const sent: { url: string; body: string }[] = [];
const router = new ReferenceRouter({
  profiles: [] as never, institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: {},
  now: () => clock, transport: (url, _h, body) => { sent.push({ url, body }); return 200; }, notify: (channel, to, subject, body) => notes.push({ channel, to, subject, body }),
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
});

const mortgage = { id: "example:sc-watch", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" }, amountCents: 40000000, termMonths: 360,
  creditScore: { score: 742, pull: "soft" }, dti: 36, occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", purchasePriceCents: 50000000 }] };
const cd = { id: "example:sc-cd-watch", asOf: "2026-11-17", family: "deposit", vertical: "cd", geo: { state: "IL" }, amountCents: 1000000, termMonths: 12, residency: "us_citizen" };
const channels = [{ kind: "email", to: "pat@home.example" }, { kind: "sms", to: "+13125550111", textConsentAt: clock }];
const watch = (id: string, over: object = {}) => ({ id, schemaVersion: "0.61.1", scenario: mortgage, watch: { kind: "threshold", metric: "note_rate", direction: "below", threshold: 6.0, program: "30-year fixed" },
  channels, createdAt: clock, expiresAt: "2027-02-15T00:00:00Z", ...over });

// ---- 1. the records
report(RateWatch.safeParse(watch("example:w-1")).success, "watch: a 30-year fixed at 6% or less", RateWatch.safeParse(watch("example:w-1")).error?.message ?? "");
report(!RateWatch.safeParse(watch("example:w-x", { watch: { kind: "threshold", metric: "note_rate", direction: "above", threshold: 6 } })).success, "watch: a rate is watched below a threshold, not above");
report(!RateWatch.safeParse(watch("example:w-x", { watch: { kind: "threshold", metric: "apy", direction: "above", threshold: 4.5 } })).success, "watch: APY isn't a metric for a mortgage");
report(RateWatch.safeParse(watch("example:w-x", { scenario: cd, watch: { kind: "threshold", metric: "apy", direction: "above", threshold: 4.5 } })).success, "watch: a CD's APY at 4.5% or more");
report(!RateWatch.safeParse(watch("example:w-x", { expiresAt: "2028-01-01T00:00:00Z" })).success, "watch: lasts at most a year");
report(!RateWatch.safeParse(watch("example:w-x", { channels: [{ kind: "sms", to: "+13125550111" }] })).success, "watch: texts need the person's consent");
report(!RateWatch.safeParse(watch("example:w-x", { scenario: { ...mortgage, name: "Pat" } })).success, "watch: the scenario stays anonymous");

// ---- 2. a mortgage rate watch
report(router.createWatch(watch("example:w-1") as never).length === 0, "rates: the watch is set");
const obs = (over: object = {}) => ({ watchIds: ["example:w-1"], productId: strict.id, institutionId: "example:inst_first_bank", provider: { name: "Example Bank", nmlsId: "0000002" },
  program: "30-year fixed", source: "estimate", asOf: clock, noteRate: 6.125, apr: 6.21, monthlyPaymentCents: 243000, ...over });
router.observeRates([obs() as never]);
report(notes.length === 0, "rates: 6.125% isn't at or below 6%");
router.observeRates([obs({ program: "15-year fixed", noteRate: 5.5 }) as never]);
report(notes.length === 0, "rates: a 15-year fixed isn't the program watched");
at(60 * 24 * 3);
router.observeRates([obs({ noteRate: 5.99, apr: 6.05, asOf: clock }) as never]);
const mail = notes.find((n) => n.to === "pat@home.example"), text = notes.find((n) => n.to === "+13125550111");
report(!!mail && !!text && mail.body.includes("5.99% (6.05% APR)") && mail.body.includes("NMLS 0000002") && mail.body.includes("2026-11-20") && mail.body.includes("estimate, not a quote"),
  "rates: 5.99% alerts by email and text: the rate and APR, the lender's NMLS id, the date, and that it's an estimate, not a quote", mail?.body);
report(verifyWatchLink("reply-secret", mail!.body.match(/https:\/\/\S+/)![0], clock)?.watchId === "example:w-1", "rates: the alert links to managing that watch");
report(router.watches.get("example:w-1")!.status === "triggered", "rates: a once-only watch is done after its alert");
const n0 = notes.length;
router.observeRates([obs({ noteRate: 5.75 }) as never]);
report(notes.length === n0, "rates: no more alerts after it triggered");

// ---- 3. a CD's APY, as a daily digest, with an affiliated provider
router.createWatch(watch("example:w-cd", { scenario: cd, watch: { kind: "threshold", metric: "apy", direction: "above", threshold: 4.5, program: "12-month CD" },
  frequency: "daily", once: false, channels: [{ kind: "email", to: "pat@home.example" }, { kind: "webhook", url: "https://agent.example/pfp/events" }] }) as never);
const cdObs = (apy: number, over: object = {}) => ({ watchIds: ["example:w-cd"], productId: "example:cd-12", institutionId: "example:inst_first_bank", provider: { name: "Example Bank" }, program: "12-month CD", source: "rate_sheet", asOf: clock, apy, ...over });
const n1 = notes.length;
router.observeRates([cdObs(4.4) as never, cdObs(4.55) as never, cdObs(4.7, { productId: "example:cd-12b", provider: { name: "Example Affiliated Bank", affiliated: true } }) as never]);
report(notes.length === n1, "deposits: a daily watch waits for its digest");
router.tick();
const digest = notes.slice(n1);
report(digest.length === 1 && digest[0].body.includes("4.7% APY") && digest[0].body.includes("affiliated with us") && digest[0].body.includes("published rate, not a quote"),
  "deposits: the digest shows the best APY seen, says the provider is affiliated, and that it's a published rate", digest[0]?.body);
report(sent.some((s) => s.url === "https://agent.example/pfp/events" && JSON.parse(s.body).type === "watch.triggered"), "deposits: the shopper's own agent gets the alert too");
router.observeRates([cdObs(4.8) as never]);
at(60 * 24 * 3 + 60); router.tick();
report(notes.length === n1 + 1, "deposits: not another digest within a day");
at(60 * 24 * 4 + 5); router.tick();
report(notes.length === n1 + 2 && notes.at(-1)!.body.includes("4.8% APY"), "deposits: the next day's digest");

// ---- 4. eligibility: tell me when I qualify
const lowScore = { ...mortgage, id: "example:sc-low", creditScore: { score: 610, pull: "soft" }, residency: "us_citizen", geo: { state: "IL", county: "17031" },
  collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: 50000000 }] };
router.createWatch(watch("example:w-elig", { scenario: lowScore, watch: { kind: "eligibility" }, channels: [{ kind: "email", to: "sam@home.example" }] }) as never);
const n2 = notes.length;
router.updateProducts([strict]);
report(notes.length === n2, "eligibility: a product needing 640 doesn't qualify a 610 score");
router.updateProducts([strict, { ...strict, id: "example:wholesale-conforming-600", programName: "Conforming 600", borrower: { ...strict.borrower, credit: { ...strict.borrower.credit, minScore: 600 } } }]);
const elig = notes.slice(n2).find((n) => n.to === "sam@home.example");
report(!!elig && elig.body.includes("Conforming 600") && elig.body.includes("may now qualify") && elig.body.includes("isn't approval"), "eligibility: a product needing 600 arrives, and Sam hears they may now qualify (which isn't approval)", elig?.body);

// ---- 5. pause, expiry, STOP, quiet hours
router.createWatch(watch("example:w-2", { once: false }) as never);
router.setWatchStatus("example:w-2", "paused");
const n3 = notes.length;
router.observeRates([obs({ watchIds: ["example:w-2"], noteRate: 5.9 }) as never]);
report(notes.length === n3, "pause: a paused watch says nothing");
router.setWatchStatus("example:w-2", "active");
router.receiveSms("+13125550111", "STOP");
const n4 = notes.length;
router.observeRates([obs({ watchIds: ["example:w-2"], noteRate: 5.9 }) as never]);
report(notes.slice(n4).some((n) => n.to === "pat@home.example") && !notes.slice(n4).some((n) => n.to === "+13125550111"), "STOP: after STOP, email still comes, texts don't");
router.receiveSms("+13125550111", "START");
router.createWatch(watch("example:w-quiet", { once: false, channels: [{ kind: "sms", to: "+13125550111", textConsentAt: clock }], quietHours: { from: "21:00", to: "08:00", timeZone: "America/Chicago" } }) as never);
clock = "2026-11-25T04:00:00Z";   // 10pm in Chicago
const n5 = notes.length;
router.observeRates([obs({ watchIds: ["example:w-quiet"], noteRate: 5.9, asOf: clock }) as never]);
report(notes.length === n5, "quiet hours: at 10pm the text waits");
clock = "2026-11-25T14:00:00Z"; router.tick();
report(notes.slice(n5).some((n) => n.to === "+13125550111" && n.body.includes("5.9%")), "quiet hours: it goes at 8am");
clock = "2027-02-16T00:00:00Z";
router.observeRates([obs({ watchIds: ["example:w-2"], noteRate: 5.5, asOf: clock }) as never]);
report(router.watches.get("example:w-2")!.status === "expired", "expiry: a watch past its date expires and says nothing more");

// ---- the watch's own clock, stale and repeated observations, and what an alert says
{
  at(0);
  const w2 = new ReferenceRouter({ profiles: [] as never, institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: {}, now: () => clock, transport: () => 200,
    notify: (channel, to, subject, body) => notes.push({ channel, to, subject, body }), replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example" });
  report(w2.createWatch(watch("example:w-back", { createdAt: "2026-01-01T00:00:00Z", expiresAt: "2026-12-31T00:00:00Z" }) as never).length === 0 && w2.watches.get("example:w-back")!.createdAt === clock,
    "clock: a watch starts when the router sets it, not at a createdAt the caller sends");
  report(w2.createWatch(watch("example:w-far", { createdAt: "2026-11-17T15:00:00Z", expiresAt: "2027-11-17T15:00:00Z" }) as never).length === 0
    && w2.createWatch(watch("example:w-past", { createdAt: "2026-06-01T00:00:00Z", expiresAt: "2026-11-10T00:00:00Z" }) as never).some((x) => x.includes("after now")),
    "clock: one that has already expired by the router's clock is refused");
  w2.createWatch(watch("example:w-many", { once: false, channels: [{ kind: "email", to: "many@home.example" }] }) as never);
  const o = { watchIds: ["example:w-many"], productId: strict.id, institutionId: "example:inst_first_bank", provider: { name: "Example Bank", nmlsId: "0000002" }, program: "30-year fixed", source: "quote", asOf: clock, noteRate: 5.875, apr: 5.95 };
  const before = notes.length;
  for (let i = 0; i < 5; i++) w2.observeRates([o as never]);
  report(notes.slice(before).filter((x) => x.to === "many@home.example").length === 1, "repeats: the same observation arriving five times alerts once");
  const old = notes.length;
  report(w2.observeRates([{ ...o, asOf: "2021-03-01T00:00:00Z", noteRate: 5.5 } as never]).length === 0 && notes.length === old, "stale: a price seen before the watch began doesn't alert");
  report(w2.observeRates([{ ...o, institutionId: "example:inst_nowhere", noteRate: 5.4 } as never]).some((x) => x.includes("registry")) && notes.length === old, "observations: only from a lender in the registry");
  w2.createWatch(watch("example:w-pts", { watch: { kind: "threshold", metric: "points", direction: "below", threshold: 0.5, program: "30-year fixed" }, channels: [{ kind: "email", to: "pts@home.example" }] }) as never);
  w2.observeRates([{ ...o, watchIds: ["example:w-pts"], noteRate: undefined, apr: undefined, points: 0.25 } as never]);
  const pts = notes.find((x) => x.to === "pts@home.example");
  report(!!pts && pts.subject.includes("0.25 points"), "alerts: a points watch says the points", pts?.subject);
  w2.createWatch(watch("example:w-pay", { watch: { kind: "threshold", metric: "monthly_payment_cents", direction: "below", threshold: 250000, program: "30-year fixed" }, channels: [{ kind: "email", to: "pay@home.example" }] }) as never);
  w2.observeRates([{ ...o, watchIds: ["example:w-pay"], monthlyPaymentCents: 249950 } as never]);
  const pay = notes.find((x) => x.to === "pay@home.example");
  report(!!pay && pay.subject.includes("$2,499.50") && !pay.subject.includes("$2,500 "), "alerts: a $2,499.50 payment isn't rounded up to $2,500", pay?.subject);
  report(RateWatch.safeParse(watch("example:w-tz", { quietHours: { from: "21:00", to: "08:00", timeZone: "Mars/Olympus_Mons" } })).success === false, "quiet hours: a watch's time zone must be a real one");
  // five alerts overnight to a number in quiet hours: one text in the morning, the latest, logged as the watch's
  clock = "2026-11-18T05:00:00Z";   // 11 p.m. in Chicago
  w2.createWatch(watch("example:w-night", { once: false, quietHours: { from: "21:00", to: "08:00", timeZone: "America/Chicago" }, channels: [{ kind: "sms", to: "+13125550199", textConsentAt: clock }], expiresAt: "2027-02-15T00:00:00Z" }) as never);
  for (const [i, rate] of [5.95, 5.9, 5.85, 5.8, 5.75].entries()) w2.observeRates([{ ...o, watchIds: ["example:w-night"], asOf: clock, noteRate: rate, apr: rate + 0.1, productId: `${strict.id}`, points: i } as never]);
  const sentBefore = notes.filter((x) => x.to === "+13125550199").length;
  clock = "2026-11-18T14:30:00Z"; w2.tick();
  const morning = notes.filter((x) => x.to === "+13125550199");
  report(sentBefore === 0 && morning.length === 1 && morning[0].body.includes("5.75%") && w2.watchSent.some((x) => x.watchId === "example:w-night" && x.kind === "sms"),
    "quiet hours: five alerts overnight make one text in the morning, the latest, logged as the watch's", `${morning.length} texts`);
}

// ---- 0.103.0: weekly digests that keep going, refinance metrics, preference edits, and the owner's list
{
  clock = "2026-12-01T10:00:00Z";
  const later = (days: number) => { clock = new Date(Date.parse("2026-12-01T10:00:00Z") + days * 86400_000).toISOString().replace(/\.\d{3}Z$/, "Z"); };
  const email = [{ kind: "email", to: "pat@home.example" }];
  const digest = watch("example:w-weekly", { schemaVersion: "0.103.0", watch: { kind: "digest" }, frequency: "weekly", channels: email, createdAt: clock, expiresAt: "2027-03-01T00:00:00Z" });
  report(router.createWatch(digest as never, "example:owner-1").length === 0, "digest: a weekly digest of the best rate seen, with no threshold");
  report(!RateWatch.safeParse({ ...digest, frequency: "immediate" }).success, "digest: a digest isn't immediate");
  const o = (noteRate: number, extra: object = {}) => obs({ watchIds: ["example:w-weekly"], noteRate, asOf: clock, ...extra });
  const n = notes.length;
  router.observeRates([o(6.5) as never, o(6.25, { productId: "example:other-30" }) as never]);
  report(notes.length === n, "digest: nothing is sent as prices arrive");
  router.tick();
  report(notes.length === n + 1 && notes.at(-1)!.body.includes("6.25%"), "digest: the first digest has the best rate seen", notes.at(-1)?.body);
  later(2); router.observeRates([o(6.1, { productId: "example:third-30" }) as never]); router.tick();
  report(notes.length === n + 1, "digest: not another within the week");
  later(8); router.tick();
  report(notes.length === n + 2 && notes.at(-1)!.body.includes("6.1%") && router.watches.get("example:w-weekly")!.status === "active", "digest: the next week's, and the watch keeps going though once is true");

  // preference edits are checked as a new watch is
  report(router.updateWatch("example:w-weekly", { quietHours: { from: "21:00", to: "08:00", timeZone: "Central" } }, "example:owner-1").some((x) => x.includes("time zone")), "update: quiet hours need a real time zone");
  report(router.updateWatch("example:w-weekly", { frequency: "immediate" }, "example:owner-1").some((x) => x.includes("digest")), "update: a digest can't be made immediate");
  report(router.updateWatch("example:w-weekly", { channels: [{ kind: "sms", to: "+13125550111" }] }, "example:owner-1").length > 0, "update: a new text channel needs the person's consent, as at creation");
  report(router.updateWatch("example:w-weekly", { expiresAt: "2028-06-01T00:00:00Z" }, "example:owner-1").length > 0, "update: still at most a year from when it began");
  report(router.updateWatch("example:w-weekly", { frequency: "monthly" }, "example:owner-2").includes(WATCH_NOT_YOURS), "update: only whoever set it");
  report(router.updateWatch("example:w-weekly", { frequency: "monthly", channels: [{ kind: "email", to: "pat@work.example" }] }, "example:owner-1").length === 0
    && router.watches.get("example:w-weekly")!.frequency === "monthly" && (router.watches.get("example:w-weekly")!.channels[0] as { to?: string }).to === "pat@work.example", "update: the cadence and where it goes change together");
  report(router.watchesOf("example:owner-1").map((w) => w.id).join() === "example:w-weekly" && router.watchesOf("example:owner-2").length === 0, "list: each caller sees its own watches");

  // a refinance saving, watched above a threshold
  const refi = watch("example:w-refi", { schemaVersion: "0.103.0", watch: { kind: "threshold", metric: "monthly_savings_cents", direction: "above", threshold: 20000 }, channels: email, createdAt: clock, expiresAt: "2027-03-01T00:00:00Z" });
  report(!RateWatch.safeParse({ ...refi, scenario: cd }).success, "refinance: a monthly saving isn't watched on a CD");
  router.createWatch(refi as never, "example:owner-1");
  const m = notes.length;
  router.observeRates([obs({ watchIds: ["example:w-refi"], asOf: clock, monthlySavingsCents: 18000, productId: "example:refi-a" }) as never]);
  router.observeRates([obs({ watchIds: ["example:w-refi"], asOf: clock, monthlySavingsCents: 26000, upfrontCostCents: 450000, productId: "example:refi-b" }) as never]);
  report(notes.length === m + 1, "refinance: $260 a month saved alerts; $180 doesn't");
  report(RateObservation.safeParse({ ...obs(), source: "rate_sheet", rateSheetAsOf: "2026-11-30T16:00:00Z" }).success, "observation: a rate sheet says when it's dated");
}

// 0.103.1: a watch past its expiry can't be edited or resumed, even before a tick marks it expired
{
  clock = "2026-12-01T10:00:00Z";
  router.createWatch(watch("example:w-short", { schemaVersion: "0.103.0", channels: [{ kind: "email", to: "pat@home.example" }], createdAt: clock, expiresAt: "2026-12-02T00:00:00Z" }) as never, "example:owner-1");
  router.setWatchStatus("example:w-short", "paused", "example:owner-1");
  clock = "2026-12-03T00:00:00Z";
  report(router.updateWatch("example:w-short", { status: "active" }, "example:owner-1").some((x) => x.includes("expired")) && router.setWatchStatus("example:w-short", "active", "example:owner-1").some((x) => x.includes("expired")),
    "expiry: a watch past its expiry isn't revived by an edit or a resume");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
