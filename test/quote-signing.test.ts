/**
 * 0.104.0: signed quotes (pf-quote+jwt), signed with the node signer and the edge signer and checked with
 * quoteSignatureIssues in Node and in the verify/edge build; a key id from the key (RFC 7638); capability spec URLs;
 * the operations on personal-finance-protocol/schemas; and the setup-only entry for public keys, which a Worker can't
 * import.
 */
import { readFileSync } from "node:fs";
import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { Quote } from "../src/core/quote";
import { PUBLISHABLE } from "../src/protocol/registryRecords";
import { keysFromManifest, RecordKey } from "../src/protocol/registry";
import { mlDsaFromSeed } from "../src/protocol/signatures";
import { jwkThumbprint } from "../src/protocol/security";
import { signQuote, quoteSignatureIssues, normalQuote, quoteClaims, QUOTE_TYP } from "../src/protocol/quoteSignature";
import { createEdgeSigner, SignerError } from "../src/signer";
import * as schemasEntry from "../src/schemas";
import * as manifestEntry from "../src/manifest";
import * as keygenEntry from "../src/keygen";
import { initialRecordKeysFromSecrets } from "../src/keygenSetup";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
const rejects = async (f: () => Promise<unknown>) => { try { await f(); return false; } catch { return true; } };

// ---- keys: the published signing vectors' test keys, listed under a provider
const v = JSON.parse(readFileSync("conformance/signing.json", "utf8"));
const ecKey = createPrivateKey({ key: v.keys.es256.privateJwk, format: "jwk" });
const ml = mlDsaFromSeed("ML-DSA-65", Buffer.from(v.keys.mlDsa65.seed, "base64url"));
const also = [{ key: ml.secretKey, kid: "test-mldsa65" }];
const ring = keysFromManifest(v.keys.recordKeys.map((k: unknown) => RecordKey.parse(k)));
const fixtures = JSON.parse(readFileSync("conformance/quote.json", "utf8")).valid as { name: string; record: Record<string, unknown> }[];
// re-dated after PQ_REQUIRED_FROM, so ES256 alone is refused at the verifier's time
const base: Record<string, unknown> = { ...fixtures.find((f) => f.name === "providerQuote")!.record, createdAt: "2026-12-20T15:00:00Z", expiresAt: "2027-01-19T15:00:00Z" };
const provider = (base.provider as { institutionId: string }).institutionId;
const keysOf = (id: string) => (id === provider ? ring : undefined);
const createdAt = base.createdAt as string, expiresAt = base.expiresAt as string;
const at = new Date(Date.parse(createdAt) + 60_000).toISOString();

// ---- node signer
const signed = signQuote(base as never, ecKey, "test-es256", also);
report(quoteSignatureIssues(signed, keysOf, at).length === 0, "a quote signed hybrid by its provider verifies", quoteSignatureIssues(signed, keysOf, at).join("; "));
report(Quote.safeParse(signed).success && !!signed.signature && signed.cosignatures?.length === 1, "a signed quote is still a valid quote, with its signature and ML-DSA cosignature");
report(JSON.parse(Buffer.from(signed.signature!.token.split(".")[0], "base64url").toString()).typ === QUOTE_TYP && QUOTE_TYP === "pf-quote+jwt", "the signature's typ is pf-quote+jwt");
report(!(PUBLISHABLE as readonly string[]).includes("quote"), "a quote isn't publishable: it never goes to a registry");
const claims = JSON.parse(Buffer.from(signed.signature!.token.split(".")[1], "base64url").toString());
report(JSON.stringify(claims) === JSON.stringify(quoteClaims(normalQuote(base as never))), "the claims are quoteClaims over the quote as the schema reads it");
report(Quote.safeParse(base).success, "an unsigned quote stays valid");
report(quoteSignatureIssues(base, keysOf, at).some((i) => i.includes("isn't signed")), "quoteSignatureIssues refuses an unsigned quote");

// ---- refused
const changed = { ...signed, note: "A better rate than we said." };
report(quoteSignatureIssues(changed, keysOf, at).some((i) => i.includes("changed after")), "a quote changed after signing is refused");
report(quoteSignatureIssues({ ...signed, provider: { ...signed.provider, institutionId: "other-lender:institution" } }, (id) => (id === "other-lender:institution" ? ring : undefined), at).some((i) => i.includes("changed after")), "a quote moved to another provider's name is refused, even under keys that verify");
report(quoteSignatureIssues({ ...signed, sneaky: true }, keysOf, at).some((i) => i.includes("doesn't cover")), "a field the signature doesn't cover is refused");
report(quoteSignatureIssues({ ...signed, cosignatures: undefined }, keysOf, at).some((i) => i.includes("ES256 alone")), "ES256 alone is refused: every signature is hybrid");
report(quoteSignatureIssues(signed, () => undefined, at).some((i) => i.includes("whose keys are known")), "a provider whose keys aren't known is refused");
const other = generateKeyPairSync("ec", { namedCurve: "P-256" });
const otherRing = keysFromManifest([RecordKey.parse({ kid: "test-es256", jwk: other.publicKey.export({ format: "jwk" }) }), RecordKey.parse(v.keys.recordKeys[1])]);
report(quoteSignatureIssues(signed, () => otherRing, at).length > 0, "keys that aren't the provider's are refused");
const after = new Date(Date.parse(expiresAt) + 1000).toISOString();
report(quoteSignatureIssues(signed, keysOf, after).some((i) => i.includes("expired")), "an expired quote is refused, judged at the verifier's time");
report(quoteSignatureIssues(signed, keysOf, after, { allowExpired: true }).length === 0, "allowExpired checks a quote kept for the record");
const early = new Date(Date.parse(createdAt) - 3_600_000).toISOString();
report(quoteSignatureIssues(signed, keysOf, early).some((i) => i.includes("in the future")), "a quote dated in the future is refused");
const retired = keysFromManifest(v.keys.recordKeys.map((k: Record<string, unknown>) => RecordKey.parse({ ...k, validUntil: new Date(Date.parse(createdAt) - 1000).toISOString() })));
report(quoteSignatureIssues(signed, () => retired, at).length > 0, "a quote signed with keys retired before it was made is refused");
const letterTokens = { ...signed, signature: { format: "jws" as const, token: signed.signature!.token.replace(/^[^.]+/, Buffer.from(JSON.stringify({ alg: "ES256", typ: "pf-letter+jwt", kid: "test-es256" })).toString("base64url")) } };
report(quoteSignatureIssues(letterTokens, keysOf, at).length > 0, "a token of another type isn't accepted as a quote's");
report(!Quote.safeParse({ ...base, schemaVersion: "0.104.0", cosignatures: signed.cosignatures }).success, "from 0.104.0, cosignatures go with a signature");

// ---- edge signer: same claims, verifies in Node and in the verify/edge build
const edge = await createEdgeSigner({ es256: { kid: v.keys.es256.kid, jwk: v.keys.es256.privateJwk }, mlDsa: { kid: v.keys.mlDsa65.kid, alg: "ML-DSA-65", seed: v.keys.mlDsa65.seed } }, v.keys.recordKeys, { now: () => new Date(at) });
const edgeSigned = await edge.signQuote(base as never);
report(quoteSignatureIssues(edgeSigned, keysOf, at).length === 0, "the edge signer's signed quote verifies", quoteSignatureIssues(edgeSigned, keysOf, at).join("; "));
report(edgeSigned.signature!.token.split(".")[1] === signed.signature!.token.split(".")[1], "the edge signer signs the same claims as the node signer");
let code = "";
try { await edge.signQuote({ ...base, expiresAt: "not a date" } as never); } catch (e) { code = e instanceof SignerError ? e.code : "other"; }
report(code === "bad-quote", "the edge signer refuses a quote that isn't valid with SignerError bad-quote", code);
const edgePath = "../dist/verify-edge.mjs";
const edgeVerify = await import(edgePath) as typeof import("../src/verify");
const eRing = edgeVerify.keysFromManifest(v.keys.recordKeys);
report(edgeVerify.quoteSignatureIssues(edgeSigned, (id) => (id === provider ? eRing : undefined), at).length === 0, "verify/edge checks a signed quote");
report(edgeVerify.quoteSignatureIssues(changed, (id) => (id === provider ? eRing : undefined), at).some((i) => i.includes("changed after")), "verify/edge refuses a changed quote");

// ---- kidForPublicKey: RFC 7638
const ecPub = v.keys.recordKeys[0].jwk;
const kid = await keygenEntry.kidForPublicKey(ecPub);
report(kid === jwkThumbprint(ecPub) && /^[A-Za-z0-9_-]{43}$/.test(kid), "kidForPublicKey on an EC key is its RFC 7638 thumbprint, as request signing computes it");
report(await manifestEntry.kidForPublicKey({ ...ecPub, kid: "x", use: "sig" }, "acme") === `acme-${kid}`, "the same key gives the same id whatever other members it carries, after the prefix");
const pqKid = await keygenEntry.kidForPublicKey(ml.jwk);
const want = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify({ alg: ml.jwk.alg, kty: "AKP", pub: ml.jwk.pub })))).toString("base64url");
report(pqKid === want, "kidForPublicKey on an ML-DSA key hashes alg, kty and pub");
report(await rejects(() => keygenEntry.kidForPublicKey(v.keys.es256.privateJwk)), "kidForPublicKey refuses a key carrying d");
report(await rejects(() => keygenEntry.kidForPublicKey({ ...ml.jwk, seed: "AAAA" })), "kidForPublicKey refuses a key carrying a seed");
report(await rejects(() => keygenEntry.kidForPublicKey({ ...ecPub, x: ecPub.y })), "kidForPublicKey refuses a point that isn't on P-256");
report(await rejects(() => keygenEntry.kidForPublicKey(ecPub, "bad prefix!")), "kidForPublicKey refuses a prefix that isn't a kid's characters");

// ---- capabilitySpecUrl
report(manifestEntry.capabilitySpecUrl("org.personalfinanceprotocol.quotes") === "https://personalfinanceprotocol.org/spec/2026-11-18/quotes", "capabilitySpecUrl gives the spec URL manifests list");
report(manifestEntry.capabilitySpecUrl("org.personalfinanceprotocol.locks", "2027-01-01").endsWith("/spec/2027-01-01/locks"), "capabilitySpecUrl takes a version");
report(throws(() => manifestEntry.capabilitySpecUrl("org.example.other" as never)) && throws(() => manifestEntry.capabilitySpecUrl("org.personalfinanceprotocol.quotes", "v2")), "capabilitySpecUrl refuses an unknown capability or a version that isn't a date");
const example = JSON.parse(readFileSync("examples/well-known/personal-finance.json", "utf8")) as { capabilities: { name: never; version: string; spec: string }[] };
report(example.capabilities.every((c) => manifestEntry.capabilitySpecUrl(c.name, c.version) === c.spec), "the example manifest's spec URLs are capabilitySpecUrl's");

// ---- personal-finance-protocol/schemas carries the operations
const sp = schemasEntry.protocol;
report(!!sp.OPERATIONS.search_products && sp.OPERATIONS.search_products.response.safeParse({ results: [] }).success, "schemas: protocol.OPERATIONS, with request and response schemas");
report(sp.Screening.safeParse({ productId: "acme:p1", institutionId: "acme:institution", decision: "eligible", messages: [], fieldsUsed: [] }).success, "schemas: protocol.Screening");
report(typeof sp.quoteClaims === "function" && sp.QUOTE_TYP === QUOTE_TYP, "schemas: the quote claims, for a Worker that checks what was signed");

// ---- /keygen/setup: the public halves of keys already held, setup and tests only
const set = await keygenEntry.generateRecordKeys({ kidPrefix: "acme-2026-12" });
const listed = await initialRecordKeysFromSecrets(set.secrets, { validFrom: "2026-12-26T00:00:00Z" });
const sameKey = (a: object, b: object) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
report(listed.length === 2 && listed.every((k, i) => sameKey(k, { ...set.recordKeys[i], validFrom: "2026-12-26T00:00:00Z" })), "initialRecordKeysFromSecrets gives the public keys generateRecordKeys did, with validFrom");
report(!JSON.stringify(listed).includes('"d"') && !JSON.stringify(listed).includes("seed"), "initialRecordKeysFromSecrets returns public halves only");
report(await rejects(() => initialRecordKeysFromSecrets(set.secrets, {} as never)), "initialRecordKeysFromSecrets needs the validFrom the set took effect");
const mismatched = { ...set.secrets, es256: { ...set.secrets.es256, jwk: { ...set.secrets.es256.jwk, d: v.keys.es256.privateJwk.d } } };
report(await rejects(() => initialRecordKeysFromSecrets(mismatched, { validFrom: "2026-12-26T00:00:00Z" })), "initialRecordKeysFromSecrets refuses a private key that isn't the public point's");
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const setup = pkg.exports["./keygen/setup"];
report(!!setup && ["workerd", "worker", "browser", "default", "import"].every((c) => !(c in setup)) && !!setup.node && !!setup.bun, "keygen/setup has only node and bun conditions: a Worker bundle can't resolve it");
report(!("initialRecordKeysFromSecrets" in keygenEntry), "the edge-importable /keygen doesn't carry initialRecordKeysFromSecrets");
const workerBuild = await Bun.build({ entrypoints: ["test/fixtures/imports-keygen-setup.ts"], target: "browser", conditions: ["workerd", "worker", "browser"] }).catch((e) => ({ success: false, logs: [e] }));
const control = await Bun.build({ entrypoints: ["test/fixtures/imports-keygen.ts"], target: "browser", conditions: ["workerd", "worker", "browser"] }).catch((e) => ({ success: false, logs: [e] }));
report(control.success && !workerBuild.success, "a Worker-style bundle resolves personal-finance-protocol/keygen but not /keygen/setup", String(workerBuild.logs?.[0] ?? "").slice(0, 200));

// ---- 0.105.0: a managed host signs quotes for the provider when its grant has `quotes`
{
  const { ManagedHost } = await import("../src/protocol/registryRecords");
  const { hostFromManifest } = await import("../src/protocol/registry");
  const { signingSetHash, narrows } = await import("../src/protocol/keyPinning");
  const hostSet = await keygenEntry.generateRecordKeys({ kidPrefix: "host-2026-12" });
  const grant = (extra: Record<string, unknown> = {}) => ManagedHost.parse({ name: "Example Host", domain: "host.example", keys: hostSet.recordKeys, kinds: ["financing-product"], quotes: true, ...extra });
  const hostSigner = await createEdgeSigner(hostSet.secrets, hostSet.recordKeys, { now: () => new Date(at) });
  const hosted = await hostSigner.signQuote({ ...base, host: "host.example" } as never);
  const hostOf = (g: ReturnType<typeof grant>) => (id: string) => (id === provider ? hostFromManifest(g) : undefined);
  const check = (q: unknown, g = grant(), when = at) => quoteSignatureIssues(q, keysOf, when, { providerHost: hostOf(g) });
  report(check(hosted).length === 0, "a quote signed by the provider's managed host, with quotes granted, verifies", check(hosted).join("; "));
  const hc = JSON.parse(Buffer.from(hosted.signature!.token.split(".")[1], "base64url").toString());
  report(hc.host === "host.example" && !("host" in claims), "the host is a claim when a host signs, and absent when the provider does (0.104.0 claims unchanged)");
  report(quoteSignatureIssues(hosted, keysOf, at).some((i) => i.includes("isn't") && i.includes("managed host")), "a host-signed quote is refused without the provider's host grant");
  report(check(hosted, grant({ quotes: false })).some((i) => i.includes("can't sign quotes")), "a host whose grant lacks quotes is refused");
  report(check(hosted, grant({ letters: true, quotes: undefined })).some((i) => i.includes("can't sign quotes")), "a grant to sign letters doesn't let a host sign quotes");
  report(check(hosted, grant({ validUntil: new Date(Date.parse(at) - 1000).toISOString() })).some((i) => i.includes("has ended")), "a host whose grant ended is refused, judged at the verifier's time");
  report(check(hosted, grant({ domain: "other-host.example" })).some((i) => i.includes("isn't")), "a quote naming a host other than the provider's is refused");
  const { host: _h, ...stripped } = hosted;
  report(check(stripped).length > 0, "a host-signed quote with its host stripped is refused (it fails against the provider's keys)");
  report(check({ ...signed, host: "host.example" }).length > 0, "a provider-signed quote with a host added is refused");
  report(check({ ...hosted, host: "host.example", note: "changed" }).some((i) => i.includes("changed after")), "a host-signed quote changed after signing is refused");
  report(!Quote.safeParse({ ...base, schemaVersion: "0.105.0", host: "host.example" }).success && Quote.safeParse({ ...base, host: "host.example" }).success, "from 0.105.0 a quote names a host only when signed");
  report(ManagedHost.parse({ name: "H", domain: "host.example", keys: hostSet.recordKeys, kinds: ["financing-product"] }).quotes === false, "a host grant's quotes defaults to false");
  const noQuotes = { recordKeys: v.keys.recordKeys, host: grant({ quotes: false }) } as never, withQuotes = { recordKeys: v.keys.recordKeys, host: grant() } as never;
  const legacy = { recordKeys: v.keys.recordKeys, host: (() => { const { quotes: _q, ...h } = grant({ quotes: false }); return h; })() } as never;
  report(signingSetHash(noQuotes) === signingSetHash(legacy) && signingSetHash(withQuotes) !== signingSetHash(noQuotes), "a pin's hash is unchanged by a grant without quotes, and changes when quotes is granted");
  report(!narrows(noQuotes, withQuotes) && narrows(withQuotes, noQuotes), "granting a host quotes widens the signing set; taking it away narrows it");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
