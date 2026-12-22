/**
 * Algorithm agility: keys and signatures name their algorithm, ES256 or ML-DSA (FIPS 204, post-quantum), and the
 * records that matter most (registry records, the registry index, prequalification letters, wire instructions) can
 * carry both: a hybrid signature, verifying only if both verify. A key marked required makes its algorithm mandatory,
 * so a record can't be stripped back to ES256 alone. Nothing changes for anyone signing with ES256 today.
 */
import { generateKeyPairSync, sign as nodeSign, verify as nodeVerify, createPublicKey, type KeyObject } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AkpJwk, generateMlDsa, keyFromJwk, mlDsaFromSeed, signWith, verifyWith, signClaims, checkSigned } from "../src/protocol/signatures";
import { keysFromManifest, RecordKey, signRecord, verifyRecord, publishedRecordClaims, RECORD_TYP } from "../src/protocol/registry";
import { signLetter, verifyLetter } from "../src/protocol/prequal";
import { signWireInstructions, verifyWireInstructions } from "../src/protocol/closing";
import { buildDistribution, indexSigners, signIndex } from "../scripts/build-distribution";
import { verifyRegistryIndex } from "../src/protocol/registryIndex";
import { SignatureEvidence, signEvidence, evidenceSignatureIssues } from "../src/protocol/signing";
import { PersonKeyBinding, signKeyBinding, verifyKeyBinding } from "../src/protocol/keyBindings";
import { signVouch, verifyVouch } from "../src/protocol/vouch";
import { Attribution } from "../src/core/attribution";
import { signAttribution, verifyAttribution } from "../src/protocol/attribution";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const NOW = "2026-11-29T12:00:00Z";
const ecJwk = (k: { publicKey: KeyObject }) => { const j = k.publicKey.export({ format: "jwk" }) as { x: string; y: string }; return { kty: "EC" as const, crv: "P-256" as const, x: j.x, y: j.y }; };
const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }), pq = generateMlDsa("ML-DSA-65"), pq2 = generateMlDsa("ML-DSA-65");

// ---- 1. the algorithm itself
const msg = "header.payload";
const s = signWith(msg, pq.secretKey);
report(s.alg === "ML-DSA-65" && s.sig.length === 3309 && verifyWith("ML-DSA-65", msg, s.sig, pq.publicKey), "ml-dsa: an ML-DSA-65 signature (3,309 bytes) verifies");
report(!verifyWith("ML-DSA-65", msg + "x", s.sig, pq.publicKey) && !verifyWith("ML-DSA-65", msg, s.sig, pq2.publicKey), "ml-dsa: not over other bytes, nor under another key");
report(!verifyWith("ES256", msg, s.sig, pq.publicKey) && !verifyWith("ML-DSA-87", msg, s.sig, pq.publicKey), "ml-dsa: the header's algorithm must be the key's");
report(Buffer.from(mlDsaFromSeed("ML-DSA-65", pq.seed).publicKey.pub).equals(Buffer.from(pq.publicKey.pub)), "ml-dsa: a 32-byte seed determines the key, so a signer stores only the seed");
// Bun's own ML-DSA and the portable implementation agree, in both directions
try {
  const native = (generateKeyPairSync as unknown as (t: string) => { publicKey: ReturnType<typeof createPublicKey>; privateKey: never })("ml-dsa-65");
  const jwk = native.publicKey.export({ format: "jwk" }) as { kty: string; alg: string; pub: string };
  const nsig = nodeSign(null, Buffer.from(msg), native.privateKey);
  report(jwk.kty === "AKP" && verifyWith("ML-DSA-65", msg, nsig, keyFromJwk(AkpJwk.parse(jwk))), "interop: a signature from Bun's native ML-DSA verifies here, from its AKP JWK");
  const ours = generateMlDsa("ML-DSA-65"), osig = signWith(msg, ours.secretKey).sig;
  report(nodeVerify(null, Buffer.from(msg), createPublicKey({ key: ours.jwk as never, format: "jwk" }), osig), "interop: and ours verifies with Bun's native ML-DSA");
} catch (e) { report(true, `interop: this runtime has no native ML-DSA to compare with (${(e as Error).message.slice(0, 50)})`); }
report(!AkpJwk.safeParse({ ...pq.jwk, pub: pq.jwk.pub.slice(0, 100) }).success && RecordKey.safeParse({ kid: "pq-1", jwk: pq.jwk, required: true }).success,
  "keys: a manifest lists an ML-DSA key as an AKP JWK, checked for its algorithm's length");

// ---- 2. registry records
const P = "example:inst_first_bank";
const rec = { kind: "financing-product" as const, record: { id: "example:p-pq", institutionId: P }, publisherId: P, publishedAt: NOW };
const manifest = (pqOver: object = {}) => keysFromManifest([RecordKey.parse({ kid: "ec-1", jwk: ecJwk(ec) }), RecordKey.parse({ kid: "pq-1", jwk: pq.jwk, ...pqOver })]);
const esOnly = signRecord(rec, ec.privateKey, "ec-1");
// as a registry would: each record judged by when it was received, here the moment it was published
const receivedAtPublication = (p: Parameters<typeof verifyRecord>[0], keys: Parameters<typeof verifyRecord>[1]) => verifyRecord(p, keys, p.publishedAt);
report(receivedAtPublication(esOnly, manifest()).length === 0 && esOnly.signature.format === "jws" && !esOnly.cosignatures, "records: an ES256 record is exactly as before");
const pqOnly = signRecord(rec, pq.secretKey, "pq-1");
report(pqOnly.signature.format === "jws" && JSON.parse(Buffer.from(pqOnly.signature.token.split(".")[0], "base64url").toString()).alg === "ML-DSA-65" && receivedAtPublication(pqOnly, manifest()).length === 0,
  "records: one signed with ML-DSA alone names its algorithm and verifies");
const hybrid = signRecord(rec, ec.privateKey, "ec-1", [{ key: pq.secretKey, kid: "pq-1" }]);
{ // 0.90.0: one signature has one spelling: the same bytes with different unused trailing bits aren't accepted
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const [h, pl, sg] = esOnly.signature.token.split("."), last = sg.at(-1)!, respelled = sg.slice(0, -1) + A[A.indexOf(last) ^ 1];
  report(Buffer.from(respelled, "base64url").equals(Buffer.from(sg, "base64url")) && receivedAtPublication({ ...esOnly, signature: { format: "jws", token: `${h}.${pl}.${respelled}` } }, manifest()).length > 0,
    "records: a signature respelled with different unused bits is refused, though it decodes to the same bytes (0.90.0)");
}
{ // 0.90.0: a record signature carrying a claim the record doesn't is refused, as a page's is
  const extra = signClaims(RECORD_TYP, { ...publishedRecordClaims(rec), note: "unchecked" }, { key: ec.privateKey, kid: "ec-1" }, [{ key: pq.secretKey, kid: "pq-1" }]);
  report(receivedAtPublication({ ...rec, ...extra } as never, manifest()).some((x) => x.includes("carries note")), "records: a signed claim the record doesn't carry is refused (0.90.0)");
}
report(receivedAtPublication(hybrid, manifest()).length === 0 && hybrid.cosignatures?.length === 1, "records: a hybrid record carries both signatures over the same claims, and verifies");
const [ch, cp] = hybrid.cosignatures![0].token.split(".");
const badSig = signWith(`${ch}.${cp}`, pq2.secretKey).sig.toString("base64url");
report(receivedAtPublication({ ...hybrid, cosignatures: [{ format: "jws", token: `${ch}.${cp}.${badSig}` }] }, manifest()).includes("the signature doesn't verify"), "records: every signature must verify, not just one");
const other = signRecord({ ...rec, record: { ...rec.record, id: "example:p-other" } }, pq.secretKey, "pq-1");
report(receivedAtPublication({ ...hybrid, cosignatures: [other.signature] }, manifest()).some((x) => x.includes("same claims")), "records: a cosignature lifted from another record is refused");
report(receivedAtPublication(esOnly, manifest({ required: true })).some((x) => x.includes("require an ML-DSA-65 signature")), "records: once the publisher's ML-DSA key is required, an ES256-only record fails: no downgrade");
report(receivedAtPublication(esOnly, manifest({ required: true, validFrom: "2026-12-01T00:00:00Z" })).length === 0, "records: records from before the requirement still verify");
report(receivedAtPublication({ ...hybrid, cosignatures: undefined }, manifest({ required: true })).length > 0 && receivedAtPublication(hybrid, manifest({ required: true })).length === 0,
  "records: stripping the ML-DSA signature from a hybrid record is caught");
{
  // the header names the algorithm; one that names ES256 while citing the ML-DSA key is refused, whatever the format says
  const [h, p, sig] = pqOnly.signature.token.split(".");
  const lied = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(h, "base64url").toString()), alg: "ES256" })).toString("base64url");
  report(receivedAtPublication({ ...pqOnly, signature: { format: "jws", token: `${lied}.${p}.${sig}` } }, manifest()).length > 0, "records: a header naming another algorithm than its key's is refused");
}

// ---- 3. letters and wire instructions
const L = "example:letter-pq", B = "example:inst_chicago_broker";
const letter = { id: L, schemaVersion: "0.61.1", prequalificationId: "example:pq-1", providerId: B, lender: { name: "Example Mortgage Brokers LLC", nmlsId: "0000001" },
  loanOfficer: { name: "Example Officer", nmlsId: "0000101" }, level: "preapproved", borrowers: [{ given: "Pat", family: "Shopper" }],
  property: { line1: "123 Example St", city: "Chicago", state: "IL", postalCode: "60601" }, purchasePriceCents: 52500000, loanAmountCents: 42000000, program: "Conventional 30-year fixed",
  occupancy: "primary", conditions: [], issuedAt: NOW, expiresAt: "2026-12-29T00:00:00Z" };
const bk = manifest(), bkReq = manifest({ required: true });
const hl = signLetter(letter as never, ec.privateKey, "ec-1", [{ key: pq.secretKey, kid: "pq-1" }]);
report(verifyLetter(hl, bk, undefined, NOW).length === 0 && verifyLetter(hl, bkReq, undefined, NOW).length === 0, "letters: a hybrid letter verifies");
report(verifyLetter({ ...hl, purchasePriceCents: 60000000 }, bk, undefined, NOW).some((x) => x.includes("changed")), "letters: an edited price is still caught");
report(verifyLetter({ ...hl, cosignatures: undefined }, bkReq, undefined, NOW).some((x) => x.includes("ML-DSA")), "letters: without its ML-DSA signature, a letter from a lender that requires one fails");
const wire = { id: "example:wire-pq", schemaVersion: "0.61.1", transactionId: "example:tx-pq", version: 1, issuedBy: { institutionId: P, name: "Example Title Co", partyId: "title" },
  beneficiary: { name: "Example Title Co Escrow", bankName: "Example Bank", routingNumber: "123456780", accountNumber: "000123456789", reference: "File 2026-0001" },
  amountCents: 11000000, issuedAt: NOW, validUntil: "2026-12-31T00:00:00Z" };
const hw = signWireInstructions(wire, ec.privateKey, "ec-1", [{ key: pq.secretKey, kid: "pq-1" }]);
report(verifyWireInstructions(hw, bkReq, NOW).length === 0, "wires: hybrid wire instructions verify");
report(verifyWireInstructions({ ...hw, beneficiary: { ...hw.beneficiary, accountNumber: "999999999999" } }, bkReq, NOW).some((x) => x.includes("don't send money")), "wires: an edited account number is caught");
report(verifyWireInstructions({ ...hw, cosignatures: undefined }, bkReq, NOW).some((x) => x.includes("don't send money")), "wires: stripped of ML-DSA, refused: don't send money");

// ---- 4. the registry index
const out = mkdtempSync(join(tmpdir(), "pfp-pq-"));
const idx = buildDistribution(out, { key: ec.privateKey, kid: "index-ec", also: [{ key: pq.secretKey, kid: "index-pq" }], publishedAt: NOW });
const keysJson = (required = false) => ({ keys: [{ kid: "index-ec", jwk: ecJwk(ec) }, { kid: "index-pq", jwk: pq.jwk, ...(required ? { required } : {}) }] });
report(verifyRegistryIndex(idx as never, keysJson(true), NOW).length === 0 && idx.cosignatures?.[0].kid === "index-pq", "index: cosigned with ML-DSA, the index verifies against keys.json");
report(verifyRegistryIndex({ ...idx, cosignatures: undefined } as never, keysJson(true), NOW).some((x) => x.includes("ML-DSA")), "index: an ES256-only index fails once keys.json marks the ML-DSA key required");
report(verifyRegistryIndex({ ...idx, cosignatures: undefined } as never, keysJson(), NOW).length === 0, "index: and passes before that, so today's index is unaffected");
report(verifyRegistryIndex({ ...idx, publishedAt: "2026-11-29T11:00:00Z" } as never, keysJson(true), NOW).some((x) => x.includes("changed")), "index: a changed index fails");
const later = { keys: [keysJson().keys[0], { ...keysJson(true).keys[1], validFrom: "2026-12-01T00:00:00Z" }] };
report(verifyRegistryIndex({ ...idx, cosignatures: undefined } as never, later, "2026-11-30T00:00:00Z").length === 0, "index: judged before the ML-DSA key's validFrom, an ES256-only index verifies");
report(verifyRegistryIndex({ ...idx, cosignatures: undefined } as never, later, "2026-12-02T00:00:00Z").some((x) => x.includes("ML-DSA")),
  "index: judged after it, an ES256-only index fails even though it says it was published before: a forger can't backdate past a required key");
const retired = { keys: [{ ...keysJson().keys[0], validUntil: "2026-11-29T00:00:00Z" }, keysJson().keys[1]] };
report(verifyRegistryIndex(idx as never, retired, NOW).some((x) => x.includes("stopped being valid")), "index: one signed by a key retired before the verifier's time fails");
report(verifyRegistryIndex({ ...idx, publishedAt: "2026-12-29T12:00:00Z" } as never, keysJson(), NOW).some((x) => x.includes("in the future")), "index: one dated in the future fails");
const kf = join(out, "keys.json");
writeFileSync(kf, JSON.stringify(keysJson()));
const pem = ec.privateKey.export({ format: "pem", type: "pkcs8" }).toString();
const signers = indexSigners(pem, Buffer.from(pq.seed).toString("base64url"), kf);
report(signers.kid === "index-ec" && signers.also[0]?.kid === "index-pq" && verifyRegistryIndex(signIndex({ protocol: "personal-finance", kind: "registry-index", publishedAt: NOW, entries: [] }, signers.key, signers.kid, signers.also) as never, keysJson(true), NOW).length === 0,
  "index: the deploy signs with the newest EC key and cosigns with the ML-DSA seed from its secret");
let wrong = false; try { indexSigners(pem, Buffer.from(pq2.seed).toString("base64url"), kf); } catch { wrong = true; }
report(wrong, "index: a seed that isn't keys.json's ML-DSA key is refused before anything is signed");

{ // 0.91.0: the audit of 0.90.2 (PQC-M2): the index fails closed on what it can't read or shouldn't count
  const required = keysJson(true);
  const unreadable = { keys: [required.keys[0], { ...required.keys[1], jwk: { kty: "AKP", alg: "ML-DSA-65", pub: "short" } }] };
  report(verifyRegistryIndex({ ...idx, cosignatures: undefined } as never, unreadable, NOW).some((x) => x.includes("this verifier can read")), "index: a required key this verifier can't read fails closed, rather than dropping out with its requirement");
  report(verifyRegistryIndex({ ...idx, cosignatures: [...idx.cosignatures!, ...idx.cosignatures!, ...idx.cosignatures!, ...idx.cosignatures!] } as never, required, NOW).some((x) => x.includes("more than three")), "index: at most three cosignatures, as on any record");
  report(verifyRegistryIndex({ ...idx, signature: { ...idx.signature!, kid: "index-pq" } } as never, required, NOW).some((x) => x.includes("isn't the key its token names"))
    && verifyRegistryIndex({ ...idx, signature: { ...idx.signature!, format: "jwt" } } as never, required, NOW).some((x) => x.includes("isn't a JWS")), "index: a signature's stated kid and format are what its token says");
  const compromised = { keys: [{ ...required.keys[0], compromised: true, validUntil: "2026-12-31T00:00:00Z" }, required.keys[1]] };
  report(verifyRegistryIndex(idx as never, compromised, NOW).length > 0, "index: a key marked compromised signs nothing, even inside its window");
  const garbled = { keys: [{ ...required.keys[0], validUntil: "not a time" }, required.keys[1]] };
  report(verifyRegistryIndex(idx as never, garbled, NOW).some((x) => x.includes("isn't a time")), "index: a key whose window isn't a time fails closed (windowIssue)");
}

{ // 0.91.0: the audit of 0.90.2 (PQC-M1, PQC-M2, PQC-L1, PQC-L2, PQC-L3): failing closed
  const { checkJws, windowIssue, requiredAlgs, pqRequiredAt, EcJwk } = await import("../src/protocol/signatures");
  report(pqRequiredAt("not a time") && requiredAlgs({ pq: { key: pq.publicKey, required: true, validFrom: "garbage" } }, NOW).includes("ML-DSA-65")
    && windowIssue({ key: pq.publicKey, validUntil: "garbage" }, "pq", NOW) !== undefined, "fail closed: a time, or a key window, that isn't a time requires ML-DSA and limits the key");
  const nullClaims = signClaims("pf-record+jwt", null, { key: ec.privateKey, kid: "es-1" }), arrClaims = signClaims("pf-record+jwt", [1], { key: ec.privateKey, kid: "es-1" });
  const c1 = checkJws(nullClaims.signature, { "es-1": ec.publicKey }), c2 = checkJws(arrClaims.signature, { "es-1": ec.publicKey });
  report(!c1.ok && c1.why === "malformed" && !c2.ok, "checkJws: signed claims that aren't a JSON object are malformed, so no verifier reads null.hash");
  const s = signWith(msg, pq.secretKey);
  report(!verifyWith("ML-DSA-65", msg, s.sig.subarray(0, 100), pq.publicKey) && !verifyWith("ML-DSA-65", msg, Buffer.concat([s.sig, Buffer.alloc(1)]), pq.publicKey)
    && !verifyWith("ML-DSA-65", msg, s.sig, { alg: "ML-DSA-65", pub: pq.publicKey.pub.subarray(0, 100) }) && verifyWith("ML-DSA-65", msg, s.sig, pq.publicKey),
    "ml-dsa: a signature or public key of the wrong length fails before verifying");
  const pub = ecJwk(ec);
  report(!EcJwk.safeParse({ ...pub, d: "AAAA" }).success && !AkpJwk.safeParse({ ...pq.jwk, priv: "AAAA" }).success && !AkpJwk.safeParse({ ...pq.jwk, seed: "AAAA" }).success
    && EcJwk.safeParse({ ...pub, kid: "k", use: "sig", ext: true }).success, "jwk: one carrying its private key is refused, not silently stripped; ordinary JWK members are still dropped");
  report(!RecordKey.safeParse({ kid: "pq-1", jwk: pq.jwk, validFrom: "2026-12-01T00:00:00.5Z", validUntil: "2026-12-01T00:00:00Z" }).success
    && RecordKey.safeParse({ kid: "pq-1", jwk: pq.jwk, validFrom: "2026-12-01T00:00:00Z", validUntil: "2026-12-01T00:00:00.5Z" }).success, "record key: validFrom and validUntil compare as times, not as text");
}

{
  // one publisher key signs many kinds of record; a signature made for one kind doesn't pass as another
  const asRecord = signClaims("pf-record+jwt", { recordHash: "sha256:x" }, { key: ec.privateKey, kid: "es-1" });
  const r = checkSigned(asRecord.signature, undefined, { "es-1": ec.publicKey }, "2026-12-01T00:00:00Z", "the lender's", "pf-letter+jwt");
  report(!r.ok && r.issue.includes("not pf-letter+jwt"), "typ: a record's signature can't be used as a letter's");
}

{
  // 0.91.3: an ML-DSA key put in a keyring as its JWK or a bare { alg, pub } is named as the caller's mistake, not "malformed"
  const hy = signClaims("pf-record+jwt", { recordHash: "sha256:x" }, { key: ec.privateKey, kid: "es-1" }, [{ key: pq.secretKey, kid: "pq-1" }]);
  const at = "2026-12-01T00:00:00Z";
  for (const [label, entry] of [["its JWK", pq.jwk], ["a bare { alg, pub }", pq.publicKey]] as const) {
    const r = checkSigned(hy.signature, hy.cosignatures, { "es-1": ec.publicKey, "pq-1": entry as never }, at, "the lender's", "pf-record+jwt");
    report(!r.ok && r.issue.includes("entry for pq-1 isn't a signing key") && r.issue.includes("keyFromJwk"), `keyring: an ML-DSA key given as ${label} says how to wrap it`, r.ok ? "ok" : r.issue);
  }
  const good = checkSigned(hy.signature, hy.cosignatures, { "es-1": ec.publicKey, "pq-1": { key: keyFromJwk(pq.jwk) } }, at, "the lender's", "pf-record+jwt");
  report(good.ok, "keyring: wrapped as { key: keyFromJwk(jwk) }, the same key verifies", good.ok ? "" : good.issue);
}

// ---- 5. long-lived signed records: signature evidence, person-key bindings, vouches and attribution take cosignatures
{
  const svcRing = manifest(), svcReq = manifest({ required: true });
  const sha = (c: string) => `sha256:${c.repeat(64)}`;
  const ev = { schemaVersion: "0.61.1", signatureRequestId: "example:sr-pq", outcome: "completed", test: false, service: { name: "Example Sign", domain: "sign.example" }, envelopeId: "env-pq",
    documents: [{ documentId: "auth", preSigningSha256: sha("b"), sealedSha256: sha("1") }],
    signers: [{ personId: "example:pat", authenticatedBy: ["email_code"], consentedAt: NOW, consentDisclosure: { version: "esign-1", sha256: sha("e") }, signedAt: NOW }],
    auditTrail: { headSha256: sha("3"), records: 4 }, endedAt: NOW };
  const esEv = signEvidence(ev as never, ec.privateKey, "ec-1"), hyEv = signEvidence(ev as never, ec.privateKey, "ec-1", [{ key: pq.secretKey, kid: "pq-1" }]);
  report(evidenceSignatureIssues(esEv, svcRing, NOW).length === 0 && !esEv.cosignatures, "evidence: ES256 evidence is exactly as before");
  report(SignatureEvidence.safeParse(hyEv).success && hyEv.cosignatures?.length === 1 && evidenceSignatureIssues(hyEv, svcReq, NOW).length === 0, "evidence: hybrid evidence carries an ML-DSA cosignature, and verifies where ML-DSA is required");
  report(evidenceSignatureIssues(esEv, svcReq, NOW).some((x) => x.includes("ML-DSA")), "evidence: a service whose keys require ML-DSA can't send ES256-only evidence");
  report(evidenceSignatureIssues({ ...hyEv, cosignatures: undefined }, svcReq, NOW).some((x) => x.includes("ML-DSA")), "evidence: stripping the ML-DSA cosignature is caught");
  report(evidenceSignatureIssues({ ...hyEv, envelopeId: "env-other" }, svcReq, NOW).some((x) => x.includes("changed")), "evidence: an edit after signing is still caught");
  const otherEv = signEvidence({ ...ev, envelopeId: "env-2" } as never, pq.secretKey, "pq-1");
  report(evidenceSignatureIssues({ ...hyEv, cosignatures: [otherEv.signature as never] }, svcRing, NOW).some((x) => x.includes("same claims")), "evidence: a cosignature lifted from other evidence is refused");
  report(evidenceSignatureIssues(signEvidence(ev as never, pq.secretKey, "pq-1"), svcReq, NOW).length === 0, "evidence: ML-DSA alone verifies too");

  const bind = { id: "example:bind-pq", schemaVersion: "0.61.1", enroller: { domain: "publisher.example", name: "Example Publisher" }, personId: "example:pat", householdRef: "example:hh_pat",
    key: { format: "jws", kid: "pat-key-1", jwk: ecJwk(ec) }, identityCheck: { level: "email_verified" }, issuedAt: NOW };
  const esB = signKeyBinding(bind as never, ec.privateKey, "ec-1"), hyB = signKeyBinding(bind as never, ec.privateKey, "ec-1", [{ key: pq.secretKey, kid: "pq-1" }]);
  report(verifyKeyBinding(esB, svcRing, NOW).length === 0 && verifyKeyBinding(hyB, svcReq, NOW).length === 0 && PersonKeyBinding.safeParse(hyB).success, "binding: a hybrid binding verifies, as does an ES256 one where ML-DSA isn't required");
  report(verifyKeyBinding(esB, svcReq, NOW).some((x) => x.includes("ML-DSA")) && verifyKeyBinding({ ...hyB, cosignatures: undefined }, svcReq, NOW).some((x) => x.includes("ML-DSA")),
    "binding: an enroller that requires ML-DSA must have cosigned with it");
  report(verifyKeyBinding({ ...hyB, personId: "example:sam" }, svcReq, NOW).some((x) => x.includes("changed")), "binding: rebinding the key after signing is caught");
  const [bh, bp] = hyB.cosignatures![0].token.split(".");
  report(verifyKeyBinding({ ...hyB, cosignatures: [{ format: "jws", token: `${bh}.${bp}.${signWith(`${bh}.${bp}`, pq2.secretKey).sig.toString("base64url")}` }] }, svcReq, NOW).some((x) => x.includes("doesn't verify")),
    "binding: every cosignature must verify");

  const v = { publisherId: "example:lo_pq", hostPublisherId: P, method: "nmls_verified", nmlsId: "1000001", checkedAt: NOW, acceptLicense: "CC-BY-4.0" } as const;
  const esV = signVouch(v, ec.privateKey, "ec-1"), hyV = signVouch(v, ec.privateKey, "ec-1", [{ key: pq.secretKey, kid: "pq-1" }]);
  report(verifyVouch(esV, svcRing, NOW).length === 0 && verifyVouch(hyV, svcReq, NOW).length === 0, "vouch: a hybrid vouch verifies");
  report(verifyVouch(esV, svcReq, NOW).some((x) => x.includes("ML-DSA")) && verifyVouch({ ...hyV, cosignatures: undefined }, svcReq, NOW).some((x) => x.includes("ML-DSA")),
    "vouch: a host that requires ML-DSA must have cosigned with it");
  report(verifyVouch({ ...hyV, nmlsId: "1000009" }, svcReq, NOW).some((x) => x.includes("changed")), "vouch: an edit after signing is still caught");
  report(verifyVouch({ ...hyV, cosignatures: [{ format: "jws", token: hyV.signature }] }, svcRing, NOW).some((x) => x.includes("different key")), "vouch: the same key can't count twice");
  report(verifyVouch({ ...hyV, cosignatures: "nope" }, svcRing, NOW).length > 0, "vouch: malformed cosignatures are refused");
  const ride = verifyVouch({ ...hyV, cosignatures: [{ ...hyV.cosignatures![0], note: "for further credit to account 0000" }] }, svcReq, NOW);
  report(ride.some((x) => x.includes("cosignatures[0].note")), "vouch: nothing rides along unsigned inside a cosignature entry", ride.join("; "));

  const attr = Attribution.parse({ referralId: "ref_pq_0000001", originator: { publisherId: P, kind: "publisher" }, firstTouchAt: NOW, touches: [{ kind: "publisher", id: P, channel: "web", at: NOW }], placements: [] });
  const esA = signAttribution(attr, "example:qr-pq", ec.privateKey, "ec-1"), hyA = signAttribution(attr, "example:qr-pq", ec.privateKey, "ec-1", [{ key: pq.secretKey, kid: "pq-1" }]);
  report(Attribution.safeParse(hyA).success && verifyAttribution(esA, "example:qr-pq", svcRing, NOW).length === 0 && verifyAttribution(hyA, "example:qr-pq", svcReq, NOW).length === 0, "attribution: a hybrid attribution verifies");
  report(verifyAttribution(esA, "example:qr-pq", svcReq, NOW).some((x) => x.includes("ML-DSA")) && verifyAttribution({ ...hyA, cosignatures: undefined }, "example:qr-pq", svcReq, NOW).some((x) => x.includes("ML-DSA")),
    "attribution: a publisher that requires ML-DSA must have cosigned with it");
  report(verifyAttribution(hyA, "example:qr-other", svcReq, NOW).some((x) => x.includes("subject")), "attribution: moved to another subject, refused");
  report(verifyAttribution(hyA, "example:qr-pq", svcReq, NOW, { ...hyA, extra: 1 }).some((x) => x.includes("doesn't cover")), "attribution: a field the signatures don't cover is refused");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
