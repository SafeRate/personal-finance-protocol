/**
 * Checks a provider's integration, and exits 1 if any check fails.
 *
 *   bun run check <domain>                     the live check: what the domain serves
 *   bun run check --file <path> [--file ...]   the file check, before anything is deployed: JSON files, directories of
 *                                              them, or a JSON array of documents. Nothing is sent anywhere.
 *       --role lender|broker|bank_or_credit_union|insurance_carrier_or_agency|managed_host|data_publisher   check as this role
 *       --type <schema>                        every file is this type (provider-profile, manifest, ...), not detected
 *       --regulatory                           also run the opt-in US regulatory rules, as warnings
 *       --no-samples                           skip the sample screens of each product
 *
 * Add --json for the report as JSON.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkIntegration, type Check } from "../check/integration";
import { verifyFiles, FILE_ROLES, type FileRole, type FileInput } from "../check/files";
import { GUIDELINES, QUESTION_SETS, REGISTRY_LIMITS } from "../registryData";

export async function main(args: string[]): Promise<void> {
  const usage = () => { console.error("usage: pfp check <domain> [--json]\n       pfp check --file <path> [--file <path>...] [--role <role>] [--type <schema>] [--regulatory] [--no-samples] [--json]"); process.exit(2); };
  /** The values that follow each use of a flag. */
  const values = (flag: string) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));
  const value = (flag: string) => values(flag).at(-1);
  const flagsWithValues = new Set(["--file", "--role", "--type"]);
  const positional = args.filter((a, i) => !a.startsWith("--") && !flagsWithValues.has(args[i - 1] ?? ""));
  const mark = { pass: "pass", fail: "FAIL", warn: "warn", skip: "skip" } as const;
  const print = (c: Check & { info?: true }) => console.log(`${(c.info ? "info" : mark[c.status]).padEnd(4)}  ${c.title}: ${c.detail}`);

  if (args.includes("--file")) {
    const paths = values("--file");
    if (paths.some((p) => !p || p.startsWith("--"))) usage();
    const role = value("--role");
    if (role !== undefined && !(FILE_ROLES as readonly string[]).includes(role)) { console.error(`--role is one of ${FILE_ROLES.join(", ")}`); process.exit(2); }
    // a directory is every .json file in it, sorted; a file is read as it is
    const files: FileInput[] = [];
    for (const p of paths) {
      let st;
      try { st = statSync(p); } catch { console.error(`${p} doesn't exist`); process.exit(2); }
      const each = st.isDirectory() ? readdirSync(p).filter((f) => f.endsWith(".json")).sort().map((f) => join(p, f)) : [p];
      for (const f of each) files.push({ name: f, content: readFileSync(f, "utf8") });
    }
    if (!files.length) { console.error("no JSON files to check"); process.exit(2); }
    const r = verifyFiles(files, { role: role as FileRole | undefined, type: value("--type"), regulatory: args.includes("--regulatory"), samples: !args.includes("--no-samples"),
      questionSets: QUESTION_SETS, guidelines: GUIDELINES, limits: REGISTRY_LIMITS });
    if (args.includes("--json")) console.log(JSON.stringify(r, null, 2));
    else {
      console.log(`File check of ${files.length} file${files.length === 1 ? "" : "s"} (${r.documents.length} document${r.documents.length === 1 ? "" : "s"}), ${r.checkedAt}\n`);
      for (const c of r.checks.filter((x) => !x.info)) print(c);
      const samples = r.checks.filter((x) => x.info);
      if (samples.length) { console.log("\nSample screens, for information (never a failure):"); for (const c of samples) print(c); }
      console.log(`\n${r.summary.pass} passed, ${r.summary.fail} failed, ${r.summary.warn} warnings, ${r.summary.skip} skipped`);
    }
    process.exit(r.summary.fail ? 1 : 0);
  }

  const domain = positional[0];
  if (!domain) usage();
  const r = await checkIntegration(domain!, (url, init) => fetch(url, init));
  if (args.includes("--json")) console.log(JSON.stringify(r, null, 2));
  else {
    console.log(`Integration check for ${r.domain}, ${r.checkedAt}\n`);
    for (const c of r.checks) print(c);
    console.log(`\n${r.summary.pass} passed, ${r.summary.fail} failed, ${r.summary.warn} warnings, ${r.summary.skip} skipped`);
  }
  process.exit(r.summary.fail ? 1 : 0);
}
