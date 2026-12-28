/**
 * 0.114.0: instrument watches' alerts, and a receiver's check of a crossing against the publisher's signed records.
 * Nothing from node:, so personal-finance-protocol/verify/edge checks a crossing in a Worker.
 */
import { crossed, type InstrumentCrossing } from "./watchesSchema";
import { benchmarkMemberOn, endOfDayFigure, type InstrumentBenchmark, type InstrumentPrice } from "../core/instrument";

/** A figure as an alert shows it: a yield as a percent, a price per 100 of face. */
const figure = (measure: "yield" | "price", v: number) => (measure === "yield" ? `${v}%` : `${v}`);

/**
 * The alert for an instrument watch's crossing: the figure, the day, the level the person set, and whose end-of-day
 * figure it is. It reports a market figure; it says nothing about what to do.
 */
export function instrumentAlert(c: InstrumentCrossing, link: string, names: { publisher?: string; benchmark?: string } = {}): { subject: string; body: string } {
  const what = c.benchmarkId ? `${names.benchmark ?? c.benchmarkId}` : c.current.instrumentId;
  const m = c.measure === "yield" ? "yield" : "price";
  const way = c.direction === "crosses_above" ? "above" : "below";
  const roll = c.benchmarkId && c.previous.instrumentId !== c.current.instrumentId ? ` (it rolled from ${c.previous.instrumentId} to ${c.current.instrumentId})` : "";
  return {
    subject: `Your watch: ${what} ${m} ${figure(c.measure, c.current.value)}`,
    body: `The ${what} ${m} closed at ${figure(c.measure, c.current.value)} on ${c.current.asOf}, crossing ${way} your level of ${figure(c.measure, c.level)} `
      + `(${figure(c.measure, c.previous.value)} on ${c.previous.asOf}${roll}). The end-of-day figure from ${names.publisher ?? c.publisherId}, record ${c.current.priceRecordId}. `
      + `This is market data, not advice. See it or stop this watch: ${link}`,
  };
}

/**
 * A receiver's check of an instrument crossing against the publisher's signed records: each day's figure is the one
 * its instrument-price record gives (endOfDayFigure) for the instrument and day it names, and with a benchmark, each
 * instrument is the one the benchmark resolved to that day. Verify the records' signatures first (verifyRecord); this
 * checks what they say. Empty when it holds.
 */
export function instrumentCrossingIssues(c: InstrumentCrossing, prices: { current: InstrumentPrice; previous: InstrumentPrice }, benchmark?: InstrumentBenchmark): string[] {
  const out: string[] = [];
  for (const side of ["previous", "current"] as const) {
    const d = c[side], p = prices[side];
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
