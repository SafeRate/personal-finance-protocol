/**
 * The kit's key scripts (0.80.1): keygen makes a first key set, sends the private halves only to a command's stdin and
 * refuses to overwrite; keychange signs a rotation the registry's own rule adopts. This is the rotation rehearsal in
 * kit/provider/rotation.md, end to end, without a network.
 */
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyTransition, signingSetHash } from "../src/protocol/keyPinning";
import { createEdgeSigner } from "../src/signer";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const run = (script: string, args: string[]) => { const r = Bun.spawnSync(["bun", "run", `scripts/kit/${script}.ts`, ...args]); return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }; };

const dir = mkdtempSync(join(tmpdir(), "pfp-kit-"));   // stands in for a secret store; a real one never writes to disk
try {
  const bin = Bun.spawnSync(["bun", "run", "src/cli/pfp.ts", "keygen", "--kid-prefix", "acme-bin", "--dry-run"]);
  report(bin.exitCode === 0 && JSON.parse(bin.stdout.toString()).length === 2, "pfp keygen runs from the package's command line", bin.stderr.toString());
  report(Bun.spawnSync(["bun", "run", "src/cli/pfp.ts", "nonsense"]).exitCode === 2, "pfp refuses a command it doesn't have");
  const dry = run("keygen", ["--kid-prefix", "acme-2026-12", "--dry-run"]);
  const dryKeys = dry.code === 0 ? JSON.parse(dry.out) : [];
  report(dry.code === 0 && dryKeys.length === 2 && !dry.out.includes('"d"') && !dry.out.includes("seed"), "keygen --dry-run prints the public keys only", dry.err);

  const pub1 = join(dir, "keys-1.json"), sec1 = join(dir, "secret-1.json");
  const g1 = run("keygen", ["--kid-prefix", "acme-2026-12", "--public-out", pub1, "--secret-cmd", `cat > ${sec1}`]);
  report(g1.code === 0 && existsSync(pub1) && existsSync(sec1), "keygen writes the public file and pipes the private halves to the command", g1.err);
  const keys1 = JSON.parse(readFileSync(pub1, "utf8")), secret1 = JSON.parse(readFileSync(sec1, "utf8"));
  report(!readFileSync(pub1, "utf8").includes('"d"') && (await createEdgeSigner(secret1, keys1)).kids.mlDsa === "acme-2026-12-mldsa65", "keygen: the stored keys load in the edge signer against the public file");
  report(run("keygen", ["--kid-prefix", "acme-2027-01", "--public-out", pub1, "--secret-cmd", "cat > /dev/null"]).code === 1, "keygen refuses to replace an existing key set");
  const failed = run("keygen", ["--kid-prefix", "acme-x", "--public-out", join(dir, "never.json"), "--secret-cmd", "exit 3"]);
  report(failed.code === 1 && !existsSync(join(dir, "never.json")), "keygen writes no public file when the secret store refuses the keys");
  const orphan = join(dir, "orphan-secret.json");
  const noDir = run("keygen", ["--kid-prefix", "acme-y", "--public-out", join(dir, "missing", "keys.json"), "--secret-cmd", `cat > ${orphan}`]);
  report(noDir.code === 1 && !existsSync(orphan), "keygen stores no secret when the public file's folder doesn't exist", noDir.err);

  // rotation step 1: list the new keys beside the old ones (widening), signed hybrid by the old ones
  const pub2 = join(dir, "keys-2.json"), sec2 = join(dir, "secret-2.json");
  run("keygen", ["--kid-prefix", "acme-2027-06", "--public-out", pub2, "--secret-cmd", `cat > ${sec2}`]);
  const keys2 = JSON.parse(readFileSync(pub2, "utf8"));
  const pinned = { recordKeys: keys1 }, both = join(dir, "both.json"), bothOut = join(dir, "both-signed.json");
  writeFileSync(both, JSON.stringify({ recordKeys: [...keys1, ...keys2] }));
  const c1 = run("keychange", ["--publisher-id", "acme:institution", "--pinned", pub1, "--next", both, "--keys-cmd", `cat ${sec1}`, "--out", bothOut]);
  const m1 = c1.code === 0 ? JSON.parse(readFileSync(bothOut, "utf8")) : {};
  const t1 = keyTransition("acme:institution", pinned, m1, new Date().toISOString());
  report(c1.code === 0 && t1.action === "adopt" && t1.pinned.how === "signed", "keychange: adding the new keys is signed hybrid by the old ones, and a registry adopts it", c1.err);
  report(run("keychange", ["--publisher-id", "acme:institution", "--pinned", pub1, "--next", both, "--keys-cmd", `cat ${sec2}`]).code === 1, "keychange refuses to sign with keys the registry doesn't trust yet");
  const es256Only = join(dir, "es256-only.json"); writeFileSync(es256Only, JSON.stringify({ es256: secret1.es256 }));
  report(run("keychange", ["--publisher-id", "acme:institution", "--pinned", pub1, "--next", both, "--keys-cmd", `cat ${es256Only}`]).code === 1, "keychange refuses a widening signed by ES256 alone");

  // rotation step 2: retire the old keys (narrowing), signed by any pinned key, here the new ones
  const newOnly = join(dir, "new-only.json"), newOut = join(dir, "new-signed.json");
  writeFileSync(newOnly, JSON.stringify({ recordKeys: keys2 }));
  const c2 = run("keychange", ["--publisher-id", "acme:institution", "--pinned", both, "--next", newOnly, "--keys-cmd", `cat ${sec2}`, "--out", newOut]);
  const m2 = c2.code === 0 ? JSON.parse(readFileSync(newOut, "utf8")) : {};
  const t2 = keyTransition("acme:institution", { recordKeys: [...keys1, ...keys2] }, m2, new Date().toISOString());
  report(c2.code === 0 && t2.action === "adopt" && t2.pinned.how === "narrowed" && t2.pinned.set === signingSetHash({ recordKeys: keys2 }), "keychange: retiring the old keys is a narrowing a registry adopts", c2.err);
} finally { rmSync(dir, { recursive: true, force: true }); }

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
