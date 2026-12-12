// /api/mcp lets an assistant search Weave's public data through the Model Context Protocol: the fund
// catalog and the public Certified projects Weave lists. It is off, answering 404, until
// WEAVE_MCP_ENABLED=true. It takes no sign-in, reads no cookie and keeps nothing a caller sends,
// including the description find_funds_for_initiative ranks.
import { createAgentTools } from "./agent-tools.ts";
import { fundCatalog, fundScreening } from "./fund-catalog-files.ts";
import { createMcpHandler } from "./mcp-http.ts";
import { createRateLimiter } from "./mcp-limit.ts";
import { findPublicProject, GET as publicProjects } from "./public-projects.ts";

/** Weave's public address, for the links results carry. */
const PUBLIC_ORIGIN = "https://weave.regencommons.com";

export const { POST, GET, DELETE } = createMcpHandler({
  enabled: () => process.env.WEAVE_MCP_ENABLED === "true",
  tools: createAgentTools({ catalog: fundCatalog, screening: fundScreening, publicProjects, findPublicProject, origin: PUBLIC_ORIGIN }),
  limiter: createRateLimiter(),
  log: (entry) => console.log(JSON.stringify({ event: "mcp_tool", ...entry })),
});
