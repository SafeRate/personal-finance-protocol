/**
 * Self-describing digests, and keys that say what they are.
 *
 * A digest is "<alg>:<lowercase hex>", the algorithm from a small registry (sha256, sha384, sha512, sha3-256,
 * sha3-512) and the hex its length. Records written for 0.61.0 or later prefix every digest; earlier ones may hold bare
 * 64-character hex, which means sha256, and a bare hash and its prefixed form compare equal, so links between records of
 * different versions hold. Verifiers read the algorithm from the value, accept any registered one, and refuse others.
 *
 * A node KeyObject signs and verifies only as ES256 when it is an EC key on P-256: an Ed25519, P-384, RSA or ML-DSA
 * KeyObject is refused, never treated as ES256. An ML-DSA JWK's `pub` is strict base64url of its parameter set's size.
 */
import { createHash, generateKeyPairSync, createSecretKey, sign as nodeSign, type KeyObject } from "node:crypto";
import { Digest, PrefixedDigest, DIGEST_ALGS, digestOf, digestMatches, sameDigest, parseDigest, Document } from "../src/core/primitives";
import { canonicalHash, canonicalHashMatches, canonicalJson, MandateClaims, quoteTermsMatch, verifyMandate, signHostAttested, signMandate, type MandateClaimsT } from "../src/protocol/mandates";
import { signRequest, verifyRequest } from "../src/protocol/security";
import { b64u } from "../src/protocol/es256";
import { fileMatches } from "../src/protocol/registryIndex";
import { chainEntry, chainIssues, buildExamPackage, verifyExamPackage, AuditEntry, GENESIS, type AuditEntryT } from "../src/protocol/audit";
import { evidenceIssues, SignatureRequest, type SignatureEvidenceT } from "../src/protocol/signing";
import { signRecord, verifyRecord } from "../src/protocol/registry";
import { signClaims, signWith, verifyWith, signJws, checkJws, checkSigned, algOf, keyObjectAlg, AkpJwk, generateMlDsa, ML_DSA, type MlDsaAlg } from "../src/protocol/signatures";
import { fulfill, InfoRequest } from "../src/core/infoRequests";
import { competingResponseIssues } from "../src/protocol/competing";
import { readFileSync } from "node:fs";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
const NOW = "2026-12-01T12:00:00Z";
const hex = (alg: string, s: string) => createHash(alg).update(s).digest("hex");
const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });

// ---- 1. the primitive
report(Object.entries(DIGEST_ALGS).every(([alg, n]) => digestOf("x", alg as never) === `${alg}:${hex(alg, "x")}` && hex(alg, "x").length === n), "digest: each registered algorithm, with the hex length it gives");
report(Digest.safeParse(`sha384:${hex("sha384", "x")}`).success && Digest.safeParse(hex("sha256", "x")).success && Digest.safeParse(`sha3-256:${hex("sha3-256", "x")}`).success, "digest: a sha384, a sha3-256 and a bare sha256 are all digests");
report(!Digest.safeParse(`md5:${hex("md5", "x")}`).success && !Digest.safeParse(`sha1:${hex("sha1", "x")}`).success && !Digest.safeParse(`SHA256:${hex("sha256", "x")}`).success, "digest: an unregistered algorithm is refused");
report(!Digest.safeParse(`sha384:${hex("sha256", "x")}`).success && !Digest.safeParse(`sha256:${hex("sha256", "x").toUpperCase()}`).success && !Digest.safeParse("sha256:").success, "digest: the wrong length, uppercase, or no hex is refused");
report(!PrefixedDigest.safeParse(hex("sha256", "x")).success && PrefixedDigest.safeParse(digestOf("x")).success, "digest: a prefixed digest must name its algorithm");
report(digestOf("x") === `sha256:${hex("sha256", "x")}` && canonicalHash({ b: 1, a: 2 }) === `sha256:${hex("sha256", '{"a":2,"b":1}')}`, "digest: sha256 by default, and canonicalHash still returns sha256:<hex>");

// ---- 2. computing and comparing read the algorithm from the value
report(digestMatches(digestOf("bytes", "sha512"), "bytes") && digestMatches(hex("sha256", "bytes"), "bytes") && !digestMatches(digestOf("bytes", "sha512"), "other"), "compare: bytes match a digest by the algorithm it names, bare hex as sha256");
report(!digestMatches(`md5:${hex("md5", "bytes")}`, "bytes") && !digestMatches("not a digest", "bytes"), "compare: an unknown algorithm never matches");
report(sameDigest(hex("sha256", "doc"), `sha256:${hex("sha256", "doc")}`) && sameDigest(`sha256:${hex("sha256", "doc")}`, hex("sha256", "doc")), "compare: a bare hash from an older record equals its sha256: form from a newer one");
report(!sameDigest(digestOf("doc"), digestOf("doc", "sha384")) && !sameDigest(undefined, undefined) && !sameDigest(`md5:${hex("md5", "x")}`, `md5:${hex("md5", "x")}`), "compare: different algorithms, nothing, or an unknown algorithm aren't the same");
report(canonicalHashMatches(canonicalHash({ a: 1 }, "sha384"), { a: 1 }) && canonicalHashMatches(hex("sha256", canonicalJson({ a: 1 })), { a: 1 }) && !canonicalHashMatches(canonicalHash({ a: 1 }, "sha384"), { a: 2 }),
  "compare: canonical hashes by any registered algorithm, and bare");
report(fileMatches(new TextEncoder().encode("file"), { sha256: digestOf("file", "sha512") }) && fileMatches(new TextEncoder().encode("file"), { sha256: hex("sha256", "file") })
  && !fileMatches(new TextEncoder().encode("file"), { sha256: `blake3:${hex("sha256", "file")}` }), "registry index: a downloaded file is checked by the digest's own algorithm; an unknown one fails");
report(parseDigest(hex("sha256", "x"))?.prefixed === false && parseDigest(digestOf("x", "sha3-512"))?.alg === "sha3-512", "parse: bare hex is sha256, a prefix names the algorithm");

// ---- 3. records: from 0.61.0 every digest names its algorithm; earlier records keep bare hex
const doc = (v: string | undefined, sha256: string) => Document.safeParse({ id: "example:doc-1", ...(v ? { schemaVersion: v } : {}), kind: "bank_statement", periodOrDate: "2026-11-30", receivedAt: NOW, sha256, storageRef: "r2://d/1", sensitivity: "personal" });
report(doc("0.61.0", digestOf("pdf", "sha384")).success && doc("0.61.0", digestOf("pdf")).success, "document: at 0.61.0 a sha384 or a sha256: digest is valid");
report(!doc("0.61.0", hex("sha256", "pdf")).success, "document: at 0.61.0 bare hex is refused");
report(doc("0.60.0", hex("sha256", "pdf")).success && doc(undefined, hex("sha256", "pdf")).success && doc("0.60.0", digestOf("pdf", "sha512")).success, "document: at 0.61.0, or with no version, bare hex is still valid, and a named algorithm is accepted too");
report(!doc("0.61.0", `md5:${hex("md5", "pdf")}`).success && !doc("0.60.0", `whirlpool:${hex("sha256", "pdf")}`).success, "document: an unknown algorithm is refused at any version");
const claims = { schemaVersion: "0.61.0", id: "m-1", subject: "example:hh", personId: "example:pat", issuedAt: NOW, expiresAt: "2026-12-02T12:00:00Z", humanPresent: true, type: "lock_acceptance", quoteId: "example:q-1", lockDays: 30 };
report(MandateClaims.safeParse({ ...claims, quoteHash: canonicalHash({ q: 1 }, "sha384") }).success && !MandateClaims.safeParse({ ...claims, quoteHash: hex("sha256", "q") }).success
  && MandateClaims.safeParse({ ...claims, schemaVersion: "0.60.0", quoteHash: hex("sha256", "q") }).success, "mandate: a lock acceptance's quoteHash names its algorithm from 0.61.0, not before");
report(!MandateClaims.safeParse({ ...claims, type: "document_signature", quoteId: undefined, lockDays: undefined, signatureRequestId: "example:sr-1", documentId: "d", fieldKeys: ["f"], preSigningSha256: hex("sha256", "d") }).success,
  "mandate: a document signature's preSigningSha256 names its algorithm from 0.61.0");
const quote = { id: "example:q-1", loanEstimate: { documentId: "example:le-1" } };
report(quoteTermsMatch(canonicalHash(quote, "sha512"), quote) && quoteTermsMatch(canonicalHash(quote), quote) && !quoteTermsMatch(canonicalHash({ ...quote, id: "x" }, "sha512"), quote), "lock: the person's acceptance of a quote is checked by its hash's own algorithm");
{
  // a host attestation of a consent written for 0.61.0 names its screen digest's algorithm
  const att = { host: { domain: "publisher.example", name: "Example Publisher" }, sessionId: "s-1", verifiedBy: "email_verified" as const, at: NOW, personPresent: true };
  const consent = { schemaVersion: "0.61.0", id: "m-2", subject: "example:hh", personId: "example:pat", issuedAt: NOW, expiresAt: "2026-12-02T12:00:00Z", humanPresent: true, type: "revocation" as const, revokesMandateId: "m-1" };
  const hostPq = generateMlDsa("ML-DSA-65"), HPQ = [{ key: hostPq.secretKey, kid: "host-pq" }];   // 0.68.0: the host cosigns
  const ring = { "host-1": { key: ec.publicKey, host: "publisher.example", kind: "host" as const }, "host-pq": { key: hostPq.publicKey, host: "publisher.example", kind: "host" as const } };
  report(verifyMandate(signHostAttested(consent, { ...att, screenSha256: digestOf("screen", "sha384") }, ec.privateKey, "host-1", HPQ), ring).ok
    && !verifyMandate(signHostAttested(consent, { ...att, screenSha256: hex("sha256", "screen") }, ec.privateKey, "host-1", HPQ), ring).ok
    && verifyMandate(signHostAttested({ ...consent, schemaVersion: "0.60.0" }, { ...att, screenSha256: hex("sha256", "screen") }, ec.privateKey, "host-1", HPQ), ring).ok,
  "attestation: a 0.61.0 consent's screen digest names its algorithm; a 0.60.0 one's may be bare");
}

// ---- 4. links across versions: bare and prefixed forms of one sha256 are the same
const d = (c: string) => hex("sha256", c);
const req = SignatureRequest.parse(JSON.parse(readFileSync("conformance/signature-request.json", "utf8")).valid[0].record);   // a current request: sha256:<hex>
const evidence = (pre: (bare: string) => string) => ({ signatureRequestId: req.id, test: req.test, outcome: "declined", endedAt: req.createdAt,
  documents: req.documents.map((x) => ({ documentId: x.id, preSigningSha256: pre(x.sha256), ...(x.uploadedSha256 ? { uploadedSha256: pre(x.uploadedSha256) } : {}), preparation: [] })),
  signers: [] }) as unknown as SignatureEvidenceT;
report(!evidenceIssues(req, evidence((h) => h.replace(/^sha256:/, ""))).some((x) => x.includes("different version") || x.includes("different upload")), "signing: evidence with bare hashes matches a request's sha256:<hex> ones");
report(evidenceIssues(req, evidence((h) => digestOf(h, "sha384"))).some((x) => x.includes("different version")), "signing: a digest by another algorithm isn't the same document");
report(competingResponseIssues({ id: "example:co-1", providerId: "example:b" } as never, { requestId: "example:co-1", providerId: "example:b", respondedAt: NOW, respondBy: NOW, outcome: "loan_estimate",
  quote: { kind: "provider_quote", provider: { institutionId: "example:b" } } } as never, { shared: d("le"), answer: `sha256:${d("le")}` }).some((x) => x.includes("the one it was shown")),
  "competing offers: a lender's answer whose Loan Estimate hash is the shared one in its other form is still caught");
{
  const r = InfoRequest.parse({ key: "loe-1", stage: "prior_to_approval", kind: "explanation", explanation: { topic: "the deposit" }, reason: "large deposit", requestedOf: "borrower", status: "open", history: [{ status: "open", at: NOW, by: "uw" }] });
  const text = "It was a gift from my parent.", h = canonicalHash(text, "sha384");
  report(fulfill(structuredClone(r), { at: NOW, by: { kind: "person", id: "example:pat" }, explanation: { text, textHash: h, attestationMandateId: "m-3" } }, { attestationHash: h }, NOW, "borrower").length === 0,
    "requests: an explanation hashed with sha384 is checked by that algorithm");
  const bare = hex("sha256", JSON.stringify(text));
  report(fulfill(structuredClone(r), { at: NOW, by: { kind: "person", id: "example:pat" }, explanation: { text, textHash: bare, attestationMandateId: "m-3" } }, { attestationHash: `sha256:${bare}` }, NOW, "borrower").length === 0,
    "requests: an attestation over sha256:<hex> covers the same explanation hashed as bare hex");
}

// ---- 5. the audit chain: old trails stay valid, new ones can name their algorithm, and links compare across forms
const entry = (prev: AuditEntryT | undefined, at: string, alg?: "sha256" | "sha384") => chainEntry(prev, { at, providerId: "example:bank", action: "audit_read", actor: { role: "provider", id: "example:bank" } }, alg);
const e0 = entry(undefined, "2026-12-01T10:00:00Z"), e1 = entry(e0, "2026-12-01T10:01:00Z");
report(/^[0-9a-f]{64}$/.test(e1.hash) && chainIssues([e0, e1]).length === 0 && AuditEntry.safeParse(e1).success, "audit: a trail begun with bare sha256 hex goes on that way and verifies");
const e2 = entry(e1, "2026-12-01T10:02:00Z", "sha384"), e3 = entry(e2, "2026-12-01T10:03:00Z");
report(e2.hash.startsWith("sha384:") && e3.hash.startsWith("sha384:") && chainIssues([e0, e1, e2, e3]).length === 0 && AuditEntry.safeParse(e3).success, "audit: a trail can move to a named algorithm, and keeps it");
{
  // written by a newer writer that names the algorithm of the link: sha256:<hex> after an entry whose hash is that bare hex
  const { hash: _h, ...body } = { ...e2, prevHash: `sha256:${e1.hash}` };
  const relinked = { ...body, hash: digestOf(canonicalJson(body), "sha384") };
  report(chainIssues([e0, e1, relinked]).length === 0 && chainIssues([e0, e1, { ...relinked, prevHash: `sha256:${"f".repeat(64)}` }]).some((x) => x.includes("doesn't follow")),
    "audit: an entry whose prevHash is sha256:<hex> follows one whose hash is the same bare hex (and only that one)");
}
report(chainIssues([e0, e1, { ...e2, refs: { x: 1 } }]).some((x) => x.includes("altered")), "audit: an altered sha384 entry is still caught");
report(!AuditEntry.safeParse({ ...e1, hash: `md5:${hex("md5", "x")}` }).success, "audit: an entry hashed with an unknown algorithm is refused");
report(chainIssues([{ ...e0, prevHash: `sha256:${GENESIS}` }].map((e) => ({ ...e, hash: digestOf(canonicalJson((({ hash: _h, ...b }) => b)(e)), "sha256") }))).length === 0, "audit: the genesis link compares in either form");
{
  const meta = (v: string) => ({ id: `example:exam-${v}`, schemaVersion: v, providerId: "example:bank", request: { authority: "Example Regulator", reference: "EX-1", requestedAt: "2026-12-01T09:00:00Z" },
    period: { from: "2026-12-01T00:00:00Z", to: "2026-12-02T00:00:00Z" }, generatedAt: "2026-12-01T11:00:00Z" });
  const keys = { "bank-ec": ec.publicKey };
  const p61 = buildExamPackage([e0, e1, e2, e3], meta("0.61.0"), ec.privateKey, "bank-ec"), p60 = buildExamPackage([e0, e1], meta("0.60.0"), ec.privateKey, "bank-ec");
  const claimOf = (p: { signature: { token: string } }) => JSON.parse(Buffer.from(p.signature.token.split(".")[1], "base64url").toString()).packageHash as string;
  report(claimOf(p61).startsWith("sha256:") && /^[0-9a-f]{64}$/.test(claimOf(p60)), "exam: a package for 0.61.0 names its hash's algorithm; one for 0.61.0 keeps bare hex");
  report(verifyExamPackage(p61, keys, NOW).length === 0 && verifyExamPackage(p60, keys, NOW).length === 0, "exam: both verify, each by the algorithm its claim names");
  const { signature: _s, cosignatures: _c, ...body } = p61;
  const by384 = { ...body, ...signClaims("pf-exam+jwt", { packageId: body.id, providerId: body.providerId, packageHash: digestOf(canonicalJson(body), "sha384") }, { key: ec.privateKey, kid: "bank-ec" }) };
  report(verifyExamPackage(by384, keys, NOW).length === 0, "exam: a package whose signed hash is sha384 verifies");
  const byMd5 = { ...body, ...signClaims("pf-exam+jwt", { packageId: body.id, providerId: body.providerId, packageHash: `md5:${createHash("md5").update(canonicalJson(body)).digest("hex")}` }, { key: ec.privateKey, kid: "bank-ec" }) };
  report(verifyExamPackage(byMd5, keys, NOW).some((x) => x.includes("changed")), "exam: one whose signed hash names an unknown algorithm is refused");
}
{
  // a published record signed over a sha384 record hash
  const rec = { kind: "financing-product" as const, record: { id: "example:p-1", institutionId: "example:inst_first_bank" }, publisherId: "example:inst_first_bank", publishedAt: NOW };
  const signed = signRecord(rec, ec.privateKey, "ec-1"), ring = { "ec-1": ec.publicKey };
  const claimsOf = JSON.parse(Buffer.from(signed.signature.token.split(".")[1], "base64url").toString());
  const by384 = { ...rec, ...signClaims("pf-record+jwt", { ...claimsOf, recordHash: canonicalHash(rec.record, "sha384") }, { key: ec.privateKey, kid: "ec-1" }) };
  const byBad = { ...rec, ...signClaims("pf-record+jwt", { ...claimsOf, recordHash: `sha1:${hex("sha1", canonicalJson(rec.record))}` }, { key: ec.privateKey, kid: "ec-1" }) };
  report(verifyRecord(signed, ring, NOW).length === 0 && verifyRecord(by384, ring, NOW).length === 0, "registry: a record signed over a sha384 record hash verifies");
  report(verifyRecord(byBad, ring, NOW).some((x) => x.includes("recordHash")) && verifyRecord({ ...by384, record: { ...rec.record, id: "example:p-1", extra: 1 } } as never, ring, NOW).some((x) => x.includes("recordHash")),
    "registry: an unknown algorithm, or a changed record, fails");
}

// ---- 6. a KeyObject signs and verifies only as ES256, on P-256
const p384 = generateKeyPairSync("ec", { namedCurve: "P-384" }), ed = generateKeyPairSync("ed25519"), rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const others: [string, { publicKey: KeyObject; privateKey: KeyObject }][] = [["P-384", p384], ["Ed25519", ed], ["RSA", rsa]];
try { others.push(["ML-DSA KeyObject", (generateKeyPairSync as unknown as (t: string) => { publicKey: KeyObject; privateKey: KeyObject })("ml-dsa-65")]); } catch { /* this runtime has no native ML-DSA */ }
report(keyObjectAlg(ec.publicKey) === "ES256" && keyObjectAlg(ec.privateKey) === "ES256" && algOf(ec.publicKey) === "ES256", "keys: a P-256 KeyObject is ES256, read from the key (its named curve)");
for (const [name, k] of others) {
  report(keyObjectAlg(k.publicKey) === undefined && algOf(k.privateKey) === undefined, `keys: a ${name} KeyObject isn't ES256`);
  report(throws(() => signWith("h.p", k.privateKey)) && throws(() => signJws({ typ: "x" }, "{}", k.privateKey)) && throws(() => signClaims("pf-record+jwt", {}, { key: k.privateKey, kid: "k" })),
    `keys: a ${name} key is refused for signing, with a clear error, not signed as ES256`);
  const es = signClaims("pf-record+jwt", { a: 1 }, { key: ec.privateKey, kid: "k" }).signature;
  const [h, p, s] = es.token.split(".");
  report(!verifyWith("ES256", `${h}.${p}`, Buffer.from(s, "base64url"), k.publicKey) && checkJws(es, { k: k.publicKey }).ok === false, `keys: a ${name} key never verifies an ES256 signature`);
}
{
  let msg = ""; try { signWith("h.p", ed.privateKey); } catch (e) { msg = (e as Error).message; }
  report(msg.includes("only as ES256") && msg.includes("ed25519"), "keys: the refusal says why", msg);
  report(throws(() => signWith("h.p", createSecretKey(Buffer.alloc(32)))) && keyObjectAlg(createSecretKey(Buffer.alloc(32))) === undefined, "keys: a secret KeyObject is refused");
  // a keyring that requires a key nothing can sign with fails closed, rather than silently dropping the requirement
  const es = signClaims("pf-record+jwt", { a: 1 }, { key: ec.privateKey, kid: "ec" });
  const r = checkSigned(es.signature, undefined, { ec: ec.publicKey, odd: { key: p384.publicKey, required: true } }, NOW, "the publisher's", "pf-record+jwt");
  report(!r.ok, "keys: a required key of an unsupported type fails closed");
}

// ---- 6b. mandates and RFC 9421 request signatures go through the same key-type check
{
  const lock = claims as unknown as MandateClaimsT;
  const att = { host: { domain: "publisher.example", name: "Example Publisher" }, sessionId: "s-1", verifiedBy: "email_verified" as const, at: NOW, personPresent: true, screenSha256: digestOf("screen") };
  const req = { method: "POST", path: "/applications", headers: { "agent-id": "agent:muse" }, body: "{}" };
  for (const [name, k] of others) {
    // Ed25519 signs RFC 9421 requests (Web Bot Auth interop, from 0.63), but never a mandate or an attestation
    report(throws(() => signMandate(lock, k.privateKey, "k")) && throws(() => signHostAttested(lock, att, k.privateKey, "k")) && (name === "Ed25519" || throws(() => signRequest(req, k.privateKey, "k", 1_800_000_000))),
      `keys: a ${name} key is refused for mandates and host attestations${name === "Ed25519" ? "" : ", and request signatures"}`);
  }
  // a P-384 key can produce an ECDSA-over-SHA-256 signature; labeled ES256, it must not verify as one
  const p384Sign = (data: string) => nodeSign("sha256", Buffer.from(data), { key: p384.privateKey, dsaEncoding: "ieee-p1363" });
  const forge = (typ: string, body: unknown) => {
    const h = b64u(JSON.stringify({ alg: "ES256", typ, kid: "k" })), p = b64u(JSON.stringify(body));
    return `${h}.${p}.${b64u(p384Sign(`${h}.${p}`))}`;
  };
  report(verifyMandate({ format: "jws", token: forge("pf-mandate+jwt", lock) }, { k: p384.publicKey }).ok === false
    && verifyMandate({ format: "jws", token: forge("pf-mandate+jwt", lock) }, { k: { key: p384.publicKey, personId: "example:pat", householdRef: "example:hh" } }).ok === false,
    "mandate: an ES256-labeled JWS from a P-384 key doesn't verify");
  report(verifyMandate({ format: "host-attested", token: forge("pf-attested+jwt", { claims: { ...lock, type: "revocation", revokesMandateId: "m-0", quoteId: undefined, lockDays: undefined }, attestation: att }) },
    { k: { key: p384.publicKey, host: "publisher.example", kind: "host" } }).ok === false, "attestation: nor does a host attestation from a P-384 key");
  // the same request signed with the P-384 key over the RFC 9421 signature base
  const signed = signRequest(req, ec.privateKey, "k", 1_800_000_000);
  const params = signed["signature-input"].slice("sig1=".length), components = params.slice(1, params.indexOf(")")).split(" ").map((c) => c.replace(/"/g, ""));
  const value = (c: string) => c === "@method" ? "POST" : c === "@path" ? "/applications" : c === "@query" ? "?" : signed[c];
  const base = [...components.map((c) => `"${c}": ${value(c)}`), `"@signature-params": ${params}`].join("\n");
  report(verifyRequest({ ...req, headers: signed }, { k: { key: ec.publicKey, agentId: "agent:muse" } }, 1_800_000_000).length === 0, "request signature: the base rebuilt here is the one signed");
  const forged = { ...signed, signature: `sig1=:${p384Sign(base).toString("base64")}:` };
  report(verifyRequest({ ...req, headers: forged }, { k: { key: p384.publicKey, agentId: "agent:muse" } }, 1_800_000_000).some((x) => x.includes("doesn't verify")),
    "request signature: an agent key that isn't P-256 never verifies, though it signed the base");
}

// ---- 7. ML-DSA public keys: strict base64url, the parameter set's size
const SIZES: Record<MlDsaAlg, number> = { "ML-DSA-44": 1312, "ML-DSA-65": 1952, "ML-DSA-87": 2592 };
for (const alg of ML_DSA) {
  const k = generateMlDsa(alg);
  report(k.publicKey.pub.length === SIZES[alg] && AkpJwk.safeParse(k.jwk).success, `akp: an ${alg} key is ${SIZES[alg]} bytes and parses`);
  report(!AkpJwk.safeParse({ ...k.jwk, pub: `${k.jwk.pub}=` }).success && !AkpJwk.safeParse({ ...k.jwk, pub: `${k.jwk.pub.slice(0, 10)} ${k.jwk.pub.slice(10)}` }).success
    && !AkpJwk.safeParse({ ...k.jwk, pub: `+${k.jwk.pub.slice(1)}` }).success && !AkpJwk.safeParse({ ...k.jwk, pub: `/${k.jwk.pub.slice(1)}` }).success,
    `akp: an ${alg} pub with padding, whitespace or standard-base64 characters is refused`);
  report(!AkpJwk.safeParse({ ...k.jwk, pub: `${k.jwk.pub}!!` }).success && !AkpJwk.safeParse({ ...k.jwk, pub: `${k.jwk.pub}AAAA` }).success && !AkpJwk.safeParse({ ...k.jwk, pub: k.jwk.pub.slice(0, -4) }).success,
    `akp: an ${alg} pub with stray characters, or the wrong length, is refused`);
}
{
  const k = generateMlDsa("ML-DSA-44");
  report(!AkpJwk.safeParse({ ...k.jwk, alg: "ML-DSA-65" }).success, "akp: a key's size must be its named parameter set's");
  // the last character of 1312 bytes in base64url carries 2 spare bits: a non-canonical one decodes to the same bytes
  const last = k.jwk.pub.at(-1)!, alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const twin = k.jwk.pub.slice(0, -1) + alphabet[alphabet.indexOf(last) ^ 1];
  report(!AkpJwk.safeParse({ ...k.jwk, pub: twin }).success, "akp: a non-canonical encoding of the same key is refused");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
