/**
 * Writes src/webmcp.data.ts from the connector's tool definitions (webMcpToolDefinitions in src/protocol/connector.ts),
 * so the browser helper (personal-finance-protocol/webmcp) carries plain data: no zod, nothing from node, and the same
 * names, descriptions and input schemas MCP serves. Run by `bun run build`; test/package.test.ts checks the two match.
 */
import { writeFileSync } from "node:fs";
import { webMcpToolDefinitions } from "../src/protocol/connector";

writeFileSync("src/webmcp.data.ts",
  `// Generated from src/protocol/connector.ts by scripts/build-webmcp.ts. Don't edit: change the connector's tools and run bun run build.\n` +
  `export const WEBMCP_TOOL_DEFINITIONS = ${JSON.stringify(webMcpToolDefinitions(), null, 2)} as const;\n`);
