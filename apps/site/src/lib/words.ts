import type { Stability } from "#/model";

/** How settled a record type is, in words. */
export const STABILITY: Record<Stability, string> = {
  stable: "Stable",
  experimental: "Experimental",
  under_review: "Under review",
};
export const STABILITY_MEANING: Record<Stability, string> = {
  stable: "Stable: within a minor version this record only gains fields.",
  experimental: "Experimental: this record may change in any version.",
  under_review: "Under review: pending legal review, and may change in any version. Not a compliance determination.",
};
/** What a screen decided about a product. */
export const DECISIONS: Record<string, string> = {
  eligible: "Eligible",
  ineligible: "Not eligible",
  needs_info: "Needs information",
};

/** A list in a sentence: "a, b and c". */
export const list = (items: string[]) =>
  items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
/** Cents as dollars. Whole dollars unless `withCents`. */
export const dollars = (cents: number, withCents = false) =>
  `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: withCents ? 2 : 0, maximumFractionDigits: withCents ? 2 : 0 })}`;
export const percent = (n: number) => `${n.toFixed(3)}%`;
