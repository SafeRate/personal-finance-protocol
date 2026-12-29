/**
 * 0.117.0: webhooks, request signatures and runtime signing in a Worker. RFC 9421 requests (P-256 and Ed25519), Web Bot
 * Auth and Standard Webhooks, signed on Web Crypto (signer/createRequestSigner, signer/signWebhook) and checked in
 * verify/edge, each the same as in Node, either way round; and letters, attributions and vouches signed by the edge
 * signer and checked by Node's and verify/edge's verifiers.
 */
import { readFileSync } from "node:fs";
import { createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto";
import { signRequest, signWebBotAuth, verifyRequest, webBotAuthIssues, httpMessageSignaturesDirectory, jwkThumbprint, requestKeyFromJwk } from "../src/protocol/security";
import { signWebhook as nodeSignWebhook, verifyWebhook } from "../src/protocol/events";
import { keysFromManifest, RecordKey } from "../src/protocol/registry";
import { mlDsaFromSeed } from "../src/protocol/signatures";
import { signLetter, verifyLetter } from "../src/protocol/prequal";
import { signAttribution, verifyAttribution } from "../src/protocol/attribution";
import { signVouch, verifyVouch } from "../src/protocol/vouch";
import { Attribution } from "../src/core/attribution";
import { createEdgeSigner, createRequestSigner, signWebhook, SignerError } from "../src/signer";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const code = async (f: () => Promise<unknown>) => { try { await f(); return "none"; } catch (e) { return e instanceof SignerError ? e.code : "other"; } };
const edge = await import("../dist/verify-edge.mjs" as string) as typeof import("../src/verify");

const now = 1_830_000_000, AGENT = "agent.example";
const ecPair = generateKeyPairSync("ec", { namedCurve: "P-256" }), edPair = generateKeyPairSync("ed25519");
const priv = (k: typeof ecPair) => k.privateKey.export({ format: "jwk" }) as never;
const pubJwk = (k: typeof ecPair) => k.publicKey.export({ format: "jwk" }) as never;
const req = (over: object = {}) => ({ method: "POST", path: "/applications/example:app-1/messages?revision=2", authority: "lender.example", headers: { "content-type": "application/json", "agent-id": AGENT, "idempotency-key": "idem-1" }, body: JSON.stringify({ hello: "world" }), ...over });

// ---- RFC 9421 requests, P-256 and Ed25519
for (const [name, pair] of [["P-256", ecPair], ["Ed25519", edPair]] as const) {
  const w = await createRequestSigner({ kid: `${name}-1`, jwk: priv(pair) });
  const nodeKeys = { [`${name}-1`]: { key: pair.publicKey, agentId: AGENT } };
  const edgeKeys = { [`${name}-1`]: { key: edge.keyFromJwk(pubJwk(pair)) as never, agentId: AGENT } };
  const wh = await w.signRequest(req(), now);
  report(verifyRequest({ ...req(), headers: wh }, nodeKeys, now).length === 0, `request ${name}: a Worker's signature verifies in Node`, verifyRequest({ ...req(), headers: wh }, nodeKeys, now).join("; "));
  report(edge.verifyRequest({ ...req(), headers: wh }, edgeKeys, now).length === 0, `request ${name}: and in verify/edge`, edge.verifyRequest({ ...req(), headers: wh }, edgeKeys, now).join("; "));
  const nh = signRequest(req(), pair.privateKey, `${name}-1`, now);
  report(edge.verifyRequest({ ...req(), headers: nh }, edgeKeys, now).length === 0, `request ${name}: Node's signature verifies in verify/edge`);
  report(nh["signature-input"] === wh["signature-input"] && nh["content-digest"] === wh["content-digest"], `request ${name}: the Worker signs the same base as Node (signature-input and digest)`);
  if (name === "Ed25519") report(nh.signature === wh.signature, "request Ed25519: deterministic, so the Worker's signature is Node's, byte for byte");
  report(edge.verifyRequest({ ...req({ body: '{"hello":"there"}' }), headers: wh }, edgeKeys, now).some((x) => x.includes("digest")), `request ${name}: verify/edge refuses a changed body`);
  report(edge.verifyRequest({ ...req({ authority: "other.example" }), headers: wh }, edgeKeys, now).some((x) => x.includes("doesn't verify")), `request ${name}: verify/edge refuses one replayed to another host`);
  report(edge.verifyRequest({ ...req(), headers: wh }, edgeKeys, now + 3600).some((x) => x.includes("stale")), `request ${name}: verify/edge refuses a stale one`);
  report(w.publicJwk.x === (pubJwk(pair) as { x: string }).x && w.thumbprint === jwkThumbprint(w.publicJwk), `request ${name}: the signer gives its public JWK and thumbprint`);
}
{
  const other = generateKeyPairSync("ed25519");
  const w = await createRequestSigner({ kid: "k", jwk: priv(other) });
  const r = { ...req(), headers: await w.signRequest(req(), now) };
  const wrong = { k: { key: edge.keyFromJwk(pubJwk(edPair)) as never, agentId: AGENT } };
  report(edge.verifyRequest(r, wrong, now).some((x) => x.includes("doesn't verify")), "request: verify/edge refuses an Ed25519 signature by another key");
  report(await code(() => createRequestSigner({ jwk: pubJwk(edPair) })) === "bad-key", "request: a public key alone is refused (bad-key)");
  report(await code(() => createRequestSigner({ jwk: { kty: "RSA" } as never })) === "bad-key", "request: an RSA key is refused (bad-key)");
  report(await code(() => w.signRequest(req(), now, { label: "Bad Label" })) === "bad-request", "request: a bad label is refused (bad-request)");
}

// ---- RFC 9421 appendix B.2.6: the RFC's Ed25519 signature verifies in verify/edge
{
  const rfcPub = createPublicKey("-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAJrQLj5P/89iXES9+vFgrIy29clF9CC/oPPsw3c5D0bs=\n-----END PUBLIC KEY-----\n");
  const rfcSig = "wqcAqbmYJ2ji2glfAMaRy4gruYYnx2nEFN2HN6jrnDnQCK1u02Gb04v9EDgwUPiu4A0w6vuQv5lIp5WPpBKRCw==";
  const params = `("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"`;
  const rfcReq = { method: "POST", path: "/foo?param=Value&Pet=dog", authority: "example.com", body: `{"hello": "world"}`,
    headers: { date: "Tue, 20 Apr 2021 02:07:55 GMT", "content-type": "application/json", "content-length": "18", "signature-input": `sig-b26=${params}`, signature: `sig-b26=:${rfcSig}:` } };
  const k = edge.keyFromJwk(rfcPub.export({ format: "jwk" }) as never) as never;
  report(edge.verifyHttpSignature(rfcReq, k).length === 0, "rfc 9421 B.2.6: the RFC's Ed25519 signature verifies in verify/edge", edge.verifyHttpSignature(rfcReq, k).join("; "));
  report(edge.verifyHttpSignature({ ...rfcReq, authority: "example.org" }, k).length > 0, "rfc 9421 B.2.6: and not for another authority");
  const bad = { ...rfcPub.export({ format: "jwk" }) as object, x: "AAAA" };
  let threw = false; try { edge.keyFromJwk(bad as never); } catch { threw = true; }
  report(threw, "verify/edge: an Ed25519 key that isn't 32 bytes doesn't load");
}

// ---- Web Bot Auth
{
  const DIR = "https://agent.example/.well-known/http-message-signatures-directory";
  const directory = httpMessageSignaturesDirectory([{ jwk: pubJwk(edPair) }, { jwk: pubJwk(ecPair) }]);
  const g = { method: "GET", path: "/products?state=IL", authority: "lender.example", headers: {}, body: "" };
  const w = await createRequestSigner({ jwk: priv(edPair) });
  const wh = await w.signWebBotAuth(g, { signatureAgent: DIR, createdSeconds: now });
  report(webBotAuthIssues({ ...g, headers: wh }, directory, now).length === 0, "web bot auth: a Worker's Ed25519 signature passes in Node", webBotAuthIssues({ ...g, headers: wh }, directory, now).join("; "));
  report(edge.webBotAuthIssues({ ...g, headers: wh }, directory, now).length === 0, "web bot auth: and in verify/edge", edge.webBotAuthIssues({ ...g, headers: wh }, directory, now).join("; "));
  report(edge.signatureAgentUrl(wh) === DIR, "web bot auth: verify/edge reads the Signature-Agent");
  const nh = signWebBotAuth(g, ecPair.privateKey, { signatureAgent: DIR, createdSeconds: now });
  report(edge.webBotAuthIssues({ ...g, headers: nh }, directory, now).length === 0, "web bot auth: Node's P-256 signature passes in verify/edge");
  report(edge.webBotAuthIssues({ ...g, headers: wh }, directory, now + 600).some((x) => x.includes("expired")), "web bot auth: verify/edge refuses an expired one");
  report(edge.webBotAuthIssues({ ...g, headers: wh }, { keys: [] }, now).some((x) => x.includes("thumbprint")), "web bot auth: verify/edge refuses a key the directory doesn't list");
  report(edge.httpMessageSignaturesDirectoryIssues(directory, now).length === 0, "web bot auth: verify/edge checks a directory with Ed25519 and P-256 keys");
  report(await code(() => w.signWebBotAuth({ ...g, authority: undefined }, { signatureAgent: DIR, createdSeconds: now })) === "bad-request", "web bot auth: the Worker refuses a request with no authority");
}

// ---- Standard Webhooks
{
  const body = JSON.stringify({ type: "quote_request.created", id: "example:qr-1" });
  for (const secret of ["whsec_" + Buffer.from("a webhook secret of 32 bytes!!!!").toString("base64"), "a plain secret"]) {
    const w = await signWebhook(secret, "msg_1", now, body), n = nodeSignWebhook(secret, "msg_1", now, body);
    const kind = secret.startsWith("whsec_") ? "whsec_" : "plain";
    report(JSON.stringify(w) === JSON.stringify(n), `webhook (${kind}): the Worker's headers are Node's, byte for byte`);
    report(edge.verifyWebhook(secret, w, body, now) && verifyWebhook(secret, w, body, now), `webhook (${kind}): verifies in verify/edge and Node`);
    report(!edge.verifyWebhook(secret, w, body + " ", now), `webhook (${kind}): verify/edge refuses a changed body`);
    report(!edge.verifyWebhook(secret, w, body, now + 600), `webhook (${kind}): verify/edge refuses a stale one`);
    report(!edge.verifyWebhook("another secret", w, body, now), `webhook (${kind}): verify/edge refuses another secret`);
  }
}

// ---- 0.118.0: a typed key loader, a signed Content-Digest checked by webBotAuthIssues, and /verify/edge/requests
{
  const slim = await import("../dist/verify-edge-requests.mjs" as string) as typeof import("../src/verifyRequests");
  const slimText = readFileSync("dist/verify-edge-requests.mjs", "utf8");
  report(!/["']zod["']/.test(slimText) && !/["']node:/.test(slimText) && Bun.gzipSync(slimText).byteLength < 40 * 1024, "slim: /verify/edge/requests has no zod and no node:, and is under 40 KB gzipped", `${(Bun.gzipSync(slimText).byteLength / 1024).toFixed(1)} KB gzipped`);
  for (const [name, pair] of [["P-256", ecPair], ["Ed25519", edPair]] as const) {
    const j = pubJwk(pair);
    const signed = { ...req(), headers: signRequest(req(), pair.privateKey, "k", now) };
    const ok = (f: typeof verifyRequest, load: typeof requestKeyFromJwk) => f(signed, { k: { key: load(j), agentId: AGENT } }, now).length === 0;
    report(ok(verifyRequest, requestKeyFromJwk) && ok(edge.verifyRequest, edge.requestKeyFromJwk) && ok(slim.verifyRequest, slim.requestKeyFromJwk), `loader ${name}: requestKeyFromJwk's key verifies in Node, verify/edge and /verify/edge/requests`);
  }
  for (const [what, bad] of [["an RSA JWK", { kty: "RSA", n: "x", e: "AQAB" }], ["an ML-DSA JWK", { kty: "AKP", alg: "ML-DSA-65", pub: "x" }], ["a point off the curve", { kty: "EC", crv: "P-256", x: "AAAA", y: "AAAA" }], ["a short Ed25519 key", { kty: "OKP", crv: "Ed25519", x: "AAAA" }]] as const) {
    const throws = (f: (j: never) => unknown) => { try { f(bad as never); return false; } catch { return true; } };
    report(throws(requestKeyFromJwk) && throws(edge.requestKeyFromJwk) && throws(slim.requestKeyFromJwk), `loader: refuses ${what}, in Node, verify/edge and the slim entry`);
  }
  const DIR = "https://agent.example/.well-known/http-message-signatures-directory";
  const directory = httpMessageSignaturesDirectory([{ jwk: pubJwk(edPair) }]);
  const post = { method: "POST", path: "/applications", authority: "lender.example", headers: { "content-type": "application/json" }, body: JSON.stringify({ amountCents: 100 }) };
  const h = signWebBotAuth(post, edPair.privateKey, { signatureAgent: DIR, createdSeconds: now });
  const swapped = { ...post, body: JSON.stringify({ amountCents: 999999 }), headers: h };
  report(webBotAuthIssues({ ...post, headers: h }, directory, now).length === 0 && slim.webBotAuthIssues({ ...post, headers: h }, directory, now).length === 0, "digest: a Web Bot Auth POST with its body passes in Node and the slim entry");
  for (const [where, f] of [["Node", webBotAuthIssues], ["verify/edge", edge.webBotAuthIssues], ["/verify/edge/requests", slim.webBotAuthIssues]] as const)
    report(f(swapped, directory, now).some((x) => x.includes("digest")), `digest: webBotAuthIssues in ${where} refuses a body swapped under the signed Content-Digest`);
  const w = await signWebhook("s3cret", "msg_9", now, "{}");
  report(slim.verifyWebhook("s3cret", w, "{}", now) && !slim.verifyWebhook("s3cret", w, "{ }", now), "slim: verifyWebhook checks a webhook in /verify/edge/requests");
  report(slim.signatureAgentUrl(h) === DIR && slim.jwkThumbprint(pubJwk(edPair)) === jwkThumbprint(pubJwk(edPair)), "slim: signatureAgentUrl and jwkThumbprint are the Node ones");
}

// ---- 1.0.0: /verify/webcrypto, the same decisions as the sync checks, on Web Crypto, with no curve code
{
  const wc = await import("../dist/verify-webcrypto.mjs" as string) as typeof import("../src/verifyWebCrypto");
  const wcText = readFileSync("dist/verify-webcrypto.mjs", "utf8");
  report(!/\bimport\b[^;]*\bfrom\s*["']/.test(wcText) && !/@noble|["']zod["']|["']node:/.test(wcText), "webcrypto: the entry imports nothing at all: no @noble, no zod, no node:", `${(Bun.gzipSync(wcText).byteLength / 1024).toFixed(1)} KB gzipped`);
  const same = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);
  const other = generateKeyPairSync("ed25519"), otherEc = generateKeyPairSync("ec", { namedCurve: "P-256" });
  for (const [name, pair, wrong] of [["P-256", ecPair, otherEc], ["Ed25519", edPair, other]] as const) {
    const meta = { agentId: AGENT };
    const syncKeys = (k: typeof pair, over: object = {}) => ({ k: { key: k.publicKey, ...meta, ...over } });
    const asyncKeys = (k: typeof pair, over: object = {}) => ({ k: { jwk: pubJwk(k) as never, ...meta, ...over } });
    const signed = signRequest(req(), pair.privateKey, "k", now);
    type R = { method: string; path: string; authority: string; headers: Record<string, string>; body: string };
    const cases: [string, R, typeof pair, object, number][] = [
      ["good", { ...req(), headers: signed }, pair, {}, now],
      ["body swapped", { ...req({ body: '{"hello":"there"}' }), headers: signed }, pair, {}, now],
      ["another host", { ...req({ authority: "other.example" }), headers: signed }, pair, {}, now],
      ["stale", { ...req(), headers: signed }, pair, {}, now + 3600],
      ["another key", { ...req(), headers: signed }, wrong, {}, now],
      ["key window ended", { ...req(), headers: signed }, pair, { validUntil: "2020-01-01T00:00:00Z" }, now],
      ["another agent", { ...req(), headers: signed }, pair, { agentId: "someone.example" }, now],
      ["alg says the other curve", { ...req(), headers: { ...signed, "signature-input": signed["signature-input"].replace(/alg="[^"]+"/, name === "P-256" ? 'alg="ed25519"' : 'alg="ecdsa-p256-sha256"') } }, pair, {}, now],
      ["no signature", { ...req(), headers: { ...signed, signature: "" } }, pair, {}, now],
    ];
    for (const [what, r, k, over, at] of cases) {
      const a = verifyRequest(r, syncKeys(k, over) as never, at), b = await wc.verifyRequestAsync(r, asyncKeys(k, over) as never, at);
      report(same(a, b) && (what === "good") === (a.length === 0), `webcrypto ${name}: ${what}: verifyRequestAsync decides as verifyRequest`, `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
    }
  }
  // Web Bot Auth, Ed25519 and P-256, against the same directory
  const DIR = "https://agent.example/.well-known/http-message-signatures-directory";
  const directory = httpMessageSignaturesDirectory([{ jwk: pubJwk(edPair) }, { jwk: pubJwk(ecPair) }]);
  const post = { method: "POST", path: "/applications", authority: "lender.example", headers: { "content-type": "application/json" }, body: '{"amountCents":100}' };
  for (const [name, pair] of [["Ed25519", edPair], ["P-256", ecPair]] as const) {
    const h = signWebBotAuth(post, pair.privateKey, { signatureAgent: DIR, createdSeconds: now });
    for (const [what, r, d, at] of [["good", { ...post, headers: h }, directory, now], ["expired", { ...post, headers: h }, directory, now + 600], ["not in the directory", { ...post, headers: h }, { keys: [] as unknown[] }, now],
      ["body swapped", { ...post, body: '{"amountCents":9}', headers: h }, directory, now], ["no Signature-Agent", { ...post, headers: { ...h, "signature-agent": undefined as never } }, directory, now]] as const) {
      const a = webBotAuthIssues(r, d as { keys?: unknown[] }, at), b = await wc.webBotAuthIssuesAsync(r, d as { keys?: unknown[] }, at);
      report(same(a, b) && (what === "good") === (a.length === 0), `webcrypto web bot auth ${name}: ${what}: decides as webBotAuthIssues`, `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
    }
  }
  const rfcPub = createPublicKey("-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAJrQLj5P/89iXES9+vFgrIy29clF9CC/oPPsw3c5D0bs=\n-----END PUBLIC KEY-----\n").export({ format: "jwk" }) as never;
  const rfcSig = "wqcAqbmYJ2ji2glfAMaRy4gruYYnx2nEFN2HN6jrnDnQCK1u02Gb04v9EDgwUPiu4A0w6vuQv5lIp5WPpBKRCw==";
  const params = `("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"`;
  const rfcReq = { method: "POST", path: "/foo?param=Value&Pet=dog", authority: "example.com", body: `{"hello": "world"}`,
    headers: { date: "Tue, 20 Apr 2021 02:07:55 GMT", "content-type": "application/json", "content-length": "18", "signature-input": `sig-b26=${params}`, signature: `sig-b26=:${rfcSig}:` } };
  report((await wc.verifyHttpSignatureAsync(rfcReq, rfcPub)).length === 0 && (await wc.verifyHttpSignatureAsync({ ...rfcReq, authority: "example.org" }, rfcPub)).length > 0, "webcrypto: the RFC 9421 B.2.6 Ed25519 signature verifies, and not for another authority");
  const body = '{"type":"contact.released"}', secret = "whsec_" + Buffer.from("a webhook secret of 32 bytes!!!!").toString("base64");
  const wh = nodeSignWebhook(secret, "msg_2", now, body);
  report(await wc.verifyWebhookAsync(secret, wh, body, now) && !(await wc.verifyWebhookAsync(secret, wh, body + " ", now)) && !(await wc.verifyWebhookAsync("other", wh, body, now)) && !(await wc.verifyWebhookAsync(secret, wh, body, now + 600)),
    "webcrypto: verifyWebhookAsync accepts Node's webhook, and refuses a changed body, another secret or a stale one");
  report(await wc.jwkThumbprintAsync(pubJwk(edPair)) === jwkThumbprint(pubJwk(edPair)) && await wc.contentDigestAsync(body) === (await import("../src/protocol/security")).contentDigest(body), "webcrypto: thumbprints and digests are Node's");
}

// ---- runtime signing on the edge signer: letters, attributions, vouches
const v = JSON.parse(readFileSync("conformance/signing.json", "utf8"));
const clock = "2026-12-27T15:00:00Z";
const ring = keysFromManifest(v.keys.recordKeys.map((k: unknown) => RecordKey.parse(k)));
const eRing = edge.keysFromManifest(v.keys.recordKeys);
const signer = await createEdgeSigner({ es256: { kid: v.keys.es256.kid, jwk: v.keys.es256.privateJwk }, mlDsa: { kid: v.keys.mlDsa65.kid, alg: "ML-DSA-65", seed: v.keys.mlDsa65.seed } }, v.keys.recordKeys, { now: () => new Date(clock) });
const ecKey = createPrivateKey({ key: v.keys.es256.privateJwk, format: "jwk" });
const ml = mlDsaFromSeed("ML-DSA-65", Buffer.from(v.keys.mlDsa65.seed, "base64url"));
const also = [{ key: ml.secretKey, kid: v.keys.mlDsa65.kid }];
const payload = (t: string) => t.split(".")[1];

{
  const letter = { id: "example:letter-edge", schemaVersion: "0.61.1", prequalificationId: "example:pq-edge", providerId: "example:inst_chicago_broker", lender: { name: "Example Mortgage Brokers LLC", nmlsId: "0000001" },
    loanOfficer: { name: "Example Officer", nmlsId: "0000101" }, level: "preapproved", borrowers: [{ given: "Pat", family: "Shopper" }],
    property: { line1: "123 Example St", city: "Chicago", state: "IL", postalCode: "60601" }, purchasePriceCents: 52500000, loanAmountCents: 42000000, program: "Conventional 30-year fixed",
    occupancy: "primary", conditions: ["satisfactory appraisal"], issuedAt: clock, expiresAt: "2027-01-17T00:00:00Z" };
  const e = await signer.signLetter(letter as never);
  report(verifyLetter(e, ring, undefined, clock).length === 0, "letter: the edge signer's letter verifies in Node", verifyLetter(e, ring, undefined, clock).join("; "));
  report(edge.verifyLetter(e, eRing, undefined, clock).length === 0, "letter: and in verify/edge");
  const n = signLetter(letter as never, ecKey, v.keys.es256.kid, also);
  report(payload(n.signature.token) === payload(e.signature.token), "letter: the edge signer signs the same claims as Node");
  report(edge.verifyLetter({ ...e, purchasePriceCents: 60000000, loanAmountCents: 48000000 }, eRing, undefined, clock).length > 0, "letter: verify/edge refuses a letter changed after signing");
  report(await code(() => signer.signLetter({ ...letter, loanAmountCents: 60000000 } as never)) === "bad-letter", "letter: the edge signer refuses a letter that isn't valid (bad-letter)");
}
{
  const NOW = clock, PUB = "example:publisher";
  const rec = { providerId: "example:inst_first_bank", basis: "recommended", rank: 1, shownWith: 4, methodology: { id: "example:methodology", version: "2026.11" }, paid: false, compensationAffectedPlacement: false, affiliated: false, at: NOW };
  const attr = { referralId: "ref_edge_9f2c4a1b", originator: { publisherId: PUB, kind: "publisher" }, firstTouchAt: NOW, campaign: "agent-referrals",
    touches: [{ kind: "publisher", id: PUB, channel: "mcp", at: NOW }], placements: [rec] };
  const e = await signer.signAttribution(attr as never, "example:qr-edge");
  report(verifyAttribution(e, "example:qr-edge", ring, clock).length === 0, "attribution: the edge signer's attribution verifies in Node", verifyAttribution(e, "example:qr-edge", ring, clock).join("; "));
  report(edge.verifyAttribution(e, "example:qr-edge", eRing, clock).length === 0, "attribution: and in verify/edge");
  report(edge.verifyAttribution(e, "example:qr-other", eRing, clock).length > 0, "attribution: verify/edge refuses it for another subject");
  const n = signAttribution(Attribution.parse(attr), "example:qr-edge", ecKey, v.keys.es256.kid, also);
  report(payload(n.signature!.token) === payload(e.signature!.token), "attribution: the edge signer signs the same claims as Node");
  report(await code(() => signer.signAttribution({ ...attr, firstTouchAt: "yesterday" } as never, "example:qr-edge")) === "bad-attribution", "attribution: the edge signer refuses one that isn't valid (bad-attribution)");
  report(await code(() => signer.signAttribution(attr as never, "")) === "bad-attribution", "attribution: and one with no subject");
}
{
  const vouch = { publisherId: "example:lo_pat", hostPublisherId: "example:inst_host", method: "nmls_verified", nmlsId: "0000098", checkedAt: clock, acceptLicense: "CC-BY-4.0", manifestHost: "pat.hosted.host.example" };
  const e = await signer.signVouch(vouch as never);
  report(verifyVouch(e, ring, clock).length === 0, "vouch: the edge signer's vouch verifies in Node", verifyVouch(e, ring, clock).join("; "));
  report(edge.verifyVouch(e, eRing, clock).length === 0, "vouch: and in verify/edge");
  const n = signVouch(vouch as never, ecKey, v.keys.es256.kid, also);
  report(n.signature.split(".")[0] === e.signature.split(".")[0] && payload(n.signature) === payload(e.signature), "vouch: the edge signer's header and payload are Node's");
  report(edge.verifyVouch({ ...e, method: "in_person" }, eRing, clock).length > 0, "vouch: verify/edge refuses a vouch changed after signing");
  report(edge.verifyVouch({ ...e, cosignatures: undefined }, eRing, clock).length > 0, "vouch: verify/edge refuses ES256 alone (hybrid required)");
  report(await code(() => signer.signVouch({ ...vouch, nmlsId: undefined } as never)) === "bad-vouch", "vouch: the edge signer refuses one that isn't valid (bad-vouch)");
  report(!("signPayload" in signer) && !Object.keys(signer).some((k) => /payload/i.test(k)), "vouch: the raw payload signer isn't part of the signer's shape");
}

// ---- inside workerd, with no nodejs_compat: what the Worker signs there verifies here (driven from Node: see run-in-workerd.mjs)
{
  const vouch = { publisherId: "example:lo_pat", hostPublisherId: "example:inst_host", method: "in_person", checkedAt: clock, acceptLicense: "CC-BY-4.0" };
  const secret = "whsec_" + Buffer.from("a webhook secret of 32 bytes!!!!").toString("base64"), body = JSON.stringify({ type: "contact.released" });
  const DIR = "https://agent.example/.well-known/http-message-signatures-directory";
  const wnow = Math.floor(Date.now() / 1000);   // the edge signer in workerd signs at the real time
  const nodeSigned = { headers: signRequest(req(), edPair.privateKey, "ed-1", wnow) }, nodeSignedEc = { headers: signRequest(req(), ecPair.privateKey, "ec-1", wnow) };
  const proc = Bun.spawn(["node", "test/workerd/run-in-workerd.mjs", "test/workerd/edge-webhooks-worker.ts"], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  const liveKeys = v.keys.recordKeys.map((k: { validFrom?: string }) => ({ ...k, validFrom: undefined }));
  proc.stdin.write(JSON.stringify([{ ec: priv(ecPair), ed: priv(edPair), edPub: pubJwk(edPair), ecPub: pubJwk(ecPair), nodeSignedEc, req: req(), dir: DIR, now: wnow, secret, body, nodeSigned,
    keys: { es256: { kid: v.keys.es256.kid, jwk: v.keys.es256.privateJwk }, mlDsa: { kid: v.keys.mlDsa65.kid, alg: "ML-DSA-65", seed: v.keys.mlDsa65.seed } }, published: liveKeys, vouch }]));
  proc.stdin.end();
  const [stdout, stderr] = [await new Response(proc.stdout).text(), await new Response(proc.stderr).text()];
  await proc.exited;
  let out: { status: number; body: Record<string, any> }[] = [];
  try { out = JSON.parse(stdout); } catch { console.log("workerd run failed:", stderr.slice(-1500) || stdout.slice(0, 500)); }
  const w = out[0]?.body ?? {};
  if (w.error) console.log("workerd:", w.error);
  const nk = (kid: string, key: unknown) => ({ [kid]: { key: key as never, agentId: AGENT } });
  report(!!w.ec && verifyRequest({ ...req(), headers: w.ec }, nk("ec-1", ecPair.publicKey), wnow).length === 0, "workerd: a P-256 request signed there verifies in Node");
  report(!!w.ed && verifyRequest({ ...req(), headers: w.ed }, nk("ed-1", edPair.publicKey), wnow).length === 0, "workerd: an Ed25519 request signed there verifies in Node");
  report(!!w.bot && webBotAuthIssues({ ...req(), method: "GET", body: "", headers: w.bot }, httpMessageSignaturesDirectory([{ jwk: pubJwk(edPair) }]), wnow).length === 0, "workerd: a Web Bot Auth request signed there passes in Node");
  report(!!w.webhook && JSON.stringify(w.webhook) === JSON.stringify(nodeSignWebhook(secret, "msg_1", wnow, body)), "workerd: its webhook headers are Node's");
  report(!!w.vouch && verifyVouch(w.vouch, keysFromManifest(liveKeys.map((k: unknown) => RecordKey.parse(k))), new Date().toISOString()).length === 0, "workerd: a vouch signed there verifies in Node");
  report(Array.isArray(w.nodeEd) && w.nodeEd.length === 0, "workerd: verify/edge there checks Node's Ed25519 request", JSON.stringify(w.nodeEd));
  report(Array.isArray(w.wcEd) && w.wcEd.length === 0 && Array.isArray(w.wcEc) && w.wcEc.length === 0, "workerd: /verify/webcrypto there verifies Node's Ed25519 and P-256 requests on Web Crypto (1.0.0)", JSON.stringify([w.wcEd, w.wcEc]));
  report(Array.isArray(w.wcTampered) && w.wcTampered.some((x: string) => x.includes("digest")), "workerd: and refuses one with its body changed");
  report(Array.isArray(w.slimEd) && w.slimEd.length === 0, "workerd: /verify/edge/requests there checks it too, with requestKeyFromJwk (0.118.0)", JSON.stringify(w.slimEd));
}

// ---- what a Worker bundles: the request signer carries no node:, no Buffer and no zod
{
  const built = await Bun.build({ entrypoints: ["src/signer/requests.ts"], target: "browser", minify: true });
  const text = built.success ? await built.outputs[0].text() : "";
  report(built.success && !/["']node:/.test(text) && !/\bBuffer\./.test(text) && !text.includes("ZodError"), "bundle: the request signer has no node:, no Buffer and no zod", `${(text.length / 1024).toFixed(1)} KB`);
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
