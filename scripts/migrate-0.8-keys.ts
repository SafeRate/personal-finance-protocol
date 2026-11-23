/**
 * One-time migration to 0.8: adds a `key` to every product term that lacks one (rules, fee waivers, bonus
 * requirements, bonuses, coverages, card earn rules, and a product's own fees), derived from the term's own
 * content and made unique within its list. Rewrites every conformance/*.json file in place.
 *
 *   bun run scripts/migrate-0.8-keys.ts     (from the repository root)
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

type Json = Record<string, any>;

const slug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/^-+|-+$/g, "") || "term";

function firstField(when: Json): string | null {
  if ("field" in when) return String(when.field).replace("attr:", "");
  for (const c of when.conditions ?? []) {
    const f = firstField(c);
    if (f) return f;
  }
  return null;
}

function keyFor(listName: string, item: Json): string {
  let base: string;
  if (["rules", "feeWaivers", "requirements"].includes(listName)) {
    base = item.note || `${firstField(item.when) || "rule"}-${item.effect ?? ""}`;
    if (item.note) base = base.split(":")[0].split("(")[0];
  } else if (listName === "earn") base = item.category;
  else if (listName === "coverages") base = item.kind;
  else if (listName === "bonuses") base = `bonus-${Math.floor(item.amountCents / 100)}`;
  else if (listName === "fees") base = item.type;
  else base = "term";
  return slug(base).split("-").slice(0, 6).join("-");
}

function keyed(listName: string, items: unknown[]) {
  const used = new Set<string>();
  for (const it of items) {
    if (!it || typeof it !== "object" || Array.isArray(it) || "key" in it) continue;
    const base = keyFor(listName, it as Json);
    let k = base, n = 2;
    while (used.has(k)) k = `${base}-${n++}`;
    used.add(k);
    (it as Json).key = k;
  }
}

function walk(o: unknown, productLevel = false) {
  if (Array.isArray(o)) { for (const x of o) walk(x); return; }
  if (!o || typeof o !== "object") return;
  const r = o as Json;
  for (const name of ["rules", "feeWaivers", "requirements", "bonuses", "coverages", "earn"])
    if (Array.isArray(r[name])) keyed(name, r[name]);
  if (productLevel && Array.isArray(r.fees)) keyed("fees", r.fees);
  for (const v of Object.values(r)) walk(v);
}

function* records(d: unknown): Generator<unknown> {
  if (d && typeof d === "object" && !Array.isArray(d) && ("valid" in d || "invalid" in d)) {
    for (const grp of ["valid", "invalid"]) for (const c of (d as Json)[grp] ?? []) yield c.record;
  } else if (Array.isArray(d)) {
    for (const c of d) for (const k of ["record", "order", "instrument", "rating"]) if (c && k in c) yield c[k];
  }
}

const PRODUCT_FILES = new Set(["financing-product", "deposit-product", "insurance-product", "regulatory", "orders", "ratings"]);
for (const file of readdirSync("conformance").filter((f) => f.endsWith(".json"))) {
  const path = `conformance/${file}`, name = file.slice(0, -5);
  const d = JSON.parse(readFileSync(path, "utf8"));
  for (const r of records(d)) walk(r, PRODUCT_FILES.has(name));
  writeFileSync(path, JSON.stringify(d, null, name === "household" ? 1 : 2));
}
console.log("keys added");
