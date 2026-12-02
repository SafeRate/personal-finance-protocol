/**
 * The requirements checklist: every normative statement in PROTOCOL.md, with its section and anchor, for the provider
 * kit (kit/provider/) and for checks that cite what they verify (src/check/requirements.ts).
 *
 * PROTOCOL.md is written in plain English, not RFC 2119 capitals, and many of its rules are stated as what happens to
 * a request that breaks them ("A record for another publisher is refused."). So a sentence is a requirement when it
 * says, in lowercase or capitals:
 *
 *   SHOULD NOT  should not, shouldn't
 *   MUST NOT    must not, must never, never, can't, cannot
 *   MUST        must
 *   SHOULD      should, recommended
 *   REFUSED     refused, refuses, rejected, rejects, fails with, or an HTTP 4xx protocol error (`400 protocol.x`)
 *   ONLY        what happens only under a condition ("accepted only from", "only after", "Only the chosen provider")
 *   REQUIRED    required as a predicate ("is required", "Required.", "required with a body"), not as an adjective
 *               ("required disclosures"); and needs ("A hard pull needs the person present"), but not "needs no"
 *
 * the first that matches, in that order. A few phrases read as rules but describe the world instead ("when the domain
 * can't be reached"); DESCRIPTIVE lists them. What it can't catch is a rule stated as a plain fact ("The first matching
 * route wins."): see test/kit.test.ts and the kit's SKILL.md, which tell the reader to read the section too.
 *
 * Ids are the section and a hash of the sentence, so they don't move when other sentences are added; a sentence whose
 * wording changes gets a new id, and a check citing the old one fails the test until it's updated.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { SCHEMA_MINOR } from "../src/core/primitives";

export type Level = "MUST" | "MUST NOT" | "SHOULD" | "SHOULD NOT" | "REFUSED" | "ONLY" | "REQUIRED";
export type Requirement = {
  id: string;
  level: Level;
  text: string;
  /** "9", "11a", or "intro" before section 1 */
  section: string;
  /** the ## heading, and the ### heading when there is one */
  heading: string;
  subheading?: string;
  /** the GitHub (and site) id of the nearest heading */
  anchor: string;
  /** 1-based line in PROTOCOL.md where the sentence starts */
  line: number;
};

export const SITE = "https://personalfinanceprotocol.org";

const PATTERNS: [Level, RegExp][] = [
  ["SHOULD NOT", /\bshould not\b|\bshouldn't\b/i],
  ["MUST NOT", /\bmust not\b|\bmust never\b|\bnever\b|\bcan't\b|\bcannot\b/i],
  ["MUST", /\bmust\b/i],
  ["SHOULD", /\bshould\b|\brecommended\b/i],
  ["REFUSED", /\brefused\b|\brefuses\b|\brejected\b|\brejects\b|\bfails with\b|`?\b4\d\d\b`? `?protocol\.[a-z_]+/i],
  ["ONLY", /^only\b|\bonly (?:after|once|when|while|if|from|under|with|within|by|in a|on applications|for its|to a)\b|\b(?:accepted|shown|shared|sent|given|signed|delivered|fetched|released|adds \w+) only\b/i],
  ["REQUIRED", /\bneeds? (?!no\b|data\b|something\b|it\b)(?:a|an|the|each|every|that|its|their|reasons|exactly|bind|[a-z]+'s)\b|\brequired\b(?=\s*(?:$|[.,;:)]|\s(?:for|on|with|by|when|once|in|to|from|and|as|unless)\b))|^required\b|\bis required\b|\bare required\b/i],
];
/** Phrases that match a pattern but describe the world rather than set a rule. A sentence is skipped only when its
 *  every match is inside one of these. */
const DESCRIPTIVE = [
  /can't be reached/gi,
  /clients can't sign HTTP requests/gi,
  /whose signature it can't verify/gi,
  /can't remove it for every household/gi,
  /It can't make them/gi,
  /doesn't promise that a party in the middle can't read/gi,
  /required disclosures?/gi,
  /Can't price without more/gi,
  /the parties in the middle often must/gi,
  /It checks what it refuses/gi,
];

/** GitHub's heading ids, as scripts/build-site.ts makes them, from the heading's markdown. */
export function slugger() {
  const seen = new Map<string, number>();
  return (md: string) => {
    const text = md.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_]/g, (c) => (c === "_" ? "_" : ""));
    const base = text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
    const n = seen.get(base);
    seen.set(base, (n ?? -1) + 1);
    return n === undefined ? base : `${base}-${n + 1}`;
  };
}

/** Splits a block of text into sentences, keeping abbreviations and code spans whole. */
export function sentences(block: string): string[] {
  // protect what a "." inside doesn't end: code spans, abbreviations, decimals, section numbers like "s. 627.701(3)"
  const held: string[] = [];
  const hold = (s: string) => { held.push(s); return `\u0000${held.length - 1}\u0000`; };
  const t = block.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`[^`]*`/g, hold)
    .replace(/\b(?:e\.g\.|i\.e\.|etc\.|vs\.|N\.A\.|U\.S\.|Fla\.|Cal\.|Stat\.|Ins\.|Ann\.|Rev\.|Reg\.|sec\.|No\.|cf\.)|(?<=\s|\()s\./g, hold)
    .replace(/\d\.\d/g, hold);
  const out = t.split(/(?<=[.!?])\s+(?=[A-Z(`\u0000"])/).map((s) => s.trim()).filter(Boolean);
  const restore = (s: string): string => s.replace(/\u0000(\d+)\u0000/g, (_m, i) => restore(held[Number(i)]));
  return out.map(restore);
}

/** The level a sentence states, or undefined when it states none. */
export function levelOf(sentence: string): Level | undefined {
  let s = sentence;
  for (const d of DESCRIPTIVE) s = s.replace(d, " ");
  // the words inside code spans are names, not rules (`mustPresent`, `required`)
  s = s.replace(/`[^`]*`/g, (m) => (/^`4\d\d /.test(m) || /^`protocol\./.test(m) ? m : "`code`"));
  for (const [level, re] of PATTERNS) if (re.test(s)) return level;
  return undefined;
}

/** Text without the markdown that only styles it, for reading in a checklist. */
const plain = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/(^|[^*])\*([^*]+)\*/g, "$1$2").replace(/\s+/g, " ").trim();

/** Every requirement in a protocol document, in document order. */
export function extractRequirements(md: string): Requirement[] {
  const lines = md.split("\n");
  const slug = slugger();
  let section = "intro", heading = "Introduction", subheading: string | undefined, anchor = "personal-finance-protocol";
  let fence = false;
  // blocks: a paragraph, a list item with its continuation lines, or a table row
  const blocks: { text: string; line: number; section: string; heading: string; subheading?: string; anchor: string; label?: string }[] = [];
  let header: string[] = [];
  let cur: { text: string; line: number } | undefined;
  const flush = () => { if (cur) blocks.push({ ...cur, section, heading, subheading, anchor }); cur = undefined; };
  lines.forEach((raw, i) => {
    const n = i + 1;
    if (/^\s*```/.test(raw)) { flush(); fence = !fence; return; }
    if (fence) return;
    const h = /^(#{1,6})\s+(.*)$/.exec(raw);
    if (h) {
      flush();
      const id = slug(h[2]), text = h[2].replace(/[`*]/g, "").trim();
      if (h[1].length === 2) { heading = text; subheading = undefined; anchor = id; section = /^(\d+[a-z]?)\./.exec(text)?.[1] ?? text.toLowerCase().replace(/\s+/g, "-"); }
      else if (h[1].length >= 3) { subheading = text; anchor = id; }
      else anchor = id;
      return;
    }
    if (!raw.trim()) { flush(); return; }
    if (/^\s*\|/.test(raw)) {
      flush();
      if (/^\s*\|[\s|:-]+\|\s*$/.test(raw)) return;                // the separator row
      const cells = raw.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());
      if (/^\s*\|[\s|:-]+\|\s*$/.test(lines[i + 1] ?? "")) { header = cells; return; }   // the header row
      // the first cell names what the row is about, and leads each of its sentences; a column whose heading states a
      // rule ("Must carry") is named with its value
      const label = cells[0];
      const rest = cells.slice(1).filter(Boolean).map((c, j) => `${levelOf(header[j + 1] ?? "") ? `${header[j + 1]}: ` : ""}${c}`.replace(/([^.!?])$/, "$1."));
      blocks.push({ text: rest.join(" "), line: n, section, heading, subheading, anchor, label });
      return;
    }
    const item = /^(\s*)(?:[-*]|\d+\.)\s+(.*)$/.exec(raw);
    if (item) { flush(); cur = { text: item[2], line: n }; return; }
    if (cur) cur.text += " " + raw.trim();
    else cur = { text: raw.trim(), line: n };
  });
  flush();

  const out: Requirement[] = [];
  const used = new Set<string>();
  for (const b of blocks) {
    for (const s of sentences(b.text)) {
      const level = levelOf(s);
      if (!level) continue;
      const text = plain(b.label ? `${b.label}: ${s}` : s);
      const hash = createHash("sha256").update(text).digest("hex").slice(0, 6);
      let id = `pfp-${b.section}-${hash}`, k = 2;
      while (used.has(id)) id = `pfp-${b.section}-${hash}-${k++}`;
      used.add(id);
      out.push({ id, level, text, section: b.section, heading: b.heading, ...(b.subheading ? { subheading: b.subheading } : {}), anchor: b.anchor, line: b.line });
    }
  }
  return out;
}

export const protocolRequirements = (): Requirement[] => extractRequirements(readFileSync("PROTOCOL.md", "utf8"));

/** checklist.md, as the kit ships it. Names only the schema's minor version, so a patch release doesn't rewrite it. */
export function checklistMarkdown(reqs: Requirement[] = protocolRequirements()): string {
  const counts = (Object.fromEntries(PATTERNS.map(([l]) => [l, 0])) as Record<Level, number>);
  for (const r of reqs) counts[r.level]++;
  const parts: string[] = [`# Requirements checklist (v${SCHEMA_MINOR})

Generated from [PROTOCOL.md](${SITE}/spec/) by \`scripts/requirements.ts\`; don't edit it by hand. ${reqs.length} statements:
${PATTERNS.map(([l]) => `${counts[l]} ${l}`).join(", ")}.

The spec is written in plain English, so each statement is labeled by the words it uses: **MUST** and **MUST NOT**
(must, must not, never, can't), **SHOULD** and **SHOULD NOT**, **REFUSED** (what a receiver refuses or rejects, and
the protocol error it answers with), **ONLY** (allowed only under a condition), and **REQUIRED** (a field, header,
step or consent that is required or needed).

Not every statement is a provider's to meet: some bind agents, routers or registries. Mark each one that applies to you
done, not applicable (say why), or open. A rule stated as a plain fact, with none of these words, isn't listed, so read
the section as well. Each id is stable while the sentence's wording is.
`];
  let last = "";
  for (const r of reqs) {
    const where = r.subheading ? `${r.heading} › ${r.subheading}` : r.heading;
    if (where !== last) { parts.push(`\n## [${where}](${SITE}/spec/#${r.anchor})\n`); last = where; }
    parts.push(`- [ ] **${r.level}** \`${r.id}\`: ${r.text}`);
  }
  return parts.join("\n") + "\n";
}

/** checklist.json: the same entries, for tools. */
export function checklistJson(reqs: Requirement[] = protocolRequirements()): string {
  return JSON.stringify({ schema: SCHEMA_MINOR, source: `${SITE}/spec/`, requirements: reqs.map((r) => ({ ...r, url: `${SITE}/spec/#${r.anchor}` })) }, null, 2) + "\n";
}

if (process.argv[1]?.endsWith("requirements.ts")) {
  const reqs = protocolRequirements();
  const by = reqs.reduce<Record<string, number>>((a, r) => ((a[r.level] = (a[r.level] ?? 0) + 1), a), {});
  if (process.argv.includes("--list")) for (const r of reqs) console.log(`${r.level.padEnd(10)} ${r.id.padEnd(18)} L${r.line} ${r.text}`);
  console.log(`${reqs.length} requirements: ${JSON.stringify(by)}`);
}
