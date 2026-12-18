/**
 * Signs a change to a publisher's signing keys: the `keyChange` a registry needs before it adopts new keys (PROTOCOL
 * section 11a, "Key pinning"; kit/provider/rotation.md walks through a rotation).
 *
 *   bun run keychange --publisher-id <id> --pinned <current.json> --next <next.json> --keys-cmd "<command>" [--out <file>]
 *
 * - --pinned is the signing set the registry has pinned now: your current manifest, or just its recordKeys array.
 * - --next is the manifest (or recordKeys array) you are about to serve.
 * - --keys-cmd prints, on stdout, the private keys of the PINNED set that sign the change, in the shape keygen stores
 *   ({ es256: { kid, jwk }, mlDsa: { kid, alg, seed } }), for example "doppler secrets get PFP_SIGNING_KEYS --plain".
 *   They are read from the command's stdout, never from an argument or a file.
 * - A change that adds or widens anything is signed hybrid, by both keys; one that only narrows (removing or retiring
 *   keys) needs one, but both sign anyway when both are given.
 * - Before printing, it runs the registry's own rule (keyTransition) at the current time; it refuses a change the
 *   registry would hold. The output is the keyChange to put in the next manifest as `keyChange`, or with --out, that
 *   manifest with keyChange added.
 */
import { createPrivateKey } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { mlDsaFromSeed } from "../protocol/signatures";
import { keyTransition, narrows, signingSetHash, signKeyChange, type SigningSet } from "../protocol/keyPinning";

export async function main(args: string[]): Promise<void> {
  const value = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const usage = (why: string) => { console.error(`${why}\nusage: pfp keychange --publisher-id <id> --pinned <current.json> --next <next.json> --keys-cmd "<command>" [--out <file>]`); process.exit(2); };
  const publisherId = value("--publisher-id"), pinnedPath = value("--pinned"), nextPath = value("--next"), cmd = value("--keys-cmd"), out = value("--out");
  if (!publisherId || !pinnedPath || !nextPath || !cmd) usage("--publisher-id, --pinned, --next and --keys-cmd are required");

  const asSet = (path: string): SigningSet & Record<string, unknown> => { const j = JSON.parse(readFileSync(path, "utf8")); return Array.isArray(j) ? { recordKeys: j } : j; };
  const pinned = asSet(pinnedPath!), next = asSet(nextPath!);
  const { keyChange: _old, ...fresh } = next;
  if (signingSetHash(pinned) === signingSetHash(fresh)) { console.error("the signing sets are the same: there's nothing to change"); process.exit(1); }

  const r = spawnSync("sh", ["-c", cmd!], { stdio: ["ignore", "pipe", "inherit"] });
  if (r.status !== 0) { console.error(`--keys-cmd failed (exit ${r.status ?? r.signal})`); process.exit(1); }
  let keys: { es256?: { kid: string; jwk: Record<string, string> }; mlDsa?: { kid: string; alg: "ML-DSA-65" | "ML-DSA-87"; seed: string } };
  try { keys = JSON.parse(r.stdout.toString()); } catch { console.error("--keys-cmd didn't print the keys as JSON"); process.exit(1); }
  const signers = [
    ...(keys.es256 ? [{ key: createPrivateKey({ key: keys.es256.jwk, format: "jwk" }), kid: keys.es256.kid }] : []),
    ...(keys.mlDsa ? [{ key: mlDsaFromSeed(keys.mlDsa.alg, Buffer.from(keys.mlDsa.seed, "base64url")).secretKey, kid: keys.mlDsa.kid }] : []),
  ];
  if (!signers.length) { console.error("--keys-cmd printed no keys"); process.exit(1); }
  const pinnedKids = new Set((pinned.recordKeys ?? []).map((k) => k.kid));
  const stray = signers.filter((s) => !pinnedKids.has(s.kid));
  if (stray.length) { console.error(`${stray.map((s) => s.kid).join(", ")} isn't in the pinned set: a change is signed by the keys the registry already trusts, not the new ones`); process.exit(1); }

  const now = new Date().toISOString();
  const change = signKeyChange({ publisherId: publisherId!, from: signingSetHash(pinned), to: signingSetHash(fresh), issuedAt: now }, signers[0].key, signers[0].kid, signers.slice(1));
  const verdict = keyTransition(publisherId!, pinned, { ...fresh, keyChange: change }, now);
  if (verdict.action !== "adopt") { console.error(`a registry would hold this change: ${verdict.action === "hold" ? verdict.reasons.join("; ") : verdict.action}`); process.exit(1); }
  console.error(`a registry would adopt this change (${narrows(pinned, fresh) ? "it only narrows" : "it widens, so it's signed hybrid"}).`);
  const result = out ? { ...fresh, keyChange: change } : change;
  if (out) writeFileSync(out, JSON.stringify(result, null, 2) + "\n");
  else console.log(JSON.stringify(result, null, 2));
}
