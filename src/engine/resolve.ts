/** Resolves field-dictionary paths against a context of records. */
import type { LimitTableT } from "../core/limits";

export type Context = {
  scenario?: unknown; household?: unknown; condoProject?: unknown; application?: unknown; quote?: unknown;
  inputs?: Record<string, unknown>;   // values the caller provides (provided fields, lookups)
  asOf?: string;                      // for derivations like age; defaults to the scenario's asOf
  limits?: LimitTableT[];             // published loan limits, for amounts that refer to them
  lienPosition?: "first" | "second"; // the lien the loan being screened would be; screening a mortgage product sets it
};

type Seg = { key: string; selectors: string[] };
const parse = (path: string): Seg[] => path.split(/\.(?![^\[]*\])/).map((p) => {
  const key = p.replace(/\[.*$/, "");
  const selectors = [...p.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]);
  return { key, selectors };
});

function applySelector(arr: unknown[], sel: string, ctx: Context): unknown[] {
  if (sel === "only") return arr.length === 1 ? arr : [];   // exactly one match, or nothing: ambiguity is never guessed
  const latest = sel.match(/^latest:(.+)$/);
  if (latest) {
    const k = latest[1];
    const withKey = arr.filter((x) => x && typeof x === "object" && (x as Record<string, unknown>)[k] != null);
    if (!withKey.length) return [];
    return [withKey.reduce((a, b) => (String((b as Record<string, unknown>)[k]) > String((a as Record<string, unknown>)[k]) ? b : a))];
  }
  const contains = sel.match(/^([^~=]+)~(.+)$/);
  if (contains) return arr.filter((x) => Array.isArray((x as Record<string, unknown>)?.[contains[1]]) && ((x as Record<string, unknown[]>)[contains[1]]).includes(contains[2]));
  const eq = sel.match(/^([^=]+)=(.+)$/);
  if (eq) {
    if (eq[2].startsWith("$")) {                              // [id=$scenario.subjectAssetId]: match a value elsewhere in the context
      const target = resolvePath(ctx, eq[2].slice(1));
      return target === undefined ? [] : arr.filter((x) => (x as Record<string, unknown>)?.[eq[1]] === target);
    }
    const vals = eq[2].split("|");                            // "_" matches a missing value
    return arr.filter((x) => { const v = (x as Record<string, unknown>)?.[eq[1]]; return v === undefined ? vals.includes("_") : vals.includes(String(v)); });
  }
  throw new Error(`bad selector ${sel}`);
}

/**
 * Returns the value at `path`, or undefined. An array along the way is narrowed by its selectors to one element; an array
 * at the end of the path with no selector is the value itself (a set, such as a condo's non-warrantable reasons).
 */
export function resolvePath(ctx: Context, path: string): unknown {
  let cur: unknown = ctx;
  const segs = parse(path);
  for (const [i, { key, selectors }] of segs.entries()) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[key];
    if (Array.isArray(cur) && i === segs.length - 1 && !selectors.length) return cur;
    if (Array.isArray(cur)) {
      let arr: unknown[] = cur;
      for (const s of selectors) arr = applySelector(arr, s, ctx);
      cur = arr[0];
    } else if (selectors.length) return undefined;
  }
  return cur;
}
