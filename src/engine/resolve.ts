/** Resolves field-dictionary paths against a context of records. */
export type Context = {
  scenario?: unknown; household?: unknown; condoProject?: unknown; application?: unknown; quote?: unknown;
  inputs?: Record<string, unknown>;   // values the caller provides (provided fields, lookups)
  asOf?: string;                      // for derivations like age; defaults to the scenario's asOf
};

type Seg = { key: string; selectors: string[] };
const parse = (path: string): Seg[] => path.split(/\.(?![^\[]*\])/).map((p) => {
  const key = p.replace(/\[.*$/, "");
  const selectors = [...p.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]);
  return { key, selectors };
});

function applySelector(arr: unknown[], sel: string): unknown[] {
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
  if (eq) { const vals = eq[2].split("|"); return arr.filter((x) => vals.includes(String((x as Record<string, unknown>)?.[eq[1]]))); }
  throw new Error(`bad selector ${sel}`);
}

/** Returns the value at `path`, or undefined. */
export function resolvePath(ctx: Context, path: string): unknown {
  let cur: unknown = ctx;
  for (const { key, selectors } of parse(path)) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[key];
    if (Array.isArray(cur)) {
      let arr: unknown[] = cur;
      for (const s of selectors) arr = applySelector(arr, s);
      cur = arr[0];
    } else if (selectors.length) return undefined;
  }
  return cur;
}
