/** `bun run keychange`: see src/cli/keychange.ts, which the package ships as `pfp keychange`. */
import { main } from "../../src/cli/keychange";
await main(process.argv.slice(2));
