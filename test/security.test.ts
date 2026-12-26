/**
 * Who may call what, proof of who called, withdrawing consent, and business hours.
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync, createPublicKey, createPrivateKey, sign as nodeSign } from "node:crypto";
import { ReferenceProvider } from "../src/protocol/reference";
import { ReferenceRouter } from "../src/protocol/router";
import { signMandate, type MandateClaimsT } from "../src/protocol/mandates";
import { signRequest, verifyRequest, verifyHttpSignature, signWebBotAuth, webBotAuthIssues, signatureAgentUrl, httpMessageSignaturesDirectory, httpMessageSignaturesDirectoryIssues, requestJwk, jwkThumbprint, WEB_BOT_AUTH_TAG, HTTP_SIGNATURES_DIRECTORY_MEDIA_TYPE, HTTP_SIGNATURES_DIRECTORY_PATH, OPERATION_ACCESS, type Principal } from "../src/protocol/security";
import { keyObjectAlg } from "../src/protocol/signatures";
import { CAPABILITY_VERSION, OPERATIONS } from "../src/protocol/protocol";
import { addBusinessMinutes, businessMinutesBetween, hoursIssues, isOpen } from "../src/engine/businessTime";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const NOW = "2026-11-17T15:00:00Z", HH = "example:hh_sec", OTHER_HH = "example:hh_other";
const conforming = load("financing-product.json").valid.find((c: { name: string }) => c.name === "wholesaleConforming").record;
const LENDER = conforming.institutionId, OTHER_LENDER = "example:inst_someone_else";

// ---- principals (in production these come from OAuth tokens)
const ALL = ["finance:read", "finance:apply", "finance:lock", "finance:message", "finance:underwrite", "finance:respond", "finance:privacy"];
const tokens: Record<string, Principal> = {
  "shopper": { role: "shopper", subjectId: HH, scopes: ALL },
  "shopper-readonly": { role: "shopper", subjectId: HH, scopes: ["finance:read", "finance:apply"] },
  "other-shopper": { role: "shopper", subjectId: OTHER_HH, scopes: ALL },
  "lender": { role: "provider", subjectId: LENDER, scopes: ALL },
  "other-lender": { role: "provider", subjectId: OTHER_LENDER, scopes: ALL },
};
const { privateKey: personKey, publicKey: personPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const { privateKey: agentKey, publicKey: agentPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const { privateKey: strangerKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
let clock = NOW;
const mk = (signed: boolean) => new ReferenceProvider({
  products: [conforming], households: [], personKeys: { "person-1": personPub }, now: () => clock,
  authenticate: (h) => tokens[(h.authorization ?? "").replace("Bearer ", "")] ?? null,
  // signing is on by default; the unsigned provider here tests roles and ownership, so it turns signing off
  ...(signed ? { agentKeys: { "agent-key-1": { key: agentPub, agentId: "agent:muse" } } } : { requestSigning: "off" as const }),
});
let seq = 0;
const H = (token: string | null, extra: Record<string, string> = {}) => ({ "agent-id": "agent:muse", "signature-input": "x", signature: "x", "request-id": `r${++seq}`,
  "protocol-version": CAPABILITY_VERSION, ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra });
const codes = (r: { body: Record<string, unknown> }) => ((r.body.messages as { code: string }[]) ?? []).map((m) => m.code);
const sign = (c: object) => signMandate({ subject: HH, personId: "example:person-1", issuedAt: NOW, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true, ...c } as MandateClaimsT, personKey, "person-1");

// ---- 1. every operation declares who may call it
report(Object.keys(OPERATIONS).every((op) => op in OPERATION_ACCESS), "access: every operation names its roles and scope");
{ // a key id is looked up among a keyring's own keys only: "constructor" or "__proto__" isn't a key
  const { checkJws } = await import("../src/protocol/signatures");
  const tok = (kid: string) => `${Buffer.from(JSON.stringify({ alg: "ES256", kid })).toString("base64url")}.${Buffer.from("{}").toString("base64url")}.${Buffer.from("x").toString("base64url")}`;
  const ring = { "k-1": generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey };
  report(["constructor", "__proto__", "toString"].every((kid) => { const r = checkJws({ format: "jws", token: tok(kid) }, ring); return !r.ok && r.why === "unknown_key"; }),
    "signatures: a key id is one of the keyring's own, never an inherited property");
}
{ // PROTOCOL.md section 2 lists every operation, marked open exactly when the code lets it be called without credentials
  const doc = readFileSync("PROTOCOL.md", "utf8"), table = doc.slice(doc.indexOf("## 2. Operations"), doc.indexOf("## 3. Headers"));
  const rows = new Map([...table.matchAll(/^\| `([a-z_]+)` \| `([^`]+)` \| [^|]+ \| (.*) \|$/gm)].map((m) => [m[1], { rest: m[2], requires: m[3] }]));
  const missing = Object.keys(OPERATIONS).filter((op) => !rows.has(op));
  const wrongRest = Object.keys(OPERATIONS).filter((op) => rows.has(op) && rows.get(op)!.rest !== OPERATIONS[op as keyof typeof OPERATIONS].rest);
  const openWrong = Object.keys(OPERATIONS).filter((op) => rows.has(op) && rows.get(op)!.requires.includes("(open)") !== !!OPERATION_ACCESS[op as keyof typeof OPERATION_ACCESS].open);
  report(!missing.length && !wrongRest.length && !openWrong.length, "docs: PROTOCOL.md section 2 lists every operation with its REST binding, and marks the open ones",
    JSON.stringify({ missing, wrongRest, openWrong }));
}

// ---- 2. roles, scopes, ownership
const p = mk(false);
const created = p.handle("create_application", H("shopper", { "idempotency-key": "c1" }), { scenarioId: "example:sc", productId: conforming.id, providerId: LENDER, householdRef: HH });
const appId = (created.body.data as { application: { id: string } }).application.id;
report(created.httpStatus === 200, "roles: a shopper's agent creates an application for its own household");
report(p.handle("create_application", H("shopper", { "idempotency-key": "c2" }), { scenarioId: "example:sc", productId: conforming.id, providerId: LENDER, householdRef: OTHER_HH }).httpStatus === 403,
  "ownership: it can't create one for another household");
report(p.handle("get_application", H(null), { applicationId: appId }).httpStatus === 401, "roles: no credentials, no access");
report(p.handle("get_application", H("other-shopper"), { applicationId: appId }).httpStatus === 403, "ownership: another household's agent can't read it");
report(p.handle("get_application", H("other-lender"), { applicationId: appId }).httpStatus === 403, "ownership: another lender can't read it");
report(p.handle("get_application", H("lender"), { applicationId: appId }).httpStatus === 200, "ownership: the lender it was sent to can");
// a scenario naming a household reads its facts, so only that household's shopper may name it, even on an open search
const named = { id: "example:sc-named", asOf: "2026-11-17", family: "financing", geo: { state: "IL" }, householdRef: HH };
report(p.handle("search_products", H("other-shopper"), { scenario: named }).httpStatus === 403 && p.handle("search_products", H("shopper"), { scenario: named }).httpStatus === 200,
  "ownership: another household's agent can't screen with this household's facts; its own can");
// idempotency keys are the caller's own: replaying another caller's key returns neither its result nor a poisoned one
const mine = p.handle("create_application", H("shopper", { "idempotency-key": "k-shared" }), { scenarioId: "example:sc", productId: conforming.id, providerId: LENDER, householdRef: HH });
const theirs = p.handle("create_application", H("other-shopper", { "idempotency-key": "k-shared" }), { scenarioId: "example:sc", productId: conforming.id, providerId: LENDER, householdRef: HH });
report(mine.httpStatus === 200 && theirs.httpStatus === 403, "idempotency: another household reusing a key gets its own answer (403), not the first caller's application");
report(p.handle("constructor", H("shopper"), {}).httpStatus === 404, "operations: a name like 'constructor' isn't an operation");
const consent = sign({ id: "example:m-consent", type: "data_sharing_consent", providerId: LENDER, applicationId: appId, fields: ["documents"], ssn: false, documents: { kinds: ["pay_stub"] } });
p.handle("submit_application", H("shopper", { "idempotency-key": "s1" }), { applicationId: appId, consent });
{
  // the same bare key, now signing for another household's application: refused, since it already signs for this one
  const theirs = p.handle("create_application", H("other-shopper", { "idempotency-key": "c-other" }), { scenarioId: "example:sc", productId: conforming.id, providerId: LENDER, householdRef: OTHER_HH });
  const theirApp = ((theirs.body.data ?? {}) as { application?: { id: string } }).application?.id;
  const crossed = signMandate({ id: "example:m-cross", subject: OTHER_HH, personId: "example:person-1", issuedAt: NOW, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true,
    type: "data_sharing_consent", providerId: LENDER, applicationId: theirApp, fields: ["income"], ssn: true } as MandateClaimsT, personKey, "person-1");
  const r = p.handle("submit_application", H("other-shopper", { "idempotency-key": "s-cross" }), { applicationId: theirApp, consent: crossed });
  report(!!theirApp && JSON.stringify(r.body).includes("another person or household"), "keys: a bare key that signed for one household can't sign another's SSN consent", JSON.stringify(r.body).slice(0, 200));
}
const cond = { key: "pay-stubs", stage: "prior_to_approval", kind: "document", document: { kind: "pay_stub", count: 2 }, reason: "Income", requestedOf: "borrower", status: "open", history: [{ status: "open", at: NOW, by: "underwriter" }] };
report(p.handle("open_conditions", H("shopper", { "idempotency-key": "o0" }), { applicationId: appId, conditions: [cond] }).httpStatus === 403, "roles: a shopper's agent can't open underwriting conditions");
report(p.handle("open_conditions", H("lender", { "idempotency-key": "o1" }), { applicationId: appId, conditions: [cond] }).httpStatus === 200, "roles: the lender opens a condition");
const stubs = { at: NOW, by: { kind: "agent", id: "agent:muse" }, documentIds: ["example:doc-1", "example:doc-2"] };
report(p.handle("fulfill_request", H("lender", { "idempotency-key": "f0" }), { applicationId: appId, key: "pay-stubs", fulfillment: stubs, consent }).httpStatus === 403, "roles: a lender can't fulfill the borrower's condition for them");
report(p.handle("review_request", H("shopper", { "idempotency-key": "rv0" }), { applicationId: appId, key: "pay-stubs", to: "cleared" }).httpStatus === 403, "roles: a shopper's agent can't clear its own condition");
report(p.handle("request_lock", H("shopper-readonly", { "idempotency-key": "l0" }), { quoteId: "example:q", lockDays: 45, acceptance: consent }).httpStatus === 403, "scopes: locking needs the finance:lock scope");

// ---- 3. withdrawing consent, and deletion
report(p.handle("fulfill_request", H("shopper", { "idempotency-key": "f1" }), { applicationId: appId, key: "pay-stubs", fulfillment: stubs, consent }).body.status === "ok", "consent: documents sent under consent");
report(codes(p.handle("revoke_consent", H("shopper", { "idempotency-key": "x0" }), { applicationId: appId, revocation: sign({ id: "example:m-rev0", type: "revocation", revokesMandateId: "example:m-other" }) })).includes("mandate.scope_mismatch"),
  "revocation: must name the consent it withdraws");
const rv = p.handle("revoke_consent", H("shopper", { "idempotency-key": "x1" }), { applicationId: appId, revocation: sign({ id: "example:m-rev", type: "revocation", revokesMandateId: "example:m-consent", reason: "Chose another lender", humanPresent: false }) });
const due = (rv.body.data as { deletionDueBy: string }).deletionDueBy;
report(rv.body.status === "ok" && due === "2027-01-01T15:00:00Z", "revocation: withdrawn without the person present (an agent can deliver it); deletion due in 45 days", due);
const again = p.handle("revoke_consent", H("shopper", { "idempotency-key": "x1b" }), { applicationId: appId, revocation: sign({ id: "example:m-rev-again", type: "revocation", revokesMandateId: "example:m-consent", humanPresent: false }) });
report(codes(again).includes("mandate.revoked") && p.applications.get(appId)!.consent!.deletion!.dueBy === due, "revocation: a second one is refused and leaves the deletion deadline where it was");
report(codes(p.handle("open_conditions", H("lender", { "idempotency-key": "o2" }), { applicationId: appId, conditions: [{ ...cond, key: "bank-statements", document: { kind: "bank_statement" } }] })).includes("consent.revoked"),
  "revocation: the lender can't open new conditions on that application");
report(codes(p.handle("fulfill_request", H("shopper", { "idempotency-key": "f2" }), { applicationId: appId, key: "pay-stubs", fulfillment: stubs, consent })).includes("consent.revoked"),
  "revocation: nothing more can be shared on that application");
const app2 = (p.handle("create_application", H("shopper", { "idempotency-key": "c3" }), { scenarioId: "example:sc", productId: conforming.id, providerId: LENDER, householdRef: HH }).body.data as { application: { id: string } }).application.id;
report(codes(p.handle("submit_application", H("shopper", { "idempotency-key": "s2" }), { applicationId: app2, consent })).includes("mandate.revoked"), "revocation: the withdrawn consent can't be reused anywhere");
report(p.handle("confirm_deletion", H("lender", { "idempotency-key": "d0" }), { applicationId: app2, retained: [] }).body.status === "rejected", "deletion: only follows a revocation");
const del = p.handle("confirm_deletion", H("lender", { "idempotency-key": "d1" }), { applicationId: appId, retained: [{ category: "adverse action notice", basis: "legal_retention", until: "2027-11-17" }] });
const appAfter = p.applications.get(appId)!;
report(del.body.status === "ok" && appAfter.consent!.deletion!.retained[0].basis === "legal_retention", "deletion: the lender confirms, listing what the law requires it to keep");

// ---- 4. RFC 9421 request signatures
{
  const byDefault = new ReferenceProvider({ products: [conforming], households: [], personKeys: { "person-1": personPub }, now: () => clock, authenticate: (h) => tokens[(h.authorization ?? "").replace("Bearer ", "")] ?? null });
  const unsigned = byDefault.handle("create_application", H("shopper", { "idempotency-key": "d1" }), { scenarioId: "example:sc", productId: conforming.id, providerId: LENDER, householdRef: HH });
  report(unsigned.httpStatus === 500 && JSON.stringify(unsigned.body).includes("protocol.internal") && JSON.stringify(unsigned.body).includes("request signing is required"), "signature: on by default, a credentialed call can't go through unsigned, and a server with no keys to check says it's its own fault (500)");
  report(byDefault.handle("search_products", H(null), { scenario: { id: "example:sc-open", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" } } }).httpStatus === 200,
    "signature: an open operation (search) still needs none");
  // open means no credentials at all: no agent id or signature headers either, only the request id and version
  const bare = { "request-id": "r-bare", "protocol-version": CAPABILITY_VERSION };
  const openScenario = { scenario: { id: "example:sc-bare", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL" } } };
  report(byDefault.handle("search_products", bare, openScenario).httpStatus === 200 && mk(true).handle("search_products", bare, openScenario).httpStatus === 200,
    "headers: an open operation goes through with no agent id or signature headers, signing configured or not");
  report(byDefault.handle("get_application", bare, { applicationId: "example:app-x" }).httpStatus === 400, "headers: a credentialed operation still needs them all");
  report(mk(true).handle("search_products", { ...bare, "agent-id": "agent:muse", "signature-input": "x", signature: "x" }, openScenario).httpStatus === 401,
    "headers: a signature sent on an open operation is still checked");
}
const sp = mk(true);
const body = { scenarioId: "example:sc", productId: conforming.id, providerId: LENDER, householdRef: HH };
const base = { "agent-id": "agent:muse", "request-id": "r-sig", "protocol-version": CAPABILITY_VERSION, authorization: "Bearer shopper", "idempotency-key": "sig-1" };
const created_s = Math.floor(Date.parse(NOW) / 1000);
const signedH = signRequest({ method: "POST", path: "/applications", headers: base, body: JSON.stringify(body) }, agentKey, "agent-key-1", created_s);
report(sp.handle("create_application", signedH, body).httpStatus === 200, "signature: a signed request from the registered agent is accepted");
const err = (r: { httpStatus: number; body: Record<string, unknown> }) => (r.body.error as { detail: string } | undefined)?.detail ?? "";
const tampered = sp.handle("create_application", { ...signedH, "idempotency-key": "sig-1" }, { ...body, householdRef: OTHER_HH });
report(tampered.httpStatus === 401 && err(tampered).includes("digest"), "signature: a changed body fails the content digest", err(tampered));
{ // 0.90.0: a covered header the request no longer carries fails, rather than being checked as empty
  const r = { method: "POST", path: "/applications", headers: { ...base, "idempotency-key": "sig-gone" }, body: JSON.stringify(body) };
  const h = signRequest(r, agentKey, "agent-key-1", created_s);
  const { ["idempotency-key"]: _gone, ...without } = h;
  const pub = (await import("node:crypto")).createPublicKey(agentKey), issues = verifyHttpSignature({ ...r, headers: without }, pub);
  report(verifyHttpSignature({ ...r, headers: h }, pub).length === 0 && issues.some((x) => x.includes("doesn't carry")),
    "RFC 9421: a covered header removed from the request fails the signature, rather than being signed as empty (0.90.0)", issues.join("; "));
}
const stale = signRequest({ method: "POST", path: "/applications", headers: { ...base, "idempotency-key": "sig-2" }, body: JSON.stringify(body) }, agentKey, "agent-key-1", created_s - 3600);
report(err(sp.handle("create_application", stale, body)).includes("stale"), "signature: an hour-old signature is a replay");
const forged = signRequest({ method: "POST", path: "/applications", headers: { ...base, "idempotency-key": "sig-3" }, body: JSON.stringify(body) }, strangerKey, "agent-key-1", created_s);
report(err(sp.handle("create_application", forged, body)).includes("doesn't verify"), "signature: someone else's key fails");
const imposter = signRequest({ method: "POST", path: "/applications", headers: { ...base, "agent-id": "agent:other", "idempotency-key": "sig-4" }, body: JSON.stringify(body) }, agentKey, "agent-key-1", created_s);
report(err(sp.handle("create_application", imposter, body)).includes("different agent"), "signature: a key can't sign for another agent id");
const noIdem = signRequest({ method: "POST", path: "/applications", headers: { ...base, "idempotency-key": undefined as never }, body: JSON.stringify(body) }, agentKey, "agent-key-1", created_s);
report(err(sp.handle("create_application", { ...noIdem, "idempotency-key": "sig-5" }, body)).includes("idempotency-key"), "signature: must cover the idempotency key when there is one");
const pretty = JSON.stringify(body, null, 2);
const prettyH = signRequest({ method: "POST", path: "/applications", headers: { ...base, "idempotency-key": "sig-6" }, body: pretty }, agentKey, "agent-key-1", created_s);
report(sp.handle("create_application", prettyH, pretty).httpStatus === 200, "signature: checked over the body's bytes as received, so pretty-printed JSON signed as sent verifies");
const appPath = `/applications/${encodeURIComponent("provider:app-x")}`, getBase = { ...base, "idempotency-key": undefined as never, "request-id": "r-get" };
const overPath = signRequest({ method: "GET", path: appPath, headers: getBase, body: "" }, agentKey, "agent-key-1", created_s);
const overTemplate = signRequest({ method: "GET", path: "/applications/{id}", headers: getBase, body: "" }, agentKey, "agent-key-1", created_s);
report(sp.handle("get_application", overTemplate, "").httpStatus === 400 && err(sp.handle("get_application", overPath, "", { method: "GET", path: "/applications/{id}" })).includes("doesn't verify")
  && sp.handle("get_application", overPath, "", { method: "GET", path: appPath }).httpStatus !== 401,
  "signature: checked against the real path; a path with an id in it must be given, and a signature over the template doesn't stand in for it");
{
  // the query and the host are covered: changing either after signing breaks the signature, and only one algorithm is taken
  const v = (path: string, headers: Record<string, string>, authority?: string) => verifyRequest({ method: "GET", path, headers, body: "", ...(authority ? { authority } : {}) }, { "agent-key-1": { key: agentPub, agentId: base["agent-id"] } }, created_s);
  const q = signRequest({ method: "GET", path: `${appPath}?revision=1`, authority: "lender.example", headers: getBase, body: "" }, agentKey, "agent-key-1", created_s);
  report(v(`${appPath}?revision=1`, q, "lender.example").length === 0 && v(`${appPath}?revision=2`, q, "lender.example").some((x) => x.includes("doesn't verify")),
    "signature: covers the query, so ?revision= can't be changed in transit");
  report(v(`${appPath}?revision=1`, q, "other.example").some((x) => x.includes("doesn't verify")), "signature: covers the host, so it can't be replayed to another");
  const otherAlg = { ...q, "signature-input": q["signature-input"].replace('alg="ecdsa-p256-sha256"', 'alg="hmac-sha256"') };
  report(v(`${appPath}?revision=1`, otherAlg, "lender.example").some((x) => x.includes("isn't accepted")), "signature: an alg other than ecdsa-p256-sha256 or ed25519 is refused");
}

// ---- 4b. Ed25519 request signatures, and Web Bot Auth (draft-ietf-webbotauth-httpsig-protocol-01)
{
  // RFC 9421 appendix B.2.6: test-key-ed25519 (B.1.4) over test-request (B.2). Ed25519 is deterministic, so signing the
  // same base must give the RFC's bytes, and the RFC's signature must verify.
  const rfcPub = createPublicKey("-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAJrQLj5P/89iXES9+vFgrIy29clF9CC/oPPsw3c5D0bs=\n-----END PUBLIC KEY-----\n");
  const rfcPriv = createPrivateKey("-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIJ+DYvh6SEqVTm50DFtMDoQikTmiCqirVv9mWG9qfSnF\n-----END PRIVATE KEY-----\n");
  const rfcSig = "wqcAqbmYJ2ji2glfAMaRy4gruYYnx2nEFN2HN6jrnDnQCK1u02Gb04v9EDgwUPiu4A0w6vuQv5lIp5WPpBKRCw==";
  const params = `("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"`;
  const rfcReq = { method: "POST", path: "/foo?param=Value&Pet=dog", authority: "example.com", body: `{"hello": "world"}`,
    headers: { date: "Tue, 20 Apr 2021 02:07:55 GMT", "content-type": "application/json", "content-length": "18", "signature-input": `sig-b26=${params}`, signature: `sig-b26=:${rfcSig}:` } };
  report(verifyHttpSignature(rfcReq, rfcPub).length === 0, "rfc 9421 B.2.6: the RFC's ed25519 signature verifies over the base built here", verifyHttpSignature(rfcReq, rfcPub).join("; "));
  const rfcBase = `"date": Tue, 20 Apr 2021 02:07:55 GMT\n"@method": POST\n"@path": /foo\n"@authority": example.com\n"content-type": application/json\n"content-length": 18\n"@signature-params": ${params}`;
  report(nodeSign(null, Buffer.from(rfcBase), rfcPriv).toString("base64") === rfcSig, "rfc 9421 B.2.6: signing the RFC's base with its key gives its signature");
  report(verifyHttpSignature({ ...rfcReq, authority: "example.org" }, rfcPub).some((x) => x.includes("doesn't verify")), "rfc 9421 B.2.6: another authority doesn't verify");

  // an Ed25519 agent key signs protocol requests; the key's type decides the algorithm, and a label can't lie about it
  const ed = generateKeyPairSync("ed25519");
  const edKeys = { "agent-ed": { key: ed.publicKey, agentId: base["agent-id"] } };
  const req = { method: "POST", path: "/applications", authority: "lender.example", headers: base, body: JSON.stringify(body) };
  const edSigned = signRequest(req, ed.privateKey, "agent-ed", created_s);
  report(edSigned["signature-input"].includes('alg="ed25519"') && verifyRequest({ ...req, headers: edSigned }, edKeys, created_s).length === 0, "ed25519: an Ed25519 agent key signs a request, and it verifies");
  report(keyObjectAlg(ed.publicKey) === undefined && keyObjectAlg(ed.privateKey) === undefined, "ed25519: an Ed25519 key is still never ES256, so it can't sign a mandate or a record");
  const relabeled = { ...edSigned, "signature-input": edSigned["signature-input"].replace('alg="ed25519"', 'alg="ecdsa-p256-sha256"') };
  report(verifyRequest({ ...req, headers: relabeled }, edKeys, created_s).some((x) => x.includes("but the key is ed25519")), "ed25519: a signature labeled ecdsa for an Ed25519 key is refused");
  report(verifyRequest({ ...req, headers: edSigned }, { "agent-ed": { key: agentPub, agentId: base["agent-id"] } }, created_s).some((x) => x.includes("but the key is ecdsa-p256-sha256")), "ed25519: an Ed25519 signature never verifies with a P-256 key");
  const ecSigned = signRequest(req, agentKey, "agent-ed", created_s);
  report(verifyRequest({ ...req, headers: ecSigned }, edKeys, created_s).some((x) => x.includes("ecdsa-p256-sha256, but the key is ed25519")), "ed25519: nor a P-256 signature with an Ed25519 key");
  const expiring = signRequest(req, ed.privateKey, "agent-ed", created_s, { expiresSeconds: created_s + 60 });
  report(verifyRequest({ ...req, headers: expiring }, edKeys, created_s + 30).length === 0 && verifyRequest({ ...req, headers: expiring }, edKeys, created_s + 90).some((x) => x.includes("expired")), "signature: an expires parameter is honored");

  // Web Bot Auth: tag, Signature-Agent as a covered dictionary member, keyid the JWK thumbprint, keys from the directory
  const AGENT_DIR = "https://operator.example/.well-known/http-message-signatures-directory";
  const wbaReq = { method: "GET", path: "/rates?state=IL", authority: "lender.example", headers: {}, body: "" };
  const wba = signWebBotAuth(wbaReq, ed.privateKey, { signatureAgent: AGENT_DIR, createdSeconds: created_s });
  const directory = httpMessageSignaturesDirectory([{ jwk: requestJwk(ed.publicKey) }], NOW);
  report(wba["signature-agent"] === `sig1="${AGENT_DIR}"` && wba["signature-input"].includes(`"signature-agent";key="sig1"`) && wba["signature-input"].includes(`tag="${WEB_BOT_AUTH_TAG}"`)
    && wba["signature-input"].includes(`;expires=${created_s + 300}`) && wba["signature-input"].includes(`keyid="${jwkThumbprint(requestJwk(ed.publicKey))}"`),
    "web bot auth: the signature is tagged, expires, names its key by thumbprint, and covers Signature-Agent as a dictionary member", wba["signature-input"]);
  report(signatureAgentUrl(wba) === AGENT_DIR && webBotAuthIssues({ ...wbaReq, headers: wba }, directory, created_s).length === 0,
    "web bot auth: it verifies against the directory Signature-Agent names", webBotAuthIssues({ ...wbaReq, headers: wba }, directory, created_s).join("; "));
  report(webBotAuthIssues({ ...wbaReq, headers: { ...wba, "signature-agent": `sig1="https://elsewhere.example/dir"` } }, directory, created_s).some((x) => x.includes("doesn't verify")),
    "web bot auth: a changed Signature-Agent breaks the signature");
  report(webBotAuthIssues({ ...wbaReq, headers: wba }, directory, created_s + 600).some((x) => x.includes("expired")), "web bot auth: refused after it expires");
  report(webBotAuthIssues({ ...wbaReq, headers: wba }, httpMessageSignaturesDirectory([{ jwk: requestJwk(generateKeyPairSync("ed25519").publicKey) }]), created_s).some((x) => x.includes("no key whose thumbprint")),
    "web bot auth: a key the directory doesn't list is refused");
  report(webBotAuthIssues({ ...wbaReq, headers: wba }, { keys: directory.keys.map((k) => ({ ...k, exp: created_s - 1 })) }, created_s).some((x) => x.includes("isn't valid now")), "web bot auth: a directory key past its exp is refused");
  const plain = signRequest(wbaReq, ed.privateKey, jwkThumbprint(requestJwk(ed.publicKey)), created_s);
  const plainIssues = webBotAuthIssues({ ...wbaReq, headers: plain }, directory, created_s);
  report(plainIssues.some((x) => x.includes("tag")) && plainIssues.some((x) => x.includes("expires")) && plainIssues.some((x) => x.includes("Signature-Agent")), "web bot auth: an untagged signature without expires or Signature-Agent isn't one", plainIssues.join("; "));
  report(webBotAuthIssues({ ...wbaReq, authority: undefined, headers: wba }, directory, created_s).some((x) => x.includes("authority")), "web bot auth: the authority must be known to check it");
  report(signatureAgentUrl({ ...wba, "signature-agent": `"${AGENT_DIR}"` }) === AGENT_DIR && signatureAgentUrl({ ...wba, "signature-agent": `sig1="${AGENT_DIR}";type="directory"` }) === undefined,
    "web bot auth: the earlier bare-string Signature-Agent is read, and a member with parameters is ignored, as the draft says");
  // a P-256 key works too, and a PFP agent can send a Web Bot Auth signature that the protocol's verifier also accepts
  const both = signRequest(req, agentKey, "agent-key-1", created_s, { signatureAgent: AGENT_DIR, tag: WEB_BOT_AUTH_TAG, expiresSeconds: created_s + 300 });
  report(verifyRequest({ ...req, headers: both }, { "agent-key-1": { key: agentPub, agentId: base["agent-id"] } }, created_s).length === 0
    && webBotAuthIssues({ ...req, headers: both }, httpMessageSignaturesDirectory([{ jwk: requestJwk(agentPub) }]), created_s).some((x) => x.includes("thumbprint")),
    "web bot auth: one signature can satisfy the protocol and carry Web Bot Auth's parameters (its keyid must then be the thumbprint)");
  report(throws(() => signWebBotAuth({ ...wbaReq, authority: undefined }, ed.privateKey, { signatureAgent: AGENT_DIR, createdSeconds: created_s })) && throws(() => signRequest(wbaReq, ed.privateKey, "k", created_s, { signatureAgent: "http://operator.example/dir" }))
    && throws(() => signRequest(wbaReq, generateKeyPairSync("ec", { namedCurve: "P-384" }).privateKey, "k", created_s)), "web bot auth: no authority, a non-https agent, or a P-384 key is refused");

  // the directory: only keys that can sign now, Ed25519 or P-256, each kid its thumbprint, with nbf and exp
  const ecJwk = requestJwk(agentPub), edJwk = requestJwk(ed.publicKey), later = requestJwk(generateKeyPairSync("ed25519").publicKey);
  const d = httpMessageSignaturesDirectory([
    { jwk: edJwk, validFrom: "2026-01-01T00:00:00Z", validUntil: "2027-01-01T00:00:00Z" }, { jwk: ecJwk }, { jwk: ecJwk },
    { jwk: later, validFrom: "2027-06-01T00:00:00Z" }, { jwk: requestJwk(strangerKey), validUntil: "2026-01-01T00:00:00Z", compromised: true },
    { jwk: { kty: "AKP", alg: "ML-DSA-65", pub: "x" } as { kty: string } }, { jwk: requestJwk(generateKeyPairSync("ed25519").publicKey), validUntil: "2026-06-01T00:00:00Z" },
  ], NOW);
  report(d.keys.length === 2 && d.keys.every((k) => k.kid === jwkThumbprint(k) && k.use === "sig") && d.keys[0].nbf === Date.parse("2026-01-01T00:00:00Z") / 1000 && d.keys[0].exp === Date.parse("2027-01-01T00:00:00Z") / 1000,
    "directory: lists only keys valid now (not future, retired, compromised or ML-DSA), once each, kid the thumbprint, with nbf and exp", JSON.stringify(d.keys.map((k) => k.kty)));
  const fromManifest = httpMessageSignaturesDirectory({ recordKeys: [{ kid: "records", jwk: requestJwk(strangerKey) }], deliveryKeys: [{ kid: "deliveries", jwk: ecJwk }] } as never, NOW);
  report(fromManifest.keys.length === 1 && fromManifest.keys[0].kid === jwkThumbprint(ecJwk), "directory: from a manifest, its delivery keys (which sign requests), not its record keys");
  report(httpMessageSignaturesDirectoryIssues(d, created_s).length === 0 && httpMessageSignaturesDirectoryIssues({ keys: [{ ...d.keys[0], kid: "wrong" }] }, created_s).some((x) => x.includes("thumbprint"))
    && httpMessageSignaturesDirectoryIssues([], created_s).length === 1 && httpMessageSignaturesDirectoryIssues({ keys: [{ kty: "RSA", n: "x", e: "AQAB" }] }, created_s).length === 1
    && httpMessageSignaturesDirectoryIssues({ keys: [{ ...d.keys[1], exp: created_s - 1 }] }, created_s).some((x) => x.includes("valid now")),
    "directory: the checker accepts a good one, and catches a wrong kid, a non-JWKS, an unsupported key, and keys none valid now");
  report(HTTP_SIGNATURES_DIRECTORY_MEDIA_TYPE === "application/http-message-signatures-directory+json" && HTTP_SIGNATURES_DIRECTORY_PATH === "/.well-known/http-message-signatures-directory", "directory: the draft's path and media type");
}

// ---- 5. business hours
const hours = { timezone: "America/Chicago", weekdays: "08:00-20:00" };
const fridayNight = "2026-11-21T03:00:00Z";   // Friday 9:00 p.m. in Chicago
report(!isOpen(new Date(fridayNight), hours) && isOpen(new Date("2026-11-23T14:30:00Z"), hours), "hours: closed Friday night, open Monday morning");
report(addBusinessMinutes(fridayNight, 30, hours) === "2026-11-23T14:30:00Z", "hours: a 30-minute commitment made Friday night falls due Monday 8:30 a.m.", addBusinessMinutes(fridayNight, 30, hours));
const nineToFive = { timezone: "America/Chicago", weekdays: "09:00-17:00" }, monday9 = "2026-11-02T15:00:00Z";
const in120 = addBusinessMinutes(monday9, 120 * 60, nineToFive);
report(in120 === "2026-11-20T23:00:00Z" && businessMinutesBetween(monday9, in120, nineToFive) === 120 * 60, "hours: 120 business hours is three working weeks, not cut off at two", in120);
report(addBusinessMinutes(monday9, 30, { timezone: "America/Chicago", weekdays: "22:00-06:00" }) === "2026-11-03T04:30:00Z", "hours: a window past midnight opens at night", addBusinessMinutes(monday9, 30, { timezone: "America/Chicago", weekdays: "22:00-06:00" }));
report(hoursIssues({ timezone: "Central", weekdays: "9-5" }).length === 2 && addBusinessMinutes(monday9, 30, { timezone: "Central", weekdays: "09:00-17:00" }) === "2026-11-02T15:30:00Z",
  "hours: an unknown time zone or a malformed window is reported, and the clock falls back to elapsed time instead of throwing");
report(businessMinutesBetween(fridayNight, "2026-11-23T14:20:00Z", hours) === 20, "hours: answering Monday 8:20 a.m. took 20 business minutes");
// 0.103.0: holidays, as local dates, don't count; an overnight window still runs into one from the evening before
const thanksgiving = { ...hours, holidays: ["2026-11-26"] };   // Thursday
report(!isOpen(new Date("2026-11-26T16:00:00Z"), thanksgiving) && isOpen(new Date("2026-11-26T16:00:00Z"), hours), "hours: closed on a listed holiday, open that day without it");
report(addBusinessMinutes("2026-11-26T01:30:00Z", 60, thanksgiving) === "2026-11-27T14:30:00Z", "hours: an hour's commitment made Wednesday 7:30 p.m. runs 30 minutes that night and the rest Friday 8:30 a.m., skipping Thursday",
  addBusinessMinutes("2026-11-26T01:30:00Z", 60, thanksgiving));
const nights = { timezone: "America/Chicago", weekdays: "22:00-06:00", holidays: ["2026-11-26"] };
report(isOpen(new Date("2026-11-26T10:00:00Z"), nights) && !isOpen(new Date("2026-11-27T05:00:00Z"), nights), "hours: Wednesday night's window runs into the holiday morning; the holiday's own night window doesn't open");
clock = fridayNight;
const L = load("licenses.json");
const router = new ReferenceRouter({
  profiles: [{ institutionId: "example:inst_first_bank", version: 1, updatedAt: NOW, hostedBy: "registry",
    accepts: [{ requestType: "quote_request", verticals: ["mortgage"], states: ["IL"] }], delivery: { fallback: { email: ["q@bank.example"] } },
    responseChannels: ["portal"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4, hours } }] as never,
  institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: {}, transport: () => 200, notify: () => {}, now: () => clock,
  replySecret: "r", replyDomain: "reply.example", portalUrl: "https://publisher.example",
});
const scen = load("quote-request.json").valid[0].record.scenario;
router.submit({ id: "example:qr-hours", scenario: scen, routing: { mode: "chosen", providerIds: ["example:inst_first_bank"] }, createdAt: clock } as never);
clock = "2026-11-22T18:00:00Z"; router.tick();   // Sunday noon
report(!router.events.some((e) => e.type === "response.overdue"), "hours: nothing is overdue over the weekend");
clock = "2026-11-23T14:20:00Z";
router.receive({ id: "example:resp-hours", requestId: "example:qr-hours", providerId: "example:inst_first_bank", respondedBy: { kind: "system", systemId: "x" }, status: "acknowledged", channel: "portal", entry: "manual", respondedAt: clock } as never);
clock = "2026-11-23T15:00:00Z"; router.tick();
report(!router.events.some((e) => e.type === "response.overdue" && e.data.missed === "acknowledge") && router.promptness("example:inst_first_bank").ackOnTimeRate === 1,
  "hours: acknowledging Monday 8:20 a.m. counts as on time");

// ---- with request signing off, an unsigned call needs no signature headers; with it on, it still does
{
  const unsignedHeaders = (token: string) => ({ "agent-id": "agent:muse", "request-id": `r${++seq}`, "protocol-version": CAPABILITY_VERSION, authorization: `Bearer ${token}` });
  const off = mk(false).handle("list_quotes", unsignedHeaders("shopper"), { applicationId: "example:app-none" });
  report(off.httpStatus === 200, "signing off: an unsigned call isn't refused for missing signature headers", JSON.stringify(off.body).slice(0, 200));
  const on = mk(true).handle("list_quotes", unsignedHeaders("shopper"), { applicationId: "example:app-none" });
  report(on.httpStatus === 400 && JSON.stringify(on.body).includes("signature-input"), "signing on: an unsigned call is refused for its missing signature headers", JSON.stringify(on.body).slice(0, 200));
  const noAgent = mk(false).handle("list_quotes", { "request-id": `r${++seq}`, "protocol-version": CAPABILITY_VERSION, authorization: "Bearer shopper" }, { applicationId: "example:app-none" });
  report(noAgent.httpStatus === 400 && JSON.stringify(noAgent.body).includes("agent-id"), "signing off: a credentialed call still names its agent (Agent-Id)", JSON.stringify(noAgent.body).slice(0, 200));
}

// ---- the caller is the call's own: a throw or a nested call doesn't carry one call's caller into the next
{
  let hook: (() => void) | undefined;
  const rp = new ReferenceProvider({ products: [conforming], households: [], personKeys: { "person-1": personPub }, requestSigning: "off",
    now: () => { const f = hook; hook = undefined; f?.(); return clock; },
    authenticate: (h) => tokens[(h.authorization ?? "").replace("Bearer ", "")] ?? null });
  const state = () => { const x = rp as unknown as { principal?: Principal; callerAgent?: string; rawBody?: unknown }; return { principal: x.principal, callerAgent: x.callerAgent, rawBody: x.rawBody }; };
  const appBody = { scenarioId: "example:sc", productId: conforming.id, providerId: LENDER, householdRef: HH };
  rp.handle("create_application", H("shopper", { "idempotency-key": "leak-1" }), appBody);
  const after = state();
  report(after.principal === undefined && after.callerAgent === undefined && after.rawBody === undefined, "caller: after a call, its principal, agent and body are gone", JSON.stringify(after));
  hook = () => { throw new Error("boom"); };
  let threw = false;
  try { rp.handle("create_application", H("shopper", { "idempotency-key": "leak-2" }), appBody); } catch { threw = true; }
  const afterThrow = state();
  report(threw && afterThrow.principal === undefined && afterThrow.rawBody === undefined, "caller: a call that throws leaves no principal or body behind", JSON.stringify(afterThrow));
  let inner: string | undefined, outer: string | undefined;
  hook = () => { inner = (rp.handle("get_application", H("other-shopper"), { applicationId: "example:app-none" }).body as { error?: { code: string } }).error?.code; outer = state().principal?.subjectId; };
  rp.handle("create_application", H("shopper", { "idempotency-key": "leak-3" }), appBody);
  report(!!inner && outer === HH, "caller: a nested call (from a hook) gives the outer call its own caller back", JSON.stringify({ inner, outer }));
}

// 0.103.0: the person's own acts are marked, and MCP tools carry annotations
{
  const { mcpTools, OPERATIONS } = await import("../src/protocol/protocol");
  const { OPERATION_ACCESS } = await import("../src/protocol/security");
  const tools = mcpTools() as { name: string; description: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean }; _meta?: Record<string, unknown> }[];
  const human = Object.entries(OPERATION_ACCESS).filter(([, a]) => (a as { humanOnly?: true }).humanOnly).map(([n]) => n);
  report(human.length >= 8 && human.every((n) => (OPERATIONS as Record<string, { mutating: boolean }>)[n].mutating && !(OPERATION_ACCESS as Record<string, { open?: true }>)[n].open),
    "humanOnly: the person's own acts all change state and none is open", human.join(", "));
  const submit = tools.find((t) => t.name === "submit_application")!, search = tools.find((t) => t.name === "search_products")!, revoke = tools.find((t) => t.name === "revoke_consent")!;
  report(submit._meta?.["org.personalfinanceprotocol/humanOnly"] === true && submit.description.includes("ask them before calling") && !submit.annotations.readOnlyHint, "mcp: submitting an application is marked the person's own act");
  report(search.annotations.readOnlyHint && !search._meta && !revoke._meta && revoke.annotations.destructiveHint, "mcp: a search is read-only; revoking consent is destructive but never needs the person (leaving is never harder than joining)");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
