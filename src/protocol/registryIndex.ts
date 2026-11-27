/**
 * Verifying the published registry index (data.personalfinanceprotocol.org/index.json): its ES256 signature against
 * the protocol's public keys (keys.json), and each file a consumer downloads against the sha256 the index lists.
 * A mirror can serve the files; this is how anyone checks they're the protocol's.
 */
import { createHash, createPublicKey, createVerify } from "node:crypto";
import { canonicalHash } from "./mandates";

type Jwk = { kty: string; crv: string; x: string; y: string };
type SignedIndex = { signature?: { format: string; kid: string; token: string }; [k: string]: unknown };

/** Problems with an index's signature, or [] when it verifies against one of the keys and matches the index. */
export function verifyRegistryIndex(index: SignedIndex, keys: { keys: { kid: string; jwk: Jwk }[] }): string[] {
  if (!index.signature) return ["the index isn't signed"];
  const [h, p, s] = index.signature.token.split(".");
  try {
    const header = JSON.parse(Buffer.from(h, "base64url").toString());
    const k = keys.keys.find((x) => x.kid === header.kid);
    if (!k || header.alg !== "ES256") return ["the index is signed with a key keys.json doesn't list"];
    if (!createVerify("SHA256").update(`${h}.${p}`).verify({ key: createPublicKey({ key: k.jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")))
      return ["the index signature doesn't verify"];
    const claims = JSON.parse(Buffer.from(p, "base64url").toString());
    return claims.indexHash === canonicalHash({ ...index, signature: undefined }) ? [] : ["the index was changed after it was signed"];
  } catch { return ["the index signature is malformed"]; }
}

/** Whether downloaded bytes are the file the index lists. */
export const fileMatches = (bytes: Uint8Array, ref: { sha256: string }) => createHash("sha256").update(bytes).digest("hex") === ref.sha256;
