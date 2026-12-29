/**
 * 0.116.0: a registry's key-change notice, checked where it arrives. Signed here exactly as the registry Worker signs
 * one (workers/api/src/registry.ts, sendKeyAlert), then checked by verifyRegistryNotice in Node and in verify/edge,
 * with the same answer either way, and refused when anything about it is off.
 */
import { generateKeyPairSync } from "node:crypto";
import { signRequest } from "../src/protocol/security";
import { verifyRegistryNotice, registryNoticeIssues, REGISTRY_AGENT_ID, type NoticeRequest } from "../src/protocol/registryNotice";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

const edge = await import("../dist/verify-edge.mjs" as string) as typeof import("../src/verify");
const reg = generateKeyPairSync("ec", { namedCurve: "P-256" }), stranger = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pub = (k: typeof reg) => { const j = k.publicKey.export({ format: "jwk" }) as { x: string; y: string }; return { kty: "EC" as const, crv: "P-256" as const, x: j.x, y: j.y }; };
const deliveryKeys = [{ kid: "registry-delivery-2026-12", jwk: pub(reg) }];
const PUB = "example:sign", WEBHOOK = "https://sign.example.com/pfp/key-alerts", at = "2026-12-29T01:00:00Z", now = new Date(at);

/** A notice signed as the registry signs one. */
const notice = (over: { body?: object; key?: typeof reg; kid?: string; agent?: string; idem?: string; url?: string; at?: string } = {}): NoticeRequest => {
  const t = over.at ?? at, b = { type: "registry.key_change", status: "held", publisherId: PUB, set: "sha256:abc", reasons: ["a new key with no keyChange"], at: t,
    keys: `https://api.personalfinanceprotocol.org/v1/registry/publishers/${encodeURIComponent(PUB)}/keys`, ...over.body };
  const body = JSON.stringify(b), u = new URL(over.url ?? WEBHOOK);
  const headers = signRequest({ method: "POST", path: u.pathname + u.search, authority: u.host, headers: { "content-type": "application/json", "agent-id": over.agent ?? REGISTRY_AGENT_ID, "idempotency-key": over.idem ?? `${b.status}:${b.set}` }, body },
    (over.key ?? reg).privateKey, over.kid ?? "registry-delivery-2026-12", Math.floor(Date.parse(t) / 1000));
  return { method: "POST", url: WEBHOOK, headers, body };
};
const both = async (r: NoticeRequest, opts: object = {}) => {
  const o = { deliveryKeys, publisherId: PUB, now, ...opts };
  const n = registryNoticeIssues(r, o), e = await edge.verifyRegistryNotice(new Request(r.url, { method: r.method, headers: r.headers as Record<string, string>, body: r.body }), o);
  return { n, e, same: n.ok === e.ok };
};

// ---- a good notice
{
  const { n, e, same } = await both(notice());
  report(n.ok && n.notice.status === "held" && n.notice.publisherId === PUB, "notice: one signed as the registry signs verifies in Node", n.ok ? "" : n.issues.join("; "));
  report(e.ok && same, "notice: and in verify/edge, from a Fetch Request", e.ok ? "" : e.issues.join("; "));
  const a = await verifyRegistryNotice(notice({ body: { status: "adopted", how: "approved", reasons: undefined } }), { deliveryKeys, now });
  report(a.ok && a.notice.how === "approved", "notice: an adopted one verifies, with or without publisherId");
  const r = notice(), req = new Request(r.url, { method: "POST", headers: r.headers as Record<string, string>, body: r.body });
  report((await verifyRegistryNotice(req, { deliveryKeys, now })).ok, "notice: verifyRegistryNotice reads a Request in Node too");
}

// ---- refusals, each the same in Node and verify/edge
const refused = async (label: string, r: NoticeRequest, opts: object = {}, want?: RegExp) => {
  const { n, e, same } = await both(r, opts);
  report(!n.ok && same && (!want || (!n.ok && want.test(n.issues.join("; ")))), label, n.ok ? "accepted" : n.issues.join("; "));
};
await refused("refused: signed by a key the registry doesn't list", notice({ key: stranger }), {}, /signature doesn't verify/);
await refused("refused: a kid the registry doesn't list", notice({ key: stranger, kid: "evil" }), {}, /unknown signing key/);
const good = notice();
await refused("refused: a body changed after signing", { ...good, body: good.body.replace('"held"', '"adopted"') }, {}, /digest/);
await refused("refused: a body changed with its digest recomputed", { ...good, body: good.body.replace("abc", "abd"), headers: { ...(good.headers as Record<string, string>), "content-digest": `sha-256=:${Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(good.body.replace("abc", "abd")))).toString("base64")}:` } }, {}, /signature doesn't verify/);
await refused("refused: signed for another receiver's webhook", { ...notice({ url: "https://other.example/hook" }), url: WEBHOOK }, {}, /signature doesn't verify/);
await refused("refused: stale (an hour old)", notice({ at: "2026-12-29T00:00:00Z" }), {}, /stale/);
await refused("refused: signed as another agent", notice({ agent: "mirror.example" }), {}, /different agent/);
await refused("refused: about another publisher", notice(), { publisherId: "example:other" }, /not example:other/);
await refused("refused: an idempotency key that doesn't name this status and set", notice({ idem: "adopted:sha256:zzz" }), {}, /idempotency/);
await refused("refused: not a key-change notice", notice({ body: { type: "registry.other" } }), {}, /type/);
await refused("refused: keys isn't this publisher's history", notice({ body: { keys: "https://evil.example/whatever" } }), {}, /key history/);
await refused("refused: no delivery keys given", notice(), { deliveryKeys: [] }, /no usable delivery key/);
await refused("refused: the delivery key's window has ended", notice(), { deliveryKeys: [{ ...deliveryKeys[0], validUntil: "2026-12-28T00:00:00Z" }] }, /isn't valid now/);
await refused("refused: a compromised delivery key, even inside its window", notice(), { deliveryKeys: [{ ...deliveryKeys[0], compromised: true, validUntil: "2027-06-01T00:00:00Z" }] }, /no usable delivery key/);
await refused("refused: not a POST", { ...good, method: "PUT" });
const { "signature": _s, ...unsigned } = good.headers as Record<string, string>;
await refused("refused: unsigned", { ...good, headers: unsigned }, {}, /signature/);

// ---- a staging or mirror registry signs as its own agent
report((await both(notice({ agent: "staging.example" }), { agentId: "staging.example" })).n.ok, "notice: agentId accepts a registry that signs as another agent");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
