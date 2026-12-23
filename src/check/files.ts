/**
 * The file checker: the integration checker's twin for before anything is deployed. Given the JSON documents a lender,
 * broker, bank, insurer or managed host means to publish (a manifest, provider profile, institution, licenses, people,
 * products, quotes, signed records, vouches), it says, check by check, what a registry, router or agent would make of
 * them. It reads nothing from the network and runs the same in the browser as on the command line.
 *
 *  1. Each document's type, from its discriminating fields (or `opts.type`), then its schema, with exact field paths,
 *     fields the schema doesn't know, its schemaVersion, and the package's own rule checks.
 *  2. What the role it's for needs to ship (lender, broker, bank or credit union, insurance carrier or agency, managed
 *     host), from the role the documents show or `opts.role`, using only facts the schemas define. Where the spec
 *     requires something, a gap fails; where it's silent, the check only warns.
 *  3. Across documents: a product's institution is the one given, records are signed by a key in the given manifest,
 *     licenses cover the states a profile serves, and so on.
 *  4. With `opts.regulatory`, the opt-in US regulatory rules (src/rules/usRegulatory.ts), as warnings with their sources.
 *  5. A sample screen of each product against a few canned anonymous scenarios (sampleScenarios.ts), for information.
 *
 * Every check passes, fails, warns or is skipped, in the integration checker's shape, so both render alike.
 */
import type { z } from "zod";
import { ROOTS } from "../roots";
import type { Check, CheckStatus } from "./integration";
import { checkPublish, keysFromManifest, hostFromManifest, recordIdOf, namespaceOf, type PublishedRecordT } from "../protocol/registry";
import { Vouch, verifyVouch, underHostDomain } from "../protocol/vouch";
import { PQ_REQUIRED_FROM } from "../protocol/signatures";
import { recordKeyFieldIssues } from "../protocol/jwkCheck";
import { hasLivePqKey } from "../protocol/keyPinning";
import type { RecordKey } from "../protocol/registryRecords";
type RecordKeyT = z.infer<typeof RecordKey>;
import { licenseIssues, type InstitutionT, type LicenseT } from "../core/institution";
import { ruleIssues } from "../engine/ruleCheck";
import { SCHEMA_VERSION, SINCE_0_50, writtenFor } from "../core/primitives";
import { regulatoryIssues, quoteRegulatoryIssues } from "../rules/usRegulatory";
import { screenFinancingProduct } from "../engine/evaluate";
import { screenDepositProduct } from "../engine/deposits";
import { screenInsuranceProduct } from "../engine/insurance";
import { guidelineIssues } from "../engine/guidelines";
import { checkReferences, REGISTRY } from "../extensions/attributeRegistry";
import type { QuestionSetT } from "../extensions/questionSets";
import type { LimitTableT } from "../core/limits";
import type { GuidelineT } from "../core/guideline";
import type { Manifest } from "../protocol/protocol";
import type { ProviderProfile } from "../protocol/providers";
import type { PersonProfileT } from "../protocol/people";
import type { RelationshipT } from "../protocol/relationships";
import type { FinancingProductT } from "../core/financingProduct";
import type { DepositProduct } from "../core/depositProduct";
import type { InsuranceProduct } from "../extensions/insurance";
import type { Quote } from "../core/quote";
import type { MessageT } from "../core/messages";
import { sampleScenariosFor, SAMPLE_DEFAULT_STATE, SAMPLE_STATES } from "./sampleScenarios";

export type { CheckStatus } from "./integration";
/** A check, as the integration checker reports one. `file` names the document it's about; `info` marks a sample screen, never a verdict. */
export type FileCheck = Check & { file?: string; info?: true };
/** The roles a set of documents can be checked for. */
export const FILE_ROLES = ["lender", "broker", "bank_or_credit_union", "insurance_carrier_or_agency", "managed_host", "data_publisher"] as const;   // data_publisher 0.77.0
export type FileRole = (typeof FILE_ROLES)[number];
/** A document to check: its name (a file name, or "pasted"), and its JSON as text or already parsed. */
export type FileInput = { name: string; content: unknown; type?: string };
export type VerifyFilesOptions = {
  /** The type of every document, instead of detecting it: a schema name such as provider-profile, or manifest or vouch. */
  type?: string;
  /** The role to check for, instead of detecting it. */
  role?: FileRole;
  /** Also run the opt-in US regulatory rules, as warnings. */
  regulatory?: boolean;
  /** Sample screens of each product (on unless false). */
  samples?: boolean;
  /** The time records are judged at: signatures, key windows, licenses. Now by default. */
  now?: string;
  /** Question sets for screening insurance products (the registry's own: registryData's QUESTION_SETS). */
  questionSets?: QuestionSetT[];
  /** Published loan limits, for products whose amounts refer to them; without them such a sample asks for the limit. */
  limits?: LimitTableT[];
  /** Guidelines a product may follow (basedOn). */
  guidelines?: GuidelineT[];
};
export type FilesReport = {
  checkedAt: string;
  documents: { name: string; type: string; id?: string }[];
  roles: FileRole[];
  summary: Record<CheckStatus, number>;
  checks: FileCheck[];
};

type ManifestT = z.infer<typeof Manifest>;
type ProfileT = z.infer<typeof ProviderProfile>;
type DepositT = z.infer<typeof DepositProduct>;
type InsuranceT = z.infer<typeof InsuranceProduct>;
type QuoteT = z.infer<typeof Quote>;

/** Names a type is known by on the command line, besides its schema name. */
const ALIASES: Record<string, string> = { manifest: "protocol-manifest", profile: "provider-profile", person: "person-profile", product: "financing-product", envelope: "published-record" };
/** How a type is named in a report. */
const LABEL: Record<string, string> = {
  "protocol-manifest": "PFP manifest", "provider-profile": "provider profile", institution: "institution", license: "license", "person-profile": "person profile",
  relationship: "relationship", "financing-product": "financing product", "deposit-product": "deposit product", "insurance-product": "insurance product", "down-payment-assistance": "down payment assistance program",
  quote: "quote", "published-record": "published record", vouch: "vouch", scenario: "scenario",
};
const label = (t: string) => LABEL[t] ?? t;
const INSURANCE_LINES = ["homeowners", "condo", "renters", "landlord", "flood", "earthquake", "umbrella", "auto", "boat", "title", "annuity"];
const DEPOSIT_TYPES = ["checking", "savings", "money_market", "cd"];
const INSURANCE_KINDS = ["insurer", "captive_agency", "independent_agency", "insurance_broker", "managing_general_agent", "wholesale_broker", "agency_network"];
const AGENCY_KINDS = INSURANCE_KINDS.filter((k) => k !== "insurer");
/** An institution kind that's always a mortgage company: the quote schema requires these to carry an NMLS id. */
const MORTGAGE_COMPANIES = ["independent_mortgage_bank", "mortgage_broker"];

type Doc = { name: string; type: string; raw: unknown; data?: unknown; ok: boolean; via?: string };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const has = (o: Record<string, unknown>, ...k: string[]) => k.every((x) => o[x] !== undefined);

/**
 * A document's type from its discriminating fields: the fields only that record carries. When none match, the one
 * schema it passes, if exactly one does; otherwise undefined.
 */
export function detectType(v: unknown): string | undefined {
  if (!isObj(v)) return undefined;
  if (v.protocol === "personal-finance" && (has(v, "capabilities") || has(v, "recordKeys"))) return "protocol-manifest";   // 0.67.0: a manifest may only publish keys
  if (typeof v.kind === "string" && has(v, "record", "signature", "publisherId")) return "published-record";
  if (has(v, "hostPublisherId", "method", "publisherId")) return "vouch";
  if (isObj(v.holder) && has(v, "state", "type", "number")) return "license";
  if (has(v, "principalId", "agentId", "kind")) return "relationship";
  if (has(v, "accepts", "delivery", "responseChannels")) return "provider-profile";
  if (has(v, "legalName", "charter")) return "institution";
  if (has(v, "role", "institutionId", "activeFrom") && typeof v.name === "string") return "person-profile";
  if (["estimate", "indicative", "provider_quote"].includes(String(v.kind)) && has(v, "headline", "provider")) return "quote";
  if (has(v, "extension", "collateral", "terms")) return "financing-product";
  if (has(v, "accountType", "rate", "insurance")) return "deposit-product";
  if (has(v, "form", "amount", "pairsWith")) return "down-payment-assistance";
  if (typeof v.line === "string" && has(v, "market")) return "insurance-product";
  if (has(v, "family", "asOf", "geo") && !has(v, "headline")) return "scenario";
  // the record id says what some records are: a profile's derived id, a license's
  const passes = Object.entries(ROOTS).filter(([, r]) => r.schema.safeParse(v).success).map(([n]) => n);
  return passes.length === 1 ? passes[0] : undefined;
}

/** Keys present in the input but dropped by the schema: fields it doesn't know, which a reader ignores. */
function droppedKeys(input: unknown, output: unknown, path = ""): string[] {
  if (Array.isArray(input) && Array.isArray(output)) return input.flatMap((x, i) => droppedKeys(x, output[i], `${path}[${i}]`));
  if (isObj(input) && isObj(output)) return Object.entries(input).flatMap(([k, v]) =>
    k in output ? droppedKeys(v, output[k], path ? `${path}.${k}` : k) : v === undefined ? [] : [path ? `${path}.${k}` : k]);
  return [];
}

/** Whether version a is later than b (x.y.z). */
const later = (a: string, b: string) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
const pathOf = (p: readonly PropertyKey[]) => p.length ? p.map((s) => typeof s === "number" ? `[${s}]` : String(s)).join(".").replace(/\.\[/g, "[") : "(root)";
const list = (xs: string[], max = 6) => xs.length <= max ? xs.join("; ") : `${xs.slice(0, max).join("; ")}; and ${xs.length - max} more`;
/** A kind with its article, in words: "an independent mortgage bank". */
const an = (kind: string) => { const w = kind.replace(/_/g, " "); return `${/^[aeiou]/.test(w) ? "an" : "a"} ${w}`; };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const hostname = (url: string) => { try { return new URL(url).hostname; } catch { return undefined; } };
const onDomain = (url: string, domain: string) => { try { const u = new URL(url); return u.protocol === "https:" && (u.hostname === domain || u.hostname.endsWith(`.${domain}`)); } catch { return false; } };
const stateCodes = (geo: { include?: { kind: string; code?: string }[] } | undefined) => (geo?.include ?? []).filter((g) => g.kind === "state" && g.code).map((g) => g.code!);
/** The state to run sample screens in: a state the product includes, else the default or the first state it doesn't exclude. */
function sampleState(geo: { include?: { kind: string; code?: string }[]; exclude?: { kind: string; code?: string }[] } | undefined): string {
  const out = new Set((geo?.exclude ?? []).filter((g) => g.kind === "state" && g.code).map((g) => g.code!));
  return stateCodes(geo).find((c) => !out.has(c)) ?? [SAMPLE_DEFAULT_STATE, ...SAMPLE_STATES].find((c) => !out.has(c)) ?? SAMPLE_DEFAULT_STATE;
}
const jwkKey = (j: Record<string, unknown>) => j.kty === "AKP" ? `AKP:${j.pub}` : `EC:${j.x}:${j.y}`;

/** Reads the inputs into documents: JSON text parsed, an array taken as one document per element. */
function expand(files: unknown, opts: VerifyFilesOptions, add: (c: FileCheck) => void): Doc[] {
  const inputs: FileInput[] = (Array.isArray(files) ? files : [files]).map((f, i) =>
    isObj(f) && "content" in f && Object.keys(f).every((k) => ["name", "content", "type"].includes(k)) ? { name: String(f.name ?? `document ${i + 1}`), content: f.content, type: f.type as string | undefined }
      : { name: typeof f === "string" ? `pasted ${i + 1}` : `document ${i + 1}`, content: f });
  const docs: Doc[] = [];
  const take = (name: string, v: unknown, forced: string | undefined) => {
    if (Array.isArray(v)) { v.forEach((x, i) => take(`${name}[${i}]`, x, forced)); return; }
    const wanted = forced ? ALIASES[forced] ?? forced : undefined;
    const type = wanted ?? detectType(v);
    if (!type) { add({ id: `type:${name}`, file: name, title: `${name}: what it is`, status: "fail", detail: "it isn't a record this checker recognizes; say which with --type (for example provider-profile or manifest)" }); return; }
    if (type !== "vouch" && !(type in ROOTS)) { add({ id: `type:${name}`, file: name, title: `${name}: what it is`, status: "fail", detail: `${forced} isn't a record type: use a schema name such as provider-profile, financing-product or manifest` }); return; }
    docs.push({ name, type, raw: v, ok: false });
  };
  for (const f of inputs) {
    let v = f.content;
    if (typeof v === "string") {
      try { v = JSON.parse(v); } catch (e) { add({ id: `json:${f.name}`, file: f.name, title: `${f.name}: JSON`, status: "fail", detail: `it isn't JSON: ${e instanceof Error ? e.message : String(e)}` }); continue; }
    }
    take(f.name, v, f.type ?? opts.type);
  }
  return docs;
}

/**
 * Checks a set of documents before they're deployed, and reports each check. `files` is one document or several: each
 * a parsed object, JSON text, or { name, content } with content either. A JSON array is one document per element.
 */
export function verifyFiles(files: unknown, opts: VerifyFilesOptions = {}): FilesReport {
  const now = opts.now ?? new Date().toISOString(), today = now.slice(0, 10);
  const checks: FileCheck[] = [];
  const add = (c: FileCheck) => { checks.push(c); };
  const docs = expand(files, opts, add);

  // ---- 1. each document: its schema, unknown fields, schemaVersion, and the package's rule checks
  for (let i = 0; i < docs.length; i++) {
    const d = docs[i];
    const schema = d.type === "vouch" ? Vouch : ROOTS[d.type].schema;
    const input = d.type === "vouch" && isObj(d.raw) ? (({ signature: _s, cosignatures: _c, ...rest }) => rest)(d.raw) : d.raw;
    const r = schema.safeParse(input);
    const id = isObj(d.raw) ? (typeof d.raw.id === "string" ? d.raw.id : d.type === "provider-profile" || d.type === "license" ? recordIdOf(d.type, d.raw) || undefined : undefined) : undefined;
    const what = `${label(d.type)}${id ? ` ${id}` : ""}${d.via ? ` (signed in ${d.via})` : ""}`;
    if (!r.success) {
      const issues = r.error.issues.map((x) => `${pathOf(x.path)}: ${x.message}`);
      add({ id: `schema:${d.name}`, file: d.name, title: `${d.name}: schema`, status: "fail", detail: `not a valid ${label(d.type)}, with ${plural(issues.length, "problem")}: ${list(issues, 8)}` });
      continue;
    }
    d.data = r.data; d.ok = true;
    const version = isObj(d.raw) && typeof d.raw.schemaVersion === "string" ? d.raw.schemaVersion : undefined;
    const versioned = "schemaVersion" in ((schema as unknown as { shape?: object }).shape ?? {});
    add({ id: `schema:${d.name}`, file: d.name, title: `${d.name}: schema`, status: "pass", detail: `a valid ${what}${version ? `, written for ${version}` : ""}` });
    const dropped = droppedKeys(input, r.data);
    if (dropped.length) add({ id: `fields:${d.name}`, file: d.name, title: `${d.name}: fields the schema knows`, status: "warn",
      detail: `${plural(dropped.length, "field")} the ${label(d.type)} schema doesn't define, so readers ignore ${dropped.length === 1 ? "it" : "them"} (misspelled?): ${list(dropped, 10)}` });
    // 0.96.4: in a manifest's keys, a misspelt window field (valid_until) fails: dropped, it leaves a retired key valid
    if (d.type === "protocol-manifest" && isObj(d.raw)) {
      const raw = d.raw as Record<string, unknown>, host = isObj(raw.host) ? (raw.host as Record<string, unknown>).keys : undefined;
      const misspelt = [...recordKeyFieldIssues(raw.recordKeys).misspelt, ...recordKeyFieldIssues(raw.deliveryKeys, "deliveryKeys").misspelt, ...recordKeyFieldIssues(host, "host.keys").misspelt];
      if (misspelt.length) add({ id: `keyfields:${d.name}`, file: d.name, title: `${d.name}: record key fields`, status: "fail", detail: list(misspelt, 6) });
    }
    if (versioned) {
      if (!version) add({ id: `version:${d.name}`, file: d.name, title: `${d.name}: schemaVersion`, status: "warn", detail: "no schemaVersion: it's judged by the earliest rules (writers should always set it; VERSIONING.md)" });
      else if (later(version, SCHEMA_VERSION)) add({ id: `version:${d.name}`, file: d.name, title: `${d.name}: schemaVersion`, status: "warn", detail: `written for ${version}, later than this checker's ${SCHEMA_VERSION}: it's read as far as ${SCHEMA_VERSION} knows it, and rules added since aren't checked` });
    }
    // rule checks the schemas don't run themselves, and references to the attribute registry
    if (d.type === "insurance-product") {
      const p = d.data as InsuranceT, issues = ruleIssues(p.rules, "rules", writtenFor(p.schemaVersion, SINCE_0_50), p.schemaVersion ?? "");
      if (issues.length) add({ id: `rules:${d.name}`, file: d.name, title: `${d.name}: rules`, status: "fail", detail: list(issues) });
    }
    if (["financing-product", "deposit-product", "insurance-product"].includes(d.type)) {
      const family = d.type === "financing-product" ? "financing" : d.type === "deposit-product" ? "deposit" : "insurance";
      const p = d.data as { rules?: unknown[]; questionnaire?: unknown };
      const refs = checkReferences(REGISTRY, family, p.rules as never, p.questionnaire as never);
      const wrongFamily = refs.filter((x) => !x.message.startsWith("unknown attribute")), unknown = refs.filter((x) => x.message.startsWith("unknown attribute"));
      if (wrongFamily.length) add({ id: `attributes:${d.name}`, file: d.name, title: `${d.name}: attributes`, status: "fail", detail: list(wrongFamily.map((x) => `${x.path}: ${x.message}`)) });
      if (unknown.length) add({ id: `attributes-unknown:${d.name}`, file: d.name, title: `${d.name}: attributes`, status: "warn",
        detail: `not in the attribute registry (registry/attributes.json); a namespaced x_ attribute of your own is fine once registered: ${list(unknown.map((x) => `${x.path}: ${x.message}`))}` });
    }
    if (d.type === "financing-product" && (d.data as FinancingProductT).basedOn) {
      const p = d.data as FinancingProductT, g = opts.guidelines?.find((x) => x.id === p.basedOn!.guidelineId);
      if (!g) add({ id: `guideline:${d.name}`, file: d.name, title: `${d.name}: guideline`, status: "skip", detail: `it follows ${p.basedOn!.guidelineId}, which isn't one of the guidelines this check has` });
      else { const issues = guidelineIssues(p, g); add({ id: `guideline:${d.name}`, file: d.name, title: `${d.name}: guideline`, status: issues.length ? "fail" : "pass", detail: issues.length ? list(issues) : `follows ${g.id} version ${g.version}` }); }
    }
    // a published record's own record is checked as what it is, and takes part in the checks across documents
    if (d.type === "published-record") {
      const p = d.data as PublishedRecordT;
      docs.splice(i + 1, 0, { name: `${d.name} › record`, type: p.kind, raw: p.record, ok: false, via: d.name });
    }
  }

  // ---- what was given
  const ok = (t: string) => docs.filter((d) => d.ok && d.type === t);
  const manifests = ok("protocol-manifest") as (Doc & { data: ManifestT })[];
  const institutions = ok("institution") as (Doc & { data: InstitutionT })[];
  const profiles = ok("provider-profile") as (Doc & { data: ProfileT })[];
  const licenses = ok("license").map((d) => d.data as LicenseT);
  const people = ok("person-profile") as (Doc & { data: PersonProfileT })[];
  const relationships = ok("relationship").map((d) => d.data as RelationshipT);
  const financing = ok("financing-product") as (Doc & { data: FinancingProductT })[];
  const depositDocs = ok("deposit-product") as (Doc & { data: DepositT })[];
  const insurance = ok("insurance-product") as (Doc & { data: InsuranceT })[];
  const quotes = ok("quote") as (Doc & { data: QuoteT })[];
  const envelopes = ok("published-record") as (Doc & { data: PublishedRecordT })[];
  const vouches = docs.filter((d) => d.type === "vouch" && d.ok);
  const products = [...financing, ...depositDocs, ...insurance] as (Doc & { data: { id: string; institutionId: string; geo?: { include?: { kind: string; code?: string }[] } } })[];
  const knownIds = new Set<string>([...institutions.map((d) => d.data.id), ...profiles.map((d) => d.data.institutionId), ...manifests.flatMap((d) => d.data.publisher.institutionId ? [d.data.publisher.institutionId] : [])]);
  const instById = (id: string) => institutions.find((d) => d.data.id === id)?.data;
  const manifestFor = (inst: string) => manifests.find((m) => m.data.publisher.institutionId === inst)?.data;

  // ---- 2. roles: given, or from what the documents show
  const roles = new Set<FileRole>(), why: string[] = [];
  const role = (r: FileRole, because: string) => { if (!roles.has(r)) why.push(`${r.replace(/_/g, " ")} (${because})`); roles.add(r); };
  const mortgageWork = profiles.some((p) => p.data.accepts.some((a) => a.verticals.includes("mortgage"))) || financing.some((p) => p.data.extension.vertical === "mortgage")
    || quotes.some((q) => q.data.detail.family === "financing" && (q.data.provider.role === "lender" || q.data.provider.role === "broker"));
  const depositWork = profiles.some((p) => p.data.accepts.some((a) => a.verticals.some((v) => DEPOSIT_TYPES.includes(v)))) || depositDocs.length > 0;
  const insuranceWork = profiles.some((p) => p.data.accepts.some((a) => a.verticals.some((v) => INSURANCE_LINES.includes(v)))) || insurance.length > 0;
  if (opts.role) role(opts.role, "as asked");
  else {
    for (const { data: i } of institutions) {
      if (i.kind === "bank" || i.kind === "credit_union") { role("bank_or_credit_union", `${i.id} is ${an(i.kind)}`); if (mortgageWork) role("lender", `${i.id} lends mortgages`); }
      else if (i.kind === "independent_mortgage_bank" || i.kind === "nonbank_lender") role("lender", `${i.id} is ${an(i.kind)}`);
      else if (i.kind === "mortgage_broker") role("broker", `${i.id} is a mortgage broker`);
      else if (INSURANCE_KINDS.includes(i.kind)) role("insurance_carrier_or_agency", `${i.id} is ${an(i.kind)}`);
      else if (i.kind === "data_publisher") role("data_publisher", `${i.id} is a data publisher`);
    }
    for (const { data: q } of quotes) {
      if (q.provider.role === "broker") role("broker", `quote ${q.id} is a broker's`);
      else if (q.provider.role === "lender") role("lender", `quote ${q.id} is a lender's`);
      else if (q.provider.role === "publisher") role("data_publisher", `quote ${q.id} is a data publisher's estimate`);
      else if (q.provider.role === "carrier" || q.provider.role === "agent") role("insurance_carrier_or_agency", `quote ${q.id} is ${q.provider.role === "agent" ? "an agent's" : "a carrier's"}`);
    }
    if (!roles.size) {
      if (depositWork) role("bank_or_credit_union", "deposit products or requests");
      if (insuranceWork) role("insurance_carrier_or_agency", "insurance products or requests");
      if (mortgageWork) role("lender", "mortgage products or requests");
    }
    if (vouches.length) role("managed_host", "it vouches for publishers");
  }
  add({ id: "role", title: "Role", status: roles.size ? "pass" : "skip", detail: roles.size ? `checked as ${why.join(", ")}${opts.role ? "" : "; pass a role to check as another"}` : "no role shows in these documents: give the institution record, or pass a role (lender, broker, bank_or_credit_union, insurance_carrier_or_agency, managed_host, data_publisher)" });

  /** The states a profile serves for some verticals; else the states the products name. */
  const servedStates = (verticals: (v: string) => boolean) => {
    const fromProfiles = profiles.flatMap((p) => p.data.accepts.filter((a) => a.verticals.some(verticals)).flatMap((a) => a.states));
    const fromProducts = products.filter((p) => verticals((p.data as { extension?: { vertical: string }; accountType?: string; line?: string }).extension?.vertical
      ?? (p.data as { line?: string }).line ?? (p.data as { accountType?: string }).accountType ?? "")).flatMap((p) => stateCodes(p.data.geo));
    return [...new Set(fromProfiles.length ? fromProfiles : fromProducts)].sort();
  };
  /** Licenses cover every state served, for one of the activities, or the institution has an exemption there (licenseIssues). */
  const licensed = (r: FileRole, inst: InstitutionT, activities: Parameters<typeof licenseIssues>[1][], states: string[], what: string) => {
    const id = `${r}:licenses:${inst.id}`, title = `Licensed where it serves (${inst.id})`;
    if (!states.length) { add({ id, title, status: "skip", detail: `no states to check: give the provider profile, or products that name their states` }); return; }
    const missing = states.filter((s) => activities.every((a) => licenseIssues(inst, a, s, today, licenses).length));
    const own = licenses.filter((l) => l.holder.institutionId === inst.id);
    if (!missing.length) add({ id, title, status: "pass", detail: `an active ${activities.join(" or ")} license or exemption in each state served: ${states.join(", ")}` });
    else if (!own.length) add({ id, title, status: "warn", detail: `no license records for ${inst.id} were given. Routers require an active ${activities.join(" or ")} license or exemption in each state a request is for (PROTOCOL.md section 14), so ${what} needs one in ${missing.join(", ")}` });
    else add({ id, title, status: "fail", detail: `no active ${activities.join(" or ")} license or exemption on ${today} in ${missing.join(", ")}, which it serves; routers won't send it requests there (PROTOCOL.md section 14)` });
  };
  const nmls = (r: FileRole, i: InstitutionT) => {
    const id = `${r}:nmls:${i.id}`, title = `Names its NMLS id (${i.id})`;
    const own = i.identifiers.find((x) => x.scheme === "nmls")?.value ?? i.exemptions.find((e) => e.registration?.system === "nmls")?.registration?.number;
    if (own) add({ id, title, status: "pass", detail: `NMLS ${own}` });
    else if (MORTGAGE_COMPANIES.includes(i.kind)) add({ id, title, status: "fail", detail: `${an(i.kind)} is identified by its NMLS id: its quotes must carry provider.nmlsId, and a registry operator checks it before approving the publisher (PROTOCOL.md section 11a). Add identifiers: [{ scheme: "nmls", value: "<digits>" }]` });
    else add({ id, title, status: "warn", detail: "no NMLS id: a quote that carries a Loan Estimate must give provider.nmlsId, and a registry operator checks it before approving the publisher (PROTOCOL.md section 11a)" });
  };
  const needInstitution = (r: FileRole, what: string) => add({ id: `${r}:institution`, title: `${what}: the institution record`, status: "skip", detail: "give the institution record to check what this role needs" });
  const relationshipsTo = (agent: string, kinds: string[]) => relationships.filter((x) => x.agentId === agent && kinds.includes(x.kind));
  const activeRel = (x: RelationshipT) => x.status === "active" && x.effectiveFrom <= today && (!x.expiresAt || x.expiresAt >= today);

  // lender
  if (roles.has("lender")) {
    const lenders = institutions.filter((d) => !["mortgage_broker", ...INSURANCE_KINDS].includes(d.data.kind));
    if (!lenders.length) needInstitution("lender", "Lender");
    for (const { data: i } of lenders) {
      if (mortgageWork || MORTGAGE_COMPANIES.includes(i.kind)) { nmls("lender", i); licensed("lender", i, ["mortgage_lender"], servedStates((v) => v === "mortgage"), "a mortgage lender"); }
      else add({ id: `lender:mortgage:${i.id}`, title: `Lending checks (${i.id})`, status: "skip", detail: "no mortgage products or requests: the license and NMLS checks here are for mortgage lending, the only lending whose license the schema names per vertical" });
    }
  }

  // broker
  if (roles.has("broker")) {
    const brokers = institutions.filter((d) => d.data.kind === "mortgage_broker");
    if (!brokers.length) needInstitution("broker", "Broker");
    for (const { data: i } of brokers) {
      nmls("broker", i);
      licensed("broker", i, ["mortgage_broker"], servedStates((v) => v === "mortgage"), "a mortgage broker");
      const rels = relationshipsTo(i.id, ["wholesale_approval", "correspondent"]), live = rels.filter(activeRel);
      const id = `broker:lenders:${i.id}`, title = `Names the lenders it brokers for (${i.id})`;
      if (!rels.length) add({ id, title, status: "warn", detail: "no wholesale_approval or correspondent relationship names it: a broker's quote names its lender of record (lenderOfRecordId), and each lender's approval is a relationship scoped by vertical and state (PROTOCOL.md section 10). Give the relationship records to check them" });
      else if (!live.length) add({ id, title, status: "fail", detail: `none of its ${plural(rels.length, "lender relationship")} is active on ${today}: ${rels.map((x) => `${x.principalId} (${x.status})`).join(", ")}` });
      else {
        const states = servedStates((v) => v === "mortgage"), uncovered = states.filter((s) => !live.some((x) => !x.scope.states || x.scope.states.includes(s)));
        add({ id, title, status: uncovered.length ? "warn" : "pass", detail: `approved by ${live.map((x) => `${x.principalId} (${x.kind}${x.scope.states ? `, ${x.scope.states.join(" ")}` : ""})`).join(", ")}${uncovered.length ? `; no active approval covers ${uncovered.join(", ")}, which it serves` : ""}` });
      }
    }
  }

  // bank or credit union
  if (roles.has("bank_or_credit_union")) {
    const banks = institutions.filter((d) => d.data.kind === "bank" || d.data.kind === "credit_union");
    if (!banks.length) needInstitution("bank_or_credit_union", "Bank or credit union");
    for (const { data: i } of banks) {
      const strict: CheckStatus = depositWork ? "fail" : "warn", di = i.depositInsurance;
      const id = `bank:deposit-insurance:${i.id}`, title = `States its deposit insurance (${i.id})`;
      if (!di || di.insurer === "none" || di.status !== "active") add({ id, title, status: strict, detail: `${!di ? "no depositInsurance" : di.insurer === "none" ? "depositInsurance says none" : `its ${di.insurer.toUpperCase()} insurance is ${di.status}`}: a deposit quote request goes only to banks insured by the FDIC and credit unions insured by the NCUA (PROTOCOL.md section 5)` });
      else if (di.insurer === "private_share_insurance") add({ id, title, status: "warn", detail: "private share insurance: deposit quote requests go only to banks insured by the FDIC and credit unions insured by the NCUA (PROTOCOL.md section 5), so it won't receive them" });
      else add({ id, title, status: "pass", detail: `${di.insurer.toUpperCase()}${di.certOrCharterNumber ? ` ${di.certOrCharterNumber}` : ""}, active, from ${di.source.replace(/_/g, " ")}, checked ${di.verifiedAt.slice(0, 10)}` });
      const scheme = i.kind === "bank" ? "fdic_cert" : "ncua_charter", ident = i.identifiers.find((x) => x.scheme === scheme);
      const iid = `bank:identifier:${i.id}`, ititle = `Carries its ${i.kind === "bank" ? "FDIC certificate" : "NCUA charter"} number (${i.id})`;
      if (!ident) add({ id: iid, title: ititle, status: strict, detail: `no ${scheme} identifier: routers deliver deposit requests only to a bank with an fdic_cert or a credit union with an ncua_charter identifier (src/protocol/router.ts)` });
      else if (di?.certOrCharterNumber && di.certOrCharterNumber !== ident.value) add({ id: iid, title: ititle, status: "warn", detail: `the ${scheme} identifier is ${ident.value}, but depositInsurance.certOrCharterNumber is ${di.certOrCharterNumber}` });
      else add({ id: iid, title: ititle, status: "pass", detail: `${scheme} ${ident.value}` });
    }
  }

  // insurance carrier or agency
  if (roles.has("insurance_carrier_or_agency")) {
    const firms = institutions.filter((d) => INSURANCE_KINDS.includes(d.data.kind));
    if (!firms.length) needInstitution("insurance_carrier_or_agency", "Insurance carrier or agency");
    for (const { data: i } of firms) {
      const carrier = i.kind === "insurer", scheme = carrier ? "naic" : "npn", ident = i.identifiers.find((x) => x.scheme === scheme);
      add({ id: `insurance:identifier:${i.id}`, title: `Carries its ${carrier ? "NAIC company code" : "NPN"} (${i.id})`, status: ident ? "pass" : "warn",
        detail: ident ? `${scheme} ${ident.value}` : `no ${scheme} identifier; the schema doesn't require one, but shoppers and agents look ${carrier ? "carriers" : "agencies"} up by it` });
      const activities: Parameters<typeof licenseIssues>[1][] = carrier ? ["insurance_company"]
        : i.kind === "insurance_broker" ? ["insurance_broker", "insurance_producer"] : i.kind === "managing_general_agent" ? ["managing_general_agent", "insurance_producer"] : ["insurance_producer"];
      licensed("insurance_carrier_or_agency", i, activities, servedStates((v) => INSURANCE_LINES.includes(v)), carrier ? "an insurer" : "an agency");
      if (!carrier) {
        const rels = relationshipsTo(i.id, ["carrier_appointment", "delegated_authority", "producer_agreement", "network_membership", "franchise"]), live = rels.filter(activeRel);
        const id = `insurance:carriers:${i.id}`, title = `Names its carriers (${i.id})`;
        if (!rels.length) add({ id, title, status: "warn", detail: "no carrier_appointment, delegated_authority, producer_agreement, network_membership or franchise relationship names it: a response quoting for a carrier names it (onBehalfOf, carrierId), and every hop from the carrier must be an active relationship (PROTOCOL.md section 14, Insurance distribution). Give the relationship records to check them" });
        else add({ id, title, status: live.length ? "pass" : "fail", detail: live.length ? `sells for ${live.map((x) => `${x.principalId} (${x.kind})`).join(", ")}` : `none of its ${plural(rels.length, "relationship")} is active on ${today}` });
      }
    }
    const agents = people.filter((p) => p.data.role === "agent");
    for (const { data: p, name } of agents) add({ id: `insurance:npn:${p.id}`, file: name, title: `Agent's NPN (${p.id})`, status: p.identifiers.some((x) => x.scheme === "npn") ? "pass" : "warn",
      detail: p.identifiers.some((x) => x.scheme === "npn") ? `npn:${p.identifiers.find((x) => x.scheme === "npn")!.value}` : "no npn identifier: a person's NPN is the public address that follows them between employers (PROTOCOL.md section 11a, People); the schema doesn't require it" });
  }

  // loan officers: their NMLS id, for any role
  for (const { data: p, name } of people.filter((x) => x.data.role === "loan_officer"))
    add({ id: `people:nmls:${p.id}`, file: name, title: `Loan officer's NMLS id (${p.id})`, status: p.identifiers.some((x) => x.scheme === "nmls") ? "pass" : "warn",
      detail: p.identifiers.some((x) => x.scheme === "nmls") ? `nmls:${p.identifiers.find((x) => x.scheme === "nmls")!.value}` : "no nmls identifier: a loan officer's NMLS id is the public address that follows them between employers (PROTOCOL.md section 11a, People); the schema doesn't require it" });
  // people's own licenses, when licenses were given at all
  if (licenses.length) for (const { data: p, name } of people.filter((x) => x.data.role === "loan_officer" || x.data.role === "agent")) {
    const own = licenses.filter((l) => l.holder.personId === p.id && l.status === "approved" && (!l.expiresAt || l.expiresAt >= today));
    add({ id: `people:licenses:${p.id}`, file: name, title: `Licensed to serve (${p.id})`, status: own.length ? "pass" : "warn",
      detail: own.length ? `active in ${[...new Set(own.map((l) => l.state))].sort().join(", ")}` : "no active license record for this person was given: a person responding for a provider holds an active license in the request's state (PROTOCOL.md section 10). The states a person may serve come from their licenses, not the profile" });
  }

  // data publisher (0.77.0): an institution record of its kind with its domain; no licenses, since it offers no product
  if (roles.has("data_publisher")) {
    const firms = institutions.filter((x) => x.data.kind === "data_publisher");
    if (!firms.length) needInstitution("data_publisher", "Data publisher");
    for (const { data: i } of firms) add({ id: `data_publisher:${i.id}`, title: `${i.id}: a data publisher's institution record`, status: i.domain ? "pass" : "fail",
      detail: i.domain ? `names its domain, ${i.domain}, where its manifest publishes its record keys` : "a data publisher names its domain, where its manifest publishes the keys its records are signed with (PROTOCOL.md section 11a)" });
  }

  // managed host
  if (roles.has("managed_host")) {
    if (!vouches.length && !manifests.some((m) => m.data.host)) add({ id: "host:documents", title: "Managed host: what to check", status: "skip", detail: "give a vouch, or a publisher's manifest that names you as its managed host (host)" });
    for (const v of vouches) {
      const raw = v.raw as Record<string, unknown>, vd = v.data as z.infer<typeof Vouch>;
      const hostManifest = manifestFor(vd.hostPublisherId), hostDomain = hostManifest ? hostname(hostManifest.publisher.url) : instById(vd.hostPublisherId)?.domain;
      const id = `host:vouch:${v.name}`, title = `${v.name}: the vouch for ${vd.publisherId}`;
      const problems = [
        ...(namespaceOf(vd.publisherId) === namespaceOf(vd.hostPublisherId) ? [] : [`${vd.publisherId} isn't in the host's namespace (${namespaceOf(vd.hostPublisherId)}:); a vouched party is registered in its host's namespace (PROTOCOL.md section 11a)`]),
        ...(vd.manifestHost && hostDomain && !underHostDomain(vd.manifestHost, hostDomain) ? [`manifestHost ${vd.manifestHost} isn't a subdomain of the host's domain ${hostDomain}`] : []),
      ];
      if (!hostManifest?.recordKeys?.length) add({ id, title, status: problems.length ? "fail" : "skip", detail: problems.length ? list(problems) : `give the host's own manifest (publisher.institutionId ${vd.hostPublisherId}) to verify the vouch's signature` });
      else {
        const sig = verifyVouch(raw, keysFromManifest(hostManifest.recordKeys), now);
        add({ id, title, status: sig.length || problems.length ? "fail" : "pass", detail: sig.length || problems.length ? list([...sig, ...problems]) : `signed by ${vd.hostPublisherId} with a listed key, ${vd.method.replace(/_/g, " ")}${vd.manifestHost ? `, served at ${vd.manifestHost}` : ""}` });
      }
      // the party's own manifest, when given, names it and the host as its managed host
      const party = manifestFor(vd.publisherId);
      if (party && hostDomain) add({ id: `host:party:${vd.publisherId}`, title: `${vd.publisherId}'s manifest names its host`, status: party.host?.domain === hostDomain ? "pass" : "fail",
        detail: party.host?.domain === hostDomain ? `names ${hostDomain} as its managed host` : `the vouched party's manifest must name the host as its managed host (PROTOCOL.md section 11a); it names ${party.host?.domain ?? "none"}, not ${hostDomain}` });
    }
  }
  // a manifest naming a managed host, whatever the role: the host signs with keys of its own
  for (const m of manifests.filter((x) => x.data.host)) {
    const h = m.data.host!, own = new Map((m.data.recordKeys ?? []).map((k) => [jwkKey(k.jwk as Record<string, unknown>), k.kid]));
    const shared = h.keys.filter((k) => own.has(jwkKey(k.jwk as Record<string, unknown>)));
    add({ id: `host:keys:${m.name}`, file: m.name, title: `${m.name}: host keys apart from the publisher's`, status: shared.length ? "warn" : "pass",
      detail: shared.length ? `host key${shared.length === 1 ? "" : "s"} ${shared.map((k) => `${k.kid} is the same key as record key ${own.get(jwkKey(k.jwk as Record<string, unknown>))}`).join("; ")}: what the host signs then can't be told from what the publisher signs. The spec forbids only a shared kid; use separate keys`
        : `${plural(h.keys.length, "host key")}, none sharing a kid or key with the publisher's ${plural(m.data.recordKeys?.length ?? 0, "record key")}; the host may sign ${h.kinds.join(", ")}` });
    if (h.validUntil && Date.parse(h.validUntil) <= Date.parse(now)) add({ id: `host:grant:${m.name}`, file: m.name, title: `${m.name}: the host's grant`, status: "warn", detail: `the grant to ${h.domain} ended at ${h.validUntil}: nothing more it signs is accepted` });
  }

  // ---- 3. across documents
  const cross = (id: string, title: string, status: CheckStatus, detail: string, file?: string) => add({ id: `cross:${id}`, title, status, detail, ...(file ? { file } : {}) });
  for (const p of products) {
    const inst = p.data.institutionId;
    if (knownIds.size && !knownIds.has(inst)) cross(`institution:${p.name}`, `${p.name}: its institution`, "fail", `it names ${inst}, but the institution, profile or manifest given is ${[...knownIds].join(", ")}; a registry refuses a record that belongs to another institution`, p.name);
    else if (knownIds.size) cross(`institution:${p.name}`, `${p.name}: its institution`, "pass", `${inst}, as given`, p.name);
    const pubs = manifests.flatMap((m) => m.data.publisher.institutionId ? [m.data.publisher.institutionId] : []);
    if (pubs.length && !pubs.some((x) => namespaceOf(x) === namespaceOf(p.data.id))) cross(`namespace:${p.name}`, `${p.name}: in the publisher's namespace`, "fail", `${p.data.id} isn't in the namespace of the publisher given (${pubs.map((x) => `${namespaceOf(x)}:`).join(", ")}); a registry refuses it (PROTOCOL.md section 11a)`, p.name);
  }
  for (const pr of profiles) {
    if (institutions.length && !institutions.some((i) => i.data.id === pr.data.institutionId)) cross(`profile:${pr.name}`, `${pr.name}: its institution`, "fail", `the profile is for ${pr.data.institutionId}, but the institution given is ${institutions.map((i) => i.data.id).join(", ")}`, pr.name);
    // a hosted profile's webhooks are https on its domain or its managed host's (section 11)
    const inst = instById(pr.data.institutionId), m = manifestFor(pr.data.institutionId);
    if (pr.data.hostedBy === "provider" && inst?.domain) {
      const hooks = [pr.data.delivery.webhook?.url, ...(pr.data.routes ?? []).flatMap((r) => r.channels.flatMap((c) => c.kind === "webhook" ? [c.url] : []))].filter((u): u is string => !!u);
      const off = hooks.filter((u) => !onDomain(u, inst.domain!) && !(m?.host && onDomain(u, m.host.domain)));
      if (hooks.length) cross(`webhooks:${pr.name}`, `${pr.name}: webhooks on its domain`, off.length ? "fail" : "pass", off.length
        ? `${off.join(", ")} ${off.length === 1 ? "isn't" : "aren't"} https on ${inst.domain}${m?.host ? ` or ${m.host.domain}` : ""}: a router refuses a hosted profile that points events anywhere else (PROTOCOL.md section 11)` : `every webhook is https on ${inst.domain}${m?.host ? ` or ${m.host.domain}` : ""}`, pr.name);
    }
  }
  for (const m of manifests) {
    // 0.68.0: every signature is hybrid. Judged separately for the publisher's own keys and its managed host's (0.70.0):
    // a host's ML-DSA key doesn't let the publisher sign its institution record or a keyChange. Only keys valid now count.
    const lists: [string, RecordKeyT[]][] = [...(m.data.recordKeys?.length ? [["its record keys", m.data.recordKeys] as [string, RecordKeyT[]]] : []), ...(m.data.host ? [[`its managed host ${m.data.host.domain}'s keys`, m.data.host.keys] as [string, RecordKeyT[]]] : [])];
    if (lists.length) {
      const missing = lists.filter(([, keys]) => !hasLivePqKey(keys, now)).map(([label]) => label);
      cross(`pq:${m.name}`, `${m.name}: a post-quantum key`, missing.length ? "fail" : "pass", missing.length
        ? `no ML-DSA-65 or ML-DSA-87 key valid now in ${missing.join(" or ")}: from ${PQ_REQUIRED_FROM}, a signature by ES256 alone is refused, so nothing signed with them would verify. Add an AKP key (generateMlDsa in the package) and cosign with it (PROTOCOL.md section 11a)`
        : `${lists.map(([label]) => label).join(" and ")} include an ML-DSA key valid now, so records can be signed hybrid`, m.name);
    }
    const pub = m.data.publisher.institutionId;
    if (!pub) continue;
    if (institutions.length && !instById(pub)) cross(`manifest:${m.name}`, `${m.name}: its institution`, "fail", `the manifest publishes as ${pub}, but the institution given is ${institutions.map((i) => i.data.id).join(", ")}; a router refuses a manifest for another institution (PROTOCOL.md section 11)`, m.name);
    if (profiles.length && !profiles.some((p) => p.data.institutionId === pub)) cross(`manifest-profile:${m.name}`, `${m.name}: its profile`, "fail", `the manifest publishes as ${pub}, but the profile given is for ${profiles.map((p) => p.data.institutionId).join(", ")}`, m.name);
    const inst = instById(pub);
    if (inst?.domain) {
      const served = inst.manifestHost ?? inst.domain, at = hostname(m.data.publisher.url);
      const urls = [["profile", m.data.profile], ["records", m.data.records]].filter((x): x is [string, string] => !!x[1]);
      const off = urls.filter(([, u]) => !onDomain(u, inst.domain!));
      cross(`domain:${m.name}`, `${m.name}: on the institution's domain`, off.length ? "fail" : at && (at === inst.domain || at.endsWith(`.${inst.domain}`)) ? "pass" : "warn",
        off.length ? `${off.map(([k, u]) => `${k} ${u}`).join(", ")} ${off.length === 1 ? "isn't" : "aren't"} https on ${inst.domain}: a router or registry refuses a profile or records hosted on another domain (PROTOCOL.md sections 11 and 11a)`
          : `served from https://${served}/.well-known/personal-finance.json${at && at !== inst.domain && !at.endsWith(`.${inst.domain}`) ? `; publisher.url is on ${at}, not ${inst.domain}` : ""}`, m.name);
    }
  }
  for (const p of people) if (institutions.length && !instById(p.data.institutionId))
    cross(`person:${p.name}`, `${p.name}: the employer`, "fail", `the profile names ${p.data.institutionId} as the employer, but the institution given is ${institutions.map((i) => i.data.id).join(", ")}; the employer publishes and signs it`, p.name);
  for (const l of ok("license")) {
    const h = (l.data as LicenseT).holder;
    if (h.institutionId && knownIds.size && !knownIds.has(h.institutionId)) cross(`license:${l.name}`, `${l.name}: its holder`, "fail", `the license is ${h.institutionId}'s, not ${[...knownIds].join(", ")}'s; a registry refuses a license that isn't its publisher's (PROTOCOL.md section 11a)`, l.name);
    if (h.personId && people.length && !people.some((p) => p.data.id === h.personId)) cross(`license:${l.name}`, `${l.name}: its holder`, "warn", `the license is for ${h.personId}, who isn't among the person profiles given`, l.name);
  }
  for (const q of quotes) {
    const d = q.data, inst = instById(d.provider.institutionId);
    if (knownIds.size && !knownIds.has(d.provider.institutionId)) cross(`quote:${q.name}`, `${q.name}: its provider`, "warn", `the quote is from ${d.provider.institutionId}, not ${[...knownIds].join(", ")}`, q.name);
    const nm = inst?.identifiers.find((x) => x.scheme === "nmls")?.value;
    if (nm && d.provider.nmlsId && nm !== d.provider.nmlsId) cross(`quote-nmls:${q.name}`, `${q.name}: the provider's NMLS id`, "fail", `provider.nmlsId is ${d.provider.nmlsId}, but ${inst!.id}'s NMLS id is ${nm}`, q.name);
    if (inst && inst.kind !== d.provider.kindAtQuote) cross(`quote-kind:${q.name}`, `${q.name}: the provider's kind`, "warn", `provider.kindAtQuote is ${d.provider.kindAtQuote}, but ${inst.id} is ${an(inst.kind)}`, q.name);
    if (d.productId && products.length && !products.some((p) => p.data.id === d.productId)) cross(`quote-product:${q.name}`, `${q.name}: its product`, "warn", `it prices ${d.productId}, which isn't among the products given`, q.name);
    const principal = d.lenderOfRecordId ?? d.carrierId;
    if (principal && principal !== d.provider.institutionId && relationships.length && !relationships.some((x) => x.principalId === principal && x.agentId === d.provider.institutionId && activeRel(x)))
      cross(`quote-principal:${q.name}`, `${q.name}: backed by a relationship`, "fail", `it quotes for ${principal}, but no active relationship from ${principal} to ${d.provider.institutionId} was given; one must cover the request (PROTOCOL.md section 10)`, q.name);
  }
  for (const dp of depositDocs) {
    const inst = instById(dp.data.institutionId), di = inst?.depositInsurance;
    if (di && dp.data.insurance.structure === "direct" && dp.data.insurance.insurer !== di.insurer)
      cross(`deposit-insurance:${dp.name}`, `${dp.name}: its insurer`, "warn", `the product says ${dp.data.insurance.insurer}, but ${inst!.id}'s deposit insurance is ${di.insurer}`, dp.name);
  }
  // signatures: each published record as a registry would check it, against the given manifest's keys (or managed host)
  for (const e of envelopes) {
    const m = manifestFor(e.data.publisherId), id = `signature:${e.name}`, title = `${e.name}: signed by the publisher`;
    if (!m) { cross(id, title, "skip", `give ${e.data.publisherId}'s manifest to verify the signature against its record keys`, e.name); continue; }
    const domain = instById(e.data.publisherId)?.domain ?? hostname(m.publisher.url) ?? "";
    const r = checkPublish(e.raw, (pid) => pid === e.data.publisherId ? { publisherId: pid, domain, keys: keysFromManifest(m.recordKeys ?? []), host: hostFromManifest(m.host), domainVerified: true } : undefined, now);
    cross(id, title, r.ok ? "pass" : "fail", r.ok ? `${e.data.kind} ${recordIdOf(e.data.kind, e.data.record)}, signed ${e.data.host ? `by the managed host ${e.data.host}` : "with a listed record key"}, in ${namespaceOf(e.data.publisherId)}:, and valid` : list(r.issues), e.name);
  }
  // the same record given twice, differently
  const byId = new Map<string, Doc[]>();
  for (const d of docs.filter((x) => x.ok && isObj(x.raw) && typeof (x.raw as { id?: unknown }).id === "string")) { const k = `${d.type}:${(d.raw as { id: string }).id}`; byId.set(k, [...(byId.get(k) ?? []), d]); }
  for (const [k, ds] of byId) if (ds.length > 1 && new Set(ds.map((d) => JSON.stringify(d.raw))).size > 1)
    cross(`duplicate:${k}`, `${k.split(":").slice(1).join(":")}: given more than once`, "warn", `${ds.map((d) => d.name).join(" and ")} differ: a registry keeps the one with the higher meta.version`);

  // ---- 4. US regulatory rules, opt-in
  if (opts.regulatory) {
    let flagged = 0;
    for (const p of financing) for (const r of regulatoryIssues(p.data, today)) { flagged++; add({ id: `regulatory:${p.name}:${r.ruleId}`, file: p.name, title: `${p.name}: ${r.ruleId}`, status: "warn", detail: `${r.message}. Source: ${r.source} (${r.reviewStatus.replace(/_/g, " ")})` }); }
    for (const q of quotes) for (const r of quoteRegulatoryIssues(q.data, today)) { flagged++; add({ id: `regulatory:${q.name}:${r.ruleId}`, file: q.name, title: `${q.name}: ${r.ruleId}`, status: "warn", detail: `${r.message}. Source: ${r.source} (${r.reviewStatus.replace(/_/g, " ")})` }); }
    if (!flagged) add({ id: "regulatory", title: "US regulatory rules", status: financing.length || quotes.length ? "pass" : "skip", detail: financing.length || quotes.length ? `no rule in force on ${today} flags the ${plural(financing.length, "financing product")} and ${plural(quotes.length, "quote")} given. These rules are opt-in reference checks, not a compliance determination` : "no financing products or quotes to check" });
  }

  // ---- 5. sample screens, for information
  if (opts.samples !== false) for (const p of products) {
    const fam = p.type === "financing-product" ? "financing" : p.type === "deposit-product" ? "deposit" : "insurance";
    const data = p.data as unknown as FinancingProductT & DepositT & InsuranceT;
    const vertical = fam === "financing" ? data.extension.vertical : fam === "deposit" ? data.accountType : data.line;
    const state = sampleState(p.data.geo);
    for (const s of sampleScenariosFor({ family: fam, vertical, termMonths: fam === "deposit" ? data.cd?.termMonths : undefined })) {
      const scenario = { id: `sample:${s.key}`, asOf: today, ...s.scenario, geo: { state } };
      let ev: { decision: string; messages: MessageT[] };
      try {
        ev = fam === "financing" ? screenFinancingProduct(data, { scenario, limits: opts.limits })
          : fam === "deposit" ? screenDepositProduct(data, { scenario }) : screenInsuranceProduct(data, { scenario }, opts.questionSets ?? []);
      } catch (e) { add({ id: `sample:${p.name}:${s.key}`, file: p.name, info: true, title: `${p.name}, sample: ${s.label}`, status: "skip", detail: `the screen didn't run: ${e instanceof Error ? e.message : String(e)}` }); continue; }
      const blocking = ev.messages.filter((m) => m.type === "error" && m.severity === "blocking").map((m) => m.content);
      const asks = [...new Set(ev.messages.filter((m) => m.code === "eligibility.needs_field" || m.code === "eligibility.limit_unknown").map((m) => m.field ?? m.content))];
      add({ id: `sample:${p.name}:${s.key}`, file: p.name, info: true, title: `${p.name}, sample: ${s.label} in ${state}`, status: ev.decision === "eligible" ? "pass" : "skip",
        detail: ev.decision === "eligible" ? "eligible" : ev.decision === "needs_info" ? `needs info: ${list(asks, 8)}` : `ineligible: ${list(blocking, 4)}` });
    }
  }

  return {
    checkedAt: now,
    documents: docs.map((d) => ({ name: d.name, type: d.type, ...(isObj(d.raw) && typeof d.raw.id === "string" ? { id: d.raw.id } : {}) })),
    roles: [...roles],
    summary: { pass: checks.filter((c) => c.status === "pass" && !c.info).length, fail: checks.filter((c) => c.status === "fail").length, warn: checks.filter((c) => c.status === "warn").length, skip: checks.filter((c) => c.status === "skip" && !c.info).length },
    checks,
  };
}
