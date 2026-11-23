/** Writes FIELDS.md from the field dictionary, so the reference never drifts from the code. */
import { writeFileSync } from "node:fs";
import { FIELDS, type FieldDef } from "../src/core/fields";
import { MESSAGE_CODES } from "../src/core/messages";
import { SCHEMA_VERSION } from "../src/core/primitives";

const rows = Object.entries(FIELDS as Record<string, FieldDef>).map(([id, d]) => {
  const src = d.resolve ? d.resolve.map((p) => "`" + p + "`").join("<br>") : d.derive ? `derived from ${(d.inputs ?? []).map((i) => "`" + i + "`").join(", ")}` : `provided by caller (${d.provided})`;
  const type = d.values ? `${d.type}: ${d.values.join(", ")}` : d.type;
  return `| \`${id}\` | ${type} | ${d.mismo ? "`" + d.mismo + "`" : ""} | ${src} | ${d.description} |`;
});
const codes = Object.entries(MESSAGE_CODES).map(([c, d]) => `| \`${c}\` | ${d} |`);
writeFileSync("FIELDS.md", `# Field dictionary (v${SCHEMA_VERSION})

Every field a product rule, screener, watch, or intent mandate can test. Generated from \`src/core/fields.ts\`.

- **cents** fields are integer cents; **pct** fields are 0–100 percentages.
- Resolution: the first path that has a value wins; otherwise the field is derived; otherwise the caller provides it in \`inputs\`. A field with no value makes its rule *unknown* (decision \`needs_info\`), never a silent pass or fail.
- Path selectors, applied left to right: \`[key=a|b]\` filters an array (\`_\` matches a missing key); \`[key=$path]\` matches a value elsewhere in the context; \`[key~value]\` matches arrays containing a value; \`[latest:key]\` takes the most recent; \`[only]\` takes the single match, or nothing when there are several.
- MISMO names are references to MISMO 3.4 data points for mapping; definitions remain MISMO's.

| Field | Type | MISMO | Source | Meaning |
| --- | --- | --- | --- | --- |
${rows.join("\n")}

## Message codes

| Code | Meaning |
| --- | --- |
${codes.join("\n")}
`);
console.log(`wrote FIELDS.md (${rows.length} fields, ${codes.length} message codes)`);
