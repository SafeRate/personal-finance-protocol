/** 0.94.1: on its own, importing nothing, so validateWith (validateWith.ts) stays small at the edge. */

/**
 * Paths in a record as received that its schema doesn't know, so its signature can't cover them (a schema drops unknown
 * fields before hashing). A verifier refuses a record carrying any: otherwise an added field, such as "for further
 * credit to" on wire instructions, would arrive looking verified.
 */
export function unsignedFields(received: unknown, parsed: unknown, path = ""): string[] {
  if (Array.isArray(received) && Array.isArray(parsed)) return received.flatMap((x, i) => unsignedFields(x, parsed[i], `${path}[${i}]`));
  if (!received || typeof received !== "object" || !parsed || typeof parsed !== "object" || Array.isArray(received)) return [];
  return Object.keys(received).flatMap((k) => !Object.hasOwn(parsed, k) ? [path ? `${path}.${k}` : k]
    : unsignedFields((received as Record<string, unknown>)[k], (parsed as Record<string, unknown>)[k], path ? `${path}.${k}` : k));
}
