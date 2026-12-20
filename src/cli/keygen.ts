/**
 * Makes a publisher's or data service's first record signing keys: an ES256 key and an ML-DSA key (65 by default).
 *
 *   bun run keygen --kid-prefix <prefix> --public-out <keys.public.json> --secret-cmd "<command>" [--mldsa ML-DSA-87] [--valid-from <iso>]
 *   bun run keygen --kid-prefix <prefix> --dry-run
 *
 * - The private halves go only to --secret-cmd, on its stdin, as one JSON object: the shape createEdgeSigner takes
 *   ({ es256: { kid, jwk }, mlDsa: { kid, alg, seed } }). Never a command-line argument, never a file. For example
 *   --secret-cmd "doppler secrets set PFP_SIGNING_KEYS --no-interactive" (which reads the value from stdin), or your
 *   secret store's equivalent.
 * - The public halves go to --public-out, as the manifest's `recordKeys` (a JSON array), for you to commit.
 * - It refuses to replace an existing --public-out: rotation keeps the old keys listed with a validUntil and needs a
 *   keyChange signed by them (`bun run keychange`, kit/provider/rotation.md), a different and deliberate change.
 * - --dry-run writes nothing anywhere and prints the public keys it would publish; the private halves are thrown away.
 * - Before handing anything off it loads the keys into the edge signer against the public file it will write, so the
 *   two are proven to agree, and checks the public file against the RecordKey schema, which allows no private field.
 *
 * The ML-DSA public key comes from this package's own FIPS 204 key generation (mlDsaFromSeed): don't reimplement it.
 */
import { generateKeyPairSync } from "node:crypto";
import { accessSync, constants, existsSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { generateMlDsa } from "../protocol/signatures";
import { RecordKey } from "../protocol/registryRecords";
import { createEdgeSigner, type EdgeSignerKeys } from "../signer";

export async function main(args: string[]): Promise<void> {
  const value = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const usage = (why: string) => { console.error(`${why}\nusage: pfp keygen --kid-prefix <prefix> --public-out <keys.public.json> --secret-cmd "<command>" [--mldsa ML-DSA-65|ML-DSA-87] [--valid-from <iso>]\n       pfp keygen --kid-prefix <prefix> --dry-run`); process.exit(2); };

  const prefix = value("--kid-prefix"), dry = args.includes("--dry-run"), out = value("--public-out"), cmd = value("--secret-cmd");
  const alg = (value("--mldsa") ?? "ML-DSA-65") as "ML-DSA-65" | "ML-DSA-87", validFrom = value("--valid-from");
  if (!prefix || !/^[A-Za-z0-9._-]{1,60}$/.test(prefix)) usage("--kid-prefix is required: letters, digits, dot, dash, underscore (for example acme-2026-12)");
  if (alg !== "ML-DSA-65" && alg !== "ML-DSA-87") usage("--mldsa is ML-DSA-65 or ML-DSA-87");
  if (!dry && (!out || !cmd)) usage("--public-out and --secret-cmd are required, or use --dry-run");
  if (out && existsSync(out)) { console.error(`${out} already exists. Keygen makes a first key set only; to rotate, add the new keys beside the old ones and sign the change with \`pfp keychange\` (\`bun run keychange\` in a protocol checkout; kit/provider/rotation.md).`); process.exit(1); }
  if (validFrom && Number.isNaN(Date.parse(validFrom))) usage("--valid-from is an ISO date-time");
  // the public file's folder must be writable before any secret is stored, or a stored secret would have no public half
  if (out) {
    const dir = dirname(resolve(out));
    try { if (!statSync(dir).isDirectory()) throw new Error(); accessSync(dir, constants.W_OK); }
    catch { console.error(`${dir} isn't a folder this can write to; nothing was generated or stored.`); process.exit(1); }
  }

  const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" }) as { kty: "EC"; crv: "P-256"; x: string; y: string; d: string };
  const pq = generateMlDsa(alg);
  const kids = { es256: `${prefix}-es256`, mlDsa: `${prefix}-${alg.toLowerCase().replace("ml-dsa-", "mldsa")}` };
  const secret: EdgeSignerKeys = { es256: { kid: kids.es256, jwk: { kty: "EC", crv: "P-256", x: ec.x, y: ec.y, d: ec.d } }, mlDsa: { kid: kids.mlDsa, alg, seed: Buffer.from(pq.seed).toString("base64url") } };
  const recordKeys = [
    RecordKey.parse({ kid: kids.es256, jwk: { kty: "EC", crv: "P-256", x: ec.x, y: ec.y }, ...(validFrom ? { validFrom } : {}) }),
    RecordKey.parse({ kid: kids.mlDsa, jwk: pq.jwk, ...(validFrom ? { validFrom } : {}) }),
  ];
  // strict: the public file holds exactly what RecordKey allows, so a private field can't ride along
  for (const k of recordKeys) if (Object.keys(k.jwk).some((f) => !["kty", "crv", "x", "y", "alg", "pub"].includes(f))) { console.error("refusing: a public key carries a field it shouldn't"); process.exit(1); }
  // the private halves and the public file agree, proven by the signer that will use them
  await createEdgeSigner(secret, recordKeys, { now: () => new Date(validFrom && Date.parse(validFrom) > Date.now() ? Date.parse(validFrom) : Date.now()) });

  const publicJson = JSON.stringify(recordKeys, null, 2) + "\n";
  if (dry) {
    console.log(publicJson.trimEnd());
    console.error(`dry run: nothing written. The private halves were thrown away. Kids: ${kids.es256}, ${kids.mlDsa}.`);
    process.exit(0);
  }
  const r = spawnSync("sh", ["-c", cmd!], { input: JSON.stringify(secret), stdio: ["pipe", "inherit", "inherit"] });
  if (r.status !== 0) { console.error(`--secret-cmd failed (exit ${r.status ?? r.signal}); nothing written, and the keys are gone. Fix the command and run keygen again.`); process.exit(1); }
  writeFileSync(out!, publicJson, { flag: "wx" });
  console.error(`private halves stored by --secret-cmd; public keys written to ${out} (${kids.es256}, ${kids.mlDsa}). Commit it, list it as recordKeys, and check with: pfp check --file <manifest> (bun run check in a protocol checkout)`);
}
