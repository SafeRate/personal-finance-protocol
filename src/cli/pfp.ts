#!/usr/bin/env node
/**
 * pfp: the Personal Finance Protocol's command line, shipped in the package (0.80.3), so a new publisher or service
 * needs no clone of the repository:
 *
 *   npx pfp check --file <path> [--role <role>]     check records before deploying (bunx pfp ... with bun)
 *   npx pfp check <domain>                          check what a domain serves
 *   npx pfp keygen --kid-prefix <p> --dry-run       make a first key set (kit: keys.md)
 *   npx pfp init --role <role> --domain <d> ...      write a manifest and institution record (0.94.0)
 *   npx pfp keychange --publisher-id <id> ...       sign a key rotation (kit: rotation.md)
 *
 * With the package installed (a dev dependency). Without it, name the package: npx -p personal-finance-protocol pfp ...,
 * since a bare npx pfp fetches an unrelated package called pfp.
 */
import { main as check } from "./check";
import { main as keygen } from "./keygen";
import { main as keychange } from "./keychange";
import { main as init } from "./init";

import { SCHEMA_VERSION } from "../core/primitives";

const commands: Record<string, (args: string[]) => Promise<void>> = { init, check, keygen, keychange };
const usage = `usage: pfp <command> [options]\n\ncommands:\n  keygen      make a first record signing key set\n  init        write a new publisher's manifest and institution record (after keygen)\n  check       check records (--file) or a live domain\n  keychange   sign a change to your signing keys\n\noptions:\n  -h, --help     this help\n  -v, --version  the package version\n\nRun a command with no options for its usage.`;
const [name, ...rest] = process.argv.slice(2);
// 0.92.4: help and version go to stdout and exit 0, so a script or an agent doesn't read them as a failure
if (name === "-v" || name === "--version") { console.log(SCHEMA_VERSION); process.exit(0); }
if (!name || name === "-h" || name === "--help" || name === "help") { console.log(usage); process.exit(0); }
if (!Object.hasOwn(commands, name)) { console.error(`pfp: unknown command "${name}"\n\n${usage}`); process.exit(2); }
commands[name](rest).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
