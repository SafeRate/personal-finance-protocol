/**
 * Extracts a Selling Guide page's own text, so its receipt changes only when the section does. The page around it
 * (navigation, share links with per-request tokens) changes on every download. Keeps the section heading with its
 * date and the body up to "Have questions?". The guide-wide "(Published: ...)" date is left out: it changes with every
 * guide release, whether or not this section did. Exits 1 if the markers are missing, so a changed page layout is
 * noticed rather than receipted.
 *
 *   bun run scripts/guide-text.ts research/raw/fannie-sel-b3-6-02.html research/raw/fannie-sel-b3-6-02.txt
 */
import { readFileSync, writeFileSync } from "node:fs";

const [src, out] = process.argv.slice(2);
if (!src || !out) { console.error("usage: bun run scripts/guide-text.ts <page.html> <out.txt>"); process.exit(1); }
const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
const text = readFileSync(src, "utf8")
  .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")
  .replace(/<[^>]+>/g, "\n")
  .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : entities[e.toLowerCase()] ?? m);
const lines = text.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
const start = lines.findIndex((l) => /^[A-E]\d[-\d.]*, .*\(\d\d\/\d\d\/\d{4}\)$/.test(l));
const end = lines.findIndex((l, i) => i > start && l.startsWith("Have questions?"));
if (start < 0 || end < 0) { console.error(`${src}: the section heading or the end of its text wasn't found`); process.exit(1); }
writeFileSync(out, lines.slice(start, end).join("\n") + "\n");
