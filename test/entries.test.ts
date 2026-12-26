/**
 * 0.95.0: the small entries partners asked for, so they stop copying the protocol's schemas: personal-finance-protocol/
 * manifest (the manifest schemas, no crypto), /keygen (record keys on Web Crypto and @noble alone) and /property-facts
 * (the schema and its types); and property facts checked against the attribute registry where they're signed.
 */
import { generateKeyPairSync } from "node:crypto";
import * as manifestEntry from "../src/manifest";
import * as keygenEntry from "../src/keygen";
import * as factsEntry from "../src/propertyFactsEntry";
import { Manifest as ProtocolManifest, OPERATIONS, CAPABILITIES } from "../src/protocol/protocol";
import { OPERATION_ACCESS } from "../src/protocol/security";
import { RecordKey, KeyChange } from "../src/protocol/registryRecords";
import { PublicJwk as SigPublicJwk, mlDsaFromSeed as nodeMlDsaFromSeed } from "../src/protocol/signatures";
import { KeyChange as PinningKeyChange } from "../src/protocol/keyPinning";
import { fromCanonicalB64u } from "../src/core/b64u";
import { canonicalJson } from "../src/core/canonical";
import { createEdgeSigner, SignerError } from "../src/signer";
import { keysFromManifest, verifyRecord } from "../src/protocol/registry";
import { propertyFactsIssues, signPropertyFacts } from "../src/protocol/propertyFacts";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

// ---- each entry bundles for a Worker without nodejs_compat or a browser: nothing from node:, no Buffer
for (const [entry, zodFree] of [["src/schemas.ts", false], ["src/manifest.ts", false], ["src/keygen.ts", true], ["src/propertyFactsEntry.ts", false]] as const) {
  const nodes: string[] = [];
  const out = await Bun.build({ entrypoints: [entry], target: "browser", minify: true, plugins: [{ name: "no-node", setup(b) { b.onResolve({ filter: /^node:|^(crypto|buffer|fs|path)$/ }, (a) => { nodes.push(a.path); return { path: a.path, external: true }; }); } }] });
  const text = out.success ? await out.outputs[0].text() : "";
  report(out.success && !nodes.length && !/\bBuffer\b/.test(text) && (!zodFree || !text.includes("ZodError")),
    `${entry}: bundles with nothing from node: and no Buffer${zodFree ? ", and no zod" : ""} (${(text.length / 1024).toFixed(0)} KB)`, nodes.join(", "));
}

// ---- /schemas (0.102.0): the main entry's own schema objects, under the same names and namespaces, and every record kind
{
  const schemas = await import("../src/schemas");
  const main = await import("../src/index");
  const kinds = Object.keys(schemas.ROOTS);
  const same = kinds.every((k) => schemas.ROOTS[k].schema === main.ROOTS[k].schema) && kinds.length === Object.keys(main.ROOTS).length;
  const protocolSame = Object.keys(schemas.protocol).filter((n) => /^[A-Z]/.test(n) && n in main.protocol).every((n) => (schemas.protocol as Record<string, unknown>)[n] === (main.protocol as Record<string, unknown>)[n]);
  const missing = Object.keys(schemas.protocol).filter((n) => !(n in main.protocol));
  report(same && protocolSame && schemas.Quote === main.Quote && schemas.extensions.InsuranceProduct === main.extensions.InsuranceProduct && !missing.length,
    `schemas: the same ${kinds.length} record kinds and schema objects as the main entry, under the same names`, missing.join(", "));
  report(schemas.validateRecord("scenario", { id: "example:s1", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" }, asOf: "2026-12-25" }).ok,
    "schemas: validateRecord works from the edge entry");
}

// ---- /manifest: the protocol's own schemas, not copies
report(manifestEntry.Manifest === ProtocolManifest && manifestEntry.RecordKey === RecordKey && manifestEntry.PublicJwk === SigPublicJwk && manifestEntry.KeyChange === PinningKeyChange && KeyChange === PinningKeyChange,
  "manifest: Manifest, RecordKey, PublicJwk and KeyChange are the very schemas the registry checks with");
const derived = Object.fromEntries(Object.keys(CAPABILITIES).map((c) => {
  const ops = Object.entries(OPERATIONS).filter(([, o]) => (o as { capability: string }).capability === c);
  return [c, { credentialed: ops.some(([n]) => !(OPERATION_ACCESS as Record<string, { open?: true }>)[n].open), mandate: ops.some(([, o]) => "mandate" in (o as object)) }];
}));
report(JSON.stringify(derived) === JSON.stringify(manifestEntry.CAPABILITY_NEEDS), "manifest: CAPABILITY_NEEDS is what OPERATIONS and OPERATION_ACCESS say each capability needs", JSON.stringify(derived).slice(0, 200));
const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" }) as { x: string; y: string };
const ecKey = { kid: "a", jwk: { kty: "EC", crv: "P-256", x: ec.x, y: ec.y } };
const v = (k: unknown) => manifestEntry.validateWith(manifestEntry.RecordKey, k);
report(v(ecKey).ok && !v({ ...ecKey, compromised: true }).ok && !v({ ...ecKey, validFrom: "2026-12-02T00:00:00Z", validUntil: "2026-12-01T00:00:00Z" }).ok && !v({ ...ecKey, jwk: { ...ecKey.jwk, d: "x" } }).ok,
  "manifest: RecordKey refuses a compromised key without validUntil, validUntil before validFrom, and a private member (the copies partners had missed two of these)");

// ---- the JWKs without Buffer: the same spelling rule Buffer's round trip enforces
const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_+/=. ";
let disagree = 0;
for (let i = 0; i < 20000; i++) {
  const n = Math.floor(Math.random() * 12), s = Array.from({ length: n }, () => A[Math.floor(Math.random() * (i % 3 ? 64 : A.length))]).join("");
  const mine = fromCanonicalB64u(s), theirs = /^[A-Za-z0-9_-]*$/.test(s) && Buffer.from(s, "base64url").toString("base64url") === s ? Buffer.from(s, "base64url") : undefined;
  if ((mine === undefined) !== (theirs === undefined) || (mine && theirs && Buffer.compare(Buffer.from(mine), theirs) !== 0)) disagree++;
}
report(disagree === 0, "manifest: canonical base64url without Buffer accepts and decodes exactly what Buffer's round trip does (20,000 strings)", `${disagree} disagreements`);
const respelt = ec.x.slice(0, -1) + (ec.x.at(-1) === "A" ? "B" : "A");
const pq = keygenEntry.generateMlDsa("ML-DSA-65");
const pubRespelt = pq.jwk.pub.slice(0, -1) + String.fromCharCode(pq.jwk.pub.charCodeAt(pq.jwk.pub.length - 1) ^ 1);
report(manifestEntry.PublicJwk.safeParse(ecKey.jwk).success && !manifestEntry.PublicJwk.safeParse({ ...ecKey.jwk, x: respelt }).success && manifestEntry.PublicJwk.safeParse(pq.jwk).success && !manifestEntry.PublicJwk.safeParse({ ...pq.jwk, pub: pubRespelt }).success,
  "manifest: a P-256 point or ML-DSA key spelt any other way is refused");

// ---- /keygen
const set = await keygenEntry.generateRecordKeys({ kidPrefix: "acme-2026-12" });
const parsed = set.recordKeys.map((k) => RecordKey.safeParse(k));
report(parsed.every((p) => p.success) && set.recordKeys[1].required === true && !set.recordKeys[0].required && set.secrets.es256.kid === "acme-2026-12-es256" && set.secrets.mlDsa.kid === "acme-2026-12-mldsa65",
  "keygen: generateRecordKeys makes an ES256 and an ML-DSA-65 key whose public halves are valid record keys, the ML-DSA one required");
const signer = await createEdgeSigner(set.secrets, set.recordKeys);
const rec = await signer.signRecord({ kind: "instrument-price", publisherId: "acme:institution", publishedAt: new Date().toISOString(), record: { id: "acme:px-1", schemaVersion: "0.78.0", instrumentId: "acme:ust", asOf: "2026-12-18", source: "fedinvest", buy: 99, sell: 98.9, endOfDay: 99 } });
report(verifyRecord(rec as never, keysFromManifest(set.recordKeys.map((k) => RecordKey.parse(k))), new Date().toISOString()).length === 0, "keygen: the keys load into the edge signer and what it signs verifies");
const seed = crypto.getRandomValues(new Uint8Array(32));
report(keygenEntry.mlDsaFromSeed("ML-DSA-65", seed).jwk.pub === nodeMlDsaFromSeed("ML-DSA-65", seed).jwk.pub && keygenEntry.mlDsaFromSeed("ML-DSA-87", Buffer.from(seed).toString("base64url")).jwk.pub === nodeMlDsaFromSeed("ML-DSA-87", seed).jwk.pub,
  "keygen: mlDsaFromSeed gives the same key as the protocol's, from bytes or base64url");
const throwsMsg = async (f: () => Promise<unknown>) => { try { await f(); return ""; } catch (e) { return e instanceof Error ? e.message : String(e); } };
const refusedAsUnknown = (f: () => unknown) => { try { f(); return false; } catch (e) { return e instanceof Error && e.message.includes("isn't ML-DSA-44, -65 or -87"); } };
report(["constructor", "toString", "__proto__"].every((n) => refusedAsUnknown(() => keygenEntry.mlDsaFromSeed(n as never, seed))), "keygen: mlDsaFromSeed knows an algorithm only by its own name, never one inherited from Object (0.96.1)");
report((await throwsMsg(() => keygenEntry.generateRecordKeys({ kidPrefix: "bad prefix" }))).includes("kidPrefix") && (await throwsMsg(() => keygenEntry.generateRecordKeys({ kidPrefix: "a", mlDsa: "ML-DSA-44" as never }))).includes("ML-DSA-44"),
  "keygen: a bad kid prefix, or ML-DSA-44, is refused");
const dry = Bun.spawnSync(["bun", "src/cli/pfp.ts", "keygen", "--kid-prefix", "t-2026", "--dry-run"]);
const dryKeys = JSON.parse(dry.stdout.toString()) as { kid: string; required?: boolean }[];
report(dry.exitCode === 0 && dryKeys.find((k) => k.kid === "t-2026-mldsa65")?.required === true, "keygen: pfp keygen lists its ML-DSA key as required", dry.stderr.toString());

// ---- property facts against the attribute registry
const facts = (attributeId: string, value: unknown) => ({
  id: "data-1", schemaVersion: "0.78.0", service: { name: "Example Data", domain: "data.example" }, issuedAt: new Date().toISOString(),
  subject: { address: { line1: "100 Example St", state: "IL" }, latitude: 39.8, longitude: -89.6, matchPrecision: "exact" as factsEntry.MatchPrecision },
  facts: [{ attributeId, value, asOf: "2026-12-18", source: { kind: "third_party_estimate" as const } }],
});
const code = async (f: () => Promise<unknown>) => { try { await f(); return "none"; } catch (e) { return e instanceof SignerError ? e.code : "other"; } };
report(await code(() => signer.signPropertyFacts(facts("flod_zone", "X") as never)) === "bad-attribute" && await code(() => signer.signPropertyFacts(facts("flood_zone", 3) as never)) === "bad-attribute" && await code(() => signer.signPropertyFacts(facts("flood_zone", "X") as never)) === "none",
  "property facts: the edge signer refuses an unregistered attribute or a value of the wrong type (bad-attribute), and signs a registered one");
// 0.96.0: a registered attribute with an unlisted value has its own code; a widened list signs it; FEMA's AREA NOT INCLUDED is listed
const widened = factsEntry.REGISTERED_ATTRIBUTES.map((a) => a.id === "flood_zone" ? { ...a, values: [...(a.values ?? []), "NEW FEMA CODE"] } : a);
report(await code(() => signer.signPropertyFacts(facts("flood_zone", "NEW FEMA CODE") as never)) === "unregistered-value" && await code(() => signer.signPropertyFacts(facts("flood_zone", "NEW FEMA CODE") as never, { attributes: widened })) === "none"
  && await code(() => signer.signPropertyFacts(facts("flood_zone", "AREA NOT INCLUDED") as never)) === "none" && factsEntry.propertyFactAttributeProblems([{ attributeId: "flood_zone", value: "Q" }])[0]?.kind === "unregistered-value",
  "property facts: a registered attribute's unlisted value is refused as unregistered-value, signs with a widened list, and FEMA's AREA NOT INCLUDED is a flood_zone value (0.96.0)");
const newer = [...factsEntry.REGISTERED_ATTRIBUTES, { id: "wildfire_score_2030", type: "number", range: { min: 0, max: 100 } }];
const future = await signer.signPropertyFacts(facts("wildfire_score_2030", 42) as never, { attributes: newer });
const ring = keysFromManifest(set.recordKeys.map((k) => RecordKey.parse(k))), svc = (d: string) => (d === "data.example" ? ring : undefined), now = new Date().toISOString();
report(propertyFactsIssues(future, svc, now).length === 0 && propertyFactsIssues(future, svc, now, { attributes: true }).some((i) => i.includes("isn't a registered attribute")) && propertyFactsIssues(future, svc, now, { attributes: newer }).length === 0,
  "property facts: a verifier accepts an attribute registered after its release by default, refuses it when asked to check, and accepts it given the newer registry");
let nodeThrew = false; try { signPropertyFacts(facts("flod_zone", "X") as never, generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey, "x"); } catch { nodeThrew = true; }
report(nodeThrew, "property facts: the Node signer refuses an unregistered attribute too");
report(factsEntry.PropertyFacts.safeParse(future).success && factsEntry.MATCH_PRECISION.includes("exact") && factsEntry.propertyFactAttributeIssues([{ attributeId: "flood_zone", value: "X" }]).length === 0,
  "property-facts: the entry carries the schema, MATCH_PRECISION and the attribute check");

// ---- signer/records, still without zod: SCHEMA_VERSION, the ML-DSA public key from a seed, and the record key rules
const records = await import("../src/signer/records");
const { SCHEMA_VERSION } = await import("../src/core/primitives");
report(records.SCHEMA_VERSION === SCHEMA_VERSION && records.mlDsaPublicFromSeed("ML-DSA-65", seed).pub === nodeMlDsaFromSeed("ML-DSA-65", seed).jwk.pub,
  "signer/records: gives SCHEMA_VERSION and mlDsaPublicFromSeed, the same key as the protocol's");
const mutations: unknown[] = [
  ecKey, { ...ecKey, required: true }, { ...ecKey, validFrom: "2026-12-01T00:00:00Z", validUntil: "2027-01-01T00:00:00.5Z" }, { kid: "p", jwk: pq.jwk, required: true },
  { ...ecKey, compromised: true }, { ...ecKey, compromised: true, validUntil: "2026-12-01T00:00:00Z" }, { ...ecKey, validFrom: "2026-12-02T00:00:00Z", validUntil: "2026-12-01T00:00:00Z" },
  { ...ecKey, validFrom: "2026-12-01T00:00:00Z", validUntil: "2026-12-01T00:00:00Z" }, { ...ecKey, validFrom: "2026-02-30T00:00:00Z" }, { ...ecKey, validFrom: "2026-12-01T00:00Z" }, { ...ecKey, validFrom: "2026-12-01T00:00:00+00:00" },
  { ...ecKey, kid: "" }, { ...ecKey, jwk: { ...ecKey.jwk, d: "x" } }, { ...ecKey, jwk: { ...ecKey.jwk, x: respelt } }, { ...ecKey, jwk: { ...ecKey.jwk, crv: "P-384" } }, { ...ecKey, jwk: { ...ecKey.jwk, kid: "extra", use: "sig" } },
  { kid: "p", jwk: { ...pq.jwk, pub: pubRespelt } }, { kid: "p", jwk: { ...pq.jwk, alg: "ML-DSA-87" } }, { kid: "p", jwk: { ...pq.jwk, seed: "x" } }, { kid: "p", jwk: { ...pq.jwk, alg: "ML-DSA-99" } },
  { kid: "p", jwk: { kty: "RSA", n: "x", e: "AQAB" } }, { ...ecKey, required: "yes" }, { ...ecKey, compromised: 1 }, { kid: "a" }, null, "key",
];
const disagreeing = mutations.filter((k) => RecordKey.safeParse(k).success !== (records.recordKeyIssues([k]).length === 0));
report(disagreeing.length === 0, `signer/records: recordKeyIssues accepts exactly the keys RecordKey does (${mutations.length} cases)`, JSON.stringify(disagreeing).slice(0, 300));
report(records.recordKeyIssues([ecKey, { ...ecKey }]).some((i) => i.includes("listed twice")) && records.recordKeyIssues("x").length === 1, "signer/records: recordKeyIssues refuses a kid listed twice, as the manifest does");

// 0.96.4: a misspelt key window field (valid_until) is dropped by every reader, leaving a retired key valid; the checks fail it
{
  const typo = (f: string) => [{ ...ecKey, [f]: "2026-12-01T00:00:00Z" }];
  const misspelt = ["valid_until", "ValidUntil", "validuntill", "valid-from", "Compromized", "KID"];
  const fine = ["compromisedAt", "use", "x_note", "validFromDate"];
  report(misspelt.every((f) => records.recordKeyIssues(typo(f)).some((i) => i.includes("misspelt"))) && fine.every((f) => records.recordKeyIssues(typo(f)).length === 0) && fine.every((f) => records.recordKeyIssues(typo(f), { unknownFields: "refuse" }).length === 1),
    "signer/records: recordKeyIssues fails a misspelt key field (valid_until, ValidUntil, compromized…), allows a new one (compromisedAt, use) unless asked to refuse it (0.96.4)",
    JSON.stringify([...misspelt.filter((f) => !records.recordKeyIssues(typo(f)).length), ...fine.filter((f) => records.recordKeyIssues(typo(f)).length)]));
  const { verifyFiles } = await import("../src/check/files");
  const manifestWith = (keys: unknown[]) => ({ protocol: "personal-finance", schemaVersion: "0.67.0", publisher: { name: "S", url: "https://s.example" }, capabilities: [], recordKeys: keys });
  const bad = verifyFiles([{ name: "m.json", content: manifestWith([{ ...ecKey, valid_until: "2026-12-01T00:00:00Z" }, { kid: "p", jwk: pq.jwk }]) }]);
  const good = verifyFiles([{ name: "m.json", content: manifestWith([{ ...ecKey, use: "sig" }, { kid: "p", jwk: pq.jwk }]) }]);
  // 0.97.0: the manifest schema itself refuses it now (RecordKey), so it fails as the schema check
  report(bad.checks.some((c) => c.status === "fail" && c.detail.includes("valid_until looks like validUntil misspelt")) && !good.checks.some((c) => c.id.startsWith("keyfields")) && good.summary.fail === 0,
    "check --file: a manifest key with valid_until fails; one with a new field (use) only warns (0.96.4, by the schema from 0.97.0)", JSON.stringify(bad.checks.filter((c) => c.status === "fail")).slice(0, 300));
  const { checkIntegration } = await import("../src/check/integration");
  const live = await checkIntegration("s.example", (async (u: string) => u === "https://s.example/.well-known/personal-finance.json" ? new Response(JSON.stringify(manifestWith([{ ...ecKey, valid_until: "2026-12-01T00:00:00Z" }, { kid: "p", jwk: pq.jwk }])), { headers: { "content-type": "application/json" } }) : new Response("no", { status: 404 })) as never, new Date().toISOString());
  report(live.checks.some((c) => c.status === "fail" && c.detail.includes("valid_until")), "check <domain>: a served manifest key with valid_until fails (0.96.4)", JSON.stringify(live.checks.filter((c) => c.status === "fail")).slice(0, 300));
  // 0.97.0: the registry's own RecordKey and Manifest refuse a misspelt key field, and accept (and drop) a new one
  const { Manifest: M } = await import("../src/protocol/protocol");
  const rk = RecordKey.safeParse({ ...ecKey, valid_until: "2026-12-01T00:00:00Z" }), rkNew = RecordKey.safeParse({ ...ecKey, use: "sig", compromisedAt: "2026-12-01T00:00:00Z" });
  report(!rk.success && rk.error.issues.some((i) => i.path.join() === "valid_until") && rkNew.success && !("use" in rkNew.data) && !M.safeParse(manifestWith([{ ...ecKey, Compromized: true }, { kid: "p", jwk: pq.jwk }])).success,
    "RecordKey: refuses a misspelt key field where the registry reads a manifest, and accepts a new one, dropped (0.97.0)");
  // the edge signer won't start on a manifest whose keys carry a misspelt field
  const misspeltPublished = set.recordKeys.map((k, i) => (i === 0 ? { ...k, valid_until: "2026-12-01T00:00:00Z" } : k));
  report(await code(() => createEdgeSigner(set.secrets, misspeltPublished as never)) === "misspelt-key-field" && await code(() => createEdgeSigner(set.secrets, set.recordKeys.map((k) => ({ ...k, use: "sig" })) as never)) === "none",
    "edge signer: refuses to start on a manifest key with a misspelt field (misspelt-key-field), and starts with a new field (0.97.0)");
}

// ---- evidence signed without zod verifies as evidence signed with it
const { SignatureEvidence, evidenceSignatureIssues, signEvidence: nodeSignEvidence, withEvidenceDefaults } = await import("../src/protocol/signing");
const ev = JSON.parse((await import("node:fs")).readFileSync("conformance/signature-evidence.json", "utf8")) as { valid: { name: string; record: Record<string, unknown> }[] };
const strip = (r: Record<string, unknown>) => { const { signature: _s, cosignatures: _c, ...rest } = r; return rest; };
const defaultsAgree = ev.valid.every((v) => { const bare = strip(v.record) as never; const { signature: _s, cosignatures: _c, ...parsed } = SignatureEvidence.parse({ ...(bare as object), signature: { format: "jws", token: "x" } }); return canonicalJson(withEvidenceDefaults(bare)) === canonicalJson(parsed); });   // what the hash covers: canonical JSON
report(defaultsAgree, "evidence: withEvidenceDefaults fills exactly the defaults SignatureEvidence.parse does, on every conformance fixture");
const evRing = keysFromManifest(set.recordKeys.map((k) => RecordKey.parse(k)));
const evAt = new Date().toISOString();
const evResults = await Promise.all(ev.valid.map(async (v) => {
  const bare = strip(v.record) as { signatureRequestId: string; envelopeId: string };
  const edge = await signer.signEvidence(bare);
  return { name: v.name, issues: evidenceSignatureIssues(SignatureEvidence.parse(edge), evRing, evAt), sameClaims: edge.signature.token.split(".")[1] === nodeSignEvidence(bare as never, generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey, "x").signature.token.split(".")[1] };
}));
report(evResults.every((r) => r.issues.length === 0 && r.sameClaims), "evidence: the records signer's signEvidence (no zod) signs the same claims as signEvidence, and evidenceSignatureIssues accepts it, on every conformance fixture", JSON.stringify(evResults.filter((r) => r.issues.length || !r.sameClaims)).slice(0, 300));
report(await code(() => signer.signEvidence({} as never)) === "bad-evidence", "evidence: evidence without its ids is refused (bad-evidence)");
const verifyEntry = await import("../src/verify");
report(typeof verifyEntry.evidenceSignatureIssues === "function" && typeof verifyEntry.evidenceIssues === "function", "verify: exports evidenceSignatureIssues and evidenceIssues (and so does verify/edge, which exports what verify does)");

// ---- a signing service: pfp init writes a keys-only manifest; pfp check passes it, and a key change in it
{
  const { mkdtempSync, rmSync, writeFileSync, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(`${tmpdir()}/pfp-sign-`);
  try {
    const pfp = (...a: string[]) => Bun.spawnSync(["bun", "src/cli/pfp.ts", ...a]);
    const keys = await keygenEntry.generateRecordKeys({ kidPrefix: "sign-2026" });
    writeFileSync(`${dir}/keys.json`, JSON.stringify(keys.recordKeys));
    const made = pfp("init", "--role", "signing_service", "--domain", "sign.example", "--name", "Example Sign", "--publisher-id", "example-sign:service", "--keys", `${dir}/keys.json`, "--out", `${dir}/a`);
    const man = JSON.parse(readFileSync(`${dir}/a/personal-finance.json`, "utf8"));
    const checked = pfp("check", "--file", `${dir}/a/personal-finance.json`);
    report(made.exitCode === 0 && !(await import("node:fs")).existsSync(`${dir}/a/institution.json`) && !man.records && man.capabilities.length === 0 && man.publisher.institutionId === "example-sign:service" && checked.exitCode === 0,
      "signing service: pfp init --role signing_service writes only a keys-only manifest, and pfp check --file passes it", made.stderr.toString() + checked.stdout.toString().slice(-200));
    // rotate: new keys beside the old, a keyChange signed by the pinned ones, and the file check on the result
    const next = await keygenEntry.generateRecordKeys({ kidPrefix: "sign-2027" });
    writeFileSync(`${dir}/next.json`, JSON.stringify({ ...man, recordKeys: [...man.recordKeys, ...next.recordKeys] }));
    writeFileSync(`${dir}/secret.json`, JSON.stringify(keys.secrets));
    const changed = pfp("keychange", "--publisher-id", "example-sign:service", "--pinned", `${dir}/a/personal-finance.json`, "--next", `${dir}/next.json`, "--keys-cmd", `cat ${dir}/secret.json`, "--out", `${dir}/rotated.json`);
    const rotated = changed.exitCode === 0 ? JSON.parse(readFileSync(`${dir}/rotated.json`, "utf8")) : {};
    const rotatedCheck = pfp("check", "--file", `${dir}/rotated.json`);
    report(changed.exitCode === 0 && !!rotated.keyChange && rotatedCheck.exitCode === 0, "signing service: pfp keychange signs a rotation of a keys-only manifest, and pfp check --file passes the result", changed.stderr.toString().slice(0, 300) + rotatedCheck.stdout.toString().slice(-200));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
