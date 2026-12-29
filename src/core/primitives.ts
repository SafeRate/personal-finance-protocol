/**
 * Shared primitives used by every record type
 * (FinancingProduct, InsuranceProduct, DepositProduct, Instrument, Quote, shopper records).
 */
import { z } from "zod";
import { FIELD_IDS } from "./fields";

// ---------------------------------------------------------------- primitives

/**
 * null or omitted means unbounded. Never Infinity, never sentinels like 10000.
 * Any other key is rejected: a misspelt bound must not read as "no limit".
 */
export const Range = z
  .strictObject({ min: z.number().nullable().optional(), max: z.number().nullable().optional() })
  .refine((r) => r.min == null || r.max == null || r.min <= r.max, { message: "min must be <= max" });

/** Money: an integer number of cents, the currency's minor unit (for USD, 1/100 dollar). Every money field ends in "Cents". */
export const Cents = z.number().int();
/** A range of money in cents. null or omitted means unbounded. Any other key is rejected, as for Range. */
export const CentsRange = z
  .strictObject({ min: Cents.nullable().optional(), max: Cents.nullable().optional() })
  .refine((r) => r.min == null || r.max == null || r.min <= r.max, { message: "min must be <= max" });

export const Pct = z.number().min(0).max(100);

/**
 * Credit score models. classic_fico is the mortgage trio (FICO 2, 4 and 5, one per bureau); fico_8 and
 * fico_9 are common for HELOCs and cards; vantage_3 and vantage_4 are VantageScore 3.0 and 4.0. fico_sbss is the FICO
 * Small Business Scoring Service score, a business score on its own 0 to 300 scale (CREDIT_SCORE_SCALES).
 */
export const CreditModel = z.enum(["classic_fico", "fico_8", "fico_9", "fico_10", "fico_10t", "vantage_3", "vantage_4", "fico_sbss"]);
/**
 * The scale a model's scores are on. Consumer FICO and VantageScore scores are recorded from 300 to 900 (the widest
 * industry FICO scale; base scores run 300 to 850), as before. The SBSS score runs 0 to 300, as business-credit
 * sources publish it (checked 2026-12-01); FICO's own SBSS pages couldn't be read to confirm it.
 */
export const CREDIT_SCORE_SCALES = { consumer: { min: 300, max: 900 }, fico_sbss: { min: 0, max: 300 } } as const;
/** The scale for a model: SBSS's own, else the consumer scale. */
export const creditScoreScale = (model: string | undefined) => model === "fico_sbss" ? CREDIT_SCORE_SCALES.fico_sbss : CREDIT_SCORE_SCALES.consumer;
/**
 * A score with its model, on that model's scale, plus the given fields. A union, so the published JSON Schema carries
 * each scale too.
 */
export const scoreOnModel = <S extends z.ZodRawShape>(extra: S) => z.union([
  z.object({ score: z.number().int().min(CREDIT_SCORE_SCALES.consumer.min).max(CREDIT_SCORE_SCALES.consumer.max), model: CreditModel.exclude(["fico_sbss"]), ...extra }),
  z.object({ score: z.number().int().min(CREDIT_SCORE_SCALES.fico_sbss.min).max(CREDIT_SCORE_SCALES.fico_sbss.max), model: z.literal("fico_sbss"), ...extra }),
]);
export const Bureau = z.enum(["equifax", "experian", "transunion"]);

/**
 * Keys name product terms (rules, fees, coverages, earn rules, bonuses) within their product: lowercase slugs,
 * unique in their list. Explanations and change events reference terms by key, so reordering changes nothing.
 */
export const TermKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, "keys are lowercase slugs, e.g. condo-ltv-cap");

/** Duplicate keys in a list of keyed terms. */
export function duplicateKeys(items: { key?: string }[] | undefined): string[] {
  const seen = new Set<string>(), dup = new Set<string>();
  for (const k of (items ?? []).map((i) => i.key).filter(Boolean) as string[]) (seen.has(k) ? dup : seen).add(k);
  return [...dup];
}

/**
 * Record ids are publisher-scoped: "<namespace>:<local>", e.g. "lender:prod-123" or "example:first-bank".
 * Shared, well-known identifiers (reference index ids, attribute ids) are bare snake_case instead.
 */
export const RecordId = z.string().regex(/^[a-z0-9][a-z0-9_-]*:[A-Za-z0-9][A-Za-z0-9_.:\/-]*$/, "record ids look like <namespace>:<local>");
export const Months = z.number().int().min(0);
/**
 * A DNS name's labels, as a pattern. Each label is letters, digits and hyphens, at most 63 characters, starting and
 * ending with a letter or digit (RFC 1123). An internationalized name is carried in its ASCII form: each non-ASCII label
 * as an A-label, "xn--" and its Punycode (RFC 5890 section 2.3.2.1, RFC 5891 section 4.4, RFC 3492; checked
 * 2026-12-02), e.g. xn--bcher-kva.example for bücher.example. The top-level label is letters, or an A-label such as
 * xn--p1ai (.рф). A regex checks the A-label's shape only, not that its Punycode decodes to a valid U-label.
 */
const HOST_LABELS = "([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+([a-z]{2,63}|xn--[a-z0-9]([a-z0-9-]{0,57}[a-z0-9])?)";
/** A lowercase DNS hostname, e.g. bank.example, with any internationalized label as its A-label (xn--...). */
export const Hostname = z.string().regex(new RegExp(`^(?=.{1,253}$)${HOST_LABELS}$`), "a lowercase hostname, e.g. bank.example, with an internationalized label as its xn-- A-label");
/** An https URL, for a link a person follows (a website, an application page). The URL parser gives an internationalized host as its A-labels. */
export const HttpsUrl = z.url({ protocol: /^https$/, hostname: new RegExp(`^${HOST_LABELS}$`, "i"), error: "an https URL on a named host" });
export const IsoDate = z.iso.date();
/**
 * 0.90.0: an IsoDateTime as milliseconds, for comparing instants. Strings compare wrongly once one has fractional
 * seconds ("…00.500Z" sorts before "…00Z", though it's later), so times are compared as numbers.
 */
export const instant = (t: string) => Date.parse(t);
/** A US state, territory or DC as its two-letter USPS code in capitals, e.g. IL. Matching is exact, so case matters. */
export const UsState = z.string().regex(/^[A-Z]{2}$/, "a two-letter state code in capitals, e.g. IL");
/** A five-digit county FIPS code, e.g. 17031. */
export const CountyFips = z.string().regex(/^\d{5}$/, "a five-digit county FIPS code, e.g. 17031");
/** A five-digit ZIP code. */
export const Zip5 = z.string().regex(/^\d{5}$/, "a five-digit ZIP code");
/** An eleven-digit census tract GEOID: state, county, and tract. */
export const TractGeoid = z.string().regex(/^\d{11}$/, "an eleven-digit census tract GEOID");
export const IsoDateTime = z.iso.datetime();

import { SCHEMA_VERSION } from "./version";
export { SCHEMA_VERSION };
/** A version's major.minor ("0.61" for 0.61.0). A patch release never changes a schema, so schemas are addressed by it. */
export const minorOf = (version: string): string => version.split(".").slice(0, 2).join(".");
/** This release's major.minor: the version in every schema's $id (https://personalfinanceprotocol.org/schema/v0.61/...). */
export const SCHEMA_MINOR = minorOf(SCHEMA_VERSION);
/** Whether two versions share a major.minor: a record written for 0.61.0 is written for the schema 0.61.0 publishes. */
export const sameMinor = (a: string, b: string): boolean => minorOf(a) === minorOf(b);
/** A schemaVersion this version reads: 0.49.0 or any later 0.x.y, or any 1.x.y. No prereleases, and no later major. */
const SCHEMA_VERSION_PATTERN = /^(0\.(49|[5-9]\d|[1-9]\d{2,})|1\.(0|[1-9]\d*))\.(0|[1-9]\d*)$/;
const SCHEMA_VERSION_MESSAGE = "schemaVersion is 0.49.0 or later, before 2.0 (x.y.z, no prerelease)";
/**
 * Every root record says which schema version it was written against, and keeps saying it: a record from any version
 * since 0.49.0, the first whose stable records only grow, through 1.x, is read by this one, earlier or later minor alike, so a
 * lender's signed records never drop out when the schema moves on. (A later record is read as far as this version
 * knows it; VERSIONING.md.) Versions before 0.49.0 aren't.
 *
 * It's never filled in. A record that leaves it out is judged by the earliest rules (writtenFor), not stamped with the
 * reader's version: a default would hold an old record to rules written after it, and change what a signed record says.
 * A record that wants the current rules says so. Writers should always set it.
 */
export const SchemaVersion = z.string()
  .regex(SCHEMA_VERSION_PATTERN, SCHEMA_VERSION_MESSAGE)
  .optional();
/**
 * The same, on a record that didn't carry one before 0.50.0: optional, and never filled in, so a record that doesn't
 * say is judged by the earlier rules (writtenFor), and a signed record's claims are exactly as signed.
 */
export const SchemaVersionTag = z.string().regex(SCHEMA_VERSION_PATTERN, SCHEMA_VERSION_MESSAGE).optional();

/** Whether a record was written for `min` or a later version: rules added in a minor version apply only to such records,
 * so one written for an earlier version is judged by that version's rules and never drops out (VERSIONING.md). */
export function writtenFor(version: string | undefined, min: string): boolean {
  if (!version) return false;   // a record that doesn't say is judged by the earlier rules
  const v = version.split(".").map(Number), m = min.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((v[i] ?? 0) !== (m[i] ?? 0)) return (v[i] ?? 0) > (m[i] ?? 0);
  return true;
}
/** The version whose rules this release adds (each new rule checks writtenFor(record.schemaVersion, SINCE_0_50)). */
export const SINCE_0_50 = "0.50.0";
export const SINCE_0_51 = "0.51.0";
/** The rules the next release adds (defined beside the field dictionary, which can't import this module). */
export { SINCE_0_59, SINCE_0_60, SINCE_0_61, SINCE_0_62, SINCE_0_63, SINCE_0_64, SINCE_0_65, SINCE_0_67, SINCE_0_74, SINCE_0_77, SINCE_0_83, SINCE_0_98, SINCE_0_103, SINCE_0_104, SINCE_0_105, SINCE_0_106, SINCE_1_0 } from "./fields";

/** A schema's validation errors as plain messages, each prefixed with where it is ("lines.0.amountCents: ..."). */
export const zodIssues = (e: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }) => e.issues.map((i) => `${i.path.map(String).join(".")}: ${i.message}`);
/** Cents as dollars for messages: "$1,250" or "$1,250.50" (cents shown only when there are some), or always two decimals. */
export const dollars = (cents: number, decimals: "auto" | "always" = "auto") =>
  `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: decimals === "always" || cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
/**
 * 0.103.0: a city or town, as people say it ("Naperville", "St. Louis", "O'Fallon", "Bayamón"): letters, spaces and
 * . ' - only. No digits, so it can't carry a street address, a phone or an account number, and no @ or link.
 */
export const CityName = z.string().regex(/^\p{L}[\p{L} .'’-]{0,59}$/u, "a city name: letters, spaces and . ' - only");
/** How the borrower will use the property. */
export const Occupancy = z.enum(["primary", "second_home", "investment"]);
/** A credit pull: a soft inquiry, or a hard one that lenders see. */
export const CreditPull = z.enum(["soft", "hard"]);
export { Digest, PrefixedDigest, DIGEST_ALGS, type DigestAlg, parseDigest, digestProblem, digestOf, digestMatches, sameDigest, normalDigest, digestAlgOf } from "./digest";
import { Digest, PrefixedDigest, digestProblem } from "./digest";
import { SINCE_0_61 } from "./fields";
/**
 * Deprecated name for Digest, kept so code importing it still builds: from 0.61.0 a digest names its algorithm
 * ("sha256:<hex>", "sha384:<hex>", ...), and bare 64-character hex, which means sha256, is accepted only in records
 * written for an earlier version.
 */
export const HexSha256 = Digest;
/**
 * Digests at paths (as valuesAt reads them) that don't name their algorithm, for a record written for 0.61.0 or later:
 * from then on every digest is "<alg>:<hex>". Call it only for such records (writtenFor(record.schemaVersion, SINCE_0_61)).
 */
export function digestShapeIssues(record: unknown, paths: string[], addIssue: (path: (string | number)[], message: string) => void) {
  for (const p of paths) for (const { at, v } of valuesAt(record, p)) { const why = digestProblem(v, true); if (why) addIssue(at, why); }
}
/** 0.61.0's rule, in a record's superRefine: when it's written for 0.61.0 or later, each digest at `paths` names its algorithm. */
export function digestsNameAlgorithm(record: { schemaVersion?: string }, paths: string[], ctx: { addIssue: (i: { code: "custom"; path: (string | number)[]; message: string }) => void }) {
  if (writtenFor(record.schemaVersion, SINCE_0_61)) digestShapeIssues(record, paths, (path, message) => ctx.addIssue({ code: "custom", path, message }));
}

/**
 * 0.91.0: characters publisher text may not carry, because an assistant reading it could be steered by what a person
 * can't see: ASCII and C1 control characters other than tab, line feed and carriage return; the Unicode bidirectional
 * controls (U+061C, U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069), which reorder what's shown; and the tag
 * characters (U+E0000 to U+E007F), which render as nothing and can spell out hidden text.
 */
export const UNSAFE_TEXT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F؜‎‏‪-‮⁦-⁩]|\uDB40[\uDC00-\uDC7F]/;
export const UNSAFE_TEXT_MESSAGE = "no control, bidirectional-override or tag characters";
/** 0.91.0: text a publisher writes for people and their assistants to read: at most `max` characters, none of UNSAFE_TEXT. */
export const PlainText = (max: number, min = 0) => z.string().min(min).max(max).refine((s) => !UNSAFE_TEXT.test(s), UNSAFE_TEXT_MESSAGE);
/**
 * 0.91.0: every string in a record (keys too) that carries an UNSAFE_TEXT character, by path. A registry refuses a
 * published record with any, whatever its kind, so no field is left out.
 */
export function unsafeTextIssues(record: unknown, at: string = "record"): string[] {
  const out: string[] = [];
  const walk = (v: unknown, path: string, depth: number) => {
    if (out.length >= 20 || depth > 64) return;
    if (typeof v === "string") { if (UNSAFE_TEXT.test(v)) out.push(`${path}: ${UNSAFE_TEXT_MESSAGE}`); return; }
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}.${i}`, depth + 1)); return; }
    if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) {
      if (UNSAFE_TEXT.test(k)) out.push(`${path}: a key with ${UNSAFE_TEXT_MESSAGE}`);
      walk(x, `${path}.${k}`, depth + 1);
    }
  };
  walk(record, at, 0);
  return out;
}
/**
 * 0.91.0: whether an id that should be opaque plainly carries data: a date, a run of seven or more digits (a phone, an
 * SSN, an account), nine digits split by separators, or an email address. Judged over the whole id, namespace included.
 * A validator can't tell a name from a random string; this refuses what it can.
 */
export const idCarriesData = (id: string) => /\d{4}[-_./]?\d{2}[-_./]?\d{2}|\d{7,}|(?:\d[-_. ]?){9,}|@/.test(id);

const RECORD_ID_SHAPE = /^[a-z0-9][a-z0-9_-]*:[A-Za-z0-9][A-Za-z0-9_.:\/-]*$/;
/**
 * Fields that hold references to other records must hold record ids (<namespace>:<local>), not a name or an empty
 * string. `paths` use [] for "every element": "lines[].subjectRef". Reports each one that doesn't, at its path.
 */
export function referenceShapeIssues(record: unknown, paths: string[], addIssue: (path: (string | number)[], message: string) => void) {
  for (const p of paths) for (const { at, v } of valuesAt(record, p))
    if (typeof v === "string" && !RECORD_ID_SHAPE.test(v)) addIssue(at, `a reference is a record id (<namespace>:<local>), not "${v.slice(0, 40)}"`);
}

/** Every value present at a path in a record ([] for each element of a list), with where it is. */
export function valuesAt(record: unknown, path: string): { at: (string | number)[]; v: unknown }[] {
  const out: { at: (string | number)[]; v: unknown }[] = [];
  const walk = (v: unknown, segs: string[], at: (string | number)[]) => {
    if (v === undefined || v === null) return;
    if (!segs.length) { out.push({ at, v }); return; }
    const [head, ...rest] = segs, list = head.endsWith("[]"), key = list ? head.slice(0, -2) : head;
    const next = (v as Record<string, unknown>)[key];
    if (list && Array.isArray(next)) next.forEach((x, i) => walk(x, rest, [...at, key, i])); else if (!list) walk(next, rest, [...at, key]);
  };
  walk(record, path.split("."), []);
  return out;
}
/** Problems with numbers at paths: each must pass `ok`, or it's reported with `message`. */
export function numberIssues(record: unknown, paths: string[], ok: (n: number) => boolean, message: string, addIssue: (path: (string | number)[], message: string) => void) {
  for (const p of paths) for (const { at, v } of valuesAt(record, p)) if (typeof v === "number" && !ok(v)) addIssue(at, message);
}
/**
 * A pair of dates or times in order (either may be absent): the first no later than the second, or with `strictly`,
 * earlier than it. Inclusive dates (a period's from and to, a product's effective and expiration dates) may be equal: a
 * one-day period is a period. Instants that bound something (a lock, a consent) are strictly ordered.
 */
export const ordered = (first: string | undefined, second: string | undefined, strictly = false) =>
  !first || !second || (strictly ? Date.parse(first) < Date.parse(second) : Date.parse(first) <= Date.parse(second));

// ---------------------------------------------------------------- locale: country, language, currency

/** ISO 3166-1 alpha-2 country code, e.g. US, CA. */
export const Country = z.string().regex(/^[A-Z]{2}$/, "ISO 3166-1 alpha-2 country code, e.g. US");
/** ISO 3166-2 subdivision, e.g. US-IL, CA-ON. */
export const Subdivision = z.string().regex(/^[A-Z]{2}-[A-Z0-9]{1,3}$/, "ISO 3166-2 subdivision, e.g. US-IL");
/** BCP 47 language tag, e.g. en-US, es-US, fr-CA. */
export const LanguageTag = z.string().regex(/^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$/, "BCP 47 language tag, e.g. es-US");
/** ISO 4217 currency code, e.g. USD. */
export const Currency = z.string().regex(/^[A-Z]{3}$/, "ISO 4217 currency code, e.g. USD");
/** An amount with its currency, for records that mix currencies. Single-currency records use a record-level currency. */
export const Money = z.object({ amountCents: Cents, currency: Currency });
/** Shopper-facing text by language, e.g. { "en-US": "Home Equity Line", "es-US": "Línea de crédito hipotecaria" }. */
export const LocalizedText = z.record(LanguageTag, z.string().min(1));

/** Defaults every product-like record carries. All money fields in the record are in `currency`. */
export const LocaleFields = {
  country: Country.default("US"),
  currency: Currency.default("USD"),
  languagesSupported: z.array(LanguageTag).min(1).default(["en-US"]),
};

// ---------------------------------------------------------------- geography

export const GeoRef = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("country"), code: Country }),
  z.object({ kind: z.literal("subdivision"), code: Subdivision }),           // any country's states or provinces
  z.object({ kind: z.literal("state"), code: UsState }),                      // US shorthand: IL = US-IL
  z.object({ kind: z.literal("county"), fips: CountyFips }),
  z.object({ kind: z.literal("cbsa"), code: z.string().regex(/^\d{5}$/, "a five-digit CBSA code") }),
  z.object({ kind: z.literal("census_tract"), geoid: TractGeoid, vintage: z.number().int() }),
  z.object({ kind: z.literal("zip"), code: Zip5 }),
  z.object({
    kind: z.literal("designation"),
    set: z.enum([
      "ffiec_lmi_tract", "ffiec_majority_minority_tract", "usda_rural", "gse_high_cost_area",
      "fema_disaster_area", "opportunity_zone", "lender_assessment_area", "custom",
    ]),
    year: z.number().int().optional(),
    ref: z.string().optional(),
  }),
]);

/** Strict, like Range: a misspelt key (`excludes`) would otherwise drop the restriction and read as nationwide. */
export const GeoEligibility = z.strictObject({
  include: z.array(GeoRef).optional(),   // omitted = nationwide
  exclude: z.array(GeoRef).optional(),
}).superRefine((g, ctx) => {
  // 0.90.0: majority-minority tracts may be included (a special purpose credit program under Reg B, 12 CFR 1002.8,
  // can target them), never excluded. Excluding an area because of its residents' race is redlining, prohibited by the
  // Fair Housing Act (42 U.S.C. 3605) and ECOA (15 U.S.C. 1691). A fair-lending rule, so it holds whatever version a record states.
  g.exclude?.forEach((r, i) => {
    if (r.kind === "designation" && r.set === "ffiec_majority_minority_tract")
      ctx.addIssue({ code: "custom", path: ["exclude", i], message: "a product can't exclude majority-minority tracts: excluding an area for its residents' race is redlining (Fair Housing Act, ECOA); a special purpose credit program may include them" });
  });
});

// ---------------------------------------------------------------- people

/**
 * Credit events guidelines set waiting periods for. The major ones are bankruptcies, foreclosure, short sale, deed-in-lieu,
 * and a charged-off mortgage; some guidelines also count a loan modification, a forbearance, or a notice of default.
 */
export const CREDIT_EVENTS = ["bankruptcy_ch7", "bankruptcy_ch11", "bankruptcy_ch13", "foreclosure", "short_sale", "deed_in_lieu", "mortgage_charge_off",
  "loan_modification", "forbearance", "notice_of_default"] as const;
export const MAJOR_CREDIT_EVENTS = ["bankruptcy_ch7", "bankruptcy_ch11", "bankruptcy_ch13", "foreclosure", "short_sale", "deed_in_lieu", "mortgage_charge_off"] as const;

export const Residency = z.enum([
  "us_citizen", "permanent_resident", "non_permanent_resident", "daca", "itin", "foreign_national",
]);

export const BorrowerRole = z.enum([
  "primary", "coborrower", "non_occupant_coborrower", "cosigner", "guarantor",
]);

// ---------------------------------------------------------------- facts (timeliness, provenance, verification)

export const FactSource = z.object({
  kind: z.enum([
    "self_reported", "linked_account", "document", "credit_bureau",
    "third_party_verification", "publisher_derived", "public_record", "hoa_questionnaire",
    "third_party_estimate",   // 0.73.0: a third party's estimate, not a verification (aerial imagery, a valuation model, a hazard model)
    "regulated_determination",   // 0.77.0: the regulated document itself (a standard flood hazard determination, an appraisal), named in ref
  ]),
  ref: z.string().optional(),
  provider: z.string().optional(),
}).refine((s) => s.kind !== "regulated_determination" || !!s.ref?.trim(),   // 0.77.0
  { path: ["ref"], message: "a regulated determination names the document it comes from" });

export const Verification = z.object({
  status: z.enum(["unverified", "verified", "failed", "expired"]),
  method: z.string().optional(),
  verifiedAt: IsoDateTime.optional(),
  documentRef: z.string().optional(),
});
/**
 * 0.102.0: the same schema under a name that can't be confused with the underwriting `Verification` record
 * (protocol/underwriting), which shares its name: this one is a fact's verification status.
 */
export const FactVerification = Verification;
export type FactVerification = z.infer<typeof Verification>;

/** Wrap any shopper-supplied value: when it was true, where it came from, whether it is verified. */
export const fact = <T extends z.ZodType>(value: T) =>
  z.object({
    value,
    asOf: IsoDate,                 // when it was true: statement date, pull date
    recordedAt: IsoDateTime,       // when the publisher learned it
    source: FactSource,
    verification: Verification,
    validUntil: IsoDate.optional(), // computed per consuming product's age rules
  });

export const Sensitivity = z.enum(["public", "personal", "sensitive"]);

// ---------------------------------------------------------------- record metadata (monitoring)

export const RecordMeta = z.object({
  version: z.number().int().min(1),
  supersedes: z.number().int().optional(),
  recordedAt: IsoDateTime,
  status: z.enum(["draft", "active", "paused", "closed_to_new", "withdrawn"]),
  sources: z.array(z.object({
    kind: z.enum(["lender_api", "rate_sheet", "published_page", "regulator_file", "publisher_derived", "shopper_reported"]),
    ref: z.string(),
    retrievedAt: IsoDateTime,
    /** The source's digest. From 0.61.0 a digest naming its algorithm ("sha256:<hex>"); before, any text. */
    hash: z.string().optional(),
  })).min(1),
  verifiedAt: IsoDateTime.optional(),
  freshness: z.object({
    expected: z.enum(["business_daily", "weekly", "monthly", "quarterly", "annual", "event"]),
    staleAfterHours: z.number().positive(),
  }),
  externalIds: z.array(z.object({ scheme: z.string(), value: z.string() })).optional(),
});

// ---------------------------------------------------------------- money, rates, fees, disclosures

/** Every headline number says what it is, so an APR is never sorted against an APY. */
export const Headline = z.object({
  value: z.number(),                       // integer when unit is cents
  unit: z.enum(["pct", "bps", "cents"]),
  basis: z.enum(["apr", "apy", "note_rate", "ytm", "discount", "money_factor", "annual_premium", "payout_rate", "share_pct"]),
}).refine((h) => h.unit !== "cents" || Number.isInteger(h.value), { message: "cents are integers" });

export const Fee = z.object({
  key: TermKey.optional(),                 // required on a product's own fee schedule
  type: z.string(),                        // "origination", "underwriting", "appraisal", "annual", "overdraft"...
  amountCents: Cents.optional(),
  pct: z.number().optional(),
  leSection: z.enum(["A", "B", "C", "E", "F", "G", "H"]).optional(),
  /** A fee not yet known exactly, as a range in cents (0.101.0), e.g. a title fee before the title company quotes. */
  rangeCents: CentsRange.optional(),
  inApr: z.boolean().optional(),
  paidBy: z.enum(["borrower", "seller", "lender", "holder"]).default("borrower"),
  waivable: z.boolean().default(false),
  recurring: z.enum(["once", "monthly", "annual"]).default("once"),
  /**
   * The fee's TRID tolerance (12 CFR 1026.19(e)(3)), stated by the creditor, who knows whether the borrower could shop
   * for the service and whether they chose a provider from its list: zero, the 10% aggregate, or no limit. Omitted, it's
   * inferred from leSection, which assumes a section C provider was chosen from the creditor's list.
   */
  tridTolerance: z.enum(["zero", "ten_percent", "unlimited"]).optional(),
}).refine((f) => f.amountCents != null || f.pct != null, { message: "a fee needs amountCents or pct" });

/** One stretch of months with the same payment. Housing payments break out PITI plus MI and HOA. */
export const PaymentPeriod = z.object({
  fromMonth: z.number().int().min(1),
  toMonth: z.number().int().min(1),
  rate: z.number(),
  paymentCents: Cents,                     // total monthly payment for the period
  interestOnly: z.boolean().default(false),
  breakdown: z.object({
    principalAndInterestCents: Cents,
    propertyTaxCents: Cents.default(0),
    homeownersInsuranceCents: Cents.default(0),
    mortgageInsuranceCents: Cents.default(0),
    hoaCents: Cents.default(0),
    otherCents: Cents.default(0),
  }).optional(),
}).refine((p) => p.toMonth >= p.fromMonth, { message: "toMonth must be >= fromMonth" })
  .refine((p) => !p.breakdown || Object.values(p.breakdown).reduce((t, v) => t + v, 0) === p.paymentCents,
    { message: "breakdown must sum to payment" });

export const TaxTreatment = z.object({
  federal: z.enum(["taxable", "exempt", "deferred"]),
  state: z.enum(["taxable", "exempt", "per_state_rule"]),
});

export const Disclosure = z.object({
  code: z.enum([
    "affiliated_lender", "not_fdic_insured", "not_federally_insured", "not_a_deposit", "estimate_not_quote", "indicative_not_binding",
    "reg_dd", "tila", "guaranty_association", "paid_placement", "account_agreement", "privacy_notice", "esign_consent", "other",
  ]),
  text: z.string().optional(),
  lang: LanguageTag.default("en-US"),
  /** Must reach the person intact (Loan Estimate, APR, Reg DD, not-FDIC-insured...). Agents may not summarize it away. */
  mustPresent: z.boolean().default(false),
  /** What was presented, for acknowledgment mandates: a digest naming its algorithm ("sha256:<hex>"; from 0.61.0 any registered one). */
  contentHash: PrefixedDigest.optional(),
  documentId: z.string().optional(),
  jurisdiction: z.string().optional(),
  /** The disclosure text's version (0.101.0), when its publisher versions it. */
  version: PlainText(40, 1).optional(),
  /**
   * An affiliated business arrangement (0.101.0), for an affiliated_lender disclosure: the affiliate it discloses, the
   * relationship in plain words (e.g. "under common ownership"), and the ownership share, percent, when one has a stake.
   */
  affiliation: z.strictObject({ institutionId: RecordId, relationship: PlainText(300, 1), ownershipPct: z.number().min(0).max(100).optional() }).optional(),
});

// ---------------------------------------------------------------- rules

/** Fields a rule, screener, watch, or mandate may test: ids from the field dictionary (fields.ts). */
export const FieldIdSchema = z.enum(FIELD_IDS);

export const Check = z.object({
  op: z.enum(["eq", "ne", "lt", "lte", "gt", "gte", "in", "not_in", "between"]),
  value: z.union([z.number(), z.string(), z.boolean(), z.array(z.union([z.number(), z.string()]))]),
});

/** A rule tests a typed quote field, or a registered attribute as "attr:<id>". */
export const AttrRef = z.string().regex(/^attr:[a-z0-9_]+(:[a-z0-9_]+)?$/, "attribute refs look like attr:<id> or attr:x_<carrier>:<id>");
export const Condition = z.object({ field: z.union([FieldIdSchema, AttrRef]), checks: z.array(Check).min(1) });

/** The types of a check, its operator, and a condition (0.100.0), for code that imports types only. */
export type CheckT = z.infer<typeof Check>;
export type CheckOp = CheckT["op"];
export type ConditionT = z.infer<typeof Condition>;
export interface ConditionGroupT {
  join: "and" | "or";
  conditions: Array<ConditionT | ConditionGroupT>;
}
/** How deep condition groups may nest: far more than any rule needs, and checked before parsing, so a hostile record can't overflow the stack. */
export const MAX_CONDITION_DEPTH = 16;
const groupDepth = (v: unknown): number => {
  let deepest = 0;
  const stack: [unknown, number][] = [[v, 1]];
  while (stack.length) {
    const [x, d] = stack.pop()!;
    const kids = x && typeof x === "object" ? (x as { conditions?: unknown }).conditions : undefined;
    if (!Array.isArray(kids)) continue;
    deepest = Math.max(deepest, d);
    if (deepest > MAX_CONDITION_DEPTH) return deepest;
    for (const k of kids) stack.push([k, d + 1]);
  }
  return deepest;
};
const depthGuarded = <T extends z.ZodType>(inner: T) => {
  const p = z.preprocess((v, ctx) => {
    if (groupDepth(v) <= MAX_CONDITION_DEPTH) return v;
    ctx.addIssue({ code: "custom", message: `condition groups nest at most ${MAX_CONDITION_DEPTH} deep` });
    return z.NEVER;
  }, inner);
  // the guard only looks before parsing: the group is as required as without it (the JSON Schema build keeps defaults; see build-json-schema.ts)
  const z_ = (x: unknown) => (x as { _zod: { optin?: string; optout?: string } })._zod;
  z_(p).optin = z_(inner).optin; z_(p).optout = z_(inner).optout;
  return p;
};
export const ConditionGroup: z.ZodType<ConditionGroupT> = z.lazy(() =>
  depthGuarded(z.object({ join: z.enum(["and", "or"]), conditions: z.array(z.union([Condition, ConditionGroup])).min(1) })),
) as z.ZodType<ConditionGroupT>;

/**
 * A cap's limit: a number the value may reach, or { value, exclusive: true } for a limit it must stay short of (a
 * matrix's "less than 85%", or a minimum the score must exceed).
 */
export const CapLimit = <T extends z.ZodNumber>(n: T) => z.union([n, z.strictObject({ value: n, exclusive: z.literal(true) })]);
export const capValue = (c: number | { value: number; exclusive: true }) => typeof c === "number" ? c : c.value;
export const capExclusive = (c: number | { value: number; exclusive: true }) => typeof c !== "number";

/**
 * Matrix rule: when the condition matches, the quote is ineligible, capped, or adjusted. A cap sets a limit (the tightest
 * matching cap wins); an adjustment moves the limit that would otherwise apply, in percentage points, e.g. "10% lower
 * LTV for an unleased refinance" or "5% lower in a declining market" (adjustments add up). A misspelt name is rejected.
 */
export const EligibilityRule = z.object({
  key: TermKey,
  when: z.union([Condition, ConditionGroup]),
  effect: z.enum(["ineligible", "cap", "adjust"]),
  caps: z.strictObject({
    maxLtv: CapLimit(z.number()), maxCltv: CapLimit(z.number()), maxLoanAmountCents: CapLimit(Cents), maxDti: CapLimit(z.number()), minCreditScore: CapLimit(z.number()),
    minReservesMonths: CapLimit(z.number()), maxCashOutCents: CapLimit(Cents),
    /** Interested-party contributions allowed, percent of the LTV value basis; any more comes off the price before LTV. Never rules a loan out. */
    maxConcessionPct: CapLimit(z.number()),
  }).partial().optional(),
  /** For effect adjust: percentage points to move a limit by, negative to lower it (maxLtv -10). */
  adjust: z.strictObject({ maxLtv: z.number().negative(), maxCltv: z.number().negative() }).partial().optional(),
  note: PlainText(1000).optional(),   // 0.91.0: bounded, plain text
});

/** A rule in a product's eligibility rules. A cap rule must name at least one cap, or it would do nothing. */
export const ProductRule = EligibilityRule.refine((r) => r.effect !== "cap" || Object.keys(r.caps ?? {}).length > 0,
  { path: ["caps"], message: "a cap rule names at least one cap" })
  .refine((r) => r.effect !== "adjust" || Object.keys(r.adjust ?? {}).length > 0, { path: ["adjust"], message: "an adjust rule names at least one adjustment" })
  .refine((r) => r.effect === "adjust" || !r.adjust, { path: ["adjust"], message: "only an adjust rule carries adjust" });

/**
 * Price adjustments (0.100.0, experimental). A base rate sheet stays private, but many adjustments are published (an
 * agency's loan-level price adjustments and their waivers), and a lender may choose to show its own, so an agent can
 * explain a price. Showing them is optional, and they're never a rate commitment: a quote is.
 *
 * Signs are the borrower's, like a quote's discountPoints: pointsDelta is points of the loan amount, positive costs the
 * borrower more and negative is a credit; rateDelta is percentage points on the note rate, positive raises it. (A
 * secondary desk's price runs the other way, where -0.75 is worse; convert before writing.)
 */
export const PriceAdjustmentSource = z.enum(["agency", "investor", "lender"]);
const Delta = z.number().min(-100).max(100);
/** What waives adjustments: every matching agency adjustment, or the ones named by key. */
const Waives = z.union([z.literal("agency"), z.array(TermKey).min(1)]);
const movesPrice = (a: { pointsDelta?: number; rateDelta?: number; waives?: unknown }) => a.pointsDelta != null || a.rateDelta != null || a.waives != null;
const MOVES_PRICE = "an adjustment moves points or rate, or waives others";

/** A price adjustment a product or a published matrix states: when it applies, and what it moves or waives. */
export const PriceAdjustmentRule = z.strictObject({
  key: TermKey,
  /** A plain-language name an agent can quote, e.g. "Condo, LTV above 75%". */
  label: PlainText(200, 1).optional(),
  source: PriceAdjustmentSource,
  when: z.union([Condition, ConditionGroup]),
  pointsDelta: Delta.optional(),
  rateDelta: Delta.optional(),
  waives: Waives.optional(),
  /** Where a published adjustment comes from: the document and section (an agency's matrix), and when it was checked. */
  cites: z.strictObject({ document: PlainText(300, 1), section: PlainText(200, 1).optional(), url: z.url().optional(), checkedAt: IsoDate.optional() }).optional(),
  note: PlainText(1000).optional(),
}).refine(movesPrice, { message: MOVES_PRICE });

/** A price adjustment that applied to a quote: what it moved, or that a waiver took it off (waived, waivedBy). */
export const PriceAdjustment = z.strictObject({
  key: TermKey,
  label: PlainText(200, 1),
  source: PriceAdjustmentSource,
  pointsDelta: Delta.optional(),
  rateDelta: Delta.optional(),
  /** A waiver that applied: the adjustments it took off. */
  waives: Waives.optional(),
  waived: z.boolean().optional(),
  /** The waiver's key; the waiver is in the list too. */
  waivedBy: TermKey.optional(),
  note: PlainText(500).optional(),
}).refine(movesPrice, { message: MOVES_PRICE })
  .refine((a) => !a.waivedBy || a.waived === true, { path: ["waivedBy"], message: "only a waived adjustment names what waived it" });
export type PriceAdjustmentRuleT = z.infer<typeof PriceAdjustmentRule>;
export type PriceAdjustmentT = z.infer<typeof PriceAdjustment>;

/** Pricing stays private; the open schema only says where it lives. */
export const PricingRef = z.object({
  source: z.enum(["rate_sheet", "lender_api", "publisher_estimate", "published_apr_range", "published_rate", "rate_filing", "statute"]),
  publishedAprRange: Range.optional(),
  privateRef: z.string().optional(),
});

// ---------------------------------------------------------------- attribute registry (the long tail of risk questions)

export const Attribute = z.object({
  schemaVersion: SchemaVersion,
  id: z.string().regex(/^(x_[a-z0-9]+:)?[a-z0-9_]+$/),   // carrier-specific ids are namespaced: x_<carrier>:<id>
  label: z.string(),
  subject: z.enum(["property", "vehicle", "vessel", "person", "business"]),
  type: z.enum(["number", "boolean", "enum", "date"]),
  unit: z.enum(["ft", "mi", "years", "sqft", "cents", "score", "count", "pct", "deg", "stories"]).optional(),   // pct 0.74.0; deg 0.77.0 (compass bearings and slopes); stories 0.107.0 (half-stories are real, so not a count)
  values: z.array(z.string()).optional(),               // required for enums
  range: Range.optional(),
  /** What the attribute means, in plain words (0.77.0). */
  description: z.string().min(1).optional(),
  /**
   * A warning a reader must not miss (0.77.0): what the attribute doesn't measure, or how it's easily misread. Kept apart
   * from the description so a consumer can't show one and silently drop the other.
   */
  caveat: z.string().min(1).optional(),
  /**
   * Answers a number attribute may give that aren't numbers (0.77.0), such as a roof's bearing being "flat". A real
   * answer, never a code for a missing one: a value that wasn't measured is left out, never sent as -1 or 0.
   */
  specialValues: z.array(z.object({ value: z.string().regex(/^[a-z0-9_]+$/), label: z.string().min(1) })).min(1).optional(),
  /**
   * The regulated document that settles this attribute (0.77.0), such as a standard flood hazard determination for a
   * flood zone. A value from any other source is an estimate of it, never it: only a value whose source is
   * regulated_determination stands for the document.
   */
  regulatedBy: z.object({ document: z.string().min(1), citation: z.string().min(1) }).optional(),
  preferredSources: z.array(FactSource.shape.kind).min(1),
  sensitivity: Sensitivity,
  usableIn: z.array(z.enum(["financing", "insurance", "deposit"])).min(1),
  mappings: z.array(z.object({ scheme: z.enum(["acord", "openids", "mismo"]), code: z.string() })).optional(),
  status: z.enum(["core", "registered", "carrier_specific"]),
  version: z.number().int().min(1),
}).superRefine((a, ctx) => {
  if ((a.type === "enum") !== (a.values != null && a.values.length > 0))
    ctx.addIssue({ code: "custom", path: ["values"], message: "enum attributes, and only they, list values" });
  // the namespace is "x_<carrier>:" with its colon: x_ray_count is an ordinary id, and x_acme alone isn't a namespace
  if ((a.status === "carrier_specific") !== /^x_[a-z0-9]+:/.test(a.id))
    ctx.addIssue({ code: "custom", path: ["id"], message: "carrier-specific attributes, and only they, use the x_<carrier>: namespace" });
  if (a.specialValues && a.type !== "number") ctx.addIssue({ code: "custom", path: ["specialValues"], message: "only number attributes list special values; an enum lists its values" });
  if (a.regulatedBy && !a.preferredSources.includes("regulated_determination"))
    ctx.addIssue({ code: "custom", path: ["preferredSources"], message: "an attribute a regulated document settles lists regulated_determination among its sources" });
});
export type Attribute = z.infer<typeof Attribute>;

/** An answer to a registered attribute, with provenance like every other fact. */
export const AttributeValue = fact(z.object({
  attributeId: z.string(),
  value: z.union([z.number(), z.boolean(), z.string()]),
  /**
   * How accurate the source says this kind of value is where it was measured (0.77.0): the figure, what it measures,
   * how it was measured and where. The method travels with the figure: a cross-validated figure isn't a real-world one.
   */
  accuracy: z.object({
    figure: z.number(),
    metric: z.string().min(1),                          // e.g. "precision", "recall", "mean_absolute_error_ft"
    method: z.enum(["hand_checked", "cross_validated", "real_world_corrected"]),
    scope: z.string().min(1).optional(),                // where the figure holds, e.g. a county FIPS code
  }).optional(),
}));

/** What a product needs answered, and when. Lets a publisher ask each question once across providers. */
export const QuestionnaireItem = z.object({
  attributeId: z.string(),
  required: z.boolean(),
  when: z.union([Condition, ConditionGroup]).optional(),   // e.g. pool questions only if attr:has_pool
  shopperMustAttest: z.boolean().default(false),           // even when the publisher can derive it
  subjectRoles: z.array(z.string()).optional(),            // person questions: which people, e.g. ["driver"]
});
/**
 * A product's risk questions: a shared question set it follows (basedOn), the set's questions it doesn't ask (omit),
 * and its own (items), which may be carrier-specific (x_<carrier>:). The questions asked in a state are the set's,
 * after that state's set removes and adds, less omit, plus items; a question the state prohibits is never asked.
 */
export const Questionnaire = z.object({
  basedOn: z.object({ setId: RecordId, version: z.string().min(1) }).optional(),
  omit: z.array(z.string()).optional(),
  items: z.array(QuestionnaireItem).default([]),
}).refine((q) => q.items.length > 0 || !!q.basedOn, { message: "a questionnaire follows a question set or asks its own questions" })
  .refine((q) => !q.omit?.length || !!q.basedOn, { message: "omit applies to a question set's questions", path: ["omit"] });   // an empty list omits nothing

// ---------------------------------------------------------------- documents, metrics, change events, calendar

/** A document referenced anywhere (Loan Estimate, statement, policy declaration, order confirmation). Content lives elsewhere. */
export const Document = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  kind: z.enum([
    "loan_application",                       // the uniform residential loan application (1003), as a PDF or MISMO file
    "loan_estimate", "closing_disclosure", "rate_lock_confirmation", "bank_statement", "pay_stub", "tax_return",
    "w2", "1099", "profit_loss", "hoa_questionnaire", "appraisal", "policy_quote", "policy_declarations",
    "evidence_of_insurance",                  // an insurer's or agent's evidence of property insurance for a lender (EOI)
    "insurance_binder",                       // temporary coverage bound before the policy issues
    "annuity_illustration", "order_confirmation", "account_statement", "identity_document", "other",
    "homeowners_policy", "purchase_contract", "gift_letter",   // 0.101.0: what an information request can ask for is a document kind too
  ]),
  issuedBy: z.string().optional(),            // institution id
  subject: z.object({ personId: z.string().optional(), businessId: z.string().optional(), assetId: z.string().optional() }).optional(),
  /** Whose personal data it holds; sharing it needs each of their consents (a joint 1003 holds both borrowers'). */
  people: z.array(RecordId).min(1).optional(),
  contentType: z.string().min(1).optional(),  // e.g. application/pdf, application/xml (MISMO)
  /** A new version replaces an earlier one of the same document: its version number and the id it supersedes. */
  version: z.number().int().min(1).default(1),
  supersedes: RecordId.optional(),
  /** The statement period or the document's date. 0.101.0: optional, since an upload may come before anyone reads the date. */
  periodOrDate: z.union([z.object({ from: IsoDate, to: IsoDate }), IsoDate]).optional(),
  receivedAt: IsoDateTime,
  /** The bytes' digest. The name is historical: the value names its algorithm ("sha256:<hex>", "sha384:<hex>", ...); bare 64-character hex, meaning sha256, only in records written before 0.61.0. */
  sha256: z.string().refine((s) => s.length === 64 || !digestProblem(s), { message: "a digest is <alg>:<lowercase hex>, or (before 0.61.0) 64 hex characters" }),
  storageRef: z.string(),                     // the holder's reference to where the bytes live; never inline. Providers fetch through the holder.
  sensitivity: Sensitivity,
  retainUntil: IsoDate.optional(),
}).superRefine((d, ctx) => {
  // 0.50.0: who issued it is a record id (records written for an earlier version keep its rules)
  if (writtenFor(d.schemaVersion, SINCE_0_50)) {
    referenceShapeIssues(d, ["issuedBy"], (path, message) => ctx.addIssue({ code: "custom", path, message }));
    if (digestProblem(d.sha256)) ctx.addIssue({ code: "custom", path: ["sha256"], message: "a sha256 is 64 hex characters, or a digest naming its algorithm" });
    if (typeof d.periodOrDate === "object" && !ordered(d.periodOrDate.from, d.periodOrDate.to)) ctx.addIssue({ code: "custom", path: ["periodOrDate"], message: "a period doesn't end before it starts" });
  }
  if (writtenFor(d.schemaVersion, SINCE_0_61)) digestShapeIssues(d, ["sha256"], (path, message) => ctx.addIssue({ code: "custom", path, message }));   // 0.61.0: a digest names its algorithm
});
export type Document = z.infer<typeof Document>;

/** A computed number (APR, DSCR, tax-equivalent yield, HEI implied cost). Outputs, never inputs; always versioned. */
export const Metric = z.object({
  schemaVersion: SchemaVersion,
  kind: z.enum([
    "apr", "total_interest", "total_cost", "break_even_months", "dscr", "global_cash_flow", "qualifying_income",
    "tax_equivalent_yield", "hei_implied_cost", "effective_reward_rate", "blended_rate", "ltv", "cltv",
  ]),
  value: z.number(),
  unit: z.enum(["pct", "cents", "months", "ratio"]),
  methodVersion: z.string(),                  // e.g. "reg_z_actuarial@1.2"
  inputsRef: z.string(),                      // scenario, quote, or household it was computed from
  computedAt: IsoDateTime,
}).superRefine((m, ctx) => {   // 0.50.0: cents are whole (records written for an earlier version keep its rules)
  if (writtenFor(m.schemaVersion, SINCE_0_50) && m.unit === "cents" && !Number.isInteger(m.value)) ctx.addIssue({ code: "custom", path: ["value"], message: "cents are whole" });
});
export type Metric = z.infer<typeof Metric>;

/** Something changed, and why. Drives alerts, content regeneration, QA, and the open change feed. */
export const ChangeEvent = z.object({
  schemaVersion: SchemaVersion,
  entity: z.enum([
    "financing_product", "insurance_product", "deposit_product", "instrument", "reference_index",
    "institution", "license", "quote", "action", "rating",
  ]),
  entityId: z.string(),
  fieldPath: z.string(),
  before: z.unknown(),
  after: z.unknown(),
  detectedAt: IsoDateTime,
  cause: z.enum(["index_move", "provider_update", "policy", "correction", "new", "withdrawn", "license_status", "rating_update"]),
});
export type ChangeEvent = z.infer<typeof ChangeEvent>;

/** An expected publication (SOFR each business morning, CPI on BLS's calendar, annual loan limits). Missing = alert. */
export const PublicationEvent = z.object({
  schemaVersion: SchemaVersion,
  indexOrTableId: z.string(),
  expectedAt: IsoDateTime,
  receivedAt: IsoDateTime.optional(),
  status: z.enum(["expected", "received", "late", "missing"]),
}).superRefine((e, ctx) => {   // 0.50.0: a received publication says when (records written for an earlier version keep its rules)
  if (writtenFor(e.schemaVersion, SINCE_0_50) && e.status === "received" && !e.receivedAt) ctx.addIssue({ code: "custom", path: ["receivedAt"], message: "a received publication says when it was received" });
});
export type PublicationEvent = z.infer<typeof PublicationEvent>;
export type DocumentT = z.infer<typeof Document>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type Cents = z.infer<typeof Cents>;
export type Pct = z.infer<typeof Pct>;
export type CreditModel = z.infer<typeof CreditModel>;
export type Bureau = z.infer<typeof Bureau>;
export type TermKey = z.infer<typeof TermKey>;
export type RecordId = z.infer<typeof RecordId>;
export type Months = z.infer<typeof Months>;
export type Hostname = z.infer<typeof Hostname>;
export type HttpsUrl = z.infer<typeof HttpsUrl>;
export type IsoDate = z.infer<typeof IsoDate>;
export type UsState = z.infer<typeof UsState>;
export type CountyFips = z.infer<typeof CountyFips>;
export type Zip5 = z.infer<typeof Zip5>;
export type TractGeoid = z.infer<typeof TractGeoid>;
export type IsoDateTime = z.infer<typeof IsoDateTime>;
export type SchemaVersion = z.infer<typeof SchemaVersion>;
export type SchemaVersionTag = z.infer<typeof SchemaVersionTag>;
export type Occupancy = z.infer<typeof Occupancy>;
export type CreditPull = z.infer<typeof CreditPull>;
export type Country = z.infer<typeof Country>;
export type Subdivision = z.infer<typeof Subdivision>;
export type LanguageTag = z.infer<typeof LanguageTag>;
export type Currency = z.infer<typeof Currency>;
export type Money = z.infer<typeof Money>;
export type LocalizedText = z.infer<typeof LocalizedText>;
export type GeoRef = z.infer<typeof GeoRef>;
export type GeoEligibility = z.infer<typeof GeoEligibility>;
export type Residency = z.infer<typeof Residency>;
export type BorrowerRole = z.infer<typeof BorrowerRole>;
export type FactSource = z.infer<typeof FactSource>;
export type Sensitivity = z.infer<typeof Sensitivity>;
export type RecordMeta = z.infer<typeof RecordMeta>;
export type Headline = z.infer<typeof Headline>;
export type Fee = z.infer<typeof Fee>;
export type PaymentPeriod = z.infer<typeof PaymentPeriod>;
export type TaxTreatment = z.infer<typeof TaxTreatment>;
export type Disclosure = z.infer<typeof Disclosure>;
export type FieldIdSchema = z.infer<typeof FieldIdSchema>;
export type AttrRef = z.infer<typeof AttrRef>;
export type EligibilityRule = z.infer<typeof EligibilityRule>;
export type PriceAdjustmentSource = z.infer<typeof PriceAdjustmentSource>;
export type PricingRef = z.infer<typeof PricingRef>;
export type AttributeInput = z.input<typeof Attribute>;
export type AttributeValue = z.infer<typeof AttributeValue>;
export type QuestionnaireItem = z.infer<typeof QuestionnaireItem>;
export type Questionnaire = z.infer<typeof Questionnaire>;
export type DocumentInput = z.input<typeof Document>;
export type MetricInput = z.input<typeof Metric>;
export type ChangeEventInput = z.input<typeof ChangeEvent>;
export type PublicationEventInput = z.input<typeof PublicationEvent>;
