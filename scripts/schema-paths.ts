/**
 * Where the website serves a release's JSON Schemas (scripts/build-site.ts): at the full version, as every release from
 * 0.49.0 has been, and at whatever directory the schemas' own $ids name. Releases up to 0.61.1 put the full version in
 * the $id (/schema/v0.61.1/...); after it, the $id names the minor (/schema/v0.61/...), since a patch release never
 * changes a schema. No file system or git here, so it can be tested on its own.
 */

/** Numeric comparison of two x.y.z versions: negative, zero or positive. */
export function semverCompare(a: string, b: string): number {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}
export const semverAtLeast = (v: string, min: string) => semverCompare(v, min) >= 0;

/** The site paths (/schema/v0.61) that a release's schema files name in their $ids. */
export function schemaDirs(files: Record<string, string>): string[] {
  const dirs = new Set<string>();
  for (const text of Object.values(files)) {
    const id = (JSON.parse(text) as { $id?: string }).$id;
    if (id) dirs.add(new URL(id).pathname.replace(/\/[^/]+$/, ""));
  }
  return [...dirs];
}

/**
 * Every directory a set of releases is served at, and which release each comes from: each release at its full version,
 * and at the directories its $ids name, where the latest release wins (the working tree's own release, given last as
 * `current`, wins for its minor). Tags are versions without the "v".
 */
export function schemaPlan(tags: { version: string; files: Record<string, string> }[], current: { version: string; files: Record<string, string> }): Map<string, string> {
  const plan = new Map<string, string>();
  const releases = [...tags.filter((t) => semverAtLeast(t.version, "0.49.0") && t.version !== current.version).sort((a, b) => semverCompare(a.version, b.version)), current];
  for (const r of releases) {
    plan.set(`/schema/v${r.version}`, r.version);
    for (const dir of schemaDirs(r.files)) plan.set(dir, r.version);
  }
  return plan;
}
