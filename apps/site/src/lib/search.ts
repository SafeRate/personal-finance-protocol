import type { SearchItem } from "../model";

/** The most words a search looks for; the rest are ignored. */
export const MAX_WORDS = 8;

/** A word as a pattern that matches it at the start of a word. */
const atStart = (word: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u");

/**
 * The pages and sections whose title, kind or description holds every word typed, best first: a title that starts
 * with a word, then one with a word that starts there, then one that holds it anywhere, then one that matches only by
 * what it is. A page comes before a section that matches as well, and a shorter title before a longer one.
 */
export function search(items: SearchItem[], typed: string): SearchItem[] {
  // each word once, at most eight, and each pattern made once: a long query can't cost the server a regex per item and word
  const words = [...new Set(typed.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, MAX_WORDS);
  if (!words.length) return [];
  const patterns = words.map((w) => [w, atStart(w)] as const);
  return items
    .flatMap((item) => {
      const title = item.title.toLowerCase(),
        rest = `${item.kind} ${item.about ?? ""}`.toLowerCase();
      if (!words.every((w) => title.includes(w) || rest.includes(w))) return [];
      const score = patterns.reduce(
        (n, [w, starts]) => n + (title.startsWith(w) ? 4 : starts.test(title) ? 3 : title.includes(w) ? 2 : 0.5),
        item.href.includes("#") ? 0 : 0.5,
      );
      return [{ item, score }];
    })
    .sort((a, b) => b.score - a.score || a.item.title.length - b.item.title.length)
    .map((r) => r.item);
}

let loaded: Promise<SearchItem[]> | undefined;
/** The index, fetched the first time it is needed and kept for the rest of the visit. */
export const searchItems = () => {
  loaded ??= fetch("/search.json")
    .then((r) => (r.ok ? (r.json() as Promise<SearchItem[]>) : []))
    .catch(() => {
      loaded = undefined;
      return [];
    });
  return loaded;
};
