/**
 * 0.112.0: signing and checking a custodian handover package (handoverSchema.ts). The edge signer's signHandover
 * (personal-finance-protocol/signer) signs the same claims in a Worker; handoverIssues runs in Node, Bun, browsers
 * and Workers (personal-finance-protocol/verify and /verify/edge).
 */
import { canonicalHashMatches } from "../core/canonical";
import { digestOf } from "../core/digestCore";
import { zodIssues } from "../core/primitives";
import { unsignedFields } from "../core/unknownFields";
import { checkSigned, signClaims, signedIssue, type SignKey, type Signer, type SigningKey } from "./signatures";
import { HANDOVER_TYP, HandoverPackage, handoverBody, handoverClaims, handoverSensitiveFields, normalHandover, type HandoverPackageInput } from "./handoverSchema";
export * from "./handoverSchema";

/** The exporting custodian signs a package with one of its keys; `also` cosigns it with more (hybrid: ES256 and ML-DSA). */
export function signHandover(p: HandoverPackageInput, key: SignKey, kid: string, also: Signer[] = []): HandoverPackage {
  const normal = normalHandover(p);
  return { ...normal, ...signClaims(HANDOVER_TYP, handoverClaims(normal), { key, kid }, also) };
}

/** The documents' bytes, by path: a Map, or a function (reading from a zip, a directory, or a fetch you've already done). */
export type HandoverFiles = Map<string, Uint8Array> | ((path: string) => Uint8Array | undefined);

export type HandoverCheck = {
  /** Empty when the package is good: signed by its custodian, unchanged, valid, and (with files) every document present and exact. */
  issues: string[];
  /** What sensitive data it holds, by path (handoverSensitiveFields), whether or not it passed. Empty if it didn't parse. */
  sensitive: string[];
  /** The package as the schema reads it, when it parsed. */
  package?: HandoverPackage;
};

/**
 * Checks a handover package as received. It parses (the household, every application and mandate, and the references
 * between them); carries no field the signature doesn't cover; is signed by the custodian it names with keys valid at
 * `at`, the verifier's own time, hybrid (checkSigned); isn't dated in the future; and hasn't changed since. With
 * `files`, each document's bytes are there, of the stated size and SHA-256, and no file is left over that the package
 * doesn't list (`allowExtraFiles` to permit them, for a Map only). `custodianKeys` gives the keys a custodian's manifest
 * lists, pinned as a registry pins them, or undefined when they aren't known.
 *
 * It doesn't verify each mandate's own signature, which needs the person's keys: the receiving custodian does that
 * with verifyMandate as it takes each one in.
 */
export function handoverIssues(received: unknown, custodianKeys: (publisherId: string) => Record<string, SigningKey> | undefined, at: string,
  opts: { files?: HandoverFiles; allowExtraFiles?: boolean } = {}): HandoverCheck {
  const parsed = HandoverPackage.safeParse(received);
  if (!parsed.success) return { issues: zodIssues(parsed.error), sensitive: [] };
  const p = parsed.data, sensitive = handoverSensitiveFields(p), done = (issues: string[]): HandoverCheck => ({ issues, sensitive, package: p });
  if (!p.signature) return done(["the package isn't signed"]);
  const extra = unsignedFields(received, p);
  if (extra.length) return done([`the package carries fields the signature doesn't cover (${extra.join(", ")})`]);
  const keys = custodianKeys(p.custodian);
  if (!keys) return done([`${p.custodian} isn't a custodian whose keys are known`]);
  if (Date.parse(p.createdAt) > Date.parse(at) + 5 * 60_000) return done([`the package is dated ${p.createdAt}, in the future`]);
  const s = checkSigned(p.signature, p.cosignatures, keys, at, `${p.custodian}'s`, HANDOVER_TYP);
  if (!s.ok) return done([signedIssue(s.issue, "the package", p.custodian, `${p.custodian}'s`)]);
  const got = s.primary.claims;
  if (got.packageId !== p.id || got.custodian !== p.custodian || got.recipient !== p.recipient || got.createdAt !== p.createdAt || !canonicalHashMatches(got.packageHash, handoverBody(p)))
    return done(["the package changed after its custodian signed it"]);
  if (!opts.files) return done([]);
  const read = typeof opts.files === "function" ? opts.files : (path: string) => (opts.files as Map<string, Uint8Array>).get(path);
  const issues: string[] = [];
  for (const d of p.documents) {
    const bytes = read(d.path);
    if (!bytes) { issues.push(`${d.id}: no file at ${d.path}`); continue; }
    if (bytes.byteLength !== d.bytes) issues.push(`${d.id}: ${bytes.byteLength} bytes at ${d.path}, not ${d.bytes}`);
    else if (digestOf(bytes) !== `sha256:${d.sha256}`) issues.push(`${d.id}: the file at ${d.path} isn't the one the package lists (its SHA-256 differs)`);
  }
  if (opts.files instanceof Map && !opts.allowExtraFiles) {
    const listed = new Set(p.documents.map((d) => d.path));
    for (const path of opts.files.keys()) if (!listed.has(path)) issues.push(`a file at ${path} that the package doesn't list`);
  }
  return done(issues);
}
