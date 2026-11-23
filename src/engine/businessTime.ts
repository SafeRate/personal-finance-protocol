/**
 * Business-hours clock for response commitments. Hours are a provider's published `commitments.hours`
 * ({ timezone, weekdays: "08:00-20:00", saturday?: "09:00-13:00" }); Sundays are closed. Without hours, time is elapsed time.
 */
export type Hours = { timezone: string; weekdays: string; saturday?: string };

function local(d: Date, tz: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(d).map((p) => [p.type, p.value]));
  return { day: parts.weekday as string, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}
const span = (w: string) => { const [a, b] = w.split("-").map((t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; }); return [a, b] as const; };

export function isOpen(d: Date, h: Hours): boolean {
  const { day, minutes } = local(d, h.timezone);
  const window = day === "Sun" ? undefined : day === "Sat" ? h.saturday : h.weekdays;
  if (!window) return false;
  const [a, b] = span(window);
  return minutes >= a && minutes < b;
}

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** The moment `minutes` of open time have passed after `start` (minute resolution). */
export function addBusinessMinutes(start: string, minutes: number, h?: Hours): string {
  if (!h) return iso(Date.parse(start) + minutes * 60000);
  let t = Date.parse(start), left = minutes, guard = 0;
  while (left > 0 && guard++ < 60 * 24 * 14) { if (isOpen(new Date(t), h)) left--; t += 60000; }
  return iso(t);
}

/** Open minutes between two moments. */
export function businessMinutesBetween(a: string, b: string, h?: Hours): number {
  if (!h) return (Date.parse(b) - Date.parse(a)) / 60000;
  let n = 0;
  for (let t = Date.parse(a); t < Date.parse(b); t += 60000) if (isOpen(new Date(t), h)) n++;
  return n;
}
