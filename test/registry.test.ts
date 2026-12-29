/**
 * Registries: a lender publishes signed records; the registry lists every valid one it owns, keeps every revision,
 * rejects anything unsigned, tampered, or someone else's, and anyone (a mirror) can check the signatures without
 * trusting the registry.
 */
import { digestOf } from "../src/core/digest";
import { generateMlDsa } from "../src/protocol/signatures";
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceRegistry, signRecord, verifyRecord, verifyPublished, keysFromManifest, hostFromManifest, RecordKey, hostedRecordsUrl, MAX_HOSTED_RECORDS, type PublishedRecordT } from "../src/protocol/registry";
import { Manifest } from "../src/protocol/protocol";
import { accessIssue } from "../src/protocol/security";
import { Hostname, HttpsUrl } from "../src/core/primitives";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const NOW = "2026-11-23T15:00:00Z";
const product = load("financing-product.json").valid.find((c: { name: string }) => c.name === "wholesaleConforming").record;
const LENDER = product.institutionId as string;            // example:inst_wholesale
const OTHER = "acme:inst_acme";

// ---- 1. the lender's manifest lists its record keys; fetching it from the lender's domain is the domain check
const { privateKey: lenderKey, publicKey: lenderPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const { privateKey: otherKey, publicKey: otherPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = lenderPub.export({ format: "jwk" }) as { kty: "EC"; crv: "P-256"; x: string; y: string };
const recordKeys = [RecordKey.parse({ kid: "records-2026", jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } })];
const lenderManifest = Manifest.safeParse({
  protocol: "personal-finance", schemaVersion: "0.61.1", publisher: { name: "Example Wholesale", url: "https://wholesale.example", institutionId: LENDER },
  capabilities: [{ name: "org.personalfinanceprotocol.registry", version: "2026-11-23", spec: "https://personalfinanceprotocol.org/spec/2026-11-23/registry" }],
  bindings: [{ transport: "rest", endpoint: "https://wholesale.example/personal-finance" }], auth: { scopes: ["finance:publish"] },
  mandates: { formats: ["jws"], keyDiscovery: "n/a" }, requestSigning: { standard: "rfc9421", algorithms: ["ecdsa-p256-sha256"] },
  recordKeys, registries: ["https://registry.example/personal-finance"],
});
report(lenderManifest.success, "manifest: a lender lists its record keys and the registries it publishes to", lenderManifest.success ? "" : lenderManifest.error.message);
const registryManifest = Manifest.safeParse({ ...(lenderManifest.success ? lenderManifest.data : {}), publisher: { name: "Example Registry", url: "https://registry.example" },
  recordKeys: undefined, registries: undefined,
  registry: { hosts: ["financing-product", "provider-profile", "license"], listing: "every_valid_signed_record", history: "append_only", license: "CC-BY-4.0", snapshots: "https://registry.example/snapshots" } });
report(registryManifest.success, "manifest: a registry states what it hosts, that it lists every valid signed record, keeps history, and its license");
report(!Manifest.safeParse({ ...registryManifest.data, registry: { ...registryManifest.data?.registry, listing: "curated" } }).success, "manifest: a registry can't declare curated listing");

const registry = new ReferenceRegistry({ now: () => NOW, hosts: ["financing-product", "provider-profile", "license"] });
registry.registerPublisher({ publisherId: LENDER, domain: "wholesale.example", keys: keysFromManifest(recordKeys), domainVerified: true });
registry.registerPublisher({ publisherId: OTHER, domain: "acme.example", keys: { "acme-1": otherPub }, domainVerified: false });

const sign = (record: Record<string, unknown>, publisherId = LENDER, key = lenderKey, kid = "records-2026"): PublishedRecordT =>
  signRecord({ kind: "financing-product", record, publisherId, publishedAt: NOW }, key, kid);

// ---- 2. publishing
const v1 = sign(product);
const r1 = registry.publish(v1);
report(r1.ok && r1.entry.revision === 1, "publish: a signed, valid record the lender owns is listed as revision 1", r1.ok ? "" : r1.issues.join("; "));
const again = registry.publish(sign(product));
report(again.ok && again.entry.revision === 1 && registry.history(product.id).length === 1, "publish: the same record again adds no revision");
const v2rec = { ...product, meta: { ...product.meta, version: product.meta.version + 1 }, borrower: { ...product.borrower, credit: { ...product.borrower.credit, minScore: 660 } } };
const r2 = registry.publish(sign(v2rec));
report(r2.ok && r2.entry.revision === 2, "publish: a new version is revision 2", r2.ok ? "" : r2.issues.join("; "));
const stale = registry.publish(sign({ ...v2rec, borrower: { ...v2rec.borrower, dti: { max: 45 } } }));
report(!stale.ok && stale.issues.some((i) => i.includes("doesn't follow")), "publish: a change without a higher version is refused", stale.ok ? "" : stale.issues.join("; "));

// 0.77.0: a data publisher publishes Treasury reference data and end-of-day prices, in its own namespace
const note = load("instrument.json").valid.find((c: { name: string }) => c.name === "noteWithAuctions").record;
const price = load("instrument-price.json").valid.find((c: { name: string }) => c.name === "noteWithComputed").record;
const dataReg = new ReferenceRegistry({ now: () => NOW, hosts: ["instrument", "instrument-price"] });
dataReg.registerPublisher({ publisherId: LENDER, domain: "wholesale.example", keys: keysFromManifest(recordKeys), domainVerified: true });
const pi = dataReg.publish(signRecord({ kind: "instrument", record: note, publisherId: LENDER, publishedAt: NOW }, lenderKey, "records-2026"));
const pp = dataReg.publish(signRecord({ kind: "instrument-price", record: price, publisherId: LENDER, publishedAt: NOW }, lenderKey, "records-2026"));
report(pi.ok && pp.ok, "publish: an instrument with its auctions, and its end-of-day prices, are publishable kinds", [pi, pp].flatMap((r) => r.ok ? [] : r.issues).join("; "));
const badPrice = dataReg.publish(signRecord({ kind: "instrument-price", record: { ...price, id: "example:px-zero", buy: 0 }, publisherId: LENDER, publishedAt: NOW }, lenderKey, "records-2026"));
report(!badPrice.ok, "refused: a price record giving 0 for a side the source didn't quote");

// ---- 3. what a registry refuses
const tampered = { ...sign(v2rec), record: { ...v2rec, meta: { ...v2rec.meta, version: v2rec.meta.version + 1 }, borrower: { ...v2rec.borrower, credit: { ...v2rec.borrower.credit, minScore: 500 } } } };
const rt = registry.publish(tampered);
report(!rt.ok && rt.issues.some((i) => i.includes("recordHash")), "refused: a record changed after it was signed", rt.ok ? "" : rt.issues.join("; "));
const wrongKey = registry.publish(sign({ ...v2rec, meta: { ...v2rec.meta, version: 9 } }, LENDER, otherKey, "records-2026"));
report(!wrongKey.ok && wrongKey.issues.some((i) => i.includes("signature")), "refused: signed with a key that isn't the lender's");
const notOwned = registry.publish(sign({ ...product, id: "acme:conforming" }));
report(!notOwned.ok && notOwned.issues.some((i) => i.includes("namespace")), "refused: a record in another publisher's namespace");
const otherInst = registry.publish(sign({ ...product, id: "example:someone-elses", institutionId: "example:inst_other" }));
report(!otherInst.ok && otherInst.issues.some((i) => i.includes("belongs to")), "refused: a record naming another institution");
const unverified = registry.publish(signRecord({ kind: "financing-product", record: { ...product, id: "acme:p1", institutionId: OTHER }, publisherId: OTHER, publishedAt: NOW }, otherKey, "acme-1"));
report(!unverified.ok && unverified.issues[0].includes("domain isn't verified"), "refused: a publisher whose domain isn't verified");
const invalid = registry.publish(sign({ ...product, id: "example:broken", meta: { ...product.meta }, terms: { structure: "installment" } }));
report(!invalid.ok && invalid.issues.some((i) => i.startsWith("record.")), "refused: a record that doesn't match its schema");
const notHosted = registry.publish(signRecord({ kind: "guideline", record: { id: "example:g" }, publisherId: LENDER, publishedAt: NOW }, lenderKey, "records-2026"));
report(!notHosted.ok && notHosted.issues[0].includes("doesn't host"), "refused: a kind the registry doesn't host");
report(registry.history(product.id).length === 2, "refusals leave history untouched");

// ---- 4. reading and mirroring
report(registry.get(product.id)?.published.record.borrower !== undefined && (registry.get(product.id)!.published.record as typeof v2rec).borrower.credit.minScore === 660, "read: the latest revision");
report((registry.get(product.id, 1)!.published.record as typeof product).borrower.credit.minScore === product.borrower.credit.minScore, "read: an earlier revision is still there");
report(registry.list({ publisherId: LENDER }).length === 1 && registry.list({ publisherId: OTHER }).length === 0, "list: by publisher, latest revisions");
const mirror = registry.snapshot();
report(mirror.length === 2 && mirror.every((e) => verifyRecord(e.published, keysFromManifest(recordKeys), e.receivedAt).length === 0),
  "mirror: every revision in a snapshot verifies against the lender's own keys, without trusting the registry");
for (const op of ["get_record", "list_records", "record_history"] as const) report(accessIssue(op, null) === null, `access: ${op} is open to anyone`);
report(accessIssue("publish_record", null) !== null, "access: publishing needs credentials");

// ---- 5. a managed host: named in the lender's manifest, signing only the kinds it lists, with its own keys
const { privateKey: hostKey, publicKey: hostPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const hjwk = hostPub.export({ format: "jwk" }) as { x: string; y: string };
const host = { name: "Example Host", domain: "host.example", keys: [{ kid: "host-2026", jwk: { kty: "EC" as const, crv: "P-256" as const, x: hjwk.x, y: hjwk.y } }], kinds: ["financing-product", "provider-profile"] as const };
const hostedManifest = Manifest.safeParse({ ...lenderManifest.data, host });
report(hostedManifest.success, "manifest: a lender names a managed host, its keys, and the kinds it may sign", hostedManifest.success ? "" : hostedManifest.error.message);
report(!Manifest.safeParse({ ...lenderManifest.data, host: { ...host, keys: [{ ...host.keys[0], kid: "records-2026" }] } }).success, "manifest: a host key can't reuse one of the lender's own kids");
report(!Manifest.safeParse({ ...lenderManifest.data, host: { ...host, kinds: ["institution"] } }).success, "manifest: a host can't sign the lender's institution record");
report(Manifest.safeParse({ ...lenderManifest.data, recordKeys: undefined, host }).success, "manifest: a lender can rely on its host alone, with no keys of its own");
report(Manifest.safeParse({ ...lenderManifest.data, schemaVersion: "0.101.0", capabilities: [], bindings: [], recordKeys: undefined, host }).success, "manifest (0.101.0): a publisher with no operations can rely on its host's keys too");
report(!Manifest.safeParse({ ...lenderManifest.data, schemaVersion: "0.101.0", capabilities: [], bindings: [], recordKeys: undefined }).success, "manifest: with no operations, no keys and no host, it publishes nothing");

const grant = hostFromManifest(hostedManifest.data!.host);
registry.registerPublisher({ publisherId: LENDER, domain: "wholesale.example", keys: keysFromManifest(recordKeys), host: grant, domainVerified: true });
const hostSign = (record: Record<string, unknown>, kind: PublishedRecordT["kind"] = "financing-product", hostDomain = "host.example", key = hostKey, kid = "host-2026") =>
  signRecord({ kind, record, publisherId: LENDER, publishedAt: NOW, host: hostDomain }, key, kid);
const v3rec = { ...v2rec, meta: { ...v2rec.meta, version: v2rec.meta.version + 1 }, borrower: { ...v2rec.borrower, dti: { max: 45 } } };
const h3 = registry.publish(hostSign(v3rec));
report(h3.ok && h3.entry.revision === 3 && h3.entry.published.host === "host.example", "host: a record the host signs for the lender is listed, and shows the host signed it", h3.ok ? "" : h3.issues.join("; "));
const v4rec = { ...v3rec, meta: { ...v3rec.meta, version: v3rec.meta.version + 1 }, borrower: { ...v3rec.borrower, dti: { max: 44 } } };
const lic = registry.publish(hostSign({ id: "example:lic-il", holderId: LENDER }, "license"));
report(!lic.ok && lic.issues.some((i) => i.includes("can't sign license")), "host: refused for a kind the lender didn't grant it", lic.ok ? "" : lic.issues.join("; "));
const otherHost = registry.publish(hostSign(v4rec, "financing-product", "elsewhere.example"));
report(!otherHost.ok && otherHost.issues.some((i) => i.includes("isn't") && i.includes("managed host")), "host: refused when it names a host the lender's manifest doesn't");
const ownKeyAsHost = registry.publish(hostSign(v4rec, "financing-product", "host.example", lenderKey, "records-2026"));
report(!ownKeyAsHost.ok && ownKeyAsHost.issues.some((i) => i.includes("signing key")), "host: refused when a record claims the host but isn't signed with a host key");
const { host: _dropped, ...stripped } = hostSign(v4rec);
const strippedR = registry.publish(stripped);
report(!strippedR.ok && strippedR.issues.some((i) => i.includes("signing key")), "host: a host-signed record can't pass as the lender's own by dropping the host");
const hostAsOwn = registry.publish(sign(v4rec, LENDER, hostKey, "host-2026"));
report(!hostAsOwn.ok, "host: the host's key alone, without naming the host, is refused");
report(registry.snapshot().filter((e) => e.published.record.id === product.id).every((e) => verifyPublished(e.published, keysFromManifest(recordKeys), grant, e.receivedAt).length === 0),
  "mirror: host-signed and lender-signed revisions all verify against the lender's manifest");
registry.registerPublisher({ publisherId: LENDER, domain: "wholesale.example", keys: keysFromManifest(recordKeys), domainVerified: true });
const revoked = registry.publish(hostSign(v4rec));
report(!revoked.ok && revoked.issues.some((i) => i.includes("managed host")) && registry.history(product.id).length === 3,
  "host: once the lender removes it from its manifest, it can sign nothing more; what it signed before stays in the history");
report(registry.publish(sign(v4rec)).ok, "host: the lender still publishes with its own key");

// ---- 6. rotating and revoking keys: judged by when a registry received each record
const LATER = "2026-12-23T15:00:00Z", MUCH_LATER = "2027-01-23T15:00:00Z";
let clock = NOW;
const rot = new ReferenceRegistry({ now: () => clock, hosts: ["financing-product"] });
const { privateKey: newKey, publicKey: newPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const njwk = newPub.export({ format: "jwk" }) as { x: string; y: string };
const newRecordKey = { kid: "records-2027", jwk: { kty: "EC" as const, crv: "P-256" as const, x: njwk.x, y: njwk.y } };
const rotPq = generateMlDsa("ML-DSA-65"), rotPqKey = { kid: "records-pq", jwk: rotPq.jwk };   // 0.68.0: hybrid, across the rotation
const reg = (keys: typeof recordKeys) => rot.registerPublisher({ publisherId: LENDER, domain: "wholesale.example", keys: keysFromManifest(keys), domainVerified: true });
reg([...recordKeys, rotPqKey] as typeof recordKeys);
const signAt = (record: Record<string, unknown>, at: string, key = lenderKey, kid = "records-2026") => signRecord({ kind: "financing-product", record, publisherId: LENDER, publishedAt: at }, key, kid, [{ key: rotPq.secretKey, kid: "records-pq" }]);
const ver = (n: number) => ({ ...product, meta: { ...product.meta, version: n } });
report(rot.publish(signAt(ver(1), NOW)).ok, "rotation: a record signed with the current key");
report(!RecordKey.safeParse({ ...recordKeys[0], compromised: true }).success, "rotation: a compromised key must say from when it isn't trusted");
report(!RecordKey.safeParse({ ...recordKeys[0], validFrom: LATER, validUntil: NOW }).success, "rotation: validUntil comes after validFrom");
// the lender rotates: a new key, and the old one retired from LATER but still listed
const rotated = [RecordKey.parse({ ...recordKeys[0], validUntil: LATER }), RecordKey.parse({ ...newRecordKey, validFrom: LATER }), RecordKey.parse(rotPqKey)];
reg(rotated);
clock = MUCH_LATER;
const oldAfter = rot.publish(signAt(ver(2), MUCH_LATER));
report(!oldAfter.ok && oldAfter.issues.some((i) => i.includes("stopped being valid")), "rotation: the retired key can't sign anything new", oldAfter.ok ? "" : oldAfter.issues.join("; "));
const backdated = rot.publish(signAt(ver(2), NOW));
report(!backdated.ok && backdated.issues.some((i) => i.includes("stopped being valid")), "rotation: backdating publishedAt doesn't help; the registry judges by when it receives it");
report(rot.publish(signAt(ver(2), MUCH_LATER, newKey, "records-2027")).ok, "rotation: the new key signs from its validFrom");
report(ReferenceRegistry.verifySnapshot(rot.snapshot(), keysFromManifest(rotated), undefined, MUCH_LATER).length === 0, "rotation: a mirror still verifies the old key's revision, received while it was valid",
  ReferenceRegistry.verifySnapshot(rot.snapshot(), keysFromManifest(rotated), undefined, MUCH_LATER).join("; "));
report(verifyRecord(rot.get(product.id, 1)!.published, keysFromManifest(rotated), MUCH_LATER).length > 0, "rotation: judged as of now instead, the retired key's record would fail, so mirrors use the received time");
report(Manifest.safeParse({ ...lenderManifest.data, recordKeys: rotated.map((k) => ({ ...k, jwk: { ...k.jwk } })) }).success, "rotation: a manifest lists the retired key beside the new one");
// the new key leaks; the lender marks it compromised from a time between the two revisions it signed
const leakedAt = "2027-02-01T00:00:00Z";
clock = "2027-02-10T00:00:00Z";
const forged = signAt(ver(3), "2027-01-24T00:00:00Z", newKey, "records-2027");   // the attacker backdates
const compromisedKeys = [rotated[0], RecordKey.parse({ ...rotated[1], compromised: true, validUntil: leakedAt }), rotated[2]];
reg(compromisedKeys);
const f = rot.publish(forged);
report(!f.ok && f.issues.some((i) => i.includes("stopped being valid")), "compromise: a record signed with the leaked key and received after the leak is refused, backdated or not");
report(ReferenceRegistry.verifySnapshot(rot.snapshot(), keysFromManifest(compromisedKeys), undefined, MUCH_LATER).length === 0, "compromise: revisions received before the leak still verify");
{
  const snap = rot.snapshot(), forged = snap.map((e, i) => (i === snap.length - 1 ? { ...e, receivedAt: "2025-01-01T00:00:00Z" } : e));
  report(ReferenceRegistry.verifySnapshot(forged, keysFromManifest(compromisedKeys), undefined, MUCH_LATER).some((x) => x.includes("before it says it was published")),
    "trusted time: a receipt time earlier than the record's own publication isn't believed");
  report(ReferenceRegistry.verifySnapshot(snap, keysFromManifest(compromisedKeys), undefined, "2026-11-01T00:00:00Z").some((x) => x.includes("in the future")),
    "trusted time: a receipt time in the future isn't believed");
}
// a managed host's grant ended with validUntil rather than removed: what it signed before still verifies
const hostRot = new ReferenceRegistry({ now: () => clock, hosts: ["financing-product"] });
clock = NOW;
hostRot.registerPublisher({ publisherId: LENDER, domain: "wholesale.example", keys: keysFromManifest(recordKeys), host: grant, domainVerified: true });
report(hostRot.publish(hostSign(ver(1))).ok, "host grant: the host signs while its grant runs");
const ended = hostFromManifest({ ...hostedManifest.data!.host!, validUntil: LATER });
hostRot.registerPublisher({ publisherId: LENDER, domain: "wholesale.example", keys: keysFromManifest(recordKeys), host: ended, domainVerified: true });
clock = MUCH_LATER;
const afterEnd = hostRot.publish(signRecord({ kind: "financing-product", record: ver(2), publisherId: LENDER, publishedAt: MUCH_LATER, host: "host.example" }, hostKey, "host-2026"));
report(!afterEnd.ok && afterEnd.issues.some((i) => i.includes("grant") && i.includes("ended")), "host grant: nothing new after it ends");
report(ReferenceRegistry.verifySnapshot(hostRot.snapshot(), keysFromManifest(recordKeys), ended, MUCH_LATER).length === 0, "host grant: what the host signed during the grant still verifies for mirrors");
const future = hostRot.publish(signAt(ver(2), "2027-02-23T15:00:00Z"));
report(!future.ok && future.issues.includes("publishedAt is in the future"), "intake: a record dated in the future is refused");

// ---- 8. replays and licenses: an older signed record can't roll a record back, and a license is its holder's
const L = load("licenses.json");
const BROKER = "example:inst_chicago_broker", EVIL = "attacker:inst_evil";
const { privateKey: brokerKey, publicKey: brokerPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const { privateKey: evilKey, publicKey: evilPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const ecJwk = (k: typeof brokerPub) => { const j = k.export({ format: "jwk" }) as { x: string; y: string }; return { kty: "EC" as const, crv: "P-256" as const, x: j.x, y: j.y }; };
let lclock = "2026-11-20T12:00:00Z";
const lreg = new ReferenceRegistry({ now: () => lclock });
lreg.registerPublisher({ publisherId: BROKER, domain: "broker.example", keys: keysFromManifest([RecordKey.parse({ kid: "b1", jwk: ecJwk(brokerPub) })]), domainVerified: true });
lreg.registerPublisher({ publisherId: EVIL, domain: "evil.example", keys: keysFromManifest([RecordKey.parse({ kid: "e1", jwk: ecJwk(evilPub) })]), domainVerified: true });
const licRec = (status: string) => ({ ...L.licenses[0], status });
const licAt = (record: Record<string, unknown>, at: string, publisherId = BROKER, key = brokerKey, kid = "b1") => signRecord({ kind: "license", record, publisherId, publishedAt: at }, key, kid);
const approved = licAt(licRec("approved"), "2026-11-20T12:00:00Z");
const l1 = lreg.publish(approved);
lclock = "2026-11-25T12:00:00Z";
const l2 = lreg.publish(licAt(licRec("revoked"), "2026-11-25T12:00:00Z"));
lclock = "2026-11-26T12:00:00Z";
const replay = lreg.publish(structuredClone(approved));
report(l1.ok && l2.ok && !replay.ok && replay.issues.some((i) => i.includes("before the latest revision")) && lreg.list({ kind: "license" })[0].published.record.status === "revoked",
  "replay: re-posting the old 'approved' license after it was revoked is refused, so the license stays revoked", replay.ok ? "accepted" : replay.issues.join("; "));
const inst = { ...L.institutions.find((i: { id: string }) => i.id === BROKER) };
const instAt = (domain: string, at: string) => signRecord({ kind: "institution", record: { ...inst, domain }, publisherId: BROKER, publishedAt: at }, brokerKey, "b1");
const oldInst = instAt("old-broker.example", "2026-11-20T12:00:00Z");
lreg.publish(oldInst); lreg.publish(instAt("broker.example", "2026-11-25T12:00:00Z"));
const instReplay = lreg.publish(structuredClone(oldInst));
report(!instReplay.ok && lreg.get(BROKER)?.published.record.domain === "broker.example", "replay: an institution's old record (its old domain) can't replace the current one");
report(lreg.publish(licAt(licRec("approved"), "2026-11-26T12:00:00Z")).ok, "replay: a newer record, signed later, still replaces it");
const forgedLic = lreg.publish(licAt({ ...licRec("approved"), id: "attacker:lic-1", holder: { institutionId: "example:inst_first_bank" }, state: "CA", number: "CA-FAKE-1" }, lclock, EVIL, evilKey, "e1"));
report(!forgedLic.ok && forgedLic.issues.some((i) => i.includes("isn't its own") || i.includes("belongs to example:inst_first_bank")),
  "license: an added id doesn't let another namespace publish a license held by someone else", forgedLic.ok ? "accepted" : forgedLic.issues.join("; "));
const ownNsOtherHolder = lreg.publish(licAt({ ...licRec("approved"), holder: { institutionId: "attacker:inst_other" }, state: "CA", number: "CA-2" }, lclock, EVIL, evilKey, "e1"));
report(!ownNsOtherHolder.ok && ownNsOtherHolder.issues.some((i) => i.includes("belongs to attacker:inst_other")), "license: even in its own namespace, a publisher can't publish another institution's license");

// ---- hosted records: a lender's own list, pulled
{
  const pr = new ReferenceRegistry({ now: () => NOW, hosts: ["financing-product"] });
  pr.registerPublisher({ publisherId: LENDER, domain: "wholesale.example", keys: keysFromManifest(recordKeys), domainVerified: true });
  report("error" in hostedRecordsUrl("https://cdn.elsewhere.example/r.json", "wholesale.example") && "error" in hostedRecordsUrl("http://wholesale.example/r.json", "wholesale.example")
    && "url" in hostedRecordsUrl("https://pfp.wholesale.example/r.json", "wholesale.example"), "hosted: records are fetched only over https from the lender's domain or a subdomain");
  const hostedOne = { ...product, id: "example:hosted-1", applyUrl: "https://wholesale.example/apply" };
  const res = pr.pull(LENDER, [sign(hostedOne), sign({ ...product, id: "acme:x" }, OTHER, otherKey, "acme-1"), 42]);
  report(!("error" in res) && res.added[0] === "example:hosted-1" && res.refused.length === 2, "hosted: a pull publishes the lender's own records and refuses others'", JSON.stringify(res));
  const again = pr.pull(LENDER, [sign(hostedOne)]);
  report(!("error" in again) && again.unchanged[0] === "example:hosted-1" && pr.history("example:hosted-1").length === 1, "hosted: pulling the same list again adds nothing");
  report("error" in pr.pull(LENDER, { records: [] }) && "error" in pr.pull(LENDER, new Array(MAX_HOSTED_RECORDS + 1).fill(0)), "hosted: the list is a JSON array, and a bounded one");

  // 0.81.0: a record index, so a list spans pages; a page unchanged since it was read in full is skipped
  const pageOf = (url: string, records: unknown[], over: object = {}) => {
    const text = JSON.stringify(records), bytes = new TextEncoder().encode(text);
    return { text, entry: { url, kind: "financing-product" as const, count: records.length, bytes: bytes.length, sha256: digestOf(bytes), updatedAt: NOW, ...over } };
  };
  const A = pageOf("https://wholesale.example/pfp/a.json", [sign({ ...product, id: "example:paged-1" }), sign({ ...product, id: "example:paged-2" })]);
  const B = pageOf("https://wholesale.example/pfp/b.json", [sign({ ...product, id: "example:paged-3" })]);
  const index = (...ps: { entry: object }[]) => ({ schemaVersion: "0.81.0", pages: ps.map((p) => p.entry) });
  const texts = (...ps: { text: string; entry: { url: string } }[]) => Object.fromEntries(ps.map((p) => [p.entry.url, p.text]));
  const p1 = pr.pull(LENDER, index(A, B), texts(A, B));
  report(!("error" in p1) && p1.added.length === 3 && p1.refused.length === 0, "hosted index: every page's records are published", JSON.stringify(p1));
  const B2 = pageOf("https://wholesale.example/pfp/b.json", [sign({ ...product, id: "example:paged-3", meta: { ...product.meta, version: 2 } })]);
  const p2 = pr.pull(LENDER, index(A, B2), texts(B2));   // page A isn't even offered: it's unchanged, so it isn't read
  report(!("error" in p2) && p2.skippedPages?.join() === A.entry.url && p2.added.join() === "example:paged-3" && pr.history("example:paged-3").length === 2, "hosted index: an unchanged page is skipped; only the changed one is read", JSON.stringify(p2));
  const tampered = { ...B2, text: B2.text.replace('"version":2', '"version":3') };
  const p3 = pr.pull(LENDER, index(A, { entry: { ...B2.entry, sha256: digestOf("other") } }), texts(tampered));
  report(!("error" in p3) && p3.refused.some((r) => r.issues[0].includes("bytes") || r.issues[0].includes("sha256")), "hosted index: a page that doesn't match its index entry is refused");
  const C = pageOf("https://wholesale.example/pfp/c.json", [sign({ ...product, id: "example:paged-1" })]);
  const p4 = pr.pull(LENDER, index(A, B2, C), texts(C));
  report(!("error" in p4) && p4.refused.some((r) => r.issues[0].includes("on one page only")), "hosted index: a record on two pages is refused on the second", JSON.stringify(p4));
  const D = pageOf("https://wholesale.example/pfp/d.json", [sign({ ...product, id: "example:paged-9" })], { kind: "license" });
  const p5 = pr.pull(LENDER, index(D), texts(D));
  report(!("error" in p5) && p5.refused.some((r) => r.issues[0].includes("holds license records")), "hosted index: a record of another kind than its page's is refused");
  report("error" in pr.pull(LENDER, index({ entry: { ...A.entry, url: "https://cdn.elsewhere.example/a.json" } }), {}), "hosted index: every page is on the publisher's domain, like records");
  report("error" in pr.pull(LENDER, { schemaVersion: "0.81.0", pages: [A.entry, A.entry] }), "hosted index: a page listed twice is refused");
}

// ---- erasure: a person's record, removed on request
{
  const er = new ReferenceRegistry({ now: () => NOW, hosts: ["financing-product", "person-profile"] });
  er.registerPublisher({ publisherId: LENDER, domain: "wholesale.example", keys: keysFromManifest(recordKeys), domainVerified: true });
  const fixture = JSON.parse(readFileSync("conformance/person-profile.json", "utf8")).valid[0].record;
  const prof = { ...fixture, institutionId: LENDER, id: `${LENDER.split(":")[0]}:jordan-lee` };
  const signed = signRecord({ kind: "person-profile", record: prof, publisherId: LENDER, publishedAt: NOW }, lenderKey, "records-2026");
  const put1 = er.publish(signed);
  report(put1.ok, "erasure: an employer publishes a person's profile", put1.ok ? "" : put1.issues.join("; "));
  er.publish(sign({ ...product, id: "example:keep-me" }));
  report("error" in er.erase("example:keep-me", "publisher_request"), "erasure: a product can't be erased; only records about a person");
  const done = er.erase(prof.id, "person_request");
  report(!("error" in done) && done.revisions === 1 && !er.get(prof.id) && er.history(prof.id).length === 0 && er.erasuresList().length === 1,
    "erasure: every revision goes, and only a note that it was erased stays");
  const replay = er.publish(signed);
  report(!replay.ok && replay.issues[0].includes("was erased"), "erasure: a copy someone kept can't bring it back");
}

// ---- 0.91.0: publisher text hides nothing, and where a record sends a person is on the publisher's domain
{
  const reg = new ReferenceRegistry({ now: () => NOW, hosts: ["financing-product", "person-profile"] });
  reg.registerPublisher({ publisherId: LENDER, domain: "wholesale.example", keys: keysFromManifest(recordKeys), domainVerified: true });
  const fixture = JSON.parse(readFileSync("conformance/person-profile.json", "utf8")).valid[0].record;
  const prof = (over: Record<string, unknown>) => signRecord({ kind: "person-profile", record: { ...fixture, institutionId: LENDER, id: `${LENDER.split(":")[0]}:jordan-lee`, ...over }, publisherId: LENDER, publishedAt: NOW }, lenderKey, "records-2026");
  const ok = reg.publish(prof({ pageUrl: "https://team.wholesale.example/jordan-lee", applyUrl: "https://apply.vendor.example/wholesale" }));
  report(ok.ok, "domain: a person's page on a subdomain of the employer's proven domain is accepted, and applyUrl may be another company's", ok.ok ? "" : ok.issues.join("; "));
  const off = reg.publish(prof({ pageUrl: "https://wholesale-example.example/jordan-lee", meta: { ...fixture.meta, version: (fixture.meta?.version ?? 1) + 1 } }));
  report(!off.ok && off.issues.some((i) => i.includes("record.pageUrl") && i.includes("wholesale.example")), "domain: a person's page off the employer's proven domain is refused", off.ok ? "" : off.issues.join("; "));
  const hidden = reg.publish(sign({ ...product, id: "example:hidden-text", programName: "Conforming 30‮year" }));
  report(!hidden.ok && hidden.issues.some((i) => i.includes("programName")), "text: a program name with a bidirectional override is refused", hidden.ok ? "" : hidden.issues.join("; "));
  // every string in every kind, not just the fields with their own limits
  const tagged = reg.publish(sign({ ...product, id: "example:tagged-text", description: "A conforming loan.\u{E0049}\u{E0067}\u{E006E}" }));
  report(!tagged.ok && tagged.issues.some((i) => i.startsWith("record.") && i.includes("tag characters")), "text: tag characters anywhere in a published record are refused", tagged.ok ? "" : tagged.issues.join("; "));
  const { onPublisherDomain } = await import("../src/protocol/registry");
  report(onPublisherDomain("https://wholesale.example/a", "wholesale.example") && onPublisherDomain("https://host.example/a", "wholesale.example", "host.example")
    && !onPublisherDomain("http://wholesale.example/a", "wholesale.example") && !onPublisherDomain("https://wholesale.example:8443/a", "wholesale.example")
    && !onPublisherDomain("https://user@wholesale.example/a", "wholesale.example") && !onPublisherDomain("https://evilwholesale.example/a", "wholesale.example"),
    "domain: https on the domain, a subdomain or the managed host's, the default port and no credentials");
}

// ---- internationalized domain names: carried as A-labels (xn--...), the top-level label included
{
  const host = (h: string) => Hostname.safeParse(h).success;
  report(host("xn--bcher-kva.example") && host("lender.xn--p1ai") && host("xn--80ak6aa92e.xn--p1ai") && host("bank.example"), "hostname: an internationalized name is accepted as its A-labels, the top-level label too");
  report(!host("lender.xn--") && !host("lender.xn---p1ai") && !host("lender.xn--p1ai-") && !host(`lender.xn--${"a".repeat(60)}`) && !host("bücher.example") && !host("Bank.example"),
    "hostname: an A-label has something after xn--, doesn't end in a hyphen, fits 63 characters; a U-label or capitals aren't a hostname");
  report(HttpsUrl.safeParse("https://xn--bcher-kva.example/").success && HttpsUrl.safeParse("https://lender.xn--p1ai/apply").success, "https URL: on an internationalized host too");
}

// ---- 0.103.0: relationships both sides publish (labeled, the principal wins), ratings as the rater's opinion,
// promptness only about providers that joined, and an institution's directory links on its own domain
{
  const { relationshipsInForce, findRelationship } = await import("../src/protocol/relationships");
  const BROKER = "brokers:inst_broker", RATER = "rater:inst_rater", ROUTER = "router:inst_router";
  const keyOf = () => generateKeyPairSync("ec", { namedCurve: "P-256" });
  const k = { broker: keyOf(), rater: keyOf(), router: keyOf() };
  const reg = new ReferenceRegistry({ now: () => NOW, hosts: ["relationship", "rating", "rating-methodology", "promptness-attestation", "provider-profile", "institution"] });
  reg.registerPublisher({ publisherId: LENDER, domain: "wholesale.example", keys: keysFromManifest(recordKeys), domainVerified: true });
  for (const [id, domain, kp] of [[BROKER, "broker.example", k.broker], [RATER, "rater.example", k.rater], [ROUTER, "router.example", k.router]] as const)
    reg.registerPublisher({ publisherId: id, domain, keys: { "k1": kp.publicKey }, domainVerified: true });
  const pub = (kind: string, record: Record<string, unknown>, publisherId: string, key = lenderKey, kid = "records-2026") =>
    reg.publish(signRecord({ kind: kind as never, record, publisherId, publishedAt: NOW }, key, kid));
  const by = (publisherId: string): [typeof lenderKey, string] => publisherId === LENDER ? [lenderKey, "records-2026"] : [{ [BROKER]: k.broker, [RATER]: k.rater, [ROUTER]: k.router }[publisherId]!.privateKey, "k1"];
  const rel = (id: string, over: object = {}) => ({ id, schemaVersion: "0.103.0", principalId: LENDER, agentId: BROKER, kind: "wholesale_approval", status: "active", effectiveFrom: "2026-11-01", source: "agent_self_reported", verifiedAt: NOW, ...over });
  const issues = (r: { ok: boolean; issues?: string[] }) => (r.ok ? "" : r.issues!.join("; "));

  const self = pub("relationship", rel("brokers:rel-1"), BROKER, ...by(BROKER));
  report(self.ok, "relationship: a broker publishes its own approval, as agent_self_reported", issues(self));
  report(!pub("relationship", rel("brokers:rel-2", { source: "principal_attested" }), BROKER, ...by(BROKER)).ok, "relationship: a broker can't claim the lender attested it");
  report(!pub("relationship", rel("brokers:rel-3", { status: "invited" }), BROKER, ...by(BROKER)).ok, "relationship: an invitation isn't published");
  report(!pub("relationship", rel("rater:rel-4", { source: "principal_attested" }), RATER, ...by(RATER)).ok && pub("relationship", rel("rater:rel-5", { source: "nmls_sponsorship" }), RATER, ...by(RATER)).ok,
    "relationship: a third party publishes one only from a public filing");
  const lenderSays = pub("relationship", rel(`${LENDER.split(":")[0]}:rel-6`, { source: "principal_attested", status: "terminated" }), LENDER);
  report(lenderSays.ok, "relationship: the lender publishes its own record", issues(lenderSays));
  const all = ["brokers:rel-1", "rater:rel-5", `${LENDER.split(":")[0]}:rel-6`].map((id) => reg.history(id).at(-1)!.published as unknown as { publisherId: string; publishedAt: string; record: never });
  const inForce = relationshipsInForce(all);
  report(inForce.length === 1 && inForce[0].standing === "principal" && (inForce[0].record as { status: string }).status === "terminated", "relationship: the lender's terminated record overrides the broker's claim");
  report(relationshipsInForce(all.slice(0, 1))[0].standing === "self_reported", "relationship: alone, the broker's claim shows as self-reported");
  report(!findRelationship([rel("x") as never], LENDER, BROKER, ["wholesale_approval"], { onDate: "2026-12-01" }), "relationship: a self-reported approval never lets a broker act for the lender");

  // ratings: the rater's own methodology, never itself
  const rating = (id: string, over: object = {}) => ({ id, schemaVersion: "0.103.0", institutionId: "example:inst_first_bank", methodologyId: "rater:mortgage", methodologyVersion: "2026.12", vertical: "mortgage",
    market: "national", dimension: "overall", score: 4.2, tier: "good", asOf: "2026-12-01", sampleSize: 40, inputsRef: "deliveries:2026-11", publishable: true, computedAt: NOW, ...over });
  report(pub("rating", rating("rater:r1"), RATER, ...by(RATER)).ok, "rating: a rater publishes its opinion by its own methodology, with a score and a tier");
  report(!pub("rating", rating("rater:r2", { methodologyId: "example:mortgage_methodology" }), RATER, ...by(RATER)).ok, "rating: not by someone else's methodology");
  report(!pub("rating", rating("rater:r3", { publishable: false, sampleSize: undefined }), RATER, ...by(RATER)).ok, "rating: one published says it's publishable, with its sample size");
  report(!pub("rating", rating("rater:r4", { institutionId: RATER }), RATER, ...by(RATER)).ok, "rating: a rater doesn't rate itself");
  report(pub("rating", rating("rater:r5", { institutionId: undefined, personId: "example:jordan-lee" }), RATER, ...by(RATER)).ok, "rating: or rates one person");

  // promptness: only about a provider that joined
  const pa = load("promptness-attestation.json").valid[0].record;
  const att = { ...pa, id: "router:pa-1", attestedBy: ROUTER, institutionId: LENDER };
  report(issues(pub("promptness-attestation", att, ROUTER, ...by(ROUTER))).includes("no provider profile"), "promptness: refused for a provider that publishes no profile here");
  const profile = { ...load("provider-profile.json").valid[0].record, institutionId: LENDER };
  report(pub("provider-profile", profile, LENDER).ok, "promptness: (the lender joins, publishing its profile)", "");
  report(pub("promptness-attestation", att, ROUTER, ...by(ROUTER)).ok, "promptness: then a router attests to how it answered");
  report(!pub("promptness-attestation", { ...att, id: "router:pa-2", attestedBy: RATER }, ROUTER, ...by(ROUTER)).ok, "promptness: in the measurer's own name");

  // an institution's apply link and logo are on its own domain
  const inst = { ...load("institution.json").valid.find((v: { name: string }) => v.name === "brokerWithDirectoryFieldsAndNoCharter").record, id: "brokers:inst_broker", domain: "broker.example", applyUrl: "https://broker.example/apply", logoUrl: "https://broker.example/logo.svg" };
  report(pub("institution", inst, BROKER, ...by(BROKER)).ok, "institution: a broker's directory fields, with no charter", issues(pub("institution", inst, BROKER, ...by(BROKER))));
  report(issues(pub("institution", { ...inst, applyUrl: "https://elsewhere.example/apply" }, BROKER, ...by(BROKER))).includes("applyUrl"), "institution: an apply link off its proven domain is refused");

  // 1.1.0: where a provider hands a person over is on its proven domain, or its managed host's
  const hosted = new ReferenceRegistry({ now: () => NOW, hosts: ["provider-profile"] });
  hosted.registerPublisher({ publisherId: LENDER, domain: "wholesale.example", keys: keysFromManifest(recordKeys), domainVerified: true, host: grant });
  const links = (over: Record<string, unknown>) => hosted.publish(signRecord({ kind: "provider-profile", record: { ...profile, ...over }, publisherId: LENDER, publishedAt: NOW }, lenderKey, "records-2026"));
  const own = links({ version: 1, handoffUrl: "https://wholesale.example/quote", applicationUrl: "https://apply.wholesale.example/start" });
  report(own.ok, "provider profile: its hand-off and application pages on its own domain are accepted", own.ok ? "" : own.issues.join("; "));
  const onHost = links({ version: 2, applicationUrl: "https://host.example/apply?lender=wholesale" });
  report(onHost.ok, "provider profile: an application page on its managed host's domain is accepted", onHost.ok ? "" : onHost.issues.join("; "));
  for (const field of ["handoffUrl", "applicationUrl"]) {
    const off = links({ version: 3, [field]: "https://elsewhere.example/start" });
    report(!off.ok && off.issues.some((i) => i.includes(`record.${field}`)), `provider profile: ${field} off its proven domain is refused`, off.ok ? "" : off.issues.join("; "));
  }
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
