//------------------------------------------------------------------------------
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

//------------------------------------------------------------------------------
import { Livelink } from "@3dverse/livelink-agent";

//------------------------------------------------------------------------------
import { makeConnector } from "./connector";
import { timeoutFromEnv } from "./deadline";
import { createServer } from "./server";
import { SessionRegistry } from "./SessionRegistry";
import { routeConsoleToStderr } from "./stdio";

//------------------------------------------------------------------------------
// Standard output carries the protocol: the SDK's logs must go elsewhere before anything logs.
routeConsoleToStderr({ debug: process.env.LIVELINK_MCP_DEBUG === "1" });

// The update loop sends changes without awaiting them, and a rejected send would otherwise end the
// process, and every session with it.
process.on("unhandledRejection", reason => {
    console.error("[livelink-mcp] Unhandled rejection:", reason);
});

//------------------------------------------------------------------------------
const token = process.env.LIVELINK_TOKEN;
if (!token) {
    console.error("[livelink-mcp] Set LIVELINK_TOKEN to a 3dverse token (an API key or a user token).");
    process.exit(1);
}

if (process.env.LIVELINK_API_URL) {
    Livelink._api_url = process.env.LIVELINK_API_URL;
}

let timeout_ms: number;
let join_timeout_ms: number;
try {
    timeout_ms = timeoutFromEnv({ env: process.env, name: "LIVELINK_MCP_TIMEOUT_MS", default_ms: 30_000 });
    join_timeout_ms = timeoutFromEnv({ env: process.env, name: "LIVELINK_MCP_JOIN_TIMEOUT_MS", default_ms: 60_000 });
} catch (error) {
    console.error(`[livelink-mcp] ${(error as Error).message}`);
    process.exit(1);
}

const sessions = new SessionRegistry({ connector: makeConnector({ token }), timeout_ms, join_timeout_ms });

const server = createServer({ sessions, version: LIVELINK_VERSION });

//------------------------------------------------------------------------------
let closing = false;
const close = async (): Promise<void> => {
    if (closing) {
        return;
    }
    closing = true;
    await sessions.leaveAll();
    process.exit(0);
};

process.on("SIGINT", () => void close());
process.on("SIGTERM", () => void close());
process.stdin.on("close", () => void close());

await server.connect(new StdioServerTransport());
