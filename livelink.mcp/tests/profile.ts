import type { FrameProfileLayout, FrameProfileSample, UUID } from "@3dverse/livelink-agent";

import { CLIENT_ID } from "./fakes";

//------------------------------------------------------------------------------
export const OTHER_CLIENT_ID = "00000000-0000-4000-8000-0000000000ee" as UUID;
export const RENDER_GRAPH_ID = "00000000-0000-4000-8000-00000000069a" as UUID;

// Ticks of 100 nanoseconds: 10 000 to the millisecond.
export const TICKS_PER_MS = 10_000;

// A renderer with two clients, each with a command buffer and a graph. The client's graph has two
// nodes of the same name.
export const LAYOUT: FrameProfileLayout = {
    version: 1,
    ns_per_tick: 100,
    cpu_scopes: [
        { name: "frame", parent: null },
        { name: "tick", parent: 0 },
        { name: "render", parent: 0 },
    ],
    gpu_command_buffers: [
        { name: "the runtime views", client_id: null, scopes: ["graphs", "composite", "picking"] },
        { name: "other", client_id: OTHER_CLIENT_ID, scopes: ["graphs", "composite", "picking"] },
        { name: "livelink-mcp", client_id: CLIENT_ID, scopes: ["graphs", "composite", "picking"] },
    ],
    gpu_graphs: [
        { name: "camera", render_graph_id: RENDER_GRAPH_ID, view_index: 0, scopes: ["depth", "lighting"] },
        {
            name: "livelink-mcp camera",
            render_graph_id: RENDER_GRAPH_ID,
            view_index: 1,
            scopes: ["depth", "Mipmap", "Mipmap"],
        },
    ],
};

const OTHER_COMMAND_BUFFER = {
    index: 1,
    origin: 0,
    scopes: [{ index: 0, start: 0, duration: 4000 }],
};
const OTHER_GRAPH = {
    index: 0,
    origin: 10,
    scopes: [{ index: 0, start: 0, duration: 3000, draw_call_count: 9, instance_count: 9 }],
};

// A frame rendered for the other client only.
export function otherClientSample(): FrameProfileSample {
    return {
        layout_version: LAYOUT.version,
        gpu_read: 9000,
        cpu_scopes: [{ index: 0, start: 0, duration: 10_000, run_count: 1 }],
        gpu_command_buffers: [OTHER_COMMAND_BUFFER],
        gpu_graphs: [OTHER_GRAPH],
    };
}

// A frame rendered for both clients, the client's after the other's. The second Mipmap node runs
// when its duration is given.
export function clientSample({
    depth_ms,
    mipmap_ms = 0.5,
    second_mipmap_ms,
    frame_ms = 10,
    draw_call_count = 4,
    layout_version = LAYOUT.version,
}: {
    depth_ms: number;
    mipmap_ms?: number;
    second_mipmap_ms?: number;
    frame_ms?: number;
    draw_call_count?: number;
    layout_version?: number;
}): FrameProfileSample {
    const depth = depth_ms * TICKS_PER_MS;
    const mipmap = mipmap_ms * TICKS_PER_MS;
    const nodes = [
        { index: 0, start: 0, duration: depth, draw_call_count, instance_count: 2 * draw_call_count },
        { index: 1, start: depth, duration: mipmap, draw_call_count: 0, instance_count: 0 },
    ];
    if (second_mipmap_ms !== undefined) {
        nodes.push({
            index: 2,
            start: depth + mipmap,
            duration: second_mipmap_ms * TICKS_PER_MS,
            draw_call_count: 0,
            instance_count: 0,
        });
    }
    const graphs_duration = depth + mipmap + (second_mipmap_ms ?? 0) * TICKS_PER_MS + 100;

    return {
        layout_version,
        gpu_read: 9000,
        cpu_scopes: [
            { index: 0, start: 0, duration: frame_ms * TICKS_PER_MS, run_count: 1 },
            { index: 2, start: 100, duration: 2 * TICKS_PER_MS, run_count: 3 },
        ],
        gpu_command_buffers: [
            OTHER_COMMAND_BUFFER,
            {
                index: 2,
                origin: 5000,
                scopes: [
                    { index: 0, start: 0, duration: graphs_duration },
                    { index: 1, start: graphs_duration, duration: 0.1 * TICKS_PER_MS },
                ],
            },
        ],
        gpu_graphs: [OTHER_GRAPH, { index: 1, origin: 5010, scopes: nodes }],
    };
}
