/**
 * Builds registry/limits/ from the files research/fetch.sh downloads into research/raw/:
 *   - FHFA's conforming loan limits by county (the HERA-based full county list, one .xlsx per calendar year)
 *   - HUD's FHA forward mortgage limits by county (CHUMS fixed-width text file; layout on the CHUMS page)
 * Each becomes a LimitTable keyed "<county FIPS>-<units>", amounts in cents. Every table is validated against the
 * schema and checked for the relationships its source states before it's written.
 *
 *   bash research/fetch.sh && bun run scripts/build-limit-tables.ts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { LimitTable, type LimitTableT } from "../src/core/limits";
import { SCHEMA_VERSION } from "../src/core/primitives";

const RAW = "research/raw", OUT = "registry/limits";
const CHECKED = process.env.CHECKED_AT ?? new Date().toISOString().slice(0, 10);

/** Reads one file out of a zip archive (an .xlsx), from its central directory. */
function unzip(path: string, name: string): string {
  const b = readFileSync(path);
  const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let p = b.readUInt32LE(eocd + 16);
  for (let i = 0, n = b.readUInt16LE(eocd + 10); i < n; i++) {
    const method = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), nameLen = b.readUInt16LE(p + 28);
    const extraLen = b.readUInt16LE(p + 30), commentLen = b.readUInt16LE(p + 32), local = b.readUInt32LE(p + 42);
    if (b.toString("utf8", p + 46, p + 46 + nameLen) === name) {
      const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
      const data = b.subarray(start, start + size);
      return (method === 8 ? inflateRawSync(data) : data).toString("utf8");
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`${name} not in ${path}`);
}

/** The first sheet of an .xlsx as rows of cell text, by column letter. */
function sheetRows(path: string): Record<string, string>[] {
  const unescape = (s: string) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
  const strings = [...unzip(path, "xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unescape(m[1].replace(/<[^>]+>/g, "")));
  return [...unzip(path, "xl/worksheets/sheet1.xml").matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((row) =>
    Object.fromEntries([...row[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>(?:<f>[\s\S]*?<\/f>)?(?:<v>([\s\S]*?)<\/v>)?<\/c>)/g)]
      .map(([, col, attrs, v]) => [col, v === undefined ? "" : / t="s"/.test(attrs) ? strings[Number(v)] : unescape(v)])));
}

const write = (t: LimitTableT) => {
  mkdirSync(OUT, { recursive: true });
  const { amountsCents, ...head } = t;
  // One entry per line, so a year's changes read as a short diff.
  const body = Object.entries(amountsCents ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `    ${JSON.stringify(k)}: ${v}`).join(",\n");
  const json = JSON.stringify(head, null, 2).replace(/\n}$/, `,\n  "amountsCents": {\n${body}\n  }\n}\n`);
  LimitTable.parse(JSON.parse(json));
  const file = `${OUT}/${t.id.split(":")[1]}.json`;
  writeFileSync(file, json);
  console.log(`wrote ${file} (${Object.keys(amountsCents ?? {}).length / 4} counties)`);
};
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(`check failed: ${what}`); };

// ---- FHFA conforming loan limits: header row 2, then one row per county
const stateFips = new Map<string, string>();   // USPS state code → FIPS state code, from FHFA's own file
const baselines = new Map<number, number>();
for (const year of [2026, 2027]) {
  const path = `${RAW}/fhfa-cll-${year}.xlsx`;
  if (!existsSync(path)) { console.log(`skip ${path}: run research/fetch.sh`); continue; }
  const rows = sheetRows(path);
  check(rows[0].A.includes(`Calendar Year ${year}`), `${path} is the ${year} list`);
  check(rows[1].A === "FIPS State Code" && rows[1].F.startsWith("One-Unit"), `${path} has the expected columns`);
  const amounts: Record<string, number> = {};
  for (const r of rows.slice(2)) {
    if (!/^\d{2}$/.test(r.A ?? "") || !/^\d{3}$/.test(r.B ?? "")) continue;
    stateFips.set(r.D, r.A);
    ["F", "G", "H", "I"].forEach((col, i) => { amounts[`${r.A}${r.B}-${i + 1}`] = Math.round(Number(r[col]) * 100); });
  }
  // HERA sets the high-cost ceiling at 150% of the baseline. FHFA's release: special statutory provisions set Alaska,
  // Hawaii, Guam, and the U.S. Virgin Islands' baseline at 150% and their ceiling at 225% of the national baseline.
  const SPECIAL = new Set(["02", "15", "66", "78"].map((s) => s));   // FIPS state codes of AK, HI, GU, VI, checked below
  check(["AK", "HI", "GU", "VI"].every((st) => SPECIAL.has(stateFips.get(st) ?? "")), "special areas' FIPS codes match FHFA's file");
  const oneUnit = (special: boolean) => Object.entries(amounts).filter(([k]) => k.endsWith("-1") && SPECIAL.has(k.slice(0, 2)) === special).map(([, v]) => v);
  const baseline = Math.min(...oneUnit(false)), at = (pct: number) => Math.round(baseline * pct / 100);
  check(Math.max(...oneUnit(false)) === at(150), `${year}: outside the special areas, limits reach 150% of the baseline and no further`);
  check(Math.min(...oneUnit(true)) === at(150) && Math.max(...oneUnit(true)) <= at(225), `${year}: in AK, HI, GU, and VI, limits run from 150% to at most 225% of the baseline`);
  baselines.set(year, baseline);
  // The baseline that applies in each county, by units: the national baseline, or the statutory one (150%) in AK, HI, GU, VI.
  const base: Record<string, number> = {};
  for (const u of [1, 2, 3, 4]) {
    const of = (special: boolean) => Object.entries(amounts).filter(([k]) => k.endsWith(`-${u}`) && SPECIAL.has(k.slice(0, 2)) === special).map(([, v]) => v);
    const national = Math.min(...of(false)), specialBase = Math.min(...of(true));
    check(specialBase === Math.round(national * 1.5 / 100) * 100, `${year}: the special areas' ${u}-unit baseline is 150% of the national one`);
    for (const k of Object.keys(amounts).filter((x) => x.endsWith(`-${u}`))) base[k] = SPECIAL.has(k.slice(0, 2)) ? specialBase : national;
  }
  write({ id: `pfp:fhfa-baseline-${year}`, schemaVersion: SCHEMA_VERSION, limit: "conforming_baseline", keyedBy: "county_units", publisher: "FHFA",
    effectiveFrom: `${year}-01-01`, effectiveTo: `${year}-12-31`,
    source: { document: `FHFA, Conforming Loan Limit Values: full county loan limit list, ${year} (HERA-based); FHFA news release announcing the ${year} conforming loan limits`,
      section: "The baseline conforming loan limit, by number of units; special statutory provisions for Alaska, Hawaii, Guam, and the U.S. Virgin Islands",
      url: `https://www.fhfa.gov/document/d/cll/fullcountyloanlimitlist${year}_hera-based_final_flat.xlsx` },
    checkedAt: CHECKED, note: "The baseline that applies in each county, by number of units: the national baseline (the lowest limit outside the special areas), and 150% of it in Alaska, Hawaii, Guam, and the U.S. Virgin Islands. A loan above this but within the county's limit is high balance.", amountsCents: base });
  write({ id: `pfp:fhfa-conforming-${year}`, schemaVersion: SCHEMA_VERSION, limit: "county_conforming", keyedBy: "county_units", publisher: "FHFA",
    effectiveFrom: `${year}-01-01`, effectiveTo: `${year}-12-31`,
    source: { document: `FHFA, Conforming Loan Limit Values: full county loan limit list, ${year} (HERA-based)`,
      section: `Fannie Mae and Freddie Mac conforming loan limits for mortgages acquired in calendar year ${year}`,
      url: `https://www.fhfa.gov/document/d/cll/fullcountyloanlimitlist${year}_hera-based_final_flat.xlsx` },
    checkedAt: CHECKED, note: "Each county's limit by number of units: the baseline in most counties, higher in high-cost areas up to 150% of the baseline; by statute, Alaska, Hawaii, Guam, and the U.S. Virgin Islands start at 150% and reach up to 225%.", amountsCents: amounts });
}

// ---- HUD FHA forward limits: fixed width, positions from HUD's CHUMS loan-limit file layout (1-based)
{
  const path = `${RAW}/hud-fha-forward-2026.txt`;
  if (!existsSync(path)) console.log(`skip ${path}: run research/fetch.sh`);
  else {
    check(stateFips.size > 50, "FHFA files read first, for state FIPS codes");
    const field = (line: string, from: number, to: number) => line.slice(from - 1, to).trim();
    const amounts: Record<string, number> = {};
    for (const line of readFileSync(path, "latin1").split(/\r?\n/)) {
      const st = field(line, 102, 103), county = field(line, 104, 106);
      if (!/^[A-Z]{2}$/.test(st) || !/^\d{3}$/.test(county)) continue;   // national floor and ceiling rows have no county
      const fips = stateFips.get(st);
      check(!!fips, `state ${st} is in FHFA's list`);
      [[74, 80], [81, 87], [88, 94], [95, 101]].forEach(([a, b], i) => {
        const key = `${fips}${county}-${i + 1}`, v = Number(field(line, a, b)) * 100;
        check(amounts[key] === undefined || amounts[key] === v, `one FHA limit per county and units (${key})`);
        amounts[key] = v;
      });
    }
    const SPECIAL = new Set(["AK", "HI", "GU", "VI"].map((st) => stateFips.get(st)));
    const one = (special: boolean) => Object.entries(amounts).filter(([k]) => k.endsWith("-1") && SPECIAL.has(k.slice(0, 2)) === special).map(([, v]) => v);
    const conforming = baselines.get(2026);
    // Mortgagee Letter 2025-23: the floor is 65% of the national conforming limit and the ceiling 150% of it, except in
    // the special exception areas (Alaska, Hawaii, Guam, the Virgin Islands), which have a higher ceiling.
    if (conforming) {
      check(Math.min(...one(false), ...one(true)) === Math.floor(conforming * 0.65 / 100) * 100, "FHA floor is 65% of the 2026 conforming baseline");
      check(Math.max(...one(false)) === Math.round(conforming * 1.5 / 100) * 100, "outside the special exception areas, the FHA ceiling is 150% of the baseline");
      check(Math.max(...one(true)) <= Math.round(conforming * 2.25 / 100) * 100, "in the special exception areas, FHA limits stay within their higher ceiling");
    }
    write({ id: "pfp:hud-fha-forward-2026", schemaVersion: SCHEMA_VERSION, limit: "county_fha", keyedBy: "county_units", publisher: "HUD",
      effectiveFrom: "2026-01-01",
      source: { document: "HUD, CY2026 FHA Forward Limits (CHUMS data file), per Mortgagee Letter 2025-23",
        section: "2026 Nationwide Forward Mortgage Loan Limits; effective for case numbers assigned on or after January 1, 2026",
        url: "https://apps.hud.gov/pub/chums/cy2026-forward-limits.txt" },
      checkedAt: CHECKED, note: "FHA forward mortgage limits by county and number of units: from 65% of the national conforming limit up to 150% of it, with a higher ceiling in the special exception areas (Alaska, Hawaii, Guam, the Virgin Islands). HUD sets no end date; the next year's limits supersede these.",
      amountsCents: amounts });
  }
}

// ---- HUD HECM maximum claim amount: one national figure (Mortgagee Letter 2025-22), carried on every county row
{
  const path = `${RAW}/hud-hecm-2026.txt`;
  if (!existsSync(path)) console.log(`skip ${path}: run research/fetch.sh`);
  else {
    const values = new Set<number>();
    for (const line of readFileSync(path, "latin1").split(/\r?\n/)) {
      if (!/^[A-Z]{2}$/.test(line.slice(101, 103)) || !/^\d{3}$/.test(line.slice(103, 106))) continue;
      for (const [a, b] of [[74, 80], [81, 87], [88, 94], [95, 101]]) values.add(Number(line.slice(a - 1, b)) * 100);
    }
    check(values.size === 1, "the HECM limit is the same in every county and for every unit count");
    const mca = [...values][0], conforming = baselines.get(2026);
    // ML 2025-22: the maximum claim amount is 150 percent of the national conforming limit, everywhere.
    if (conforming) check(mca === Math.round(conforming * 1.5 / 100) * 100, "the HECM limit is 150% of the 2026 conforming baseline");
    const t: LimitTableT = { id: "pfp:hud-hecm-2026", schemaVersion: SCHEMA_VERSION, limit: "hecm_national_limit", keyedBy: "county_units", publisher: "HUD",
      effectiveFrom: "2026-01-01", effectiveTo: "2026-12-31",
      source: { document: "HUD Mortgagee Letter 2025-22, 2026 Home Equity Conversion Mortgage (HECM) Limits; CY2026 FHA HECM Limits (CHUMS data file)",
        section: "HECM Maximum Claim Amount, for case numbers assigned January 1, 2026, through December 31, 2026", url: "https://apps.hud.gov/pub/chums/cy2026-hecm-limits.txt" },
      checkedAt: CHECKED, note: "One national maximum claim amount, also applicable in the special exception areas (Alaska, Hawaii, Guam, the Virgin Islands).", nationalCents: mca };
    LimitTable.parse(t);
    writeFileSync(`${OUT}/hud-hecm-2026.json`, JSON.stringify(t, null, 2) + "\n");
    console.log(`wrote ${OUT}/hud-hecm-2026.json (national)`);
  }
}
