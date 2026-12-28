/**
 * 0.114.0: instrument watches' alerts, and a receiver's check of a crossing against the publisher's signed records
 * (0.115.0: an index's observations too). Nothing from node:, so personal-finance-protocol/verify/edge checks a
 * crossing in a Worker.
 */
import { crossed, type InstrumentCrossing } from "./watchesSchema";
import { benchmarkMemberOn, endOfDayFigure, type InstrumentBenchmark, type InstrumentPrice } from "../core/instrument";
import type { Observation } from "../core/referenceIndex";

/** A figure as an alert shows it: a yield, or a percent index, as a percent; a price per 100 of face; an index level as it is. */
const figure = (c: Pick<InstrumentCrossing, "measure">, v: number, percent: boolean) => (c.measure === "yield" || (c.measure === "value" && percent) ? `${v}%` : `${v}`);

/**
 * The alert for an instrument watch's crossing: the figure, the day, the level the person set, and whose figure it
 * is. It reports a market figure; it says nothing about what to do. `names.indexPercent` says an index is in percent
 * (a reference index's unit), which it is unless told otherwise.
 */
export function instrumentAlert(c: InstrumentCrossing, link: string, names: { publisher?: string; benchmark?: string; index?: string; indexPercent?: boolean } = {}): { subject: string; body: string } {
  const pct = names.indexPercent ?? true, f = (v: number) => figure(c, v, pct);
  const index = c.measure === "value";
  const what = index ? `${names.index ?? c.current.indexId}` : c.benchmarkId ? `${names.benchmark ?? c.benchmarkId}` : c.current.instrumentId;
  const m = index ? "" : c.measure === "yield" ? " yield" : " price";
  const way = c.direction === "crosses_above" ? "above" : "below";
  const roll = c.benchmarkId && c.previous.instrumentId !== c.current.instrumentId ? ` (it rolled from ${c.previous.instrumentId} to ${c.current.instrumentId})` : "";
  const source = index ? `the value ${names.publisher ?? c.publisherId} first published for the day, observation ${c.current.observationId} (vintage ${c.current.vintage})`
    : `the end-of-day figure from ${names.publisher ?? c.publisherId}, record ${c.current.priceRecordId}`;
  return {
    subject: `Your watch: ${what}${m} ${f(c.current.value)}`,
    body: `The ${what}${m} ${index ? "was" : "closed at"} ${f(c.current.value)} on ${c.current.asOf}, crossing ${way} your level of ${f(c.level)} `
      + `(${f(c.previous.value)} on ${c.previous.asOf}${roll}). This is ${source}. `
      + `This is market data, not advice. See it or stop this watch: ${link}`,
  };
}

/**
 * A receiver's check of a crossing against the publisher's signed records: for an instrument, each day's figure is
 * the one its instrument-price record gives (endOfDayFigure) for the instrument and day it names, and with a
 * benchmark, each instrument is the one the benchmark resolved to that day; for an index (0.115.0), each day's value
 * is its observation's, of the index, day and vintage it names. Verify the records' signatures first (verifyRecord);
 * this checks what they say. Empty when it holds.
 */
export function instrumentCrossingIssues(c: InstrumentCrossing, records: { current: InstrumentPrice | Observation; previous: InstrumentPrice | Observation }, benchmark?: InstrumentBenchmark): string[] {
  const out: string[] = [];
  const ns = (id: string | undefined) => (id ?? "").split(":")[0];
  for (const side of ["previous", "current"] as const) {
    const d = c[side];
    // 0.115.0: both records are the named publisher's: in its namespace, as a registry files them (and verifyRecord says who signed)
    const rid = (records[side] as { id?: string }).id;
    if (ns(rid) !== ns(c.publisherId)) out.push(`${side}: ${rid ?? "a record with no id"} isn't ${c.publisherId}'s`);
    if (c.measure === "value") {
      const o = records[side] as Observation;
      if (o.id !== d.observationId) out.push(`${side}: the observation is ${o.id ?? "one with no id"}, not ${d.observationId}`);
      if (o.indexId !== d.indexId || o.observationDate !== d.asOf) out.push(`${side}: ${o.id} is ${o.indexId} on ${o.observationDate}, not ${d.indexId} on ${d.asOf}`);
      if (o.vintage !== d.vintage) out.push(`${side}: ${o.id} is vintage ${o.vintage}, not ${d.vintage}`);
      if (o.value !== d.value) out.push(`${side}: ${o.id} gives ${o.value}, not ${d.value}`);
      continue;
    }
    const p = records[side] as InstrumentPrice;
    if (p.id !== d.priceRecordId) out.push(`${side}: the price record is ${p.id}, not ${d.priceRecordId}`);
    if (p.instrumentId !== d.instrumentId || p.asOf !== d.asOf) out.push(`${side}: ${p.id} is for ${p.instrumentId} on ${p.asOf}, not ${d.instrumentId} on ${d.asOf}`);
    const v = endOfDayFigure(p, c.measure);
    if (v !== d.value) out.push(`${side}: ${p.id} gives ${v ?? "no end-of-day " + c.measure}, not ${d.value}`);
    if (c.benchmarkId) {
      if (!benchmark || benchmark.id !== c.benchmarkId) { out.push(`the benchmark ${c.benchmarkId} is needed to check which instrument it was`); break; }
      const member = benchmarkMemberOn(benchmark, d.asOf);
      if (member !== d.instrumentId) out.push(`${side}: ${c.benchmarkId} was ${member ?? "no instrument"} on ${d.asOf}, not ${d.instrumentId}`);
    }
  }
  if (!crossed(c.direction, c.level, c.previous.value, c.current.value)) out.push(`the figure didn't cross ${c.level}`);
  return out;
}
