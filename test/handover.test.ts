/**
 * 0.112.0: the custodian handover package (pf-handover+jwt). Signed with the node signer and the edge signer, checked
 * with handoverIssues in Node and in the verify/edge build: the signature, the references inside, every document's
 * bytes against its size and SHA-256, and the list of sensitive data it holds. Never publishable.
 */
import { readFileSync } from "node:fs";
import { createHash, createPrivateKey } from "node:crypto";
import { keysFromManifest, RecordKey } from "../src/protocol/registry";
import { mlDsaFromSeed } from "../src/protocol/signatures";
import { PUBLISHABLE } from "../src/protocol/registryRecords";
import { signHandover, handoverIssues, HandoverPackage, mandateIdOf } from "../src/protocol/handover";
import { createEdgeSigner, SignerError } from "../src/signer";
import { validateRecord } from "../src/validate";
import * as schemasEntry from "../src/schemas";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

// ---- keys: the published signing vectors' test keys, listed under the exporting custodian
const v = JSON.parse(readFileSync("conformance/signing.json", "utf8"));
const ecKey = createPrivateKey({ key: v.keys.es256.privateJwk, format: "jwk" });
const ml = mlDsaFromSeed("ML-DSA-65", Buffer.from(v.keys.mlDsa65.seed, "base64url"));
const also = [{ key: ml.secretKey, kid: v.keys.mlDsa65.kid }];
const ring = keysFromManifest(v.keys.recordKeys.map((k: unknown) => RecordKey.parse(k)));
const CUSTODIAN = "example:custodian";
const keysOf = (id: string) => (id === CUSTODIAN ? ring : undefined);

// ---- the package: the URLA household and application, two consents (as received), and two documents
const valid = (file: string, name: string) => (JSON.parse(readFileSync(`conformance/${file}.json`, "utf8")) as { valid: { name: string; record: Record<string, unknown> }[] }).valid.find((x) => x.name === name)!.record;
const b64u = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url");
// mandates kept exactly as received; the package check reads only their ids (the receiver verifies each against the person's keys)
const mandate = (id: string) => ({ format: "jws", token: `${b64u({ alg: "ES256", typ: "pf-mandate+jwt", kid: "person-key" })}.${b64u({ id, type: "data_sharing_consent" })}.c2ln` });
const files = new Map<string, Uint8Array>([["documents/1003.pdf", new TextEncoder().encode("%PDF-1.7 example application")], ["documents/paystub.pdf", new TextEncoder().encode("%PDF-1.7 example pay stub")]]);
const doc = (id: string, path: string, kind: string) => ({ id, path, mediaType: "application/pdf", bytes: files.get(path)!.byteLength, sha256: createHash("sha256").update(files.get(path)!).digest("hex"), kind, people: ["example:p_ana"] });
const createdAt = "2026-12-27T18:00:00Z", at = "2026-12-27T18:01:00Z";
const base = {
  id: "example:handover-1", schemaVersion: "0.112.0", custodian: CUSTODIAN, recipient: "example:new-custodian", createdAt, requestedBy: ["example:p_ana", "example:p_ben"],
  household: valid("household", "urlaHousehold"), applications: [valid("application", "urlaMortgageApplication")],
  mandates: [mandate("example:m_ana"), mandate("example:m_ben")],
  documents: [{ ...doc("example:doc-1003", "documents/1003.pdf", "loan_application"), applicationIds: ["example:app_urla"] }, doc("example:doc-paystub", "documents/paystub.pdf", "pay_stub")],
};

// ---- schema
report(HandoverPackage.safeParse(base).success, "schema: a package of the household, its application, consents and documents parses", HandoverPackage.safeParse(base).error?.issues.map((i) => i.message).join("; "));
report(validateRecord("handover-package", base).ok, "schema: handover-package is a record kind validateRecord knows");
report(!(PUBLISHABLE as readonly string[]).includes("handover-package"), "schema: a handover package is never publishable");
report("HandoverPackage" in (schemasEntry.protocol as object), "schema: exported from personal-finance-protocol/schemas (protocol namespace)");
report(mandateIdOf(mandate("example:m_x") as never) === "example:m_x", "schema: a mandate's id is read from its payload without verifying it");
const refusals: [string, (p: Record<string, unknown> & typeof base) => void, string][] = [
  ["a requester not in the household", (p) => { p.requestedBy = ["example:nobody"]; }, "example:nobody isn't in the household"],
  ["an application for another household", (p) => { p.applications = [{ ...p.applications[0], householdRef: "example:hh_other" }]; }, "not this household"],
  ["a consent whose mandate is missing", (p) => { p.mandates = [p.mandates[0]]; }, "the mandate example:m_ben isn't in the package"],
  ["two documents at one path", (p) => { p.documents = [p.documents[0], { ...p.documents[1], path: "documents/1003.pdf" }]; }, "two documents at documents/1003.pdf"],
  ["a path climbing out of the package", (p) => { p.documents = [{ ...p.documents[0], path: "../etc/passwd" }]; }, "a relative path inside the package"],
  ["a document for an application not in the package", (p) => { p.documents = [{ ...p.documents[0], applicationIds: ["example:app_other"] }]; }, "no application example:app_other in the package"],
];
// 0.112.1: paths that some extractor could put outside the package, and mandate references with one unreadable mandate
for (const bad of ["./a.pdf", "documents//a.pdf", "documents/./a.pdf", "C:/a.pdf", "documents/a:b.pdf", "documents\\a.pdf", "/a.pdf", "documents/"])
  refusals.push([`the path ${bad}`, (p) => { p.documents = [{ ...p.documents[0], path: bad }]; }, "a relative path inside the package"]);
const garbled = { format: "jws", token: "not.a-token" };
refusals.push(["two missing mandates with only one unreadable", (p) => { p.mandates = [garbled] as never; }, "the mandate example:m_ana isn't in the package"]);
{ const p = structuredClone(base); p.mandates = [p.mandates[0], garbled] as never;
  report(HandoverPackage.safeParse(p).success, "schema: one unreadable mandate may be the one missing id (not refused)"); }
{ const p = structuredClone(base); p.mandates = [mandate("example:m_other"), garbled, p.mandates[0]] as never;
  report(HandoverPackage.safeParse(p).success, "schema: an unrelated mandate beside an unreadable one doesn't hide the check, and passes when ids are present"); }
for (const [label, mutate, expect] of refusals) {
  const p = structuredClone(base) as typeof base & Record<string, unknown>; mutate(p);
  const r = HandoverPackage.safeParse(p);
  report(!r.success && r.error.issues.some((i) => i.message.includes(expect)), `schema refuses ${label}`, r.success ? "accepted" : r.error.issues.map((i) => i.message).join("; "));
}

// ---- node signer and check
const signed = signHandover(base as never, ecKey, v.keys.es256.kid, also);
const ok = handoverIssues(signed, keysOf, at, { files });
report(ok.issues.length === 0, "node: a signed package verifies, with every document present and exact", ok.issues.join("; "));
report(ok.sensitive.some((s) => s.includes("taxpayerId (ssn)")) && ok.sensitive.some((s) => s.includes("governmentMonitoring")) && ok.sensitive.some((s) => s.startsWith("mandates")),
  "node: the check lists the sensitive data inside (taxpayer ids, HMDA answers, mandates)", ok.sensitive.join("; "));
report(handoverIssues(base, keysOf, at).issues.includes("the package isn't signed"), "node: an unsigned package is refused");
report(handoverIssues(signed, () => undefined, at).issues[0]?.includes("isn't a custodian whose keys are known"), "node: an unknown custodian is refused");
const changed = structuredClone(signed); (changed.household.people[0] as { firstTimeBuyer?: unknown }).firstTimeBuyer = undefined; changed.requestedBy = ["example:p_ana"];
report(handoverIssues(changed, keysOf, at).issues.some((i) => i.includes("changed after")), "node: a package changed after signing is refused");
report(handoverIssues({ ...signed, note: "added" }, keysOf, at).issues.some((i) => i.includes("doesn't cover")), "node: a field the signature doesn't cover is refused");
report(handoverIssues(signed, keysOf, "2026-12-27T17:00:00Z").issues.some((i) => i.includes("in the future")), "node: a package dated in the future is refused");
const esOnly = signHandover(base as never, ecKey, v.keys.es256.kid);
report(handoverIssues(esOnly, keysOf, at).issues.length > 0, "node: ES256 alone is refused (hybrid required)");
const missing = new Map(files); missing.delete("documents/paystub.pdf");
report(handoverIssues(signed, keysOf, at, { files: missing }).issues.some((i) => i.includes("no file at documents/paystub.pdf")), "files: a missing document is caught");
const altered = new Map(files); altered.set("documents/1003.pdf", new TextEncoder().encode("%PDF-1.7 example applicatioN"));
report(handoverIssues(signed, keysOf, at, { files: altered }).issues.some((i) => i.includes("SHA-256 differs")), "files: a document altered at the same size is caught by its SHA-256");
const shorter = new Map(files); shorter.set("documents/1003.pdf", new TextEncoder().encode("%PDF"));
report(handoverIssues(signed, keysOf, at, { files: shorter }).issues.some((i) => i.includes("bytes at documents/1003.pdf")), "files: a document of the wrong size is caught");
const extra = new Map(files); extra.set("documents/unlisted.pdf", new Uint8Array([1]));
report(handoverIssues(signed, keysOf, at, { files: extra }).issues.some((i) => i.includes("doesn't list")) && handoverIssues(signed, keysOf, at, { files: extra, allowExtraFiles: true }).issues.length === 0,
  "files: a file the package doesn't list is caught, unless allowed");
report(handoverIssues(signed, keysOf, at, { files: (p) => files.get(p) }).issues.length === 0, "files: a lookup function works as a Map does");

// ---- edge signer, and the verify/edge build
const edge = await createEdgeSigner({ es256: { kid: v.keys.es256.kid, jwk: v.keys.es256.privateJwk }, mlDsa: { kid: v.keys.mlDsa65.kid, alg: "ML-DSA-65", seed: v.keys.mlDsa65.seed } }, v.keys.recordKeys, { now: () => new Date(at) });
const edgeSigned = await edge.signHandover(base as never);
report(handoverIssues(edgeSigned, keysOf, at, { files }).issues.length === 0, "edge: the edge signer's package verifies in Node");
report(edgeSigned.signature!.token.split(".")[1] === signed.signature!.token.split(".")[1], "edge: the edge signer signs the same claims as the node signer");
let code = "";
try { await edge.signHandover({ ...base, requestedBy: [] } as never); } catch (e) { code = e instanceof SignerError ? e.code : "other"; }
report(code === "bad-handover", "edge: a package that isn't valid is SignerError bad-handover", code);
const edgeVerify = await import("../dist/verify-edge.mjs" as string) as typeof import("../src/verify");
const eRing = edgeVerify.keysFromManifest(v.keys.recordKeys);
const eKeys = (id: string) => (id === CUSTODIAN ? eRing : undefined);
report(edgeVerify.handoverIssues(edgeSigned, eKeys, at, { files }).issues.length === 0, "verify/edge checks a signed package and its files");
report(edgeVerify.handoverIssues(changed, eKeys, at).issues.some((i) => i.includes("changed after")), "verify/edge refuses a changed package");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
