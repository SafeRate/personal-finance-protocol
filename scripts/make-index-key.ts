/**
 * Makes a new ES256 key for signing the registry index. Adds its public half to registry/keys.json (commit that) and
 * writes the private half, PKCS8 PEM, to stdout only, so it can be piped straight into Doppler without being shown:
 *
 *   bun run scripts/make-index-key.ts index-2026-11 | doppler secrets set PFP_INDEX_SIGNING_KEY -p personal-finance-protocol-api -c prd
 *
 * Older public keys stay in keys.json, so indexes signed with them still verify.
 */
import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const kid = process.argv[2];
if (!kid || !/^[a-z0-9][a-z0-9-]{2,40}$/.test(kid)) { console.error("usage: bun run scripts/make-index-key.ts <kid, e.g. index-2026-11>"); process.exit(1); }
const file = "registry/keys.json";
const keys = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { about: "Public keys that sign registry/index.json in the published distribution.", keys: [] };
if (keys.keys.some((k: { kid: string }) => k.kid === kid)) { console.error(`${kid} is already in ${file}`); process.exit(1); }
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = publicKey.export({ format: "jwk" }) as { kty: string; crv: string; x: string; y: string };
keys.keys.push({ kid, jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, createdAt: new Date().toISOString().slice(0, 10) });
writeFileSync(file, JSON.stringify(keys, null, 2) + "\n");
console.error(`added ${kid} to ${file}; the private key follows on stdout`);
process.stdout.write(privateKey.export({ format: "pem", type: "pkcs8" }).toString());
