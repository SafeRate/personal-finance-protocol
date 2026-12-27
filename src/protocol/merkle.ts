/**
 * Merkle trees for batch signing (0.82.0), as RFC 6962 section 2.1 defines them (and RFC 9162 section 2.1 keeps):
 * a leaf hashes as SHA-256(0x00 || data) and a node as SHA-256(0x01 || left || right), so a node can't pass as a leaf;
 * a tree of n leaves splits at the largest power of two below n, so every size, balanced or not, has one shape.
 * Inclusion proofs are RFC 6962's audit paths, leaf to root, checked with RFC 9162's algorithm (2.1.3.2).
 *
 * No node: imports, so the edge signer builds the same trees a verifier does.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

const cat = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const fromHex = (h: string) => { if (!/^[0-9a-f]{64}$/.test(h)) throw new Error("a hash is 64 lowercase hex"); return Uint8Array.from(h.match(/../g)!, (b) => parseInt(b, 16)); };

/** The hash of a leaf's data. */
export const leafHash = (data: Uint8Array): Uint8Array => sha256(cat(Uint8Array.of(0), data));
/** The hash of an interior node. */
export const nodeHash = (left: Uint8Array, right: Uint8Array): Uint8Array => sha256(cat(Uint8Array.of(1), left, right));
/** The largest power of two below n (n > 1). */
const split = (n: number) => { let k = 1; while (k * 2 < n) k *= 2; return k; };

/** The root over leaf hashes (RFC 6962 MTH); the empty tree is SHA-256 of nothing. */
export function treeRoot(leaves: readonly Uint8Array[]): Uint8Array {
  if (leaves.length === 0) return sha256(new Uint8Array(0));
  if (leaves.length === 1) return leaves[0];
  const k = split(leaves.length);
  return nodeHash(treeRoot(leaves.slice(0, k)), treeRoot(leaves.slice(k)));
}

/** The audit path for leaf m (RFC 6962 PATH), from the leaf up. */
export function inclusionPath(leaves: readonly Uint8Array[], m: number): Uint8Array[] {
  if (!Number.isInteger(m) || m < 0 || m >= leaves.length) throw new Error(`leaf ${m} isn't in a tree of ${leaves.length}`);
  if (leaves.length === 1) return [];
  const k = split(leaves.length);
  return m < k ? [...inclusionPath(leaves.slice(0, k), m), treeRoot(leaves.slice(k))] : [...inclusionPath(leaves.slice(k), m - k), treeRoot(leaves.slice(0, k))];
}

/**
 * 0.110.1: the root and every leaf's audit path at once, each subtree hashed once: n - 1 node hashes for n leaves,
 * where calling inclusionPath for each leaf rehashes its sibling subtrees every time (about n^2 / 2 hashes, so a page of
 * 464 records took over a Worker's CPU limit). The paths are the same as inclusionPath's.
 */
export function allInclusionPaths(leaves: readonly Uint8Array[]): { root: Uint8Array; paths: Uint8Array[][] } {
  if (leaves.length === 0) return { root: sha256(new Uint8Array(0)), paths: [] };
  const build = (lo: number, hi: number): { root: Uint8Array; paths: Uint8Array[][] } => {
    if (hi - lo === 1) return { root: leaves[lo], paths: [[]] };
    const k = split(hi - lo), l = build(lo, lo + k), r = build(lo + k, hi);
    for (const p of l.paths) p.push(r.root);
    for (const p of r.paths) p.push(l.root);
    return { root: nodeHash(l.root, r.root), paths: [...l.paths, ...r.paths] };
  };
  return build(0, leaves.length);
}

/** Whether a leaf hash at `index` is in the tree of `size` leaves with this root, by its audit path (RFC 9162 2.1.3.2). */
export function verifyInclusion(leaf: Uint8Array, index: number, size: number, path: readonly Uint8Array[], root: Uint8Array): boolean {
  // 0.89.0: safe integers and arithmetic halving (a 32-bit shift wraps past 2^31), and every hash 32 bytes
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(size) || index < 0 || index >= size) return false;
  if (leaf.length !== 32 || root.length !== 32 || path.some((p) => p.length !== 32)) return false;
  const odd = (n: number) => n % 2 === 1, half = (n: number) => Math.floor(n / 2);
  let fn = index, sn = size - 1, r = leaf;
  for (const p of path) {
    if (sn === 0) return false;
    if (odd(fn) || fn === sn) {
      r = nodeHash(p, r);
      if (!odd(fn)) while (!odd(fn) && fn !== 0) { fn = half(fn); sn = half(sn); }
    } else r = nodeHash(r, p);
    fn = half(fn); sn = half(sn);
  }
  return sn === 0 && same(r, root);
}

/** Hex helpers for the wire: a root as "sha256:<hex>", a path as hex strings. */
export const rootDigest = (root: Uint8Array) => `sha256:${bytesToHex(root)}`;
export const hexOf = (h: Uint8Array) => bytesToHex(h);
export function rootBytes(digest: string): Uint8Array {
  if (!digest.startsWith("sha256:")) throw new Error("a Merkle root is sha256:<hex>");
  return fromHex(digest.slice(7));
}
export const pathBytes = (path: readonly string[]) => path.map(fromHex);
