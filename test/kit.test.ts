/**
 * The provider implementation kit: the requirements checklist covers PROTOCOL.md, the installable skill in skills/
 * matches its sources in kit/provider/, its links into the spec resolve, the site's zip holds it intact, the Claude Code
 * marketplace file points at it, checks cite checklist entries that exist, and the issue templates parse.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { extractRequirements, levelOf, sentences, slugger, protocolRequirements, checklistMarkdown, checklistJson } from "../scripts/requirements";
import { SKILL_DIR, SKILL_NAME, skillFiles, zipEntries, KIT_VARS } from "../scripts/build-kit";
import { zip, unzip } from "../scripts/zip";
import { CHECK_REQUIREMENTS } from "../src/check/requirements";
import { SCHEMA_MINOR } from "../src/core/primitives";

let passes = 0, failures = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

const protocol = readFileSync("PROTOCOL.md", "utf8");
const reqs = protocolRequirements();

// ---------------------------------------------------------------- the checklist
{
  // Independently of how the extractor splits sentences: every line of the spec (outside code) that says must, never,
  // should or refused, other than in code spans, has an entry from that line.
  const lines = protocol.split("\n");
  let fence = false;
  const missing: string[] = [];
  const fromLine = new Set(reqs.map((r) => r.line));
  lines.forEach((l, i) => {
    if (/^\s*```/.test(l)) { fence = !fence; return; }
    // headings, and a table's header and separator rows (a rule in a header, "Must carry", is stated on each row)
    const sep = (s: string | undefined) => /^\s*\|[\s|:-]+\|\s*$/.test(s ?? "");
    if (fence || /^#/.test(l) || sep(l) || sep(lines[i + 1])) return;
    const words = l.replace(/`[^`]*`/g, "");
    if (/\b(must|never|should|refused|refuses|rejected)\b/i.test(words) && sentences(l).some((s) => levelOf(s)) && !fromLine.has(i + 1)) missing.push(`line ${i + 1}: ${l.slice(0, 80)}`);
  });
  report(missing.length === 0, "checklist: every spec line stating must, never, should or refused has an entry", missing.slice(0, 5).join("; "));
  report(reqs.length >= 200, "checklist: the extractor finds the spec's requirements", `${reqs.length}`);
  report(new Set(reqs.map((r) => r.id)).size === reqs.length, "checklist: ids are unique");
  const levels = new Set(reqs.map((r) => r.level));
  report(["MUST", "MUST NOT", "SHOULD", "REFUSED", "ONLY", "REQUIRED"].every((l) => levels.has(l as never)), "checklist: every level occurs", [...levels].join(", "));

  // known statements, one per pattern, so a regression in a pattern shows by name
  const has = (level: string, text: string) => reqs.some((r) => r.level === level && r.text.includes(text));
  report(has("REFUSED", "A record for another publisher is refused"), "checklist: catches \"is refused\"");
  report(has("REFUSED", "409 protocol.idempotency_conflict"), "checklist: catches a protocol error code as a refusal");
  report(has("MUST", "An open request must have a deadline"), "checklist: catches lowercase must");
  report(has("MUST NOT", "never signed by the agent or the publisher acting as the person"), "checklist: catches never");
  report(has("REQUIRED", "`Agent-Id`: Required."), "checklist: a table row's rule keeps the row's name");
  report(has("MUST", "`needs_info`: Must carry: open requests"), "checklist: a column headed with a rule (Must carry) is a requirement");
  report(has("ONLY", "Household data is shared only under consent"), "checklist: catches only-under conditions");
  report(has("REQUIRED", "A hard pull needs the person present"), "checklist: catches needs");
  report(has("SHOULD", "Implementations should offer TLS with a post-quantum hybrid key exchange"), "checklist: catches should");
  report(!reqs.some((r) => /can't be reached|Can't price without more/.test(r.text)), "checklist: descriptive phrases aren't requirements");
  report(!reqs.some((r) => /mustPresent/.test(r.text) && r.level === "MUST" && !/must be shown/.test(r.text)), "checklist: names in code spans (mustPresent) don't count as must");
  report(levelOf("Disclosures marked `mustPresent` are shown.") === undefined, "checklist: a code span alone states no level");

  // sentences: abbreviations and code spans don't end one
  report(sentences("An insurer must offer a choice (Fla. Stat. s. 627.701(3)). It names `a.b`. Next.").length === 3, "checklist: abbreviations and code spans don't split sentences",
    JSON.stringify(sentences("An insurer must offer a choice (Fla. Stat. s. 627.701(3)). It names `a.b`. Next.")));
  // fixed text in, fixed ids out: the id is the section and a hash of the sentence
  const sample = extractRequirements("## 9. Sample\n\nA thing is refused. Another must hold.\n");
  report(sample.length === 2 && sample[0].id.startsWith("pfp-9-") && sample[0].anchor === "9-sample" && sample[1].level === "MUST", "checklist: ids carry the section, anchors the heading's id", JSON.stringify(sample.map((r) => [r.id, r.anchor])));

  // every anchor is a heading id in PROTOCOL.md (scripts/build-site.ts also checks them against the rendered page)
  const slug = slugger(), ids = new Set<string>();
  for (const l of protocol.split("\n")) { const h = /^#{1,6}\s+(.*)$/.exec(l); if (h) ids.add(slug(h[1])); }
  const badAnchors = [...new Set(reqs.map((r) => r.anchor))].filter((a) => !ids.has(a));
  report(badAnchors.length === 0, "checklist: every entry's anchor is a heading in PROTOCOL.md", badAnchors.join(", "));
}

// ---------------------------------------------------------------- the skill, as generated
{
  const files = skillFiles();
  const onDisk = (p: string) => existsSync(join(SKILL_DIR, p)) ? readFileSync(join(SKILL_DIR, p), "utf8") : undefined;
  const stale = files.filter((f) => onDisk(f.path) !== f.content).map((f) => f.path);
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]);
  const extra = existsSync(SKILL_DIR) ? walk(SKILL_DIR).map((p) => p.slice(SKILL_DIR.length + 1)).filter((p) => !files.some((f) => f.path === p)) : ["(missing)"];
  report(stale.length === 0 && extra.length === 0, `kit: ${SKILL_DIR} matches kit/provider/ and PROTOCOL.md (run bun run build)`, [...stale.map((s) => `stale ${s}`), ...extra.map((e) => `extra ${e}`)].join(", "));
  report(onDisk("checklist.md") === checklistMarkdown(reqs) && onDisk("checklist.json") === checklistJson(reqs), "kit: checklist.md and checklist.json are fresh");
  report((onDisk("checklist.md") ?? "").startsWith(`# Requirements checklist (v${SCHEMA_MINOR})\n`) && !(onDisk("checklist.md") ?? "").includes(`v${SCHEMA_MINOR}.`), "kit: the checklist names the minor version only, so a patch release doesn't rewrite it");

  const skill = files.find((f) => f.path === "SKILL.md")?.content ?? "";
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(skill)?.[1] ?? "";
  const meta = Bun.YAML.parse(fm) as { name?: string; description?: string; license?: string };
  report(meta.name === SKILL_NAME, "kit: SKILL.md's name is the skill's folder name", String(meta.name));
  report(typeof meta.description === "string" && meta.description.length > 100 && meta.description.length <= 1024, "kit: SKILL.md has a description within 1,024 characters", String(meta.description?.length));
  report(Object.keys(meta).every((k) => ["name", "description", "license", "compatibility", "metadata", "allowed-tools"].includes(k)), "kit: SKILL.md's frontmatter uses only keys every Claude surface accepts", Object.keys(meta).join(", "));
  report(skill.split("\n").length < 500, "kit: SKILL.md is under 500 lines");
  report(files.every((f) => !/\{\{[a-z-]+\}\}/.test(f.content)), "kit: no placeholder is left unfilled");

  // every file SKILL.md names exists in the skill
  const named = [...skill.matchAll(/`((?:milestones\/)?[a-z0-9-]+\.(?:md|json))`/g)].map((m) => m[1]).filter((p) => !p.startsWith("plan/") && !["personal-finance.json"].includes(p));
  const absent = [...new Set(named)].filter((p) => !files.some((f) => f.path === p) && !p.includes("*"));
  report(absent.length === 0, "kit: every file SKILL.md names is in the skill", absent.join(", "));

  // links into the site: /spec/#anchors are headings of PROTOCOL.md, /overview/# of README.md, /fields/# of FIELDS.md
  const headingIds = (md: string) => { const s = slugger(), out = new Set<string>(); for (const l of md.split("\n")) { const h = /^#{1,6}\s+(.*)$/.exec(l); if (h) out.add(s(h[1])); } return out; };
  const pages: Record<string, Set<string>> = { "/spec/": headingIds(protocol), "/overview/": headingIds(readFileSync("README.md", "utf8")), "/fields/": headingIds(readFileSync("FIELDS.md", "utf8")) };
  const broken: string[] = [];
  for (const f of files) for (const m of f.content.matchAll(new RegExp(`${KIT_VARS.site.replace(/\./g, "\\.")}(/[a-z]+/)#([a-z0-9-]+)`, "g"))) {
    if (pages[m[1]] && !pages[m[1]].has(m[2])) broken.push(`${f.path}: ${m[1]}#${m[2]}`);
  }
  report(broken.length === 0, "kit: every link to a section of the spec, overview or field dictionary resolves", broken.slice(0, 5).join("; "));

  // what a provider must never do is stated plainly
  for (const must of ["Never put a person's data in a public record", "Never sign as the person", "Never skip consent"]) report(skill.includes(must), `kit: SKILL.md says "${must}"`);
  report(/Stop and wait for the engineer's explicit approval before writing any code/.test(skill), "kit: SKILL.md has an approval gate before any code");
}

// ---------------------------------------------------------------- the zip
{
  const entries = zipEntries();
  const bytes = zip(entries, new Date(Date.UTC(2026, 0, 1)));
  const back = unzip(bytes);
  const dec = new TextDecoder();
  report(back.length === entries.length && back.every((e, i) => e.path === entries[i].path && dec.decode(e.content) === entries[i].content), "zip: every entry reads back intact, CRC checked");
  report(back.every((e) => e.path.startsWith(`${SKILL_NAME}/`)), "zip: everything is in one folder named for the skill");
  for (const p of ["SKILL.md", "checklist.md", "reference/PROTOCOL.md", "reference/FIELDS.md", "schemas/core/provider-profile.schema.json", "schemas/core/protocol-manifest.schema.json", "schemas/extensions/insurance-product.schema.json"])
    report(back.some((e) => e.path === `${SKILL_NAME}/${p}`), `zip: holds ${p}`);
  report(Buffer.compare(Buffer.from(bytes), Buffer.from(zip(entries, new Date(Date.UTC(2026, 0, 1))))) === 0, "zip: the same files and date give the same bytes");
  // if the system has unzip, it agrees
  const which = Bun.spawnSync(["sh", "-c", "command -v unzip"]);
  if (which.exitCode === 0) {
    const tmp = `${process.env.TMPDIR ?? "/tmp"}/pfp-kit-test-${process.pid}.zip`;
    await Bun.write(tmp, bytes);
    const t = Bun.spawnSync(["unzip", "-tq", tmp]);
    report(t.exitCode === 0, "zip: unzip -t finds no errors", t.stdout.toString() + t.stderr.toString());
    Bun.spawnSync(["rm", "-f", tmp]);
  }
}

// ---------------------------------------------------------------- the Claude Code marketplace
{
  const m = JSON.parse(readFileSync(".claude-plugin/marketplace.json", "utf8")) as { name: string; owner: { name: string }; plugins: { name: string; source: string; skills?: string[]; homepage?: string }[] };
  report(/^[a-z0-9][a-z0-9._-]*$/.test(m.name) && !!m.owner?.name && Array.isArray(m.plugins) && m.plugins.length > 0, "marketplace: has a valid name, an owner and plugins");
  const p = m.plugins[0];
  report(p.source === "./" && (p.skills ?? []).every((s) => s.startsWith("./")), "marketplace: relative paths start with ./");
  report((p.skills ?? []).includes(`./${SKILL_DIR}`) && (p.skills ?? []).every((s) => existsSync(join(s, "SKILL.md"))), "marketplace: lists the skill, and each listed skill has a SKILL.md");
  report(!existsSync(".claude-plugin/plugin.json"), "marketplace: no plugin.json, so the marketplace entry is the plugin's manifest");
  report(p.homepage === `${KIT_VARS.site}/kit/`, "marketplace: the homepage is the site's kit page");
}

// ---------------------------------------------------------------- checks that cite requirements
{
  const ids = new Set(reqs.map((r) => r.id));
  const cited = Object.entries(CHECK_REQUIREMENTS).flatMap(([check, rs]) => rs.map((r) => [check, r] as const));
  const unknown = cited.filter(([, r]) => !ids.has(r)).map(([c, r]) => `${c}: ${r}`);
  report(unknown.length === 0, "checks: every checklist id an integration check cites exists (bun run scripts/requirements.ts --list)", unknown.join(", "));
  const checkIds = new Set([...readFileSync("src/check/integration.ts", "utf8").matchAll(/add\("([a-z0-9-]+)"/g)].map((m) => m[1]));
  const noCheck = Object.keys(CHECK_REQUIREMENTS).filter((c) => !checkIds.has(c));
  report(noCheck.length === 0, "checks: every check that cites a requirement exists in src/check/integration.ts", noCheck.join(", "));
}

// ---------------------------------------------------------------- issue templates
{
  const dir = ".github/ISSUE_TEMPLATE";
  const names = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".yml")).sort() : [];
  report(names.includes("config.yml") && names.length >= 5, "issues: a config and at least four forms", names.join(", "));
  for (const n of names) {
    let doc: Record<string, unknown> | undefined;
    try { doc = Bun.YAML.parse(readFileSync(join(dir, n), "utf8")) as Record<string, unknown>; } catch (e) { report(false, `issues: ${n} parses`, String(e)); continue; }
    if (n === "config.yml") {
      const links = (doc.contact_links ?? []) as { url?: string }[];
      report(links.some((l) => /SECURITY\.md|\/security\//.test(l.url ?? "")), "issues: config.yml points security reports at SECURITY.md");
      continue;
    }
    const body = (doc.body ?? []) as { type?: string; id?: string; attributes?: { label?: string } }[];
    const ids = body.filter((b) => b.id).map((b) => b.id);
    report(typeof doc.name === "string" && typeof doc.description === "string" && body.length > 0 && body.every((b) => b.type === "markdown" || (b.id && b.attributes?.label)) && new Set(ids).size === ids.length,
      `issues: ${n} is a valid form (name, description, body with labeled, uniquely named fields)`);
  }
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
