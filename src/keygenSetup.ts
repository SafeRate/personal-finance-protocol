/**
 * personal-finance-protocol/keygen/setup (0.104.0): the public halves of record keys a publisher already holds, for a
 * setup script or a test to write into the file its manifest is served from. Node and Bun only: the entry has no
 * workerd, worker, browser or default condition, so a Cloudflare Worker can't import it.
 *
 * NEVER call this in a request handler, or at a Worker's startup, to build /.well-known/personal-finance.json.
 * A manifest's `recordKeys` is the publisher's key history, not the keys it signs with today: a retired key stays
 * listed with its `validUntil` so what it signed still verifies, a leaked one stays with `compromised: true`, and a
 * change is published with a keyChange signed by the pinned keys. A list derived from the live secrets loses all of
 * that the moment a secret rotates: registries hold the update, old signatures stop verifying, a compromise can't be
 * recorded, and createEdgeSigner's check that its keys are listed passes by construction. Load `recordKeys` from a
 * committed or stored file and add to it.
 *
 *   // in a setup script, run once; the output is committed and served as it stands from then on
 *   const recordKeys = await initialRecordKeysFromSecrets(secrets, { validFrom: "2026-12-26T00:00:00Z" });
 *   await Bun.write("manifest/record-keys.json", JSON.stringify(recordKeys, null, 2));
 */
import { mlDsaFromSeed, type PublicRecordKey, type RecordKeySet } from "./keygen";

/**
 * The public record keys for an ES256 key and an ML-DSA seed, in generateRecordKeys's shape (the ML-DSA key listed
 * `required`), with the `validFrom` the set took effect: when it was first published, not now. The ES256 key's private
 * half is checked against its public point by signing with one and verifying with the other.
 */
export async function initialRecordKeysFromSecrets(secrets: RecordKeySet["secrets"], opts: { validFrom: string }): Promise<[PublicRecordKey, PublicRecordKey]> {
  const { es256, mlDsa } = secrets ?? ({} as RecordKeySet["secrets"]);
  if (!opts || typeof opts.validFrom !== "string" || Number.isNaN(Date.parse(opts.validFrom))) throw new Error("validFrom is the ISO date-time this key set took effect: when it was first published, not now");
  if (!es256?.kid || es256.jwk?.kty !== "EC" || es256.jwk.crv !== "P-256" || !es256.jwk.d) throw new Error("secrets.es256 is { kid, jwk } with the private P-256 key");
  if (!mlDsa?.kid || (mlDsa.alg !== "ML-DSA-65" && mlDsa.alg !== "ML-DSA-87") || typeof mlDsa.seed !== "string") throw new Error("secrets.mlDsa is { kid, alg: ML-DSA-65 or ML-DSA-87, seed }");
  const { x, y } = es256.jwk;
  const priv = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x, y, d: es256.jwk.d }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const pub = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x, y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const probe = new TextEncoder().encode("personal-finance-protocol key check");
  const alg = { name: "ECDSA", hash: "SHA-256" };
  if (!(await crypto.subtle.verify(alg, pub, await crypto.subtle.sign(alg, priv, probe), probe))) throw new Error("secrets.es256: the private key d doesn't belong to the public point x, y");
  const pq = mlDsaFromSeed(mlDsa.alg, mlDsa.seed);
  return [{ kid: es256.kid, jwk: { kty: "EC", crv: "P-256", x, y }, validFrom: opts.validFrom }, { kid: mlDsa.kid, jwk: pq.jwk, validFrom: opts.validFrom, required: true }];
}
