/**
 * Business-hours clock for response commitments. Hours are a provider's published `commitments.hours`
 * ({ timezone, weekdays: "08:00-20:00", saturday?: "09:00-13:00" }); Sundays are closed. A window may run past
 * midnight ("22:00-06:00"). Without hours, or with hours this clock can't read (an unknown time zone, a window not in
 * HH:MM-HH:MM), time is elapsed time: `hoursIssues` says what's wrong with them. `holidays` (0.103.0) are local dates
 * it's closed all day, as YYYY-MM-DD; a window that opened the evening before still runs past midnight into one.
 */
export type Hours = { timezone: string; weekdays: string; saturday?: string; holidays?: readonly string[] };

const WINDOW = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-4]):([0-5]\d)$/;
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat | undefined {
  if (formatters.has(tz)) return formatters.get(tz);
  let f: Intl.DateTimeFormat | undefined;
  try { f = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); } catch { f = undefined; }
  formatters.set(tz, f!);
  return f;
}

/** Why these hours can't be used (an unknown time zone, a malformed or empty window); [] when they can. */
export function hoursIssues(h: Hours): string[] {
  const out: string[] = [];
  if (!formatter(h.timezone)) out.push(`${h.timezone} isn't an IANA time zone, such as America/Chicago`);
  for (const [name, w] of [["weekdays", h.weekdays], ["saturday", h.saturday]] as const) {
    if (w === undefined) continue;
    if (!WINDOW.test(w)) out.push(`${name}: "${w}" isn't a window like 08:00-20:00`);
    else { const [a, b] = span(w); if (a === b) out.push(`${name}: "${w}" is never open`); }
  }
  return out;
}

function local(d: Date, tz: string) {
  const parts = Object.fromEntries(formatter(tz)!.formatToParts(d).map((p) => [p.type, p.value]));
  return { day: parts.weekday as string, minutes: Number(parts.hour) * 60 + Number(parts.minute), date: `${parts.year}-${parts.month}-${parts.day}` };
}
const span = (w: string) => { const m = WINDOW.exec(w)!; return [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])] as const; };
const usable = (h?: Hours): h is Hours => !!h && hoursIssues(h).length === 0;

/** The window in force at a local day and minute: a window past midnight belongs to the day it opened. */
function windowAt(day: string, minutes: number, h: Hours, date = ""): { open: boolean; minutesLeft: number } {
  const prev: Record<string, string> = { Mon: "Sun", Tue: "Mon", Wed: "Tue", Thu: "Wed", Fri: "Thu", Sat: "Fri", Sun: "Sat" };
  const of = (d: string) => (d === "Sun" ? undefined : d === "Sat" ? h.saturday : h.weekdays);
  const closed = (d: string) => !!d && !!h.holidays?.includes(d);
  const before = date ? new Date(Date.parse(`${date}T00:00:00Z`) - 86400_000).toISOString().slice(0, 10) : "";
  const today = closed(date) ? undefined : of(day), yesterday = closed(before) ? undefined : of(prev[day]);
  if (today) { const [a, b] = span(today); if (minutes >= a && (b > a ? minutes < b : true)) return { open: true, minutesLeft: (b > a ? b : 1440) - minutes }; }
  if (yesterday) { const [a, b] = span(yesterday); if (b < a && minutes < b) return { open: true, minutesLeft: b - minutes }; }
  return { open: false, minutesLeft: 0 };
}

export function isOpen(d: Date, h: Hours): boolean {
  if (!usable(h)) return true;   // hours this clock can't read: every minute counts, as with no hours
  const { day, minutes, date } = local(d, h.timezone);
  return windowAt(day, minutes, h, date).open;
}

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
/** Steps of at most an hour, so a clock change is never jumped over. */
const STEP = 60;

/** The moment `minutes` of open time have passed after `start` (minute resolution). */
export function addBusinessMinutes(start: string, minutes: number, h?: Hours): string {
  if (!usable(h)) return iso(Date.parse(start) + minutes * 60000);
  let t = Date.parse(start), left = minutes;
  const limit = t + 400 * 86400_000;   // hours with any open time get there long before this
  while (left > 0) {
    if (t > limit) throw new RangeError("these hours never open");
    const { day, minutes: m, date } = local(new Date(t), h.timezone), w = windowAt(day, m, h, date);
    const step = w.open ? Math.min(left, w.minutesLeft, STEP) : 1;
    if (w.open) left -= step;
    t += (w.open ? step : closedFor(day, m, h)) * 60000;
  }
  return iso(t);
}

/** Minutes until a window may open, capped at an hour: closed time is skipped in steps, not minute by minute. */
function closedFor(day: string, minutes: number, h: Hours): number {
  const of = day === "Sun" ? undefined : day === "Sat" ? h.saturday : h.weekdays;
  const toMidnight = 1440 - minutes;
  if (!of) return Math.min(STEP, toMidnight);
  const [a] = span(of);
  return Math.max(1, Math.min(STEP, a > minutes ? a - minutes : toMidnight));
}

/** Open minutes between two moments. */
export function businessMinutesBetween(a: string, b: string, h?: Hours): number {
  if (!usable(h)) return (Date.parse(b) - Date.parse(a)) / 60000;
  let n = 0, t = Date.parse(a);
  const end = Date.parse(b);
  while (t < end) {
    const { day, minutes, date } = local(new Date(t), h.timezone), w = windowAt(day, minutes, h, date);
    const step = Math.max(1, Math.min(Math.floor((end - t) / 60000) || 1, w.open ? Math.min(w.minutesLeft, STEP) : closedFor(day, minutes, h)));
    if (w.open) n += Math.min(step, Math.ceil((end - t) / 60000));
    t += step * 60000;
  }
  return n;
}
