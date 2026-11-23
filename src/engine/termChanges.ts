/**
 * Changes between two versions of a product's keyed terms (rules, fees, coverages, earn rules, bonuses), by key.
 * Reordering produces no changes; each added, removed, or edited term produces one, at "list[key=…]".
 */
const KEYED = ["rules", "fees", "coverages", "bonuses", "feeWaivers"] as const;
type Term = { key?: string } & Record<string, unknown>;

const stable = (v: unknown): string => JSON.stringify(v, (_k, x) =>
  x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]])) : x);

export type TermChange = { fieldPath: string; change: "added" | "removed" | "changed"; before?: unknown; after?: unknown };

function lists(p: Record<string, unknown>): Record<string, Term[]> {
  const out: Record<string, Term[]> = {};
  for (const k of KEYED) if (Array.isArray(p[k])) out[k] = p[k] as Term[];
  const ext = p.extension as { rewards?: { earn?: Term[] } } | undefined;
  if (ext?.rewards?.earn) out["extension.rewards.earn"] = ext.rewards.earn;
  return out;
}

export function termChanges(before: Record<string, unknown>, after: Record<string, unknown>): TermChange[] {
  const a = lists(before), b = lists(after), out: TermChange[] = [];
  for (const list of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const ai = new Map((a[list] ?? []).filter((t) => t.key).map((t) => [t.key!, t]));
    const bi = new Map((b[list] ?? []).filter((t) => t.key).map((t) => [t.key!, t]));
    for (const [k, t] of ai) {
      const path = `${list}[key=${k}]`;
      if (!bi.has(k)) out.push({ fieldPath: path, change: "removed", before: t });
      else if (stable(t) !== stable(bi.get(k))) out.push({ fieldPath: path, change: "changed", before: t, after: bi.get(k) });
    }
    for (const [k, t] of bi) if (!ai.has(k)) out.push({ fieldPath: `${list}[key=${k}]`, change: "added", after: t });
  }
  return out;
}
