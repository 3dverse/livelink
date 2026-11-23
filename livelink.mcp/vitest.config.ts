import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
    define: {
        PACKAGE_NAME: JSON.stringify("@3dverse/livelink-agent"),
        LIVELINK_VERSION: JSON.stringify("0.0.0-test"),
        API_HOSTNAME: JSON.stringify("api.3dverse.com"),
        COMPONENT_TYPES: JSON.stringify("export type LocalTransform = { position: Vec3 };"),
        COMPONENT_NAMES: JSON.stringify([
            "euid",
            "local_transform",
            "mesh_ref",
            "point_light",
            "scene_ref",
            "lineage",
            "camera",
            "perspective_lens",
            "orthographic_lens",
        ]),
    },
    resolve: {
        alias: {
            // First match wins, so the _prebuild entry must precede the sources one.
            "@3dverse/livelink-agent": resolve(process.cwd(), "../livelink.clients/livelink.agent/sources/index.ts"),
            "@livelink.base/_prebuild": resolve(process.cwd(), "../livelink.clients/livelink.base/_prebuild"),
            "@livelink.base": resolve(process.cwd(), "../livelink.clients/livelink.base/sources"),
        },
    },
    test: {
        environment: "node",
        include: ["tests/**/*.test.ts"],
    },
});
