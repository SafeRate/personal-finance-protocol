/**
 * The file checker (src/check/files.ts): type detection, a fictional lender's records passing, each role's checks,
 * mismatches across documents, regulatory warnings only when asked, sample screens, the command line's exit code, and
 * the browser bundle: it builds, imports nothing from node, and verifies signatures with no node Buffer present.
 *
 * Every institution here is fictional, in the example: namespace, with an obviously fake NMLS id.
 */
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { generateKeyPairSync } from "node:crypto";
import { verifyFiles, detectType, type FilesReport, type FileCheck } from "../src/check/files";
import { sampleScenariosFor } from "../src/check/sampleScenarios";
import { signRecord } from "../src/protocol/registry";
import { signVouch } from "../src/protocol/vouch";
import { generateMlDsa } from "../src/protocol/signatures";
import { Scenario } from "../src/core/shopper";
import { QUESTION_SETS } from "../src/registryData";
import { buildCheckBundle } from "../scripts/build-check-bundle";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const fixture = (f: string, name?: string) => structuredClone((name ? load(f).valid.find((c: { name: string }) => c.name === name) : load(f).valid[0]).record);
const NOW = "2026-12-02T12:00:00Z";
const find = (r: FilesReport, prefix: string) => r.checks.filter((c) => c.id.startsWith(prefix));
const statusOf = (r: FilesReport, prefix: string) => find(r, prefix).map((c) => c.status);
const show = (cs: FileCheck[]) => JSON.stringify(cs.map((c) => `${c.status} ${c.id}: ${c.detail}`));

// ---- a fictional lender's records
const INST = "example:inst_harbor_lending", D = "harborlending.example";
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pub = publicKey.export({ format: "jwk" }) as { x: string; y: string };
const ecJwk = (k: { x: string; y: string }) => ({ kty: "EC", crv: "P-256", x: k.x, y: k.y });
const lenderPq = generateMlDsa("ML-DSA-65"), LENDER_PQ = [{ key: lenderPq.secretKey, kid: "rk-pq-1" }];   // 0.68.0: every record is hybrid
const institution = () => ({ id: INST, schemaVersion: "0.65.0", legalName: "Example Harbor Lending LLC", kind: "independent_mortgage_bank", identifiers: [{ scheme: "nmls", value: "0000099" }],
  charter: { type: "nonbank", charteringAuthority: "State LLC" }, domain: D });
const manifest = (over: object = {}) => ({ ...fixture("protocol-manifest.json"), schemaVersion: "0.65.0", publisher: { name: "Example Harbor Lending", url: `https://${D}`, institutionId: INST },
  recordKeys: [{ kid: "rk-1", jwk: ecJwk(pub) }, { kid: "rk-pq-1", jwk: lenderPq.jwk }], profile: `https://${D}/pfp/profile.json`, records: `https://${D}/pfp/records.json`, ...over });
const profile = () => ({ ...fixture("provider-profile.json"), schemaVersion: "0.65.0", institutionId: INST, hostedBy: "provider",
  accepts: [{ requestType: "quote_request", verticals: ["mortgage"], purposes: ["purchase"], states: ["IL", "IN"] }],
  delivery: { webhook: { url: `https://api.${D}/hooks`, signing: "standard-webhooks" }, fallback: { email: [`quotes@${D}`] } } });
const license = (state: string) => ({ schemaVersion: "0.65.0", holder: { institutionId: INST }, state, regulator: `${state} regulator`, type: "mortgage_lender", number: `${state}-0001`,
  status: "approved", source: "nmls_consumer_access", verifiedAt: "2026-11-30T00:00:00Z", expiresAt: "2027-12-31" });
const product = (over: object = {}) => ({ ...fixture("financing-product.json", "wholesaleConforming"), id: "example:harbor-conforming-30", institutionId: INST, ...over });
const officer = () => ({ ...fixture("person-profile.json"), id: "example:harbor-lo-1", institutionId: INST });
const signed = (record: object, kind = "financing-product", key = privateKey, kid = "rk-1", also = LENDER_PQ) => signRecord({ kind, record, publisherId: INST, publishedAt: "2026-12-01T00:00:00Z" } as never, key, kid, also);
const lenderSet = () => [institution(), manifest(), profile(), license("IL"), license("IN"), product(), officer(), signed(product({ id: "example:harbor-fha-30" }))];
const run = (files: unknown, opts: Parameters<typeof verifyFiles>[1] = {}) => verifyFiles(files, { now: NOW, questionSets: QUESTION_SETS, ...opts });

// ---- 1. type detection
{
  const cases: [string, unknown][] = [["protocol-manifest", manifest()], ["provider-profile", profile()], ["institution", institution()], ["license", license("IL")],
    ["person-profile", officer()], ["relationship", fixture("relationship.json")], ["financing-product", product()], ["deposit-product", fixture("deposit-product.json")],
    ["insurance-product", fixture("insurance-product.json")], ["quote", fixture("quote.json")], ["published-record", signed(product())], ["scenario", fixture("scenario.json")],
    ["vouch", signVouch({ publisherId: "example:lo_pat", hostPublisherId: "example:inst_host", method: "in_person", checkedAt: NOW, acceptLicense: "CC-BY-4.0" }, privateKey, "rk-1")]];
  const wrong = cases.filter(([t, v]) => detectType(v) !== t);
  report(!wrong.length, "type detection: each record type is told from its own fields", wrong.map(([t, v]) => `${t} → ${detectType(v)}`).join(", "));
  const forced = run([{ name: "p.json", content: { ...profile(), accepts: [] } }], { type: "provider-profile" });
  report(forced.documents[0].type === "provider-profile" && statusOf(forced, "schema:")[0] === "fail" && find(forced, "schema:")[0].detail.includes("accepts"), "type detection: --type overrides, and a problem names its path", show(forced.checks));
  report(run({ name: "x.json", content: { hello: "world" } }).checks.some((c) => c.id.startsWith("type:") && c.status === "fail"), "type detection: an unrecognized document fails, saying to pass --type");
  report(run({ name: "x.json", content: "{ not json" }).checks.some((c) => c.id.startsWith("json:") && c.status === "fail"), "type detection: text that isn't JSON fails");
  const arr = run({ name: "all.json", content: JSON.stringify(lenderSet()) });
  report(arr.documents.length === lenderSet().length + 1, "a JSON array is one document per element (and a published record adds its record)", `${arr.documents.length}`);
}

// ---- 2. a coherent set passes
{
  const r = run(lenderSet());
  report(r.summary.fail === 0, "a fictional lender's manifest, profile, institution, licenses, products, person and signed record pass", show(r.checks.filter((c) => c.status === "fail")));
  report(r.roles.join() === "lender" && statusOf(r, "lender:nmls").join() === "pass" && statusOf(r, "lender:licenses").join() === "pass" && statusOf(r, "cross:signature").join() === "pass"
    && statusOf(r, "cross:webhooks").join() === "pass" && statusOf(r, "cross:domain").join() === "pass", "the lender's role, NMLS id, licenses, signature, webhooks and domain each pass", show(r.checks.filter((c) => !c.info)));
  const unknown = run([{ ...institution(), nmlsNumber: "1" }]);
  report(statusOf(unknown, "fields:").join() === "warn" && find(unknown, "fields:")[0].detail.includes("nmlsNumber"), "a field the schema doesn't define warns, by name");
  const noVersion = run([{ ...institution(), schemaVersion: undefined }]), future = run([{ ...institution(), schemaVersion: "0.99.0" }]);
  report(statusOf(noVersion, "version:").join() === "warn" && statusOf(future, "version:").join() === "warn", "a missing or newer schemaVersion warns");
}

// ---- 3. roles
{
  // lender
  const noNmls = run([{ ...institution(), identifiers: [] }, profile()]);
  report(statusOf(noNmls, "lender:nmls").join() === "fail", "lender: a mortgage company without an NMLS id fails");
  const noLicenses = run([institution(), profile()]), oneState = run([institution(), profile(), license("IL")]);
  report(statusOf(noLicenses, "lender:licenses").join() === "warn" && statusOf(oneState, "lender:licenses").join() === "fail" && find(oneState, "lender:licenses")[0].detail.includes("IN"),
    "lender: no licenses given warns; licenses given that miss a served state fail, naming it", show([...find(noLicenses, "lender:licenses"), ...find(oneState, "lender:licenses")]));
  // broker
  const L = load("licenses.json"), broker = structuredClone(L.institutions.find((i: { id: string }) => i.id === "example:inst_chicago_broker"));
  const brokerProfile = { ...profile(), institutionId: broker.id, hostedBy: "registry", accepts: [{ requestType: "quote_request", verticals: ["mortgage"], states: ["IL"] }] };
  const rel = fixture("relationship.json", "wholesaleApproval");
  const b0 = run([broker, brokerProfile]), b1 = run([broker, brokerProfile, rel]), b2 = run([broker, brokerProfile, { ...rel, status: "terminated" }]);
  report(b0.roles.includes("broker") && statusOf(b0, "broker:lenders").join() === "warn" && statusOf(b1, "broker:lenders").join() === "pass" && statusOf(b2, "broker:lenders").join() === "fail",
    "broker: no lender relationship warns, an active one passes, only a terminated one fails", show([...find(b0, "broker:"), ...find(b1, "broker:lenders"), ...find(b2, "broker:lenders")]));
  report(statusOf(b1, "broker:nmls").join() === "pass" && statusOf(run([{ ...broker, identifiers: [] }]), "broker:nmls").join() === "fail", "broker: an NMLS id passes; none fails");
  // bank or credit union
  const bank = fixture("institution.json", "firstBank"), cu = fixture("institution.json", "prairieCu"), cd = { ...fixture("deposit-product.json", "bankCd"), institutionId: bank.id, id: "example:firstbank-cd" };
  const k0 = run([bank, cd]), k1 = run([{ ...bank, identifiers: bank.identifiers.filter((i: { scheme: string }) => i.scheme !== "fdic_cert") }, cd]), k2 = run([cu]);
  report(statusOf(k0, "bank:deposit-insurance").join() === "pass" && statusOf(k0, "bank:identifier").join() === "pass", "bank: FDIC insurance and its certificate number pass", show(find(k0, "bank:")));
  report(statusOf(k1, "bank:identifier").join() === "fail", "bank: offering deposits without an fdic_cert identifier fails (routers deliver deposit requests by it)");
  report(statusOf(k2, "bank:deposit-insurance").join() === "warn", "credit union: private share insurance warns: deposit requests go only to FDIC- and NCUA-insured institutions", show(find(k2, "bank:")));
  // insurance agency
  const agency = structuredClone(L.institutions.find((i: { id: string }) => i.id === "example:inst_lakeside_agency"));
  const appointment = { ...fixture("relationship.json", "wholesaleApproval"), id: "example:rel-carrier-lakeside", principalId: "example:inst_prairie_mutual", agentId: agency.id, kind: "carrier_appointment", scope: { verticals: ["homeowners"], states: ["IL"] } };
  const agent = { ...fixture("person-profile.json", "formerAgentWithSameDigitsAsAnNmlsId"), id: "example:lakeside-agent", institutionId: agency.id, identifiers: [], activeUntil: undefined };
  const i0 = run([agency, agent]), i1 = run([agency, appointment]);
  report(i0.roles.includes("insurance_carrier_or_agency") && statusOf(i0, "insurance:carriers").join() === "warn" && statusOf(i1, "insurance:carriers").join() === "pass",
    "agency: no carrier named warns; an active appointment passes", show([...find(i0, "insurance:"), ...find(i1, "insurance:carriers")]));
  report(statusOf(i0, "insurance:npn").join() === "warn" && statusOf(i0, "insurance:identifier").join() === "pass", "agency: an agent without an NPN warns (the spec doesn't require one); the agency's NPN passes");
  // managed host
  const HOST = "example:inst_host", host = generateKeyPairSync("ec", { namedCurve: "P-256" }), hostJwk = ecJwk(host.publicKey.export({ format: "jwk" }) as { x: string; y: string });
  const hostManifest = { ...manifest(), publisher: { name: "Example Host", url: "https://host.example", institutionId: HOST }, recordKeys: [{ kid: "h-1", jwk: hostJwk }], profile: undefined, records: undefined };
  const vouch = signVouch({ publisherId: "example:lo_pat", hostPublisherId: HOST, method: "nmls_verified", nmlsId: "0000098", checkedAt: NOW, acceptLicense: "CC-BY-4.0", manifestHost: "pat.hosted.host.example" }, host.privateKey, "h-1");
  const partyManifest = (hostDomain: string) => ({ ...manifest(), publisher: { name: "Example Pat", url: "https://pat.hosted.host.example", institutionId: "example:lo_pat" }, recordKeys: undefined, profile: undefined, records: undefined,
    host: { name: "Example Host", domain: hostDomain, keys: [{ kid: "hk-1", jwk: hostJwk }], kinds: ["financing-product", "provider-profile"] } });
  const m0 = run([hostManifest, vouch, partyManifest("host.example")]);
  report(m0.roles.includes("managed_host") && statusOf(m0, "host:vouch").join() === "pass" && statusOf(m0, "host:party").join() === "pass" && statusOf(m0, "host:keys").join() === "pass",
    "managed host: a vouch signed with the host's key, a party naming it, and separate keys pass", show(find(m0, "host:")));
  const m1 = run([hostManifest, { ...vouch, method: "in_person" }]), m2 = run([hostManifest, signVouch({ ...vouch, publisherId: "acme:lo_pat", signature: undefined } as never, host.privateKey, "h-1")]);
  report(statusOf(m1, "host:vouch").join() === "fail" && statusOf(m2, "host:vouch").join() === "fail" && find(m2, "host:vouch")[0].detail.includes("namespace"),
    "managed host: a vouch changed after signing, or for a party outside the host's namespace, fails", show([...find(m1, "host:vouch"), ...find(m2, "host:vouch")]));
  const m3 = run([hostManifest, vouch, partyManifest("other.example")]);
  report(statusOf(m3, "host:party").join() === "fail", "managed host: a vouched party's manifest naming another host fails");
  const sameKey = run([{ ...manifest(), host: { name: "Example Host", domain: "host.example", keys: [{ kid: "hk-1", jwk: ecJwk(pub) }], kinds: ["financing-product"] } }], { role: "managed_host" });
  report(statusOf(sameKey, "host:keys").join() === "warn", "managed host: a host key that's the publisher's own record key under another kid warns", show(find(sameKey, "host:")));
  // a role given overrides
  report(run([institution()], { role: "broker" }).roles.join() === "broker", "a role given overrides the one the documents show");
}

// ---- 4. across documents
{
  const other = run([institution(), product({ institutionId: "example:inst_someone_else" })]);
  report(statusOf(other, "cross:institution").join() === "fail", "across: a product naming another institution fails");
  const ns = run([manifest(), product({ id: "acme:harbor-conforming-30" })]);
  report(statusOf(ns, "cross:namespace").join() === "fail", "across: a product outside the publisher's namespace fails");
  const s = signed(product()), tampered = { ...s, record: { ...s.record, programName: "changed after signing" } };
  const stranger = generateKeyPairSync("ec", { namedCurve: "P-256" });
  report(statusOf(run([manifest(), tampered]), "cross:signature").join() === "fail" && statusOf(run([manifest(), signed(product(), "financing-product", stranger.privateKey, "rk-1")]), "cross:signature").join() === "fail",
    "across: a record changed after signing, or signed with a key the manifest doesn't list, fails");
  report(statusOf(run([s]), "cross:signature").join() === "skip", "across: without the publisher's manifest, the signature check is skipped and says why");
  const pq = generateMlDsa("ML-DSA-65");
  const hybrid = signRecord({ kind: "financing-product", record: product(), publisherId: INST, publishedAt: "2026-12-01T00:00:00Z" } as never, privateKey, "rk-1", [{ key: pq.secretKey, kid: "pq-1" }]);
  const pqManifest = manifest({ recordKeys: [{ kid: "rk-1", jwk: ecJwk(pub) }, { kid: "pq-1", jwk: pq.jwk, required: true }] });
  report(statusOf(run([pqManifest, hybrid]), "cross:signature").join() === "pass" && statusOf(run([pqManifest, signed(product(), "financing-product", privateKey, "rk-1", [])]), "cross:signature").join() === "fail",
    "across: a hybrid ES256 and ML-DSA record passes; ES256 alone fails once ML-DSA is required");
  report(statusOf(run([manifest(), signed(product(), "financing-product", privateKey, "rk-1", [])], { now: "2026-12-04T00:00:00Z" }), "cross:signature").join() === "fail",
    "across: from 0.68.0, ES256 alone fails even where no key is marked required");
  const offHook = run([institution(), { ...profile(), delivery: { webhook: { url: "https://hooks.elsewhere.example/x", signing: "standard-webhooks" }, fallback: { email: [] } } }]);
  report(statusOf(offHook, "cross:webhooks").join() === "fail", "across: a hosted profile's webhook off the institution's domain fails");
  report(statusOf(run([institution(), manifest({ publisher: { name: "X", url: `https://${D}`, institutionId: "example:inst_other" } })]), "cross:manifest").join() === "fail", "across: a manifest for another institution fails");
  report(statusOf(run([institution(), manifest({ profile: "https://cdn.elsewhere.example/p.json" })]), "cross:domain").join() === "fail", "across: a manifest pointing its profile off the domain fails");
  report(statusOf(run([institution(), { ...license("IL"), holder: { institutionId: "example:inst_other" } }]), "cross:license").join() === "fail", "across: a license held by another institution fails");
  const quote = { ...fixture("quote.json"), provider: { ...fixture("quote.json").provider, institutionId: INST, role: "broker", kindAtQuote: "mortgage_broker", nmlsId: "0000099" }, lenderOfRecordId: "example:inst_wholesale" };
  const q = run([institution(), fixture("relationship.json", "employment"), quote]);
  report(statusOf(q, "cross:quote-principal").join() === "fail", "across: a quote for a lender with no relationship to it, when relationships are given, fails", show(find(q, "cross:quote")));
}

// ---- 5. US regulatory rules, only when asked
{
  const bad = load("regulatory.json").find((c: { name: string }) => c.name === "badFhaResidency").record;
  const off = run([bad]), on = run([bad], { regulatory: true });
  const flagged = find(on, "regulatory:");
  report(!find(off, "regulatory").length, "regulatory: nothing runs unless asked");
  report(flagged.length > 0 && flagged.every((c) => c.status === "warn") && flagged.some((c) => c.id.includes("us.fha.residency") && c.detail.includes("Source:")),
    "regulatory: asked, a product that conflicts with a rule warns, with the rule's id and source", show(flagged));
  report(statusOf(run([product()], { regulatory: true }), "regulatory").join() === "pass", "regulatory: a product no rule flags passes");
}

// ---- 6. sample screens
{
  const scenarios = (["financing:mortgage", "financing:auto", "financing:personal", "financing:card", "financing:sba", "deposit:cd", "deposit:savings", "insurance:homeowners", "insurance:auto", "insurance:condo"] as const)
    .flatMap((k) => { const [family, vertical] = k.split(":") as ["financing" | "deposit" | "insurance", string]; return sampleScenariosFor({ family, vertical, termMonths: 12 }); });
  const badScenarios = scenarios.filter((s) => !Scenario.safeParse({ id: `sample:${s.key}`, asOf: "2026-12-02", ...s.scenario, geo: { state: "IL" } }).success);
  report(!badScenarios.length, "samples: every canned scenario is a valid, anonymous Scenario", badScenarios.map((s) => s.key).join(", "));
  const noSfr = product({ collateral: [{ ...product().collateral[0], propertyTypes: ["condo", "two_to_four_unit"] }] });
  const r = run([noSfr]), samples = r.checks.filter((c) => c.info);
  const sfr = samples.find((c) => c.id.endsWith(":purchase-sfr"));
  report(samples.length === 3 && samples.every((c) => c.status === "pass" || c.status === "skip") && r.summary.fail === 0, "samples: a mortgage gets three sample screens, reported for information, never as failures", show(samples));
  report(!!sfr && sfr.detail.startsWith("ineligible") && sfr.detail.includes("sfr"), "samples: a product that leaves out single-family homes shows it on the single-family purchase", sfr?.detail);
  const texas = run([product({ geo: { include: [{ kind: "state", code: "TX" }] } })]);
  report(texas.checks.filter((c) => c.info).every((c) => c.title.endsWith("in TX")), "samples: screened in the product's own state");
  const notIl = run([product({ geo: { exclude: [{ kind: "state", code: "IL" }] } })]).checks.filter((c) => c.info);
  report(notIl.length > 0 && notIl.every((c) => !c.title.endsWith("in IL")), "samples: a nationwide product that excludes the default state is screened in a state it serves", notIl.map((c) => c.title).join("; "));
  const someOut = run([product({ geo: { include: [{ kind: "state", code: "IL" }, { kind: "state", code: "WI" }], exclude: [{ kind: "state", code: "IL" }] } })]).checks.filter((c) => c.info);
  report(someOut.every((c) => c.title.endsWith("in WI")), "samples: an included state that's also excluded is passed over");
  const kinds = run([fixture("deposit-product.json", "bankCd"), fixture("insurance-product.json", "homeowners")]).checks.filter((c) => c.info);
  report(kinds.length === 4 && kinds.some((c) => c.title.includes("cd opened")) && kinds.some((c) => c.title.includes("homeowners policy")), "samples: deposits and insurance get samples for their account type and line", show(kinds));
  report(!run([product()], { samples: false }).checks.some((c) => c.info), "samples: off when asked");
}

// ---- 7. the command line
{
  const dir = mkdtempSync(join(tmpdir(), "pfp-file-check-"));
  try {
    mkdirSync(join(dir, "good"));
    lenderSet().forEach((d, i) => writeFileSync(join(dir, "good", `${i}.json`), JSON.stringify(d)));
    writeFileSync(join(dir, "all.json"), JSON.stringify(lenderSet()));
    writeFileSync(join(dir, "bad.json"), JSON.stringify(product({ institutionId: "not a record id" })));
    const cli = (...a: string[]) => Bun.spawnSync(["bun", "run", "scripts/check-integration.ts", ...a], { stdout: "pipe", stderr: "pipe" });
    const good = cli("--file", join(dir, "good")), arr = cli("--file", join(dir, "all.json"), "--role", "lender", "--regulatory");
    const bad = cli("--file", join(dir, "bad.json")), mixed = cli("--file", join(dir, "good"), "--file", join(dir, "bad.json"), "--json");
    report(good.exitCode === 0 && good.stdout.toString().includes("0 failed"), "cli: a directory of good files exits 0", good.stdout.toString().slice(-400) + good.stderr.toString());
    report(arr.exitCode === 0 && arr.stdout.toString().includes("Sample screens"), "cli: a JSON array, with --role and --regulatory, exits 0 and prints the samples apart", arr.stderr.toString());
    report(bad.exitCode === 1 && bad.stdout.toString().includes("FAIL") && bad.stdout.toString().includes("institutionId"), "cli: an invalid file exits 1, naming the field", bad.stdout.toString().slice(0, 400));
    report(mixed.exitCode === 1 && JSON.parse(mixed.stdout.toString()).summary.fail > 0, "cli: several --file flags, with --json, report one JSON document");
    report(cli("--file", join(dir, "good"), "--role", "banker").exitCode === 2, "cli: an unknown role is a usage error");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ---- 8. the browser bundle
{
  const text = await buildCheckBundle();
  const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;
  console.log(`browser bundle: ${kb(Buffer.byteLength(text))}, ${kb(Bun.gzipSync(text).byteLength)} gzipped`);
  report(!/\brequire\(\s*["']|\bimport\s*\(\s*["']|from\s*["']node:|["']node:[a-z]/.test(text), "bundle: builds, and imports no module (nothing from node) at run time");
  report(Buffer.byteLength(text) < 1024 * 1024, "bundle: under 1 MB", kb(Buffer.byteLength(text)));
  // run it as a page would: no node Buffer, no require
  // what the page is given is signed here, with node; then the bundle runs as a page would, with no Buffer at all
  // (0.93.0: the bundle no longer sets a global Buffer, so nothing it leaves behind can stand in for one)
  const s = signed(product());
  const pq = generateMlDsa("ML-DSA-44");
  const hybrid = signRecord({ kind: "financing-product", record: product({ id: "example:harbor-pq" }), publisherId: INST, publishedAt: "2026-12-01T00:00:00Z" } as never, privateKey, "rk-1", [{ key: pq.secretKey, kid: "pq-1" }]);
  const m = manifest({ recordKeys: [{ kid: "rk-1", jwk: ecJwk(pub) }, { kid: "pq-1", jwk: pq.jwk }, { kid: "rk-pq-1", jwk: lenderPq.jwk }] });
  const saved = (globalThis as { Buffer?: unknown }).Buffer;
  delete (globalThis as { Buffer?: unknown }).Buffer;
  let r: FilesReport | undefined, error = "";
  try {
    (0, eval)(text);
    r = (globalThis as unknown as { pfpVerifyFiles: typeof verifyFiles }).pfpVerifyFiles([institution(), m, profile(), license("IL"), license("IN"), s, hybrid, { ...s, record: { ...s.record, programName: "changed" } }], { now: NOW });
  } catch (e) { error = e instanceof Error ? e.stack ?? e.message : String(e); }
  finally { (globalThis as { Buffer?: unknown }).Buffer = saved; }
  const sigs = r ? find(r, "cross:signature").map((c) => c.status) : [];
  report(!!r && sigs.join() === "pass,pass,fail", "bundle: with no node Buffer, it verifies ES256 and hybrid ML-DSA signatures and catches a changed record", error || show(r ? find(r, "cross:signature") : []));
  report(!!r && r.checks.some((c) => c.info && c.title.includes("single-family")), "bundle: sample screens run in the browser too");
  report(!/globalThis\.Buffer\s*=|\bglobal\.Buffer\s*=/.test(text), "bundle: sets no global Buffer on the page (0.93.0)");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
