/**
 * Compares a product with the guideline it says it's based on. The product carries its full terms; this reports,
 * term by term, where it's the same as the guideline, stricter (an overlay), or looser (e.g. a jumbo product that
 * follows conventional guidelines but allows larger loans).
 */
import type { z } from "zod";
import type { FinancingProduct } from "../core/financingProduct";
import type { GuidelineT } from "../core/guideline";
import { resolvePath } from "./resolve";

export type GuidelineDifference = {
  key: string;
  path: string;
  relation: "same" | "stricter" | "looser" | "different" | "not_stated";
  guideline: unknown;
  product: unknown;
};

/** Published limits in the order they rise, where it holds in every county: the conforming baseline never exceeds the county's limit. */
const LIMIT_ORDER: Record<string, number> = { conforming_baseline: 1, county_conforming: 2 };

const same = (a: unknown, b: unknown) =>
  Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x) => b.includes(x)) : JSON.stringify(a) === JSON.stringify(b);

function relate(direction: string, g: unknown, p: unknown): GuidelineDifference["relation"] {
  if (p === undefined) return "not_stated";
  if (same(g, p)) return "same";
  if (direction === "min" || direction === "max") {
    if (g === null) return "stricter";                 // the guideline sets no limit; the product sets one
    if (p === null) return "looser";                   // the product drops the guideline's limit
    const order = (x: unknown) => typeof x === "number" ? x : LIMIT_ORDER[(x as { ref?: string })?.ref ?? ""];
    // Two numbers, or two published limits with a known order, compare; a number against a limit depends on the county.
    if ((typeof g === "number") !== (typeof p === "number")) return "different";
    const go = order(g), po = order(p);
    if (go === undefined || po === undefined) return "different";
    if (go === po) return "same";
    return (direction === "min" ? po > go : po < go) ? "stricter" : "looser";
  }
  if (direction === "subset" && Array.isArray(g) && Array.isArray(p)) return p.every((x) => g.includes(x)) ? "stricter" : "looser";
  return "different";
}

/** The value at a product path. Selectors pick within lists on the way; a list at the end is returned whole. */
function valueAt(product: unknown, path: string): unknown {
  const segs = path.split(/\.(?![^\[]*\])/), last = segs.pop()!;
  if (last.includes("[")) return resolvePath({ product } as never, `product.${path}`);
  const parent = segs.length ? resolvePath({ product } as never, `product.${segs.join(".")}`) : product;
  return parent && typeof parent === "object" ? (parent as Record<string, unknown>)[last] : undefined;
}

/** Every guideline term, with the product's value and how it relates. */
export function compareToGuideline(product: z.infer<typeof FinancingProduct>, guideline: GuidelineT): GuidelineDifference[] {
  return guideline.terms.map((t) => {
    const p = valueAt(product, t.path);
    return { key: t.key, path: t.path, relation: relate(t.direction, t.value, p), guideline: t.value, product: p };
  });
}

/** The terms where the product departs from its guideline: its overlays, and anything it loosens. */
export const overlays = (product: z.infer<typeof FinancingProduct>, guideline: GuidelineT) =>
  compareToGuideline(product, guideline).filter((d) => d.relation === "stricter" || d.relation === "looser" || d.relation === "different");

/** Problems with a product's claim to follow a guideline. */
export function guidelineIssues(product: z.infer<typeof FinancingProduct>, guideline: GuidelineT): string[] {
  const out: string[] = [];
  if (!product.basedOn) return ["the product doesn't name a guideline"];
  if (product.basedOn.guidelineId !== guideline.id) out.push(`the product follows ${product.basedOn.guidelineId}, not ${guideline.id}`);
  else if (product.basedOn.version !== guideline.version) out.push(`the product follows version ${product.basedOn.version}; this guideline is version ${guideline.version}`);
  if (product.extension.vertical !== guideline.vertical) out.push(`a ${guideline.vertical} guideline can't cover a ${product.extension.vertical} product`);
  return out;
}
