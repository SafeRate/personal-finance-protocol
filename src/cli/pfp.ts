#!/usr/bin/env node
/**
 * pfp: the Personal Finance Protocol's command line, shipped in the package (0.80.3), so a new publisher or service
 * needs no clone of the repository:
 *
 *   npx pfp check --file <path> [--role <role>]     check records before deploying (bunx pfp ... with bun)
 *   npx pfp check <domain>                          check what a domain serves
 *   npx pfp keygen --kid-prefix <p> --dry-run       make a first key set (kit: keys.md)
 *   npx pfp keychange --publisher-id <id> ...       sign a key rotation (kit: rotation.md)
 *
 * With the package installed (a dev dependency). Without it, name the package: npx -p personal-finance-protocol pfp ...,
 * since a bare npx pfp fetches an unrelated package called pfp.
 */
import { main as check } from "./check";
import { main as keygen } from "./keygen";
import { main as keychange } from "./keychange";

const commands: Record<string, (args: string[]) => Promise<void>> = { check, keygen, keychange };
const [name, ...rest] = process.argv.slice(2);
if (!name || !Object.hasOwn(commands, name)) {
  console.error(`usage: pfp <command> [options]\n\ncommands:\n  check       check records (--file) or a live domain\n  keygen      make a first record signing key set\n  keychange   sign a change to your signing keys\n\nRun a command with no options for its usage.`);
  process.exit(name ? 2 : 0);
}
commands[name](rest).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
