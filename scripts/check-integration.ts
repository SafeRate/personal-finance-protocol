/** `bun run check`: the integration checker. The code is src/cli/check.ts, which the package ships as `pfp check`. */
import { main } from "../src/cli/check";
await main(process.argv.slice(2));
