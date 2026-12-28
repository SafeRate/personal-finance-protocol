/**
 * 0.114.0: instrument watches. One watch kind for any instrument with signed instrument-price records: an instrument
 * or a rolling benchmark ("the 10-year"), its official end-of-day yield or price, a level the person sets, firing once
 * per crossing. The crossing names both days' price records, and a receiver checks it against them, in Node and in
 * the verify/edge build.
 */
import { readFileSync } from "node:fs";
import { ReferenceRouter } from "../src/protocol/router";
import { RateWatch, InstrumentCrossing, instrumentCrossingIssues } from "../src/protocol/watches";
import { InstrumentBenchmark, benchmarkMemberOn, endOfDayFigure } from "../src/core/instrument";
import { PUBLISHABLE } from "../src/protocol/recordClaims";
import { validateRecord } from "../src/validate";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));

let clock = "2026-12-28T15:00:00Z";
const day = (d: string) => { clock = `${d}T22:00:00Z`; };
const L = load("licenses.json");
const notes: { to: string; subject: string; body: string }[] = [];
const hooks: { url: string; body: string }[] = [];
const router = new ReferenceRouter({
  profiles: [] as never, institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: {},
  now: () => clock, transport: (url, _h, body) => { hooks.push({ url, body }); return 200; }, notify: (_c, to, subject, body) => notes.push({ to, subject, body }),
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
});

const PUB = "example:inst_first_bank", OTHER = "example:inst_chicago_broker";
const OLD = "example:ust-note-91282cxa1", NEW = "example:ust-note-91282cyy0", BILL = "example:ust-bill-912797ab1";
const TEN = "us-treasury:on-the-run:10y";
const bench = (members: { instrumentId: string; from: string; until?: string }[]) => ({ id: TEN, schemaVersion: "0.114.0", name: "10-year Treasury note (on the run)", rule: "The most recently auctioned 10-year note, from its issue date.", members });
const before = bench([{ instrumentId: OLD, from: "2026-08-15" }]);
const rolled = bench([{ instrumentId: OLD, from: "2026-08-15", until: "2027-01-04" }, { instrumentId: NEW, from: "2027-01-04" }]);
const px = (instrumentId: string, asOf: string, ytm: number, price = 99, fromPrice = "endOfDay") => ({ id: `example:px-${instrumentId.split("-").pop()}-${asOf}`, schemaVersion: "0.114.0", instrumentId, asOf, source: "fedinvest",
  endOfDay: price, sell: price - 0.01, computed: { settlementDate: asOf, method: "street-convention YTM", fromPrice, yieldToMaturity: ytm } });
const watch = (id: string, w: object, over: object = {}) => ({ id, schemaVersion: "0.114.0", watch: { kind: "instrument", publisherId: PUB, measure: "yield", ...w },
  channels: [{ kind: "email", to: "pat@home.example" }, { kind: "webhook", url: "https://agent.example/hooks" }], createdAt: clock, expiresAt: "2027-12-01T00:00:00Z", once: false, ...over });

// ---- 1. the records
report(RateWatch.safeParse(watch("example:w-x", { target: { benchmarkId: TEN }, level: 4.5, direction: "crosses_above" })).success, "schema: a watch on the 10-year's yield crossing above 4.5%");
report(!RateWatch.safeParse(watch("example:w-x", { target: { benchmarkId: TEN, instrumentId: OLD }, level: 4.5, direction: "crosses_above" })).success, "schema: a watch targets an instrument or a benchmark, not both");
report(!RateWatch.safeParse(watch("example:w-x", { target: { benchmarkId: TEN }, level: 4.5, direction: "above" })).success, "schema: the direction is crosses_above or crosses_below");
report(!RateWatch.safeParse(watch("example:w-x", { target: { benchmarkId: TEN }, level: 4.5, direction: "crosses_above" }, { expiresAt: "2028-01-01T00:00:00Z" })).success, "schema: a year at most, as every watch");
report(!RateWatch.safeParse({ ...watch("example:w-x", { target: { benchmarkId: TEN }, level: 4.5, direction: "crosses_above" }), watch: { kind: "instrument", target: { benchmarkId: TEN }, measure: "yield", level: 4.5, direction: "crosses_above" } }).success,
  "schema: an instrument watch names the publisher whose prices it reads");
report(InstrumentBenchmark.safeParse(rolled).success && benchmarkMemberOn(rolled, "2027-01-03") === OLD && benchmarkMemberOn(rolled, "2027-01-04") === NEW && benchmarkMemberOn(rolled, "2026-08-14") === undefined,
  "benchmark: resolves to one instrument a day, rolling on the day the next takes over");
report((PUBLISHABLE as readonly string[]).includes("instrument-benchmark") && !(PUBLISHABLE as readonly string[]).includes("instrument-crossing"), "benchmark: published by the prices' publisher; a crossing isn't published");
report(validateRecord("instrument-benchmark", rolled).ok && validateRecord("instrument-crossing", load("instrument-crossing.json").valid[0].record).ok, "schema: both are record kinds validateRecord knows");
report(endOfDayFigure(px(OLD, "2026-12-28", 4.47) as never, "yield") === 4.47 && endOfDayFigure(px(OLD, "2026-12-28", 4.47) as never, "price") === 99
  && endOfDayFigure(px(OLD, "2026-12-28", 4.47, 99, "sell") as never, "yield") === undefined, "figure: the official end-of-day yield and price; a yield from the bid isn't one");

// ---- 2. the 10-year's yield crossing above 4.5%, fired once per crossing
const W = "example:w-10y";
report(router.createWatch(watch(W, { target: { benchmarkId: TEN }, level: 4.5, direction: "crosses_above" }) as never).length === 0, "router: the watch is set");
day("2026-12-28");
report(router.observeInstrumentPrices(PUB, [px(OLD, "2026-12-28", 4.47)], [before]).length === 0 && notes.length === 0, "router: the first day seen is where it starts: no alert");
day("2026-12-29");
router.observeInstrumentPrices(PUB, [px(OLD, "2026-12-29", 4.53)]);
const a = notes.find((n) => n.to === "pat@home.example");
report(!!a && a.body.includes("closed at 4.53% on 2026-12-29") && a.body.includes("your level of 4.5%") && a.body.includes("4.47% on 2026-12-28") && a.body.includes("example:px-91282cxa1-2026-12-29") && a.body.includes("not advice"),
  "router: 4.47% to 4.53% crosses 4.5%: the figure, the day, the person's level, the day before, the price record, and that it isn't advice", a?.body);
const hook = hooks.find((h) => h.url === "https://agent.example/hooks");
const c1 = hook && (JSON.parse(hook.body).crossing as InstrumentCrossing);
report(!!c1 && InstrumentCrossing.safeParse(c1).success && c1.benchmarkId === TEN && c1.previous.value === 4.47 && c1.current.value === 4.53, "router: the webhook carries the instrument-crossing");
report(!!c1 && instrumentCrossingIssues(c1, { previous: px(OLD, "2026-12-28", 4.47) as never, current: px(OLD, "2026-12-29", 4.53) as never }, before as never).length === 0, "verify: the crossing checks against both days' price records and the benchmark");
report(!!c1 && instrumentCrossingIssues(c1, { previous: px(OLD, "2026-12-28", 4.47) as never, current: px(OLD, "2026-12-29", 4.49) as never }, before as never).some((i) => i.includes("gives 4.49")), "verify: a figure the record doesn't give is caught");
report(!!c1 && instrumentCrossingIssues(c1, { previous: px(OLD, "2026-12-28", 4.47) as never, current: px(OLD, "2026-12-29", 4.53) as never }).some((i) => i.includes("benchmark")), "verify: a benchmark crossing needs the benchmark to check which instrument it was");
const n1 = notes.length;
router.observeInstrumentPrices(PUB, [px(OLD, "2026-12-29", 4.53)]);
report(notes.length === n1, "router: the same day's prices sent again don't fire again");
day("2026-12-30");
router.observeInstrumentPrices(PUB, [px(OLD, "2026-12-30", 4.61)]);
report(notes.length === n1, "router: staying above the level isn't another crossing");
router.observeInstrumentPrices(PUB, [px(OLD, "2026-12-27", 4.2)]);
report(notes.length === n1, "router: an earlier day arriving late is passed over");
router.observeInstrumentPrices(PUB, [px(OLD, "2026-12-30", 4.4)]);
report(notes.length === n1, "router: a second record for a day already seen is passed over");
day("2027-01-02");
router.observeInstrumentPrices(PUB, [px(OLD, "2026-12-31", 4.42), px(OLD, "2027-01-02", 4.5)].reverse());
report(notes.length === n1 + 1 && notes.at(-1)!.body.includes("closed at 4.5% on 2027-01-02"), "router: back below, then at the level again: a second crossing (days in a batch are taken in order)");
router.observeInstrumentPrices(OTHER, [px(OLD, "2027-01-02", 3.9)]);
report(notes.length === n1 + 1, "router: another publisher's prices don't move a watch on this one");

// ---- 3. the roll: a yield carries across, a price starts over
const P = "example:w-10y-price";
router.createWatch(watch(P, { target: { benchmarkId: TEN }, measure: "price", level: 99, direction: "crosses_below" }) as never);
day("2027-01-03");
router.observeInstrumentPrices(PUB, [px(OLD, "2027-01-03", 4.45, 99.5)]);
day("2027-01-04");
const n2 = notes.length;
router.observeInstrumentPrices(PUB, [px(NEW, "2027-01-04", 4.55, 98.2)], [rolled]);
const rollAlert = notes.slice(n2).find((n) => n.body.includes("rolled"));
report(!!rollAlert && rollAlert.body.includes(`rolled from ${OLD} to ${NEW}`), "roll: the 10-year's yield crosses across the roll, and the alert says it rolled", notes.slice(n2).map((n) => n.body).join(" | "));
report(router.instrumentCrossings.filter((c) => c.watchIds[0] === P).length === 0, "roll: a price doesn't cross from one instrument to the next: the new note's price starts over");
const cr = router.instrumentCrossings.at(-1)!;
report(instrumentCrossingIssues(cr, { previous: px(OLD, "2027-01-03", 4.45, 99.5) as never, current: px(NEW, "2027-01-04", 4.55, 98.2) as never }, rolled as never).length === 0, "roll: the crossing checks against the rolled benchmark");
report(instrumentCrossingIssues(cr, { previous: px(OLD, "2027-01-03", 4.45, 99.5) as never, current: px(NEW, "2027-01-04", 4.55, 98.2) as never }, before as never).some((i) => i.includes("was example:ust-note-91282cxa1 on 2027-01-04")),
  "roll: checked against a benchmark that hadn't rolled, the new note is caught");
day("2027-01-05");
router.observeInstrumentPrices(PUB, [px(NEW, "2027-01-05", 4.6, 98.9)]);
day("2027-01-06");
router.observeInstrumentPrices(PUB, [px(NEW, "2027-01-06", 4.62, 99.1)]);
day("2027-01-07");
router.observeInstrumentPrices(PUB, [px(NEW, "2027-01-07", 4.64, 98.8)]);
report(router.instrumentCrossings.filter((c) => c.watchIds[0] === P).length === 1, "roll: the new note's price crosses on its own days");

// ---- 4. a bill, once only; days before the watch began; a yield from the bid
const B1 = "example:w-bill";
day("2027-01-07");
router.createWatch(watch(B1, { target: { instrumentId: BILL }, level: 4.0, direction: "crosses_below" }, { once: true }) as never);
router.observeInstrumentPrices(PUB, [px(BILL, "2027-01-05", 4.1), px(BILL, "2027-01-06", 3.9)]);
report(!router.instrumentCrossings.some((c) => c.watchIds[0] === B1), "bill: days before the watch began set where it starts but don't fire");
day("2027-01-08");
router.observeInstrumentPrices(PUB, [px(BILL, "2027-01-07", 4.05), px(BILL, "2027-01-08", 3.95, 99, "sell")]);
report(!router.instrumentCrossings.some((c) => c.watchIds[0] === B1), "bill: a yield computed from the bid isn't the end-of-day figure");
day("2027-01-11");
router.observeInstrumentPrices(PUB, [px(BILL, "2027-01-11", 3.98)]);
report(router.instrumentCrossings.filter((c) => c.watchIds[0] === B1).length === 1 && router.watches.get(B1)!.status === "triggered", "bill: crossing below 4% fires, and a once-only watch is done");
report(router.observeInstrumentPrices(PUB, [px(BILL, "2027-01-12", 3.9)]).some((i) => i.includes("after today")), "router: prices for a day after today are refused");

// ---- 5. the verify/edge build
const edge = await import("../dist/verify-edge.mjs" as string) as typeof import("../src/verify");
report(edge.instrumentCrossingIssues(c1!, { previous: px(OLD, "2026-12-28", 4.47) as never, current: px(OLD, "2026-12-29", 4.53) as never }, before as never).length === 0
  && edge.benchmarkMemberOn(rolled, "2027-01-04") === NEW && edge.InstrumentCrossing.safeParse(c1).success, "verify/edge: checks a crossing in a Worker");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
