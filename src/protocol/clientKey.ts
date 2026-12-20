/**
 * The key a rate limiter counts an address under (0.89.0): an IPv4 address as it is, and an IPv6 address by its /64
 * prefix, since one subscriber is usually given a whole /64 and could otherwise rotate through its host bits for a
 * fresh allowance on every request.
 */
export function clientKey(ip: string | undefined): string {
  if (!ip) return "unknown";
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
