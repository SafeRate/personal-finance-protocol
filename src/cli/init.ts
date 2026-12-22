/**
 * pfp init (0.94.0), after pfp keygen: writes a new publisher's first two files, the manifest (personal-finance.json, served at
 * /.well-known/personal-finance.json) and its institution record (institution.json), from what it's told, so a company
 * goes from installing the package to a passing `pfp check --file` in a couple of minutes.
 *
 *   pfp init --role <role> --domain <domain> --publisher-id <namespace:id> --name "<legal name>" --keys <keys.public.json> [options]
 *
 * It writes only what it's told or what follows from it. Facts only the company knows (its NMLS id, its charter, its
 * deposit insurance) are flags, required for the roles that need them; it never fills one in. It refuses to replace a
 * file unless --force, and checks what it wrote with the file check before it finishes.
 *
 * Next steps are the kit's: sign the institution record, publish the records list, and register on staging.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SCHEMA_VERSION } from "../core/primitives";
import { Institution } from "../core/institution";
import { Manifest } from "../protocol/protocol";
import { RecordKey } from "../protocol/registryRecords";
import { verifyFiles } from "../check/files";

/**
 * The roles init scaffolds for: the file check's roles a company starts as (a managed host is set up with its
 * partners), and from 0.95.0 a signing service, whose manifest only publishes keys: no institution, no records.
 */
export const INIT_ROLES = ["lender", "broker", "bank_or_credit_union", "insurance_carrier_or_agency", "data_publisher", "signing_service"] as const;
export type InitRole = (typeof INIT_ROLES)[number];

export type InitOptions = {
  /** publisherId is required for every role but signing_service. */
  role: InitRole; domain: string; publisherId?: string; name: string;
  /** The institution's kind when the role's default isn't it (a credit union, an independent agency, …). */
  kind?: string;
  nmls?: string; naic?: string; fdicCert?: string; ncuaCharter?: string;
  /** The charter's type and who grants it (a state agency, OCC, NCUA); a lender's or broker's charter type is nonbank. */
  charter?: string; charterAuthority?: string;
  /** The manifest's recordKeys: the public keys `pfp keygen --public-out` wrote. Required. */
  recordKeys: unknown[];
  /** When the institution's facts were checked: now by default. */
  now?: string;
};

const DEFAULT_KIND: Record<InitRole, string> = {
  lender: "independent_mortgage_bank", broker: "mortgage_broker", bank_or_credit_union: "bank",
  insurance_carrier_or_agency: "insurer", data_publisher: "data_publisher", signing_service: "",
};

/** The files init writes (a signing service's is the manifest alone), or what's missing or wrong in what it was told. */
export function scaffold(o: InitOptions): { ok: true; manifest: Record<string, unknown>; institution?: Record<string, unknown> } | { ok: false; issues: string[] } {
  const issues: string[] = [];
  const keysOnly = o.role === "signing_service";
  if (!(INIT_ROLES as readonly string[]).includes(o.role)) issues.push(`--role is one of ${INIT_ROLES.join(", ")}`);
  if (!/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(o.domain ?? "")) issues.push("--domain is the company's domain, lowercase, without https:// (for example acme-lending.com)");
  if ((!keysOnly || o.publisherId !== undefined) && !/^[a-z0-9][a-z0-9-]*:[A-Za-z0-9._-]+$/.test(o.publisherId ?? "")) issues.push("--publisher-id is <namespace>:<id>, the namespace being the company's own (for example acme:institution)");
  if (!o.name?.trim()) issues.push("--name is the institution's legal name, as its regulator lists it");
  if (!Array.isArray(o.recordKeys) || !o.recordKeys.length) issues.push("--keys is the public key file pfp keygen --public-out wrote: make keys first (the kit's keys.md), since the manifest is how a registry learns them");
  const mortgage = o.role === "lender" || o.role === "broker";
  if (mortgage && !/^\d{1,10}$/.test(o.nmls ?? "")) issues.push(`a ${o.role} gives its NMLS id: --nmls <digits>`);
  if (o.nmls !== undefined && !/^\d{1,10}$/.test(o.nmls)) issues.push("--nmls is digits only");
  if (o.role !== "data_publisher" && !keysOnly && !o.charterAuthority?.trim()) issues.push("--charter-authority names who charters or licenses the institution (a state agency, OCC or NCUA)");
  if (o.role === "bank_or_credit_union") {
    if (!o.charter) issues.push("a bank or credit union gives its charter type: --charter national_bank, state_member_bank, state_nonmember_bank, federal_savings, state_savings, federal_credit_union or state_credit_union");
    if (!o.fdicCert === !o.ncuaCharter) issues.push("a bank gives --fdic-cert, a credit union --ncua-charter (one of them)");
  }
  if (issues.length) return { ok: false, issues };

  // a signing service: a manifest that only publishes keys (PROTOCOL section 1, from 0.67.0)
  if (keysOnly) {
    // --publisher-id is optional here: give it to register with a registry, which files a publisher (and its key
    // changes, pfp keychange --publisher-id) under publisher.institutionId
    const manifest = { protocol: "personal-finance", schemaVersion: SCHEMA_VERSION, publisher: { name: o.name.trim(), url: `https://${o.domain}`, ...(o.publisherId ? { institutionId: o.publisherId } : {}) }, capabilities: [], recordKeys: o.recordKeys };
    const man = Manifest.safeParse(manifest);
    if (!man.success) issues.push(...man.error.issues.map((i) => `manifest ${i.path.join(".") || "(record)"}: ${i.message}`));
    o.recordKeys.forEach((k, i) => { const r = RecordKey.safeParse(k); if (!r.success) issues.push(`--keys entry ${i}: ${r.error.issues[0]?.message} (give the file pfp keygen --public-out wrote)`); });
    return issues.length ? { ok: false, issues } : { ok: true, manifest };
  }

  const now = o.now ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const kind = o.kind ?? (o.role === "bank_or_credit_union" && o.ncuaCharter ? "credit_union" : DEFAULT_KIND[o.role]);
  const identifiers = [
    ...(o.nmls ? [{ scheme: "nmls", value: o.nmls }] : []),
    ...(o.fdicCert ? [{ scheme: "fdic_cert", value: o.fdicCert }] : []),
    ...(o.ncuaCharter ? [{ scheme: "ncua_charter", value: o.ncuaCharter }] : []),
    ...(o.naic ? [{ scheme: "naic", value: o.naic }] : []),
  ];
  const institution: Record<string, unknown> = {
    id: o.publisherId!, schemaVersion: SCHEMA_VERSION, legalName: o.name.trim(), kind, identifiers,
    ...(o.role === "data_publisher" ? {} : { charter: { type: o.charter ?? "nonbank", charteringAuthority: o.charterAuthority!.trim() } }),
    ...(o.fdicCert || o.ncuaCharter ? { depositInsurance: { insurer: o.fdicCert ? "fdic" : "ncua", certOrCharterNumber: o.fdicCert ?? o.ncuaCharter, status: "active", source: "self_reported", verifiedAt: now } } : {}),
    domain: o.domain, website: `https://${o.domain}`,
  };
  const base = `https://${o.domain}`;
  const manifest: Record<string, unknown> = {
    protocol: "personal-finance", schemaVersion: SCHEMA_VERSION,
    publisher: { name: o.name.trim(), url: base, institutionId: o.publisherId },
    // none yet: a capability is listed once its API is served, with its bindings and auth (PROTOCOL section 3). A
    // manifest that publishes keys and records needs none, and a registry reads it as it is.
    capabilities: [],
    recordKeys: o.recordKeys,
    records: `${base}/pfp/records.json`,
    ...(o.role === "data_publisher" ? {} : { profile: `${base}/pfp/profile.json` }),
  };

  const inst = Institution.safeParse(institution), man = Manifest.safeParse(manifest);
  if (!inst.success) issues.push(...inst.error.issues.map((i) => `institution ${i.path.join(".") || "(record)"}: ${i.message}`));
  if (!man.success) issues.push(...man.error.issues.map((i) => `manifest ${i.path.join(".") || "(record)"}: ${i.message}`));
  o.recordKeys.forEach((k, i) => { const r = RecordKey.safeParse(k); if (!r.success) issues.push(`--keys entry ${i}: ${r.error.issues[0]?.message} (give the file pfp keygen --public-out wrote)`); });
  return issues.length ? { ok: false, issues } : { ok: true, manifest, institution };
}

export async function main(args: string[]): Promise<void> {
  const value = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const usage = (why: string[]) => {
    console.error(`${why.join("\n")}\n\nusage: pfp init --role <${INIT_ROLES.join("|")}> --domain <domain> --publisher-id <namespace:id> --name "<legal name>" --keys <keys.public.json>
       pfp init --role signing_service --domain <domain> --name "<name>" --keys <keys.public.json> [--publisher-id <namespace:id>]   (keys only: no institution record, no records)
                [--nmls <id>] [--charter <type>] [--charter-authority "<agency>"] [--fdic-cert <n> | --ncua-charter <n>] [--naic <n>]
                [--kind <institution kind>] [--out <dir>] [--force]`);
    process.exit(2);
  };
  if (!args.length) usage(["pfp init writes a new publisher's manifest and institution record (a signing service's manifest alone, with --role signing_service)."]);
  const keysFile = value("--keys");
  let recordKeys: unknown[] | undefined;
  if (keysFile) {
    try { recordKeys = JSON.parse(readFileSync(keysFile, "utf8")); } catch (e) { usage([`--keys: can't read ${keysFile} as JSON: ${e instanceof Error ? e.message : String(e)}`]); }
    if (!Array.isArray(recordKeys)) usage([`--keys: ${keysFile} isn't a JSON array of record keys (pfp keygen --public-out writes one)`]);
  }
  const s = scaffold({
    role: value("--role") as InitRole, domain: value("--domain")!, publisherId: value("--publisher-id")!, name: value("--name")!,
    kind: value("--kind"), nmls: value("--nmls"), naic: value("--naic"), fdicCert: value("--fdic-cert"), ncuaCharter: value("--ncua-charter"),
    charter: value("--charter"), charterAuthority: value("--charter-authority"), recordKeys: recordKeys ?? [],
  });
  if (!s.ok) usage(s.issues);
  const ok = s as Extract<typeof s, { ok: true }>;

  const dir = value("--out") ?? ".", force = args.includes("--force");
  const files: [string, unknown][] = [[join(dir, "personal-finance.json"), ok.manifest], ...(ok.institution ? [[join(dir, "institution.json"), ok.institution] as [string, unknown]] : [])];
  const there = files.filter(([f]) => existsSync(f)).map(([f]) => f);
  if (there.length && !force) { console.error(`${there.join(" and ")} already ${there.length > 1 ? "exist" : "exists"}; pfp init doesn't replace a file without --force`); process.exit(1); }

  // check before writing, so a failing scaffold leaves nothing behind
  const role = value("--role") as InitRole;
  const report = verifyFiles(files.map(([f, content]) => ({ name: f, content })), role === "signing_service" ? {} : { role });
  const failed = report.checks.filter((c) => c.status === "fail");
  if (failed.length) { console.error(`pfp init made files the file check refuses, which is a bug in pfp init:\n${failed.map((c) => `  ${c.title}: ${c.detail}`).join("\n")}`); process.exit(1); }

  mkdirSync(dir, { recursive: true });
  for (const [f, content] of files) writeFileSync(f, `${JSON.stringify(content, null, 2)}\n`);
  console.log(`wrote ${files.map(([f]) => f).join(" and ")} (the file check: ${report.summary.pass} passed, ${report.summary.warn} warnings, 0 failed)
next:
  - serve personal-finance.json at https://${(ok.manifest.publisher as { url: string }).url.slice(8)}/.well-known/personal-finance.json
${ok.institution ? `  - sign institution.json as a published record and serve your records at ${String(ok.manifest.records)}\n` : "  - sign evidence with the keys it lists; rotate them with pfp keychange\n"}  - check it all with pfp check --file ${files.map(([f]) => f).join(" --file ")}, then pfp check ${(ok.manifest.publisher as { url: string }).url.slice(8)} once it's live`);
}
