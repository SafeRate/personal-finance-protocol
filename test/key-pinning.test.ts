/**
 * Key pinning (src/protocol/keyPinning.ts): what narrows a signing set and is adopted at once, what widens it and needs
 * a keyChange signed hybrid by the pinned keys, and what is held for the registry's operator.
 */
import { generateKeyPairSync } from "node:crypto";
import { generateMlDsa } from "../src/protocol/signatures";
import { keyTransition, narrows, signKeyChange, signingSetHash, keyChangeIssues, pinnedAt, pinSet, type SigningSet } from "../src/protocol/keyPinning";
import { Manifest } from "../src/protocol/protocol";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

const PUB = "example:inst_pin", NOW = "2026-12-10T12:00:00Z";
const ec = () => { const k = generateKeyPairSync("ec", { namedCurve: "P-256" }); const j = k.publicKey.export({ format: "jwk" }) as { x: string; y: string }; return { priv: k.privateKey, jwk: { kty: "EC" as const, crv: "P-256" as const, x: j.x, y: j.y } }; };
const es1 = ec(), pq1 = generateMlDsa("ML-DSA-65"), es2 = ec(), pq2 = generateMlDsa("ML-DSA-65"), evil = ec(), evilPq = generateMlDsa("ML-DSA-65");
const k = (kid: string, jwk: unknown, over: object = {}) => ({ kid, jwk, ...over }) as never;
const pinned: SigningSet = { recordKeys: [k("es-1", es1.jwk), k("pq-1", pq1.jwk, { required: true })] };
const PQ1 = [{ key: pq1.secretKey, kid: "pq-1" }];
const act = (fresh: SigningSet & { keyChange?: unknown }, from = pinned, at = NOW) => keyTransition(PUB, from, fresh, at);
const change = (fresh: SigningSet, o: { from?: SigningSet; key?: typeof es1; kid?: string; also?: { key: never; kid: string }[]; publisherId?: string } = {}) =>
  signKeyChange({ publisherId: o.publisherId ?? PUB, from: signingSetHash(o.from ?? pinned), to: signingSetHash(fresh), issuedAt: NOW }, (o.key ?? es1).priv, o.kid ?? "es-1", (o.also ?? PQ1) as never);

// ---- 1. the same set, and sets that only narrow: signed by any one valid pinned key (0.70.0)
report(act({ recordKeys: [k("pq-1", pq1.jwk, { required: true }), k("es-1", es1.jwk)] }).action === "unchanged", "unchanged: the same keys in another order are the same set");
const narrowings: [string, SigningSet][] = [
  ["a key removed", { recordKeys: [k("pq-1", pq1.jwk, { required: true })] }],
  ["a key retired", { recordKeys: [k("es-1", es1.jwk, { validUntil: "2026-12-31T00:00:00Z" }), k("pq-1", pq1.jwk, { required: true })] }],
  ["a key reported compromised", { recordKeys: [k("es-1", es1.jwk, { compromised: true, validUntil: "2026-12-01T00:00:00Z" }), k("pq-1", pq1.jwk, { required: true })] }],
  ["a key marked required", { recordKeys: [k("es-1", es1.jwk, { required: true }), k("pq-1", pq1.jwk, { required: true })] }],
];
for (const [label, fresh] of narrowings) {
  const unsigned = act(fresh), signedEs = act({ ...fresh, keyChange: change(fresh, { also: [] }) });
  report(unsigned.action === "hold" && signedEs.action === "adopt" && signedEs.pinned.how === "narrowed",
    `narrows: ${label} is held unsigned (a forged manifest can't lock the publisher out), and adopted when one pinned key signs it`, JSON.stringify([unsigned, signedEs]).slice(0, 300));
}
const pqOnly = { recordKeys: [k("es-1", es1.jwk, { compromised: true, validUntil: "2026-12-01T00:00:00Z" }), k("pq-1", pq1.jwk, { required: true })] } as SigningSet;
const byPq = signKeyChange({ publisherId: PUB, from: signingSetHash(pinned), to: signingSetHash(pqOnly), issuedAt: NOW }, pq1.secretKey, "pq-1");
report(act({ ...pqOnly, keyChange: byPq }).action === "adopt", "narrows: the ML-DSA key alone may revoke a leaked ES256 key");
const junk = { ...change(narrowings[0][1], { also: [] }), cosignatures: [{ format: "jws" as const, token: "eyJhbGciOiJFUzI1NiJ9.e30.c2ln" }] };
report(act({ ...narrowings[0][1], keyChange: junk }).action === "hold", "narrows: every signature on a narrowing change must still verify");
const hosted: SigningSet = { ...pinned, host: { name: "Host", domain: "host.example", keys: [k("h-1", es2.jwk)], kinds: ["financing-product", "provider-profile"], letters: false, quotes: false } };
report(narrows(hosted, { ...pinned, host: { ...hosted.host!, kinds: ["financing-product"] } }) && narrows(hosted, pinned), "narrows: a host's grant cut back, or ended by removing the host");
const noPq = { recordKeys: [k("es-1", es1.jwk)] } as SigningSet;
const dropPq = act({ ...noPq, keyChange: change(noPq) });
report(dropPq.action === "hold" && dropPq.reasons[0].includes("no ML-DSA"), "held: even signed, a change that leaves no valid ML-DSA key (deleting the required one) is held");

// ---- 1b. the audit's attacks (0.69.0): a managed host taking over the publisher's record keys
const hostKeyed: SigningSet = { ...pinned, host: { name: "Host", domain: "host.example", keys: [k("h-1", es2.jwk), k("h-pq", pq2.jwk)], kinds: ["financing-product"], letters: false, quotes: false } };
const H2 = [{ key: pq2.secretKey, kid: "h-pq" }];
const stripped: SigningSet = { host: hostKeyed.host };
const step1 = keyTransition(PUB, hostKeyed, { ...stripped, keyChange: signKeyChange({ publisherId: PUB, from: signingSetHash(hostKeyed), to: signingSetHash(stripped), issuedAt: NOW }, es2.priv, "h-1", H2) }, NOW);
report(step1.action === "hold" && /isn't signed with a key|removes every record key/.test(step1.reasons[0]) && keyTransition(PUB, hostKeyed, stripped, NOW).action === "hold",
  "attack: a host can't strip the publisher's record keys, signed by its own keys or unsigned", JSON.stringify(step1));
{ // 0.89.0: nor can the publisher's own classical key alone, as a "narrowing": emptying the record keys is held for the operator
  const empty: SigningSet = { recordKeys: [] }, toHost: SigningSet = { host: hostKeyed.host };
  const e1 = act({ ...empty, keyChange: change(empty, { also: [] }) }), e2 = keyTransition(PUB, hostKeyed, { ...toHost, keyChange: change(toHost, { from: hostKeyed, also: [] }) }, NOW);
  report(e1.action === "hold" && e2.action === "hold" && /removes every record key/.test((e1 as { reasons: string[] }).reasons[0]),
    "attack: one ES256 key can't empty the record keys, bricking the publisher or handing its keys to its host (0.89.0)", JSON.stringify([e1, e2]).slice(0, 300));
  // a key reported compromised authorizes no change, even inside its window
  const marked: SigningSet = { recordKeys: [k("es-1", es1.jwk, { compromised: true }), k("pq-1", pq1.jwk, { required: true })] };
  const fresh: SigningSet = { recordKeys: [k("es-1", es1.jwk, { compromised: true }), k("pq-1", pq1.jwk, { required: true, validUntil: "2026-12-31T00:00:00Z" })] };
  const byCompromised = keyTransition(PUB, marked, { ...fresh, keyChange: change(fresh, { from: marked, also: [] }) }, NOW);
  report(byCompromised.action === "hold", "attack: a key marked compromised authorizes no change (0.89.0)", JSON.stringify(byCompromised).slice(0, 200));
}
const hostOnlyPin: SigningSet = { host: hostKeyed.host };
const grab: SigningSet = { recordKeys: [k("es-evil", evil.jwk), k("pq-evil", evilPq.jwk)], host: { ...hostKeyed.host!, letters: true } };
const step2 = keyTransition(PUB, hostOnlyPin, { ...grab, keyChange: signKeyChange({ publisherId: PUB, from: signingSetHash(hostOnlyPin), to: signingSetHash(grab), issuedAt: NOW }, es2.priv, "h-1", H2) }, NOW);
report(step2.action === "hold" && step2.reasons[0].includes("operator"), "attack: a host's keys never authorize adding record keys, even for a publisher with none", JSON.stringify(step2));
const moreGrant: SigningSet = { host: { ...hostKeyed.host!, letters: true } };
report(keyTransition(PUB, hostOnlyPin, { ...moreGrant, keyChange: signKeyChange({ publisherId: PUB, from: signingSetHash(hostOnlyPin), to: signingSetHash(moreGrant), issuedAt: NOW }, es2.priv, "h-1", H2) }, NOW).action === "hold",
  "attack: a host can't grant itself letters or more kinds");
const delivery: SigningSet = { ...pinned, deliveryKeys: [k("d-evil", evil.jwk)] };
report(act(delivery).action === "hold", "held: delivery keys are pinned too, so a forged manifest can't swap the keys webhooks are checked against");

// ---- 2. widening without a keyChange is held
for (const [label, fresh] of [
  ["a new key", { recordKeys: [...pinned.recordKeys!, k("es-evil", evil.jwk)] }],
  ["a different public key under a pinned kid", { recordKeys: [k("es-1", evil.jwk), k("pq-1", pq1.jwk, { required: true })] }],
  ["a later validUntil", { recordKeys: [k("es-1", es1.jwk), k("pq-1", pq1.jwk, { required: true })] }],
  ["required dropped", { recordKeys: [k("es-1", es1.jwk), k("pq-1", pq1.jwk)] }],
  ["a new managed host", { ...pinned, host: { name: "Evil", domain: "evil.example", keys: [k("x-1", evil.jwk)], kinds: ["financing-product"], letters: false, quotes: false } }],
] as [string, SigningSet][]) {
  const from = label === "a later validUntil" ? { recordKeys: [k("es-1", es1.jwk, { validUntil: "2026-12-31T00:00:00Z" }), k("pq-1", pq1.jwk, { required: true })] } : pinned;
  const a = act(fresh, from);
  report(a.action === "hold" && a.reasons[0].includes("without a keyChange"), `held: ${label}, with no keyChange`, JSON.stringify(a));
}
report(!narrows(hosted, { ...hosted, host: { ...hosted.host!, letters: true } }) && !narrows(hosted, { ...hosted, host: { ...hosted.host!, kinds: ["financing-product", "provider-profile", "license"] } }),
  "held: a host given letters or another kind widens its grant");
report(!narrows({ recordKeys: [k("es-1", es1.jwk, { compromised: true, validUntil: "2026-12-01T00:00:00Z" })] }, { recordKeys: [k("es-1", es1.jwk)] }), "held: a compromised key can't be made good again by leaving the flag off");

// ---- 3. a keyChange signed by the pinned keys is adopted
const rotated: SigningSet = { recordKeys: [k("es-1", es1.jwk, { validUntil: "2026-12-20T00:00:00Z" }), k("pq-1", pq1.jwk, { required: true, validUntil: "2026-12-20T00:00:00Z" }), k("es-2", es2.jwk, { validFrom: "2026-12-20T00:00:00Z" }), k("pq-2", pq2.jwk, { required: true, validFrom: "2026-12-20T00:00:00Z" })] };
const signed = act({ ...rotated, keyChange: change(rotated) });
report(signed.action === "adopt" && signed.pinned.how === "signed" && signed.pinned.set === signingSetHash(rotated), "signed: a rotation the pinned ES256 and ML-DSA keys sign is adopted", JSON.stringify(signed));
const m = Manifest.safeParse({ protocol: "personal-finance", schemaVersion: "0.69.0", publisher: { name: "Pin", url: "https://pin.example", institutionId: PUB }, ...rotated, keyChange: change(rotated) });
report(m.success, "signed: a manifest carries the keyChange", m.success ? "" : JSON.stringify(m.error.issues));

// ---- 4. keyChanges that don't count
const attacker: SigningSet = { recordKeys: [k("es-evil", evil.jwk), k("pq-evil", evilPq.jwk, { required: true })] };
const held = (fresh: SigningSet, kc: unknown, at = NOW) => { const a = act({ ...fresh, keyChange: kc }, pinned, at); return a.action === "hold" ? a.reasons.join("; ") : ""; };
report(/isn't signed with a key/.test(held(attacker, change(attacker, { key: evil, kid: "es-evil", also: [{ key: evilPq.secretKey as never, kid: "pq-evil" }] }))), "refused: a keyChange signed by the new keys themselves (what a forged manifest would carry)");
report(/ES256 alone|ML-DSA/.test(held(rotated, change(rotated, { also: [] }))), "refused: a keyChange signed with ES256 alone");
report(/hasn't pinned/.test(held(rotated, change(rotated, { from: attacker }))), "refused: a keyChange from a set the registry hasn't pinned (a replayed change)");
report(/different signing set/.test(held(attacker, change(rotated))), "refused: a keyChange for one set carried by a manifest listing another");
report(/not example:inst_pin/.test(held(rotated, change(rotated, { publisherId: "example:inst_other" }))), "refused: a keyChange for another publisher");
const kc = change(rotated);
report(/altered|doesn't verify/.test(held(rotated, { ...kc, issuedAt: "2026-12-11T00:00:00Z" })), "refused: a keyChange altered after signing");
const retiredPin: SigningSet = { recordKeys: [k("es-1", es1.jwk, { validUntil: "2026-12-05T00:00:00Z" }), k("pq-1", pq1.jwk, { required: true, validUntil: "2026-12-05T00:00:00Z" })] };
const late = keyChangeIssues(signKeyChange({ publisherId: PUB, from: signingSetHash(retiredPin), to: signingSetHash(rotated), issuedAt: "2026-12-04T00:00:00Z" }, es1.priv, "es-1", PQ1 as never), PUB, retiredPin, rotated, NOW);
report(late.some((x) => x.includes("stopped being valid")), "refused: pinned keys judged at the registry's time, so a retired key can't authorize by backdating issuedAt", late.join("; "));

// ---- 5. a host-only publisher's host may rotate its own keys
const hostOnly: SigningSet = { host: { name: "Host", domain: "host.example", keys: [k("h-1", es2.jwk), k("h-pq", pq2.jwk)], kinds: ["financing-product"], letters: false, quotes: false } };
const hostRotated: SigningSet = { host: { ...hostOnly.host!, keys: [...hostOnly.host!.keys, k("h-2", es1.jwk)] } };
const hc = signKeyChange({ publisherId: PUB, from: signingSetHash(hostOnly), to: signingSetHash(hostRotated), issuedAt: NOW }, es2.priv, "h-1", [{ key: pq2.secretKey, kid: "h-pq" }]);
const ha = keyTransition(PUB, hostOnly, { ...hostRotated, keyChange: hc }, NOW);
report(ha.action === "adopt" && ha.pinned.how === "signed", "host-only: with no record keys of its own, the managed host's pinned keys sign a rotation of its own keys", JSON.stringify(ha));

const hostNoPq: SigningSet = { host: { ...hostOnly.host!, keys: [k("h-1", es2.jwk)] } };
const hn = keyTransition(PUB, hostOnly, { ...hostNoPq, keyChange: signKeyChange({ publisherId: PUB, from: signingSetHash(hostOnly), to: signingSetHash(hostNoPq), issuedAt: NOW }, es2.priv, "h-1") }, NOW);
report(hn.action === "hold" && hn.reasons[0].includes("only signers"), "host-only: even signed, removing the host's last ML-DSA key is held, since nothing could be signed after", JSON.stringify(hn));

// ---- 5b. keyAlerts is pinned with the keys (0.71.0)
const alerted: SigningSet = { ...pinned, keyAlerts: { webhook: "https://alerts.example/keys" } };
const moved: SigningSet = { ...pinned, keyAlerts: { webhook: "https://evil.example/keys" } };
report(signingSetHash(alerted) !== signingSetHash(pinned) && !narrows(alerted, moved) && !narrows(alerted, pinned), "alerts: moving or removing the alert webhook is never narrowing");
report(keyTransition(PUB, alerted, { ...moved, keyChange: signKeyChange({ publisherId: PUB, from: signingSetHash(alerted), to: signingSetHash(moved), issuedAt: NOW }, es1.priv, "es-1") }, NOW).action === "hold",
  "alerts: moving the webhook needs the hybrid signature, not one key");
report(keyTransition(PUB, alerted, { ...moved, keyChange: signKeyChange({ publisherId: PUB, from: signingSetHash(alerted), to: signingSetHash(moved), issuedAt: NOW }, es1.priv, "es-1", PQ1 as never) }, NOW).action === "adopt",
  "alerts: the publisher's hybrid keyChange moves it");
const hostAlerted: SigningSet = { ...hostOnly, keyAlerts: { webhook: "https://alerts.example/keys" } }, hostMoved: SigningSet = { ...hostOnly, keyAlerts: { webhook: "https://host.example/keys" } };
report(keyTransition(PUB, hostAlerted, { ...hostMoved, keyChange: signKeyChange({ publisherId: PUB, from: signingSetHash(hostAlerted), to: signingSetHash(hostMoved), issuedAt: NOW }, es2.priv, "h-1", [{ key: pq2.secretKey, kid: "h-pq" }]) }, NOW).action === "hold",
  "alerts: a managed host can't move a host-only publisher's alert webhook");

// ---- 5b. the audit of 0.90.2 (PQC-H3): a narrowing one forged ES256 signature could make to the post-quantum keys
{
  // the sole live ML-DSA key cut to expire a second from now: valid at the registry's time, gone a second later
  const brick: SigningSet = { recordKeys: [k("es-1", es1.jwk), k("pq-1", pq1.jwk, { required: true, validUntil: "2026-12-10T12:00:01Z" })] };
  const b1 = act({ ...brick, keyChange: change(brick, { also: [] }) }), b2 = act({ ...brick, keyChange: change(brick) });
  report(narrows(pinned, brick) && b1.action === "hold" && b2.action === "hold" && /post-quantum/.test((b1 as { reasons: string[] }).reasons[0]),
    "attack: one ES256 key can't cut the last ML-DSA key to expire a second later; nor can that key sign its own end, which the operator approves", JSON.stringify([b1, b2]).slice(0, 300));
  // a required ML-DSA-87 key removed, leaving a 65 key: ES256 alone is refused, the 65 key the change keeps may sign it
  const pq87 = generateMlDsa("ML-DSA-87");
  const three: SigningSet = { recordKeys: [k("es-1", es1.jwk), k("pq-1", pq1.jwk), k("pq-87", pq87.jwk, { required: true })] };
  const less: SigningSet = { recordKeys: [k("es-1", es1.jwk), k("pq-1", pq1.jwk)] };
  const viaEs = keyTransition(PUB, three, { ...less, keyChange: change(less, { from: three, also: [] }) }, NOW);
  const viaPq = keyTransition(PUB, three, { ...less, keyChange: change(less, { from: three }) }, NOW);
  report(viaEs.action === "hold" && viaPq.action === "adopt" && viaPq.pinned.how === "narrowed",
    "attack: ES256 alone can't drop the key whose algorithm the publisher requires; an ML-DSA key the change keeps can (a lost key is still revocable)", JSON.stringify([viaEs, viaPq]).slice(0, 300));
  // a host-only publisher's grant ended by the host's ES256 key: its last signer, so held
  const hostOnlySet: SigningSet = { host: { name: "Host", domain: "host.example", keys: [k("h-1", es2.jwk), k("h-pq", pq2.jwk)], kinds: ["financing-product"], letters: false, quotes: false } };
  const ended: SigningSet = {};
  const viaHost = keyTransition(PUB, hostOnlySet, { ...ended, keyChange: signKeyChange({ publisherId: PUB, from: signingSetHash(hostOnlySet), to: signingSetHash(ended), issuedAt: NOW }, es2.priv, "h-1") }, NOW);
  report(viaHost.action === "hold", "attack: a host's ES256 key alone can't end the grant of a publisher whose only signer it is", JSON.stringify(viaHost).slice(0, 200));
  // what still narrows on one ES256 key: retiring the other classical key, leaving the ML-DSA key as it was
  const retireEs: SigningSet = { recordKeys: [k("es-1", es1.jwk, { validUntil: "2026-12-31T00:00:00Z" }), k("pq-1", pq1.jwk, { required: true })] };
  report(act({ ...retireEs, keyChange: change(retireEs, { also: [] }) }).action === "adopt", "narrows: a change that leaves every ML-DSA and required key as it was still needs only one pinned key");
}

// ---- 6. history
const history = [pinSet(pinned, "2026-12-01T00:00:00Z", "registered"), pinSet(rotated, "2026-12-10T12:00:00Z", "signed")];
report(pinnedAt(history, "2026-12-05T00:00:00Z")?.how === "registered" && pinnedAt(history, "2026-12-11T00:00:00Z")?.how === "signed" && pinnedAt(history, "2026-11-30T00:00:00Z") === undefined,
  "history: the set pinned at a time is the last adopted by then, so a record is verified against the keys pinned when it was received");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
