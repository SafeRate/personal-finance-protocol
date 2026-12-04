/**
 * Every schema of a minor version in one file: a bundle as JSON Schema 2020-12 describes one (core, section 9.3,
 * "Compound Documents"). Each schema is whole under the root's `$defs`, keyed by its record type's name, with its own
 * `$id` and `$schema`, so a reference to that `$id` still finds it. A validator loads the file once and checks a record
 * against the schema its type's `$id` names.
 *
 * It is served at /schema/v<minor>/bundle.json for 0.71, the first minor to have one, and for every minor after it.
 * The owner chose this on 2026-12-04: an older minor's folder stays as it was published.
 */
export const BUNDLE_FROM = "0.71.0";

/** Where a minor version's bundle is served. `minor` is "0.71". */
export const bundlePath = (minor: string) => `/schema/v${minor}/bundle.json`;

/** The bundle of a minor version's schema files, given as file name to text, such as `quote.schema.json`. */
export function bundle(files: Record<string, string>, minor: string): string {
  const defs = Object.fromEntries(
    Object.keys(files).filter((f) => f.endsWith(".schema.json")).sort()
      .map((f) => [f.slice(0, -".schema.json".length), JSON.parse(files[f]) as { $id?: string }]),
  );
  const ids = Object.values(defs).map((s) => s.$id);
  if (!ids.length || ids.some((id) => !id)) throw new Error(`the ${minor} schemas to bundle are missing, or one has no $id`);
  return `${JSON.stringify({
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: new URL("bundle.json", ids[0]).href,
    title: `Personal Finance Protocol schemas, v${minor}`,
    description: `Every record type's JSON Schema in ${minor}, in one file. Each is whole under $defs, keyed by its record type's name, with its own $id: validate a record against the schema whose $id names its type.`,
    $defs: defs,
  }, null, 2)}\n`;
}
