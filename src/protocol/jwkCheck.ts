/**
 * Public keys checked without zod (0.95.0): the rules jwk.ts and RecordKey enforce, as plain functions, so the records
 * signer (personal-finance-protocol/signer/records, no zod) can check a manifest's keys with the protocol's own rules
 * (recordKeyIssues) and jwk.ts uses the same ones. test/entries.test.ts holds recordKeyIssues to RecordKey.
 */
import { fromCanonicalB64u } from "../core/b64u";

export const ML_DSA = ["ML-DSA-44", "ML-DSA-65", "ML-DSA-87"] as const;
export type MlDsaAlg = (typeof ML_DSA)[number];
const PUBLIC_KEY_BYTES: Record<MlDsaAlg, number> = { "ML-DSA-44": 1312, "ML-DSA-65": 1952, "ML-DSA-87": 2592 };

const P256 = { p: 2n ** 256n - 2n ** 224n + 2n ** 192n + 2n ** 96n - 1n, b: 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn };
export function onP256(xs: string, ys: string): boolean {
  // 0.90.0: canonical base64url only, so a key has one spelling
  const coord = (s: string) => { const b = s.length === 43 ? fromCanonicalB64u(s) : undefined; return b?.length === 32 ? BigInt(`0x${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`) : undefined; };
  const x = coord(xs), y = coord(ys), { p, b } = P256;
  if (x === undefined || y === undefined || x >= p || y >= p) return false;
  return (y * y - (x * x * x - 3n * x + b)) % p === 0n;
}
/** Whether an ML-DSA public key is canonical base64url of its parameter set's size (FIPS 204 table 2). */
export const akpPubOk = (alg: MlDsaAlg, pub: string) => pub.length === Math.ceil(PUBLIC_KEY_BYTES[alg] * 4 / 3) && fromCanonicalB64u(pub)?.length === PUBLIC_KEY_BYTES[alg];

/** A date-time as the schemas take it (z.iso.datetime()): a real UTC date and time, seconds required, fractions allowed, ending Z. */
export function isIsoDateTime(s: unknown): boolean {
  const m = typeof s === "string" ? /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?Z$/.exec(s) : null;
  if (!m) return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  const days = [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= days[mo - 1];
}

const KEY_FIELDS = ["kid", "jwk", "validFrom", "validUntil", "compromised", "required"] as const;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
/** The known field a key's unknown field looks like a misspelling of (valid_until, ValidUntil, compromized), or undefined. */
function misspeltFieldOf(field: string): string | undefined {
  const n = norm(field);
  // a near spelling of the same length or one letter off; a field that adds a word (compromisedAt) is a different field
  return KEY_FIELDS.find((k) => norm(k) === n || (k.length >= 6 && Math.abs(norm(k).length - n.length) <= 1 && distance(norm(k), n) <= 2));
}
/**
 * Fields in record keys that RecordKey doesn't know, which a reader drops without a word (0.96.4). `misspelt` are the
 * ones that look like a known field misspelt: `valid_until` for validUntil drops the key's end, so a retired key stays
 * valid forever. `unknown` are the rest, which may be a newer version's fields.
 */
export function recordKeyFieldIssues(keys: unknown, at = "recordKeys"): { misspelt: string[]; unknown: string[] } {
  const misspelt: string[] = [], unknown: string[] = [];
  if (!Array.isArray(keys)) return { misspelt, unknown };
  keys.forEach((k, i) => {
    if (!k || typeof k !== "object" || Array.isArray(k)) return;
    for (const f of Object.keys(k)) {
      if ((KEY_FIELDS as readonly string[]).includes(f)) continue;
      const like = misspeltFieldOf(f);
      if (like) misspelt.push(`${at}[${i}].${f.slice(0, 40)} looks like ${like} misspelt: readers ignore it, so the key isn't what it says`);
      else unknown.push(`${at}[${i}].${f.slice(0, 40)}`);
    }
  });
  return { misspelt, unknown };
}

const own = (o: object, k: string) => Object.hasOwn(o, k) && (o as Record<string, unknown>)[k] !== undefined;
/**
 * Problems with a manifest's record keys, as RecordKey and the manifest read them: each a public JWK (an ES256 point on
 * P-256 or an ML-DSA key, no private member), its window real times with validUntil after validFrom, a compromised key
 * saying from when (validUntil), and no kid listed twice. [] when there are none. Messages name kids, never key material.
 *
 * 0.96.4: a field that looks like a known one misspelt (valid_until for validUntil) is an issue too, since a reader drops
 * it and the key's window silently isn't what it says. Other unknown fields are allowed, as RecordKey allows them (a
 * newer version may add one), unless `unknownFields: "refuse"`.
 */
export function recordKeyIssues(keys: unknown, opts: { unknownFields?: "allow" | "refuse" } = {}): string[] {
  if (!Array.isArray(keys)) return ["the record keys are a JSON array"];
  const out: string[] = [], kids: string[] = [];
  keys.forEach((k, i) => {
    const at = `recordKeys[${i}]`;
    if (!k || typeof k !== "object" || Array.isArray(k)) { out.push(`${at} isn't an object`); return; }
    const r = k as Record<string, unknown>, j = r.jwk as Record<string, unknown> | undefined;
    if (typeof r.kid !== "string" || !r.kid) out.push(`${at}.kid is a non-empty string`); else kids.push(r.kid);
    if (!j || typeof j !== "object" || Array.isArray(j)) out.push(`${at}.jwk is a public JWK`);
    else if (j.kty === "EC") {
      if (own(j, "d")) out.push(`${at}.jwk carries a private member (d): a JWK published here carries only the public key`);
      if (j.crv !== "P-256" || typeof j.x !== "string" || typeof j.y !== "string" || !onP256(j.x, j.y)) out.push(`${at}.jwk isn't a point on P-256`);
    } else if (j.kty === "AKP") {
      for (const m of ["priv", "seed"]) if (own(j, m)) out.push(`${at}.jwk carries a private member (${m}): a JWK published here carries only the public key`);
      if (!(ML_DSA as readonly unknown[]).includes(j.alg)) out.push(`${at}.jwk.alg is ML-DSA-44, ML-DSA-65 or ML-DSA-87`);
      else if (typeof j.pub !== "string" || !/^[A-Za-z0-9_-]+$/.test(j.pub) || !akpPubOk(j.alg as MlDsaAlg, j.pub)) out.push(`${at}.jwk.pub isn't the length its algorithm's is, as canonical base64url`);
    } else out.push(`${at}.jwk is an EC (P-256) or AKP (ML-DSA) key`);
    for (const w of ["validFrom", "validUntil"]) if (own(r, w) && !isIsoDateTime(r[w])) out.push(`${at}.${w} isn't a date-time (UTC, ending Z)`);
    for (const b of ["compromised", "required"]) if (own(r, b) && typeof r[b] !== "boolean") out.push(`${at}.${b} is true or false`);
    if (r.compromised === true && !own(r, "validUntil")) out.push(`${at}: a compromised key says from when it isn't trusted (validUntil)`);
    if (isIsoDateTime(r.validFrom) && isIsoDateTime(r.validUntil) && Date.parse(r.validFrom as string) >= Date.parse(r.validUntil as string)) out.push(`${at}.validUntil comes after validFrom`);
  });
  for (const kid of new Set(kids.filter((x, i) => kids.indexOf(x) !== i))) out.push(`kid ${kid.slice(0, 80)} is listed twice: each key has its own kid`);
  const fields = recordKeyFieldIssues(keys);
  out.push(...fields.misspelt);
  if (opts.unknownFields === "refuse") out.push(...fields.unknown.map((f) => `${f} isn't a record key field`));
  return out;
}
