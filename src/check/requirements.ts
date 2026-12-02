/**
 * Which entries of the requirements checklist (scripts/requirements.ts, shipped in the provider kit as checklist.md)
 * each integration check verifies, by the check's id in src/check/integration.ts. A check not listed here verifies
 * something the spec states as a plain fact, or more than one sentence can say.
 *
 * Ids follow a sentence's wording: when PROTOCOL.md rewords one, its id changes and test/kit.test.ts fails until the
 * entry here is updated (bun run scripts/requirements.ts --list prints every id).
 */
export const CHECK_REQUIREMENTS: Record<string, readonly string[]> = {
  manifest: ["pfp-1-db4d69"],
  keys: ["pfp-11b-c6a4c3"],
  profile: ["pfp-11-beb63a", "pfp-11-902b4c"],
  records: ["pfp-11a-c2d6a5"],
  signing: ["pfp-3-938422", "pfp-3-6654cf", "pfp-16-8f23ec"],
  ucp: ["pfp-1-2622e4"],
};
