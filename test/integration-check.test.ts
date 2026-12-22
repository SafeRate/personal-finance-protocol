/**
 * The integration checker against a fake lender that serves everything correctly, then against broken variants.
 */
import { digestOf } from "../src/core/digest";
import { generateMlDsa } from "../src/protocol/signatures";
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { checkIntegration, type IntegrationReport } from "../src/check/integration";
import { signRecord } from "../src/protocol/registry";
import { ucpProfile } from "../src/protocol/ucp";
import { a2aAgentCard } from "../src/protocol/a2a";
import { httpMessageSignaturesDirectory, requestJwk, HTTP_SIGNATURES_DIRECTORY_PATH, HTTP_SIGNATURES_DIRECTORY_MEDIA_TYPE } from "../src/protocol/security";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));

const NOW = "2026-12-01T12:00:00Z", INST = "example:inst_first_bank", D = "lender.example";
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
const lenderPq = generateMlDsa("ML-DSA-65");   // 0.68.0: a publisher lists an ML-DSA key
const baseManifest = load("protocol-manifest.json").valid[0].record;
const PQ = [{ key: lenderPq.secretKey, kid: "rk-pq-1" }];

const manifest = (over: object = {}) => ({ ...baseManifest, publisher: { name: "Example Bank", url: `https://${D}`, institutionId: INST },
  bindings: [{ transport: "rest", endpoint: `https://api.${D}/pfp` }, { transport: "mcp", endpoint: `https://api.${D}/mcp` }],
  recordKeys: [{ kid: "rk-1", jwk: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y } }, { kid: "rk-pq-1", jwk: lenderPq.jwk }],
  profile: `https://${D}/pfp/profile.json`, records: `https://${D}/pfp/records.json`, ...over });
const profile = signRecord({ kind: "provider-profile", record: load("provider-profile.json").valid[0].record, publisherId: INST, publishedAt: NOW } as never, privateKey, "rk-1", PQ);
const product = signRecord({ kind: "financing-product", record: { ...load("financing-product.json").valid[0].record, id: "example:p-hosted", institutionId: INST }, publisherId: INST, publishedAt: NOW } as never, privateKey, "rk-1", PQ);

type Site = Record<string, (init?: RequestInit) => Response>;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const good = (m = manifest()): Site => ({
  [`https://${D}/.well-known/personal-finance.json`]: () => json(m),
  [`https://${D}/pfp/profile.json`]: () => json(profile),
  [`https://${D}/pfp/records.json`]: () => json([product]),
  [`https://${D}/.well-known/ucp`]: () => json(ucpProfile(m as never)),
  [`https://${D}/.well-known/poppy.json`]: () => json(goodPoppy()),
  [`https://api.${D}/mcp`]: (init) => { const b = JSON.parse(String(init?.body)); return json({ jsonrpc: "2.0", id: b.id, result: b.method === "tools/list" ? { tools: [{ name: "search_products" }] } : { protocolVersion: "2025-06-18" } }); },
});
function goodPoppy(): Record<string, any> {
  return { protocol_version: "1.0", organization: { name: "Example Bank", domain: D }, web: {},
    extensions: { operations: [{ version: "3" }], "personalfinanceprotocol.org/mandate": [{ version: "1", formats: ["jws"], manifest: `https://${D}/.well-known/personal-finance.json` }] } };
}
const fetcherFor = (site: Site) => (async (url: string, init?: RequestInit) => {
  const h = site[url];
  if (h) return h(init);
  if (url.startsWith(`https://api.${D}/pfp/`)) return json({ error: { code: "protocol.missing_header", detail: "signature-input" } }, 400);
  return new Response("not found", { status: 404 });
}) as never;
const status = (r: IntegrationReport, id: string) => r.checks.find((c) => c.id === id)?.status;

const r = await checkIntegration(`https://${D}/`, fetcherFor(good()), NOW);
report(r.summary.fail === 0 && ["manifest", "keys", "profile", "records", "signing", "mcp", "ucp", "poppy", "poppy-mandate"].every((id) => status(r, id) === "pass"),
  "a lender that serves everything correctly passes every check", JSON.stringify(r.checks.filter((c) => c.status !== "pass")));

report(status(await checkIntegration("not a domain", fetcherFor(good()), NOW), "domain") === "fail", "a value that isn't a domain fails at once");
report(status(await checkIntegration(D, fetcherFor({}), NOW), "manifest") === "fail", "no manifest fails, and nothing else is tried");

const tampered = { ...product, record: { ...product.record, programName: "changed after signing" } };
report(status(await checkIntegration(D, fetcherFor({ ...good(), [`https://${D}/pfp/records.json`]: () => json([tampered]) }), NOW), "records") === "fail", "a hosted record changed after signing fails");
// 0.81.0: a record index; the check reads its pages against their entries
{
  const text = JSON.stringify([product]), bytes = new TextEncoder().encode(text), PAGE = `https://${D}/pfp/records/p1.json`;
  const entry = { url: PAGE, kind: "financing-product", count: 1, bytes: bytes.length, sha256: digestOf(bytes), updatedAt: NOW };
  const withIndex = (e: object, body = text) => fetcherFor({ ...good(), [`https://${D}/pfp/records.json`]: () => json({ schemaVersion: "0.81.0", pages: [e] }), [PAGE]: () => new Response(body, { status: 200 }) });
  const ok = await checkIntegration(D, withIndex(entry), NOW);
  report(status(ok, "records") === "pass" && ok.checks.find((c) => c.id === "records")!.detail.includes("an index of 1 page"), "records: an index of pages passes when each page matches its entry", JSON.stringify(ok.checks.find((c) => c.id === "records")));
  report(status(await checkIntegration(D, withIndex({ ...entry, sha256: digestOf("other") }), NOW), "records") === "fail", "records: a page that doesn't hash to its index entry fails");
  report(status(await checkIntegration(D, withIndex({ ...entry, kind: "license" }), NOW), "records") === "fail", "records: a record of another kind than its page's fails");
}
report(status(await checkIntegration(D, fetcherFor(good(manifest({ profile: "https://cdn.elsewhere.example/p.json" }))), NOW), "profile") === "fail", "a profile hosted off the lender's domain fails");
const acceptsUnsigned = fetcherFor({ ...good(), [`https://api.${D}/pfp/applications`]: () => json({ ok: true }, 201) });
report(status(await checkIntegration(D, acceptsUnsigned, NOW), "signing") === "fail", "an API that accepts an unsigned credentialed call fails");
const site = good(); delete (site as Record<string, unknown>)[`https://${D}/.well-known/poppy.json`];
const noPoppy = await checkIntegration(D, fetcherFor(site), NOW);
report(status(noPoppy, "poppy") === "skip" && !noPoppy.checks.some((c) => c.id === "poppy-mandate"), "no poppy.json is skipped, not failed");
const noExt = await checkIntegration(D, fetcherFor({ ...good(), [`https://${D}/.well-known/poppy.json`]: () => json({ protocol_version: "1.0", organization: { name: "Example Bank", domain: D }, web: {} }) }), NOW);
report(status(noExt, "poppy-mandate") === (baseManifest.mandates ? "warn" : "skip"), "poppy.json without the mandate extension warns when the lender takes mandates");
{
  // Poppy's ucp extension: informational, so it passes or warns, never fails
  report(status(r, "poppy-ucp") === "skip", "poppy-ucp: a poppy.json that doesn't list ucp is skipped");
  const withUcp = (m = manifest(), site: Site = good(m)) => fetcherFor({ ...site, [`https://${D}/.well-known/poppy.json`]: () => json({ ...goodPoppy(), extensions: { ...goodPoppy().extensions, ucp: [{ version: "1" }] } }) });
  const ok = await checkIntegration(D, withUcp(), NOW);
  report(status(ok, "poppy-ucp") === "pass", "poppy-ucp: listing ucp, with the profile served at /.well-known/ucp, passes", JSON.stringify(ok.checks.find((c) => c.id === "poppy-ucp")));
  const elsewhere = manifest({ ucp: `https://${D}/commerce/ucp.json` });
  const moved = await checkIntegration(D, withUcp(elsewhere, { ...good(elsewhere), [`https://${D}/commerce/ucp.json`]: () => json(ucpProfile(elsewhere as never)) }), NOW);
  report(status(moved, "poppy-ucp") === "warn" && status(moved, "ucp") === "pass" && moved.summary.fail === 0, "poppy-ucp: a manifest whose UCP profile is elsewhere warns, since Poppy agents fetch /.well-known/ucp");
  const unserved = good(); delete (unserved as Record<string, unknown>)[`https://${D}/.well-known/ucp`];
  report(status(await checkIntegration(D, withUcp(manifest(), unserved), NOW), "poppy-ucp") === "warn", "poppy-ucp: listing ucp with no profile served warns");
}
const redirect = fetcherFor({ [`https://${D}/.well-known/personal-finance.json`]: () => new Response(null, { status: 302, headers: { location: "https://evil.example/" } }) });
report((await checkIntegration(D, redirect, NOW)).checks[0].detail.includes("redirects"), "a manifest that redirects fails, and the redirect isn't followed");
// a login gate (0.80.1): named on the manifest, and only a skip on optional paths the domain never claimed
const gate = () => new Response(null, { status: 302, headers: { location: "https://example.cloudflareaccess.com/cdn-cgi/access/login/x" } });
const gatedManifest = await checkIntegration(D, fetcherFor({ [`https://${D}/.well-known/personal-finance.json`]: gate }), NOW);
report(gatedManifest.checks[0].status === "fail" && gatedManifest.checks[0].detail.includes("login gate"), "a manifest behind a login gate fails, and says it's a login gate");
const gatedOptional = await checkIntegration(D, fetcherFor({ ...good(), [`https://${D}/.well-known/poppy.json`]: gate, [`https://${D}/.well-known/http-message-signatures-directory`]: gate }), NOW);
report(status(gatedOptional, "poppy") === "skip" && status(gatedOptional, "web-bot-auth") === "skip", "poppy.json and a key directory behind a login gate are skipped, not failed");

{
  // a manifest pointing its endpoints at someone else's server: nothing is sent there
  const contacted: string[] = [];
  const base = fetcherFor(good(manifest({ bindings: [{ transport: "rest", endpoint: "https://victim.example/api" }, { transport: "mcp", endpoint: "https://victim.example/mcp" }], ucp: "https://victim.example/ucp" })));
  const spy = (async (url: string, init?: RequestInit) => { contacted.push(url); return (base as (u: string, i?: RequestInit) => Promise<Response>)(url, init); }) as never;
  const rr = await checkIntegration(D, spy, NOW);
  report(!contacted.some((u) => u.includes("victim.example")) && ["signing", "mcp", "ucp"].every((id) => status(rr, id) === "warn"),
    "endpoints off the checked domain aren't contacted, and say so", JSON.stringify(contacted));
}

{
  // only https on the default port, without credentials
  const contacted: string[] = [];
  const base = fetcherFor(good(manifest({ records: `https://${D}:8443/r.json`, profile: `http://${D}/p.json`,
    bindings: [{ transport: "rest", endpoint: `https://user:pw@api.${D}/pfp` }, { transport: "mcp", endpoint: `https://api.${D}:9001/mcp` }] })));
  const spy = (async (url: string, init?: RequestInit) => { contacted.push(url); return (base as (u: string, i?: RequestInit) => Promise<Response>)(url, init); }) as never;
  await checkIntegration(D, spy, NOW);
  report(!contacted.some((u) => u.includes(":8443") || u.startsWith("http:") || u.includes("user:pw") || u.includes(":9001")), "a port, plain http or credentials in a URL aren't contacted", JSON.stringify(contacted));
  // the size cap counts bytes, and stops reading once passed
  const big = fetcherFor({ [`https://${D}/.well-known/personal-finance.json`]: () => new Response("€".repeat(1_000_000), { status: 200 }) });
  report((await checkIntegration(D, big, NOW)).checks[0].detail.includes("over"), "a manifest over 2 MB in bytes fails, even when it's under 2 million characters");
  // a 400 that isn't about the signature doesn't pass
  const vague = fetcherFor({ ...good(), [`https://api.${D}/pfp/applications`]: () => json({ error: "scenarioId is required" }, 400) });
  report(status(await checkIntegration(D, vague, NOW), "signing") === "warn", "an API that rejects the empty body, not the missing signature, doesn't pass the signing check");
  // the domain's budget is asked only once a valid manifest is found
  let asked = 0;
  await checkIntegration(D, fetcherFor({}), NOW, { allowDeep: async () => { asked++; return true; } });
  const limited = await checkIntegration(D, fetcherFor(good()), NOW, { allowDeep: async () => { asked++; return false; } });
  report(asked === 1 && status(limited, "limit") === "skip" && !limited.checks.some((c) => c.id === "records"), "a domain with no manifest costs nothing from its budget; a spent budget stops before the full check");
}

{
  // every check passes only for what it says
  const expired = manifest({ recordKeys: [{ kid: "rk-1", jwk: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, validUntil: "2026-06-01T00:00:00Z", compromised: true }] });
  report(status(await checkIntegration(D, fetcherFor(good(expired)), NOW), "keys") === "fail", "keys: every key expired or compromised fails");
  const foreign = signRecord({ kind: "financing-product", record: { ...load("financing-product.json").valid[0].record, id: "acme:p-not-mine", institutionId: INST }, publisherId: INST, publishedAt: NOW } as never, privateKey, "rk-1");
  report(status(await checkIntegration(D, fetcherFor({ ...good(), [`https://${D}/pfp/records.json`]: () => json([foreign]) }), NOW), "records") === "fail", "records: a record outside the publisher's namespace fails, as a registry would refuse it");
  const future = signRecord({ kind: "financing-product", record: { ...load("financing-product.json").valid[0].record, id: "example:p-future", institutionId: INST }, publisherId: INST, publishedAt: "2027-01-01T00:00:00Z" } as never, privateKey, "rk-1");
  report(status(await checkIntegration(D, fetcherFor({ ...good(), [`https://${D}/pfp/records.json`]: () => json([future]) }), NOW), "records") === "fail", "records: one dated in the future fails");
  report(status(await checkIntegration(D, fetcherFor({ ...good(), [`https://${D}/pfp/profile.json`]: () => json(product) }), NOW), "profile") === "fail", "profile: a signed record that isn't a provider profile fails");
  const looksLike = { ucp: { version: "2026-08-25", services: { "dev.example.other": [{ version: "2026-08-25", spec: "https://x.example/org.personalfinanceprotocol.finance", transport: "rest", endpoint: `https://${D}/x` }] }, capabilities: {} } };
  report(status(await checkIntegration(D, fetcherFor({ ...good(), [`https://${D}/.well-known/ucp`]: () => json(looksLike) }), NOW), "ucp") !== "pass", "ucp: another service whose URL mentions PFP's doesn't count as declaring it");
  const rpcError = (init?: RequestInit) => { const b = JSON.parse(String(init?.body)); return json({ jsonrpc: "2.0", id: b.id, error: { code: -32600, message: "nope" } }); };
  report(status(await checkIntegration(D, fetcherFor({ ...good(), [`https://api.${D}/mcp`]: rpcError }), NOW), "mcp") === "fail", "mcp: an initialize that returns a JSON-RPC error fails");
  const sse = (init?: RequestInit) => { const b = JSON.parse(String(init?.body)); const msg = { jsonrpc: "2.0", id: b.id, result: b.method === "tools/list" ? { tools: [{ name: "x" }] } : { protocolVersion: "2025-06-18" } };
    return new Response(`event: message\ndata: ${JSON.stringify(msg)}\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } }); };
  report(status(await checkIntegration(D, fetcherFor({ ...good(), [`https://api.${D}/mcp`]: sse }), NOW), "mcp") === "pass", "mcp: a streamable HTTP reply as text/event-stream passes");
  const wrongFormats = { protocol_version: "1.0", organization: { name: "Example Bank", domain: D }, web: {}, extensions: { operations: [{ version: "3" }], "personalfinanceprotocol.org/mandate": [{ version: "1", formats: ["host-attested"], manifest: "https://elsewhere.example/m.json" }] } };
  report(status(await checkIntegration(D, fetcherFor({ ...good(), [`https://${D}/.well-known/poppy.json`]: () => json(wrongFormats) }), NOW), "poppy-mandate") === "fail", "poppy: an entry pointing elsewhere, or listing formats the lender doesn't take, fails");
  const poppyWith = async (edit: (d: Record<string, any>) => void) => { const d = goodPoppy(); edit(d); return checkIntegration(D, fetcherFor({ ...good(), [`https://${D}/.well-known/poppy.json`]: () => json(d) }), NOW); };
  report(status(await poppyWith((d) => delete d.organization.name), "poppy") === "fail", "poppy: no organization.name fails (Poppy 1.0 requires it)");
  report(status(await poppyWith((d) => delete d.web), "poppy") === "fail", "poppy: none of agent, apis and web fails (Poppy 1.0 requires one)");
  report(status(await poppyWith((d) => delete d.extensions.operations), "poppy-mandate") === "fail", "poppy: the mandate extension without operations version 3 fails");
  report(status(await poppyWith((d) => { d.extensions["personalfinanceprotocol.org/mandate"][0].manifest = `http://${D}/.well-known/personal-finance.json`; }), "poppy-mandate") === "fail", "poppy: an http manifest URL fails (Poppy requires https)");
  const stalls = fetcherFor({ [`https://${D}/.well-known/personal-finance.json`]: () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("{")); c.error(new Error("connection reset")); } }), { status: 200 }) });
  const broken = await checkIntegration(D, stalls, NOW);
  report(broken.checks[0].status === "fail" && broken.checks[0].detail.includes("couldn't read"), "a body that breaks mid-stream is a failed check, not an exception");
}

{
  // A2A: checked when the manifest names a card; Web Bot Auth: informational, when the domain publishes a directory
  report(status(r, "a2a") === "skip" && status(r, "web-bot-auth") === "skip", "a2a and web bot auth: skipped when there's no card or directory");
  const CARD = `https://${D}/.well-known/agent-card.json`;
  const withCard = manifest({ bindings: [...manifest().bindings, { transport: "a2a", endpoint: `https://api.${D}/a2a` }], a2a: CARD });
  const cardOk = await checkIntegration(D, fetcherFor({ ...good(withCard), [CARD]: () => json(a2aAgentCard(withCard as never)) }), NOW);
  report(status(cardOk, "a2a") === "pass", "a2a: the card the manifest names, generated from it, passes", JSON.stringify(cardOk.checks.find((c) => c.id === "a2a")));
  const { skills: _s, ...noSkills } = a2aAgentCard(withCard as never);
  report(status(await checkIntegration(D, fetcherFor({ ...good(withCard), [CARD]: () => json(noSkills) }), NOW), "a2a") === "fail"
    && status(await checkIntegration(D, fetcherFor(good(withCard)), NOW), "a2a") === "fail", "a2a: a card without skills, or none served where the manifest says, fails");
  report(status(await checkIntegration(D, fetcherFor(good(manifest({ a2a: "https://elsewhere.example/card.json" }))), NOW), "a2a") === "warn", "a2a: a card off the domain isn't fetched");
  const ed = generateKeyPairSync("ed25519");
  const dir = httpMessageSignaturesDirectory([{ jwk: requestJwk(ed.publicKey) }], NOW);
  const served = (body: unknown, type = HTTP_SIGNATURES_DIRECTORY_MEDIA_TYPE) => ({ ...good(), [`https://${D}${HTTP_SIGNATURES_DIRECTORY_PATH}`]: () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": type } }) });
  report(status(await checkIntegration(D, fetcherFor(served(dir)), NOW), "web-bot-auth") === "pass", "web bot auth: a directory of current keys, served with the draft's media type, passes");
  const plainJson = await checkIntegration(D, fetcherFor(served(dir, "application/json")), NOW), badKid = await checkIntegration(D, fetcherFor(served({ keys: [{ ...dir.keys[0], kid: "k1" }] })), NOW);
  report(status(plainJson, "web-bot-auth") === "warn" && status(badKid, "web-bot-auth") === "warn" && plainJson.summary.fail === 0, "web bot auth: the wrong media type or a kid that isn't the thumbprint warns, and never fails the check");
}

// 0.67.0: a signing service's manifest only publishes keys; the operation checks have nothing to try
const keysOnly = { protocol: "personal-finance", schemaVersion: "0.67.0", publisher: { name: "Example Sign", url: `https://${D}` },
  recordKeys: [{ kid: "rk-1", jwk: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y } }, { kid: "rk-pq-1", jwk: lenderPq.jwk }] };
const ko = await checkIntegration(D, fetcherFor({ [`https://${D}/.well-known/personal-finance.json`]: () => json(keysOnly) }), NOW);
report(status(ko, "manifest") === "pass" && ko.checks[ko.checks.findIndex((c) => c.id === "manifest")].detail.includes("keys only") && status(ko, "keys") === "pass"
  && status(ko, "signing") === "skip" && status(ko, "mcp") === "skip", "a manifest that only publishes keys passes, and the operation checks skip", JSON.stringify(ko.checks));

// 0.68.0: a manifest whose keys are all ES256 fails the post-quantum check
const noPq = await checkIntegration(D, fetcherFor(good(manifest({ recordKeys: [{ kid: "rk-1", jwk: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y } }] }))), NOW);
report(status(noPq, "pq") === "fail" && status(r, "pq") === "pass", "post-quantum: a manifest with no ML-DSA key fails; one with an ML-DSA-65 key passes");
{ // 0.90.0: a name only a local network answers isn't checked
  const { checkedDomain } = await import("../src/check/integration");
  report(["printer.local", "localhost", "api.localhost", "db.internal", "nas.home.arpa"].every((d) => checkedDomain(d) === undefined) && checkedDomain("lender.example") === "lender.example",
    "check: local-only names (.local, localhost, .internal, home.arpa) are refused; a real domain isn't (0.90.0)");
}

// 0.95.0: a manifest that only publishes keys (a signing service's) isn't warned about naming no institution
{
  const keysOnly = { protocol: "personal-finance", schemaVersion: "0.67.0", publisher: { name: "Example Sign", url: `https://${D}` }, capabilities: [],
    recordKeys: [{ kid: "rk-1", jwk: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y } }, { kid: "rk-pq-1", jwk: lenderPq.jwk }] };
  const k = await checkIntegration(D, fetcherFor({ [`https://${D}/.well-known/personal-finance.json`]: () => json(keysOnly) }), NOW);
  const withRecords = await checkIntegration(D, fetcherFor(good(manifest({ publisher: { name: "Example Bank", url: `https://${D}` } }))), NOW);
  report(status(k, "institution") === "skip" && !k.checks.some((c) => c.status === "warn" && c.id === "institution") && status(withRecords, "institution") === "warn",
    "check: a keys-only manifest isn't warned for naming no institution; one with records still is (0.95.0)", JSON.stringify(k.checks.filter((c) => c.id === "institution")));
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
