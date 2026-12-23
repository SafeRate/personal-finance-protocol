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
import { canonicalJson } from "../src/core/canonical";

const RAW = "research/raw", OUT = "registry/limits";
/**
 * When a table's facts were last checked: the day its source files were downloaded, from their receipts in
 * research/receipts/ (the earliest, when a table reads several), not the day this script happens to run. CHECKED_AT
 * overrides it; with no receipt, the build stops rather than stamp today on a file nobody checked today.
 */
function checkedFrom(...paths: string[]): string {
  if (process.env.CHECKED_AT) return process.env.CHECKED_AT;
  const days = paths.map((p) => {
    const receipt = `research/receipts/${p.split("/").pop()}.json`;
    if (!existsSync(receipt)) throw new Error(`no receipt for ${p} (${receipt}): run research/fetch.sh, or set CHECKED_AT`);
    return (JSON.parse(readFileSync(receipt, "utf8")) as { downloadedAt: string }).downloadedAt.slice(0, 10);
  });
  return days.sort()[0];
}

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

/** A sheet of an .xlsx (the first, unless named) as rows of cell text, by column letter. */
function sheetRows(path: string, sheet = "xl/worksheets/sheet1.xml"): Record<string, string>[] {
  const unescape = (s: string) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
  const strings = [...unzip(path, "xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unescape(m[1].replace(/<[^>]+>/g, "")));
  return [...unzip(path, sheet).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((row) =>
    Object.fromEntries([...row[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>(?:<f>[\s\S]*?<\/f>)?(?:<v>([\s\S]*?)<\/v>|<is><t>([\s\S]*?)<\/t><\/is>)?<\/c>)/g)]
      .map(([, col, attrs, v, inline]) => [col, v === undefined ? (inline ?? "") : / t="s"/.test(attrs) ? strings[Number(v)] : unescape(v)])));
}

/**
 * A table keeps the schemaVersion it was written for: when the file on disk holds the same table but for its
 * schemaVersion (compared as canonical JSON, so key order doesn't count), the build leaves the file alone. Otherwise
 * every release would restamp unchanged tables and change their published hashes.
 */
const unchanged = (file: string, t: { schemaVersion?: string }): boolean => {
  if (!existsSync(file)) return false;
  const old = JSON.parse(readFileSync(file, "utf8")) as { schemaVersion?: string };
  return canonicalJson({ ...old, schemaVersion: "" }) === canonicalJson({ ...JSON.parse(JSON.stringify(t)), schemaVersion: "" });
};
const write = (t: LimitTableT) => {
  mkdirSync(OUT, { recursive: true });
  if (unchanged(`${OUT}/${t.id.split(":")[1]}.json`, t)) { console.log(`unchanged ${t.id}`); return; }
  const { amountsCents, ...head } = t;
  // One entry per line, so a year's changes read as a short diff.
  const body = Object.entries(amountsCents ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `    ${JSON.stringify(k)}: ${v}`).join(",\n");
  const json = JSON.stringify(head, null, 2).replace(/\n}$/, `,\n  "amountsCents": {\n${body}\n  }\n}\n`);
  LimitTable.parse(JSON.parse(json));
  const file = `${OUT}/${t.id.split(":")[1]}.json`;
  writeFileSync(file, json);
  const n = Object.keys(amountsCents ?? {}).length;
  console.log(`wrote ${file} (${t.keyedBy === "county_units" ? `${n / 4} counties` : t.keyedBy === "area_household" ? `${n / 8} areas, 1 to 8 people`
    : t.keyedBy === "state_household_loan_band" ? `${n / 14} states, family sizes 1 to 7, two loan bands` : `${n} ${t.keyedBy === "census_tract" ? "tracts" : "areas"}`})`);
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
    checkedAt: checkedFrom(path), note: "The baseline that applies in each county, by number of units: the national baseline (the lowest limit outside the special areas), and 150% of it in Alaska, Hawaii, Guam, and the U.S. Virgin Islands. A loan above this but within the county's limit is high balance.", amountsCents: base });
  write({ id: `pfp:fhfa-conforming-${year}`, schemaVersion: SCHEMA_VERSION, limit: "county_conforming", keyedBy: "county_units", publisher: "FHFA",
    effectiveFrom: `${year}-01-01`, effectiveTo: `${year}-12-31`,
    source: { document: `FHFA, Conforming Loan Limit Values: full county loan limit list, ${year} (HERA-based)`,
      section: `Fannie Mae and Freddie Mac conforming loan limits for mortgages acquired in calendar year ${year}`,
      url: `https://www.fhfa.gov/document/d/cll/fullcountyloanlimitlist${year}_hera-based_final_flat.xlsx` },
    checkedAt: checkedFrom(path), note: "Each county's limit by number of units: the baseline in most counties, higher in high-cost areas up to 150% of the baseline; by statute, Alaska, Hawaii, Guam, and the U.S. Virgin Islands start at 150% and reach up to 225%.", amountsCents: amounts });
}

// ---- HUD FHA forward limits: fixed width, positions from HUD's CHUMS loan-limit file layout (1-based)
/** Where each year's FHA limits were announced: ML 2025-23 for 2026; FHA INFO 2026-29 (no Mortgagee Letter) for 2027. */
const FHA_SOURCES: Record<number, { forward: string; hecm: string }> = {
  2026: { forward: "per Mortgagee Letter 2025-23", hecm: "HUD Mortgagee Letter 2025-22, 2026 Home Equity Conversion Mortgage (HECM) Limits" },
  2027: { forward: "per FHA INFO 2026-29 (December 2, 2026)", hecm: "HUD FHA INFO 2026-29, Federal Housing Administration Announces 2027 Nationwide Mortgage Loan Limits (December 2, 2026)" },
};
for (const year of [2026, 2027]) {
  const path = `${RAW}/hud-fha-forward-${year}.txt`;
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
    const conforming = baselines.get(year);
    // Mortgagee Letter 2025-23 (and FHA INFO 2026-29's figures for 2027): the floor is 65% of the national conforming limit and the ceiling 150% of it, except in
    // the special exception areas (Alaska, Hawaii, Guam, the Virgin Islands), which have a higher ceiling.
    if (conforming) {
      check(Math.min(...one(false), ...one(true)) === Math.floor(conforming * 0.65 / 100) * 100, `FHA floor is 65% of the ${year} conforming baseline`);
      check(Math.max(...one(false)) === Math.round(conforming * 1.5 / 100) * 100, "outside the special exception areas, the FHA ceiling is 150% of the baseline");
      check(Math.max(...one(true)) <= Math.round(conforming * 2.25 / 100) * 100, "in the special exception areas, FHA limits stay within their higher ceiling");
    }
    write({ id: `pfp:hud-fha-forward-${year}`, schemaVersion: SCHEMA_VERSION, limit: "county_fha", keyedBy: "county_units", publisher: "HUD",
      effectiveFrom: `${year}-01-01`,
      source: { document: `HUD, CY${year} FHA Forward Limits (CHUMS data file), ${FHA_SOURCES[year].forward}`,
        section: `${year} Nationwide Forward Mortgage Loan Limits; effective for case numbers assigned on or after January 1, ${year}`,
        url: `https://apps.hud.gov/pub/chums/cy${year}-forward-limits.txt` },
      checkedAt: checkedFrom(path), note: "FHA forward mortgage limits by county and number of units: from 65% of the national conforming limit up to 150% of it, with a higher ceiling in the special exception areas (Alaska, Hawaii, Guam, the Virgin Islands). HUD sets no end date; the next year's limits supersede these.",
      amountsCents: amounts });
  }
}

// ---- HUD HECM maximum claim amount: one national figure (ML 2025-22; FHA INFO 2026-29 for 2027), carried on every county row
for (const year of [2026, 2027]) {
  const path = `${RAW}/hud-hecm-${year}.txt`;
  if (!existsSync(path)) console.log(`skip ${path}: run research/fetch.sh`);
  else {
    const values = new Set<number>();
    for (const line of readFileSync(path, "latin1").split(/\r?\n/)) {
      if (!/^[A-Z]{2}$/.test(line.slice(101, 103)) || !/^\d{3}$/.test(line.slice(103, 106))) continue;
      for (const [a, b] of [[74, 80], [81, 87], [88, 94], [95, 101]]) values.add(Number(line.slice(a - 1, b)) * 100);
    }
    check(values.size === 1, "the HECM limit is the same in every county and for every unit count");
    const mca = [...values][0], conforming = baselines.get(year);
    // ML 2025-22: the maximum claim amount is 150 percent of the national conforming limit, everywhere.
    if (conforming) check(mca === Math.round(conforming * 1.5 / 100) * 100, `the HECM limit is 150% of the ${year} conforming baseline`);
    const t: LimitTableT = { id: `pfp:hud-hecm-${year}`, schemaVersion: SCHEMA_VERSION, limit: "hecm_national_limit", keyedBy: "county_units", publisher: "HUD",
      effectiveFrom: `${year}-01-01`, effectiveTo: `${year}-12-31`,
      source: { document: `${FHA_SOURCES[year].hecm}; CY${year} FHA HECM Limits (CHUMS data file)`,
        section: `HECM Maximum Claim Amount, for case numbers assigned January 1, ${year}, through December 31, ${year}`, url: `https://apps.hud.gov/pub/chums/cy${year}-hecm-limits.txt` },
      checkedAt: checkedFrom(path), note: "One national maximum claim amount, also applicable in the special exception areas (Alaska, Hawaii, Guam, the Virgin Islands).", nationalCents: mca };
    LimitTable.parse(t);
    if (unchanged(`${OUT}/hud-hecm-${year}.json`, t)) { console.log(`unchanged ${t.id}`); continue; }
    writeFileSync(`${OUT}/hud-hecm-${year}.json`, JSON.stringify(t, null, 2) + "\n");
    console.log(`wrote ${OUT}/hud-hecm-${year}.json (national)`);
  }
}

// ---- Area median income by census tract: Fannie Mae (HomeReady), Freddie Mac (Home Possible), and FHFA (housing goals)
/** Tract → AMI in cents. A tract listed twice with different AMIs (a split tract) is left out rather than guessed. */
function tractTable(rows: { tract: string; ami: number; check?: () => boolean }[], what: string) {
  const out: Record<string, number> = {}, split = new Set<string>();
  for (const r of rows) {
    check(/^\d{11}$/.test(r.tract) && Number.isFinite(r.ami) && r.ami > 0, `${what}: tract ${r.tract} has an AMI`);
    if (r.check) check(r.check(), `${what}: tract ${r.tract}'s figures agree with its AMI`);
    const cents = r.ami * 100;
    if (out[r.tract] !== undefined && out[r.tract] !== cents) split.add(r.tract);
    out[r.tract] = cents;
  }
  for (const t of split) delete out[t];
  return { amounts: out, split: [...split].sort() };
}
const splitNote = (split: string[]) => split.length ? ` Split tracts listed with more than one AMI are left out: ${split.join(", ")}.` : "";
{
  const path = `${RAW}/fannie-ami-tract.xlsx`;
  if (!existsSync(path)) console.log(`skip ${path}: run research/fetch.sh`);
  else {
    const readme = sheetRows(path).map((r) => r.A ?? "").join(" ");
    check(readme.includes("2026 Area Median Income") && readme.includes("June 13, 2026"), "Fannie's file is the 2026 AMI, effective June 13, 2026");
    const rows = sheetRows(path, "xl/worksheets/sheet2.xml");
    check(rows[0].A === "11-digit FIPS Code" && rows[0].G === "2026 AMI Limit" && rows[0].H === "80% AMI Limit", "Fannie's file has the expected columns");
    const { amounts, split } = tractTable(rows.slice(1).filter((r) => /^\d{11}$/.test(r.A ?? "")).map((r) => ({ tract: r.A, ami: Number(r.G),
      check: () => Number(r.H) === Math.round(Number(r.G) * 0.8) && Number(r.I) === Math.round(Number(r.G) * 0.5) })), "Fannie");
    write({ id: "pfp:fannie-ami-2026", schemaVersion: SCHEMA_VERSION, limit: "area_median_income", keyedBy: "census_tract", publisher: "Fannie Mae",
      effectiveFrom: "2026-06-13",
      source: { document: "Fannie Mae, 2026 Income Eligibility by Census Tract (HomeReady, RefiNow, Duty to Serve)",
        section: "2026 Area Median Incomes; effective in Desktop Underwriter, Loan Delivery, and the AMI Lookup tool on June 13, 2026 (Selling Notice, May 27, 2026)",
        url: "https://singlefamily.fanniemae.com/media/document/xlsx/income-eligibility-census-tract-lookup-spreadsheet" },
      checkedAt: checkedFrom(path), note: `Area median income by 2020 census tract, as Fannie Mae applies it for HomeReady (80% of AMI) and related programs, until its 2027 update.${splitNote(split)}`,
      amountsCents: amounts });
  }
}
{
  const path = `${RAW}/freddie-home-possible-eligible-2026-ami-with-tracts.xlsx`;
  if (!existsSync(path)) console.log(`skip ${path}: run research/fetch.sh`);
  else {
    const rows = sheetRows(path);
    check(rows[1].A === "11-digit key" && /Area Median/.test(rows[1].I) && /Low-income/.test(rows[1].K) && rows[0].I === "2026", "Freddie's file is the 2026 AMI with the expected columns");
    const { amounts, split } = tractTable(rows.slice(2).filter((r) => /^\d{9,11}$/.test(r.A ?? "")).map((r) => ({ tract: r.A.padStart(11, "0"), ami: Math.round(Number(r.I)),
      check: () => Math.round(Number(r.K)) === Math.round(Number(r.I) * 0.8) && Math.round(Number(r.N)) === Math.round(Number(r.K)) })), "Freddie");
    write({ id: "pfp:freddie-ami-2026", schemaVersion: SCHEMA_VERSION, limit: "area_median_income", keyedBy: "census_tract", publisher: "Freddie Mac",
      effectiveFrom: "2026-06-13",
      source: { document: "Freddie Mac, Home Possible Eligible 2026 AMI with Tracts", section: "Area Median Income and Home Possible qualifying income (80% of AMI) by census tract; effective June 13, 2026 (Guide Bulletin 2026-F)",
        url: "https://sf.freddiemac.com/docs/xlsx/home-possible-eligible-2026-ami-with-tracts.xlsx" },
      checkedAt: checkedFrom(path), note: `Area median income by 2020 census tract, as Freddie Mac applies it for Home Possible (80% of AMI). Loans submitted before June 13, 2026 follow Freddie's transition rule (the higher of the 2025 and 2026 AMI), which this table doesn't model.${splitNote(split)}`,
      amountsCents: amounts });
  }
}
{
  const path = `${RAW}/freddie-2026-mfi-raw-file.csv`;
  if (!existsSync(path)) console.log(`skip ${path}: run research/fetch.sh`);
  else {
    const [head, ...lines] = readFileSync(path, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
    const cols = head.split(",").map((c) => c.trim()), at = (name: string) => cols.indexOf(name);
    check(["STATE", "CNTY", "TRACT", "MI2026"].every((c) => at(c) >= 0), "FHFA's AMI file has STATE, CNTY, TRACT, and MI2026");
    const { amounts, split } = tractTable(lines.map((l) => l.split(",").map((x) => x.trim())).filter((v) => Number(v[at("MI2026")]) > 0)
      .map((v) => ({ tract: v[at("STATE")].padStart(2, "0") + v[at("CNTY")].padStart(3, "0") + v[at("TRACT")].padStart(6, "0"), ami: Number(v[at("MI2026")]) })), "FHFA");
    write({ id: "pfp:fhfa-ami-2026", schemaVersion: SCHEMA_VERSION, limit: "area_median_income", keyedBy: "census_tract", publisher: "FHFA",
      effectiveFrom: "2026-01-01", effectiveTo: "2026-12-31",
      source: { document: "FHFA, 2026 Area Median Income File (published by Freddie Mac as the 2026 MFI raw file)", section: "MI2026: HUD's estimate of area median family income for loans acquired in 2026, by 2020 census tract",
        url: "https://sf.freddiemac.com/docs/csv/2026-mfi-raw-file.csv" },
      checkedAt: checkedFrom(path), note: `HUD's median family income estimates as FHFA applies them for the Enterprises' housing goals and Duty to Serve, by census tract; the area is the MSA, or the county or statewide nonmetropolitan area. A zero (no data) is left out.${splitNote(split)}`,
      amountsCents: amounts });
  }
}

// ---- HUD FY2026 income limits: area median family income and the low (80%), very low (50%), and extremely low (30%)
// limits by household size, per HUD area. The file is a manual download (HUD USER refuses scripts): research/README.md.
{
  const path = `${RAW}/hud-il-fy26.xlsx`;
  if (!existsSync(path)) console.log(`skip ${path}: download it in a browser (research/README.md)`);
  else {
    // The file describes its own columns on a second sheet: check them, rather than trust their positions.
    const fields = Object.fromEntries(sheetRows(path, "xl/worksheets/sheet2.xml").map((r) => [r.A, r.B]));
    check(fields.median2026 === "2026 HUD Area Median Family Income" && fields.fips?.includes("5 Digit County Subdivision FIPS Code"), "HUD's file describes median2026 and a ten-digit fips");
    for (let n = 1; n <= 8; n++) check(fields[`l80_${n}`]?.replace(/\s+/g, " ") === `2026 ${n}-Person Low (80%) Income Limit` && fields[`l50_${n}`] === `2026 ${n}-Person Very Low (50%) Income Limit`
      && fields[`ELI_${n}`] === `2026 ${n}-Person Extremely Low (30%) Income Limit`, `HUD's file describes the ${n}-person limits`);
    const rows = sheetRows(path), head = rows[0];
    const col = (name: string) => { const c = Object.keys(head).find((k) => head[k] === name); check(!!c, `HUD's file has a ${name} column`); return c!; };
    const C = { fips: col("fips"), state: col("state"), county: col("county"), usps: col("stusps"), median: col("median2026") };
    const L = (p: string) => Array.from({ length: 8 }, (_, i) => col(`${p}_${i + 1}`));
    const low = L("l80"), vlow = L("l50"), eli = L("ELI");
    const NEW_ENGLAND = new Set(["CT", "ME", "MA", "NH", "RI", "VT"]);
    const ami: Record<string, number> = {}, lim: Record<string, Record<string, number>> = { low: {}, vlow: {}, eli: {} };
    let towns = 0;
    for (const r of rows.slice(1)) {
      if (!r[C.fips]) continue;
      const area = r[C.fips];
      check(/^\d{10}$/.test(area) && area.slice(0, 5) === r[C.state].padStart(2, "0") + r[C.county].padStart(3, "0"), `HUD area ${area} is its state, county, and subdivision`);
      // Outside New England an area is a whole county (subdivision 99999); in New England it's a town.
      if (NEW_ENGLAND.has(r[C.usps])) towns += area.endsWith("99999") ? 0 : 1;
      else check(area.endsWith("99999"), `HUD area ${area} (${r[C.usps]}) is a whole county`);
      check(ami[area] === undefined, `HUD area ${area} is listed once`);
      const median = Number(r[C.median]);
      check(Number.isInteger(median) && median > 0, `HUD area ${area} has a median`);
      ami[area] = median * 100;
      for (let i = 0; i < 8; i++) {
        const [e, v, l] = [eli[i], vlow[i], low[i]].map((c) => Number(r[c]));
        check([e, v, l].every((x) => Number.isInteger(x) && x > 0) && e <= v && v <= l, `HUD area ${area}, ${i + 1} people: extremely low ≤ very low ≤ low`);
        if (i > 0) check(l >= Number(r[low[i - 1]]) && v >= Number(r[vlow[i - 1]]) && e >= Number(r[eli[i - 1]]), `HUD area ${area}: limits don't fall as the household grows`);
        lim.low[`${area}-${i + 1}`] = l * 100; lim.vlow[`${area}-${i + 1}`] = v * 100; lim.eli[`${area}-${i + 1}`] = e * 100;
      }
    }
    check(Object.keys(ami).length > 4000 && towns > 1000, `HUD's file covers every county and the New England towns (${Object.keys(ami).length} areas, ${towns} towns)`);
    const source = (section: string) => ({ document: "HUD, FY2026 Income Limits: data for Section 8 Income Limits (Section8-FY26.xlsx), effective May 1, 2026", section, url: "https://www.huduser.gov/portal/datasets/il.html" });
    const areaNote = "Keyed by HUD area: state, county, and county subdivision FIPS, with 99999 for a whole county; in New England (CT, ME, MA, NH, RI, VT) HUD's areas are towns.";
    const common = { schemaVersion: SCHEMA_VERSION, publisher: "HUD", effectiveFrom: "2026-05-01", checkedAt: checkedFrom(path) } as const;
    write({ ...common, id: "pfp:hud-ami-2026", limit: "area_median_income", keyedBy: "area", source: source("median2026: 2026 HUD Area Median Family Income"),
      note: `HUD's area median family income, until its FY2027 limits. ${areaNote}`, amountsCents: ami });
    for (const [key, limit, name, pct, colName] of [["low", "income_limit_low", "Low", 80, "l80"], ["vlow", "income_limit_very_low", "Very Low", 50, "l50"], ["eli", "income_limit_extremely_low", "Extremely Low", 30, "ELI"]] as const)
      write({ ...common, id: `pfp:hud-il-${limit.replace("income_limit_", "").replace(/_/g, "-")}-2026`, limit, keyedBy: "area_household",
        source: source(`${colName}_1 to ${colName}_8: 2026 1- to 8-Person ${name} (${pct}%) Income Limit`),
        note: `HUD's ${name.toLowerCase()} (${pct}%) income limit by household size, 1 to 8 people, keyed "<area>-<size>". HUD adjusts and caps these, so they aren't the median times ${pct}%. ${areaNote}`,
        amountsCents: lim[key] });
  }
}

// ---- USDA's guaranteed loan income limits (HB-1-3555 Appendix 5): the moderate income limit, by household size, per
// HUD area. A manual download (rd.usda.gov refuses scripts): research/README.md. The PDF names each area the way HUD's
// income limits file does (an MSA, a HUD Metro FMR Area, or a non-metro county), so HUD's file gives each area's
// counties, and its towns in New England. An "Exception Area" (a Connecticut town, a Puerto Rico municipio, Westchester
// County) overrides the limit of the area it sits in. Alaska's limits depend on whether the place is on the road system,
// which no field says, so Alaska is left out.
{
  const path = `${RAW}/usda-grh-income-limits.pdf`, hudPath = `${RAW}/hud-il-fy26.xlsx`;
  const pdf = existsSync(path) ? Bun.spawnSync(["pdftotext", "-layout", path, "-"], { stdout: "pipe", stderr: "pipe" }) : undefined;
  if (!pdf) console.log(`skip ${path}: download it in a browser (research/README.md)`);
  else if (!existsSync(hudPath)) console.log(`skip ${path}: it needs ${hudPath} for the areas' counties`);
  else if (pdf.exitCode !== 0) console.log(`skip ${path}: pdftotext (poppler-utils) is needed to read it`);
  else {
    const text = pdf.stdout.toString("utf8");
    check(/FY 2026 A D J U S T E D/.test(text) && /\(07-13-2026\) PN 657/.test(text), "USDA's file is the FY2026 table of PN 657 (07-13-2026)");
    check(/MODERATE INCOME IS DEFINED AS THE GREATER OF 115% OF THE U\.S\. MEDIAN FAMILY INCOME/.test(text), "USDA's file defines moderate income");
    // Each area: its name line, then a line per program with eight household sizes.
    type Area = { state: string; name: string; programs: Record<string, number[]> };
    const areas: Area[] = [];
    let state = "", current: Area | undefined;
    const SKIP = /^(HB - 1 - 3555|P R O G R A M|\*|\(\d\d-\d\d-\d{4}\)|Page \d|OF THE STATE|GUARANTEED HOUSING|Select a state|for the counties|Click Here|Rural Development Single)/;
    for (const raw of text.split(/\r?\n/)) {
      const st = /^STATE:\s*(.+?)\s{2,}/.exec(raw);
      if (st) { state = st[1].trim(); current = undefined; continue; }
      const row = /^\s*(RHS )?(VERY LOW INCOME|LOW INCOME|MOD\.INC-GUAR\.LOAN)\s+((?:\d+\s+){7}\d+)\s*$/.exec(raw);
      if (row) {
        if (row[1] || state === "ALASKA") continue;   // Alaska's road and off-road limits: left out
        check(!!current, `a program row follows an area name (${raw.trim()})`);
        check(current!.programs[row[2]] === undefined, `${current!.name}, ${state}: one ${row[2]} row`);
        current!.programs[row[2]] = row[3].trim().split(/\s+/).map(Number);
        continue;
      }
      const line = raw.trim();
      if (!line || !state || SKIP.test(line) || /^[A-Z]{2}(\s+[A-Z]{2})*$/.test(line) || /^AREAS WITH(OUT)? A ROAD SYSTEM/.test(line)) continue;
      current = { state, name: line, programs: {} };
      areas.push(current);
    }
    // An Alaska area or a name line with sub-areas under it has no rows of its own.
    const priced = areas.filter((a) => Object.keys(a.programs).length);
    for (const a of priced) {
      check(Object.keys(a.programs).length === 3, `${a.name}, ${a.state}: very low, low and moderate rows`);
      const [vl, lo, mod] = [a.programs["VERY LOW INCOME"], a.programs["LOW INCOME"], a.programs["MOD.INC-GUAR.LOAN"]];
      for (const p of [vl, lo, mod]) check(p.slice(0, 4).every((x) => x === p[0]) && p.slice(4).every((x) => x === p[4]) && p[4] > p[0], `${a.name}, ${a.state}: one limit for 1 to 4 people, a higher one for 5 to 8`);
      check(vl[0] < lo[0] && lo[0] < mod[0], `${a.name}, ${a.state}: very low < low < moderate`);
      // The footnote: moderate is at least 115/80ths of the area's low income limit. USDA rounds, and the shown low limit
      // is itself rounded, so within $100.
      check(mod[0] + 100 >= lo[0] * 115 / 80 && mod[4] + 100 >= lo[4] * 115 / 80, `${a.name}, ${a.state}: moderate is at least 115/80 of low`);
      // Not stated in the file, but true of every area in it: the 5-to-8 limit is 132% of the 1-to-4 limit, to $50 (HUD's
      // 8-person adjustment). A row read from the wrong line would break it.
      check(Math.abs(mod[4] - Math.round(mod[0] * 1.32 / 50) * 50) <= 50, `${a.name}, ${a.state}: the 5-to-8 moderate limit is 132% of the 1-to-4`);
    }
    // USDA's national floor: 115% of the U.S. median family income, the lowest moderate limit anywhere.
    const floor = Math.min(...priced.map((a) => a.programs["MOD.INC-GUAR.LOAN"][0]));
    check(floor === 122800 && Math.min(...priced.map((a) => a.programs["MOD.INC-GUAR.LOAN"][4])) === 162100, `USDA's 2026 floor is $122,800 for 1 to 4 people and $162,100 for 5 to 8 (found ${floor})`);

    // HUD's areas, by state and name; towns and counties by name, for exception areas.
    const rows = sheetRows(hudPath), head = rows[0];
    const col = (name: string) => { const c = Object.keys(head).find((k) => head[k] === name); check(!!c, `HUD's file has a ${name} column`); return c!; };
    const C = { fips: col("fips"), stateName: col("state_name"), area: col("hud_area_name"), county: col("County_Name"), town: col("county_town_name") };
    const byArea = new Map<string, string[]>(), byPlace = new Map<string, string[]>();
    const add = (m: Map<string, string[]>, k: string, v: string) => m.set(k, [...(m.get(k) ?? []), v]);
    const norm = (x: string) => x.replace(/\s+/g, " ").trim();
    const hudAreas: string[] = [];
    for (const r of rows.slice(1)) {
      if (!r[C.fips]) continue;
      const st = r[C.stateName].toUpperCase();
      hudAreas.push(r[C.fips]);
      add(byArea, `${st}|${norm(r[C.area])}`, r[C.fips]);
      for (const place of new Set([r[C.county], r[C.town]].filter(Boolean))) add(byPlace, `${st}|${norm(place)}`, r[C.fips]);
    }
    const amounts: Record<string, number> = {}, exceptions: string[] = [], unmatched: string[] = [];
    const put = (fips: string, mod: number[], override: boolean) => {
      for (let n = 1; n <= 8; n++) {
        const k = `${fips}-${n}`;
        if (!override) check(amounts[k] === undefined || amounts[k] === mod[n - 1] * 100, `one USDA limit for HUD area ${fips}`);
        amounts[k] = mod[n - 1] * 100;
      }
    };
    // Both files cut long names short (at different lengths), so a name that isn't found exactly is the one HUD area in
    // the state that one of the two names begins.
    const areaOf = (st: string, name: string) => {
      const exact = byArea.get(`${st}|${norm(name)}`);
      if (exact) return exact;
      const hits = [...byArea.keys()].filter((k) => k.startsWith(`${st}|`) && (k.startsWith(`${st}|${norm(name)}`) || `${st}|${norm(name)}`.startsWith(k)));
      return hits.length === 1 ? byArea.get(hits[0]) : undefined;
    };
    // Areas first, then exception areas over them.
    for (const a of priced.filter((x) => !/Exception Area$/.test(x.name))) {
      const fips = areaOf(a.state, a.name);
      if (!fips) { unmatched.push(`${a.name} (${a.state})`); continue; }
      for (const f of fips) put(f, a.programs["MOD.INC-GUAR.LOAN"], false);
    }
    for (const a of priced.filter((x) => /Exception Area$/.test(x.name))) {
      const place = a.name.replace(/,\s*[A-Z]{2}\s+(Statutory\s+)?Exception Area$/, "");
      const fips = areaOf(a.state, a.name) ?? byPlace.get(`${a.state}|${norm(place)}`);
      if (!fips) { unmatched.push(`${a.name} (${a.state})`); continue; }
      for (const f of fips) put(f, a.programs["MOD.INC-GUAR.LOAN"], true);
      exceptions.push(a.name);
    }
    // Kalawao County, Hawaii (HUD lists it as its own area) isn't in USDA's table.
    const missing = hudAreas.filter((f) => amounts[`${f}-1`] === undefined && !f.startsWith("02") && f !== "1500599999");
    console.log(`usda: ${priced.length} areas priced, ${exceptions.length} exception areas, unmatched ${unmatched.length}: ${unmatched.join("; ")}`);
    console.log(`usda: HUD areas outside Alaska with no USDA limit: ${missing.length} ${missing.slice(0, 20).join(" ")}`);
    check(unmatched.length === 0, "every USDA area is a HUD area, town or county");
    check(missing.length === 0, "every HUD area outside Alaska has a USDA limit");
    write({ id: "pfp:usda-guaranteed-income-2026", schemaVersion: SCHEMA_VERSION, limit: "usda_guaranteed_income", keyedBy: "area_household", publisher: "USDA",
      effectiveFrom: "2026-07-13",
      source: { document: "USDA Rural Development, HB-1-3555 Appendix 5, Guaranteed Housing Program Income Limits, FY 2026 (PN 657, 07-13-2026)",
        section: "MOD.INC-GUAR.LOAN: the moderate income limit for 1 to 8 persons", url: "https://www.rd.usda.gov/sites/default/files/rd-grhlimitmap.pdf" },
      checkedAt: checkedFrom(path),
      note: "USDA's moderate income limit for the Single Family Housing Guaranteed Loan Program, by household size, 1 to 8 people, keyed \"<HUD area>-<size>\". It's one figure for 1 to 4 people and another for 5 to 8; USDA adds 8% of the 4-person limit for each person over 8. It's compared with the household's adjusted annual income (HB-1-3555 Chapter 9), which counts every adult household member and takes off USDA's deductions, not the borrowers' gross income. Keyed by HUD area: state, county, and county subdivision FIPS, with 99999 for a whole county; in New England (CT, ME, MA, NH, RI, VT) HUD's areas are towns. A Connecticut town, Puerto Rico municipio or Westchester County that USDA lists as an exception area carries its own limit. Alaska is left out: its limits depend on whether the place is on the road system, which no field says. So is Kalawao County, Hawaii, which USDA's table doesn't list.",
      amountsCents: amounts });
  }
}

// ---- FFIEC's 2026 census file: the FFIEC estimated MSA/MD median family income, by census tract. A manual download
// (FFIEC answers scripts with a CAPTCHA), with its data dictionary and release notes beside it: research/README.md.
{
  const path = `${RAW}/ffiec-census-2026.zip`, dict = `${RAW}/ffiec-census-definitions-2026.xlsx`;
  if (!existsSync(path) || !existsSync(dict)) console.log(`skip ${path}: download it and its definitions in a browser (research/README.md)`);
  else {
    // The file has no header: check the data dictionary still puts each field where this reads it.
    const fields = Object.fromEntries(sheetRows(dict, "xl/worksheets/sheet2.xml").filter((r) => /^\d+$/.test(r.A ?? "")).map((r) => [Number(r.A), r.B]));
    check(sheetRows(dict)[0].A.includes("2026 HMDA/CRA Data"), "FFIEC's definitions are for the 2026 file");
    check(fields[1].includes("collection year") && fields[3] === "Key field. FIPS state code" && fields[4] === "Key field. FIPS county code" && fields[5].startsWith("Key field. Census tract")
      && fields[7].startsWith("Small county flag") && fields[8].startsWith("Split tract flag") && fields[13].startsWith("Tract median family income as a percentage")
      && fields[14] === "FFIEC Estimated MSA/MD median family income" && fields[15].startsWith("Income indicator"), "FFIEC's data dictionary has fields 1-15 where this reads them");
    const lines = unzip(path, "CensusFlatFile2026.csv").replace(/^﻿/, "").split(/\r?\n/).filter(Boolean);
    // The release notes (cen2026, July 9, 2026) give 87,276 records.
    check(lines.length === 87276, `FFIEC's file has the 87,276 records its release notes give (${lines.length})`);
    const amounts: Record<string, number> = {}, byArea = new Map<string, number>();
    for (const line of lines) {
      const f = line.split(",");   // f[i - 1] is field i
      const [year, msa, st, co, tract, , small, split] = f, pct = Number(f[12]), mfi = Number(f[13]), level = f[14];
      check(year === "2026" && /^\d{5}$/.test(msa) && /^\d{2}$/.test(st) && /^\d{3}$/.test(co) && /^\d{6}$/.test(tract), `FFIEC record ${st}${co}${tract} has its keys`);
      check(split === "N", `FFIEC record ${st}${co}${tract} isn't a split tract (the release has none)`);
      // Income level from the tract's income as a share of the MSA/MD's, as the release notes define it.
      // Island Areas (flag I) may have no level; every other record's level follows from its percentage.
      const want = pct === 0 ? "0" : pct < 50 ? "1" : pct < 80 ? "2" : pct < 120 ? "3" : "4";
      check(level === want || (level === "" && small === "I"), `FFIEC tract ${st}${co}${tract}: income level ${level} matches ${pct}%`);
      check(Number.isInteger(mfi) && mfi > 0, `FFIEC record ${st}${co}${tract} has an estimated median family income`);
      // One median per MSA/MD, or per state outside them (99999).
      const area = msa === "99999" ? `99999-${st}` : msa;
      check(byArea.get(area) === undefined || byArea.get(area) === mfi, `FFIEC area ${area} has one median`);
      byArea.set(area, mfi);
      // A small county is also listed as tract 999999, a roll-up beside its real tracts: not a tract, so left out.
      if (tract === "999999") { check(small === "S", `FFIEC ${st}${co}999999 is a small county`); continue; }
      amounts[`${st}${co}${tract}`] = mfi * 100;
    }
    check(Object.keys(amounts).length === 85529, `FFIEC's file has the 85,529 tracts (without small-county roll-ups) its release notes give`);
    write({ id: "pfp:ffiec-ami-2026", schemaVersion: SCHEMA_VERSION, limit: "area_median_income", keyedBy: "census_tract", publisher: "FFIEC",
      effectiveFrom: "2026-01-01", effectiveTo: "2026-12-31",
      source: { document: "FFIEC, 2026 Census Flat File (release of July 9, 2026), with its data dictionary (FFIEC_Census_File_Definitions_09JULY26) and release notes (cen2026_09JULY26)",
        section: "Field 14: FFIEC Estimated MSA/MD median family income, derived by HUD's methodology from the 2024 ACS", url: "https://www.ffiec.gov/data/census/flat-files" },
      checkedAt: checkedFrom(path, dict), note: `The FFIEC estimated median family income of the tract's MSA/MD, or of the state's non-metro area, for the 2026 HMDA/CRA year (${byArea.size} areas). Keyed by 2020 census tract; small-county roll-up records (tract 999999) are left out, since their tracts are listed too.`,
      amountsCents: amounts });
  }
}

// ---- VA residual income (Lenders Handbook, VA Pamphlet 26-7, Chapter 4, Topic 9.e): monthly minimums by region,
// family size, and loan size. A browser download from KnowVA, which refuses scripts: research/README.md.
{
  const path = `${RAW}/va-26-7-ch04.html`;
  if (!existsSync(path)) console.log(`skip ${path}: download it in a browser (research/README.md)`);
  else {
    const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
    const lines = readFileSync(path, "utf8").replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "").replace(/<[^>]+>/g, "\n")
      .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : entities[e.toLowerCase()] ?? m)
      .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
    check(lines.some((l) => l.includes("VAP26-7 Chapter 04 Credit Underwriting - 20260825")), "VA's file is Chapter 4 of Pamphlet 26-7, the 2026-08-25 version");
    const REGIONS = ["Northeast", "Midwest", "South", "West"] as const;
    const dollarsOf = (s: string) => { check(/^\$[\d,]+$/.test(s), `VA amount ${s}`); return Number(s.replace(/[$,]/g, "")); };
    /** A residual income table: five family sizes by four regions, then the amount to add per member over five. */
    const table = (title: string) => {
      const at = lines.findIndex((l) => l.startsWith(title));
      check(at >= 0 && lines.slice(at + 1, at + 6).join("|") === "Family Size|Northeast|Midwest|South|West", `VA ${title} has its columns`);
      const rows: Record<number, number[]> = {};
      for (let i = 0; i < 5; i++) {
        const r = lines.slice(at + 6 + i * 5, at + 11 + i * 5);
        check(r[0] === String(i + 1), `VA ${title}, family size ${i + 1}`);
        rows[i + 1] = r.slice(1).map(dollarsOf);
      }
      const over = lines[at + 31].match(/^For Family Size Over 5: Add \$(\d+) for each additional member up to a family of seven\.$/);
      check(!!over, `VA ${title} states the amount per member over five, up to seven`);
      for (const n of [6, 7]) rows[n] = rows[5].map((v) => v + Number(over![1]) * (n - 5));
      return rows;
    };
    const under = table("Table 9: Table of Residual Incomes by Region for Loan Amounts of $79,999 and Below");
    const over = table("Table 10: Table of Residual Incomes by Region for Loan Amounts of $80,000 and Above");
    // Table 11: the states in each region.
    const STATES: Record<string, string> = { Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT", Delaware: "DE",
      "District of Columbia": "DC", Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY", Louisiana: "LA",
      Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV",
      "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR",
      Pennsylvania: "PA", "Puerto Rico": "PR", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT",
      Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY" };
    const keyAt = lines.findIndex((l) => l.startsWith("Table 11: Key to Geographic Regions"));
    check(keyAt >= 0 && lines[keyAt + 1] === "Geographic Region" && lines[keyAt + 2] === "States", "VA's Table 11 has its columns");
    const regionOf: Record<string, number> = {};
    REGIONS.forEach((r, i) => {
      check(lines[keyAt + 3 + i * 2] === r, `VA's Table 11 lists ${r}`);
      for (const name of lines[keyAt + 4 + i * 2].split(",").map((x) => x.trim())) {
        check(!!STATES[name] && regionOf[STATES[name]] === undefined, `VA's Table 11: ${name} is a state, in one region`);
        regionOf[STATES[name]] = i;
      }
    });
    check(Object.keys(regionOf).length === 52, `VA's regions cover the 50 states, DC, and Puerto Rico (${Object.keys(regionOf).length})`);
    const amounts: Record<string, number> = {};
    for (const [st, ri] of Object.entries(regionOf)) for (let n = 1; n <= 7; n++) {
      amounts[`${st}-${n}-under80k`] = under[n][ri] * 100;
      amounts[`${st}-${n}-80kplus`] = over[n][ri] * 100;
    }
    // The chapter's own worked examples: a family of 3 in Arizona at $400,000 is $990; a family of 8 in Georgia at
    // $150,000 is $1,199 (a family of 7: the eighth isn't counted).
    check(amounts["AZ-3-80kplus"] === 99000 && amounts["GA-7-80kplus"] === 119900, "VA's worked examples: $990 in Arizona, $1,199 in Georgia");
    write({ id: "pfp:va-residual-income-2026", schemaVersion: SCHEMA_VERSION, limit: "va_residual_income", keyedBy: "state_household_loan_band", publisher: "VA",
      effectiveFrom: "2026-08-25",
      source: { document: "VA Lenders Handbook (VA Pamphlet 26-7), Chapter 4, Credit Underwriting, version of 2026-08-25",
        section: "Topic 9.e, Balance Available for Family Support (Item 43): Tables 9 and 10 (residual incomes by region) and Table 11 (key to regions)",
        url: "https://www.knowva.ebenefits.va.gov/system/templates/selfservice/va_ssnew/help/customer/locale/en-US/portal/554400000001018/content/554400000331115/VA-Pamphlet-VAP26-7-Chapter-04-Credit-Underwriting-20260825" },
      checkedAt: checkedFrom(path), note: "VA's monthly residual income guideline by state (through its region), family size, and loan amount ($79,999 and below, or $80,000 and above). Family sizes 6 and 7 add the chapter's amount per member over five; VA counts no one past seven. VA reduces these by 5% for active duty or retired service members, or when the borrower will use nearby military facilities; screening applies that with the field vaResidualReduction. Territories other than Puerto Rico aren't in VA's region key.",
      amountsCents: amounts });
  }
}
