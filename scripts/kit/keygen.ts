/** `bun run keygen`: see src/cli/keygen.ts, which the package ships as `pfp keygen`. */
import { main } from "../../src/cli/keygen";
await main(process.argv.slice(2));
