//------------------------------------------------------------------------------
import * as esbuild from "esbuild";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

//------------------------------------------------------------------------------
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const agent_pkg = require("../livelink.clients/livelink.agent/package.json");

//------------------------------------------------------------------------------
const engine_types = path.resolve(__dirname, "../node_modules/@3dverse/livelink.core/dist/_prebuild/engine_types");

// The component types of the installed core, served to the agent as a resource so it knows a
// component's fields before writing one.
const component_types = readFileSync(path.join(engine_types, "components.d.ts"), "utf8");

// The names of the components: the keys of the core's components record.
const component_names = Array.from(
    readFileSync(path.join(engine_types, "ComponentsRecord.d.ts"), "utf8").matchAll(/^\s+(\w+): Components\.\w+;$/gm),
    ([, name]) => name,
);

//------------------------------------------------------------------------------
await esbuild.build({
    entryPoints: ["./sources/main.ts"],
    outfile: "dist/main.mjs",
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    sourcemap: true,
    banner: { js: "#!/usr/bin/env node" },
    // A single file running on Node alone: everything is bundled, the MCP SDK and zod included, but
    // the agent's optional transports, imported lazily by its ingestion layer, which this server
    // never uses. ajv is bundled: the MCP SDK validates with it.
    external: ["mqtt", "@azure/event-hubs", "node-opcua-client", "node:*"],
    alias: {
        // The agent and the base it shares are bundled from their sources, as the agent bundles
        // the base. Longest alias wins, so the _prebuild entry takes precedence over the sources one.
        "@3dverse/livelink-agent": path.resolve(__dirname, "../livelink.clients/livelink.agent/sources/index.ts"),
        "@livelink.base/_prebuild": path.resolve(__dirname, "../livelink.clients/livelink.base/_prebuild"),
        "@livelink.base": path.resolve(__dirname, "../livelink.clients/livelink.base/sources"),
    },
    define: {
        PACKAGE_NAME: JSON.stringify(agent_pkg.name),
        LIVELINK_VERSION: JSON.stringify(agent_pkg.version),
        API_HOSTNAME: JSON.stringify("api.3dverse.com"),
        COMPONENT_TYPES: JSON.stringify(component_types),
        COMPONENT_NAMES: JSON.stringify(component_names),
    },
    minify: false,
    keepNames: true,
});
