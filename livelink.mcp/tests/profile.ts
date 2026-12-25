import type { FrameProfile, FrameProfileScope, UUID } from "@3dverse/livelink-agent";

import { CLIENT_ID } from "./fakes";

//------------------------------------------------------------------------------
export const OTHER_CLIENT_ID = "00000000-0000-4000-8000-0000000000ee" as UUID;

// Both clients are of the same user: only their ids tell them apart.
const USERNAME = "livelink-mcp";
export const CLIENT_NAME = `${USERNAME} (${CLIENT_ID})`;
const OTHER_CLIENT_NAME = `${USERNAME} (${OTHER_CLIENT_ID})`;

//------------------------------------------------------------------------------
function scope(
    name: string,
    depth: number,
    start: number,
    duration: number,
    draw_call_count = 0,
    instance_count = 0,
): FrameProfileScope {
    return { name, depth, start, duration, draw_call_count, instance_count };
}

// The GPU's work for the other client: a scope comes before the scopes running in it.
const OTHER_GPU_SCOPES = [
    scope(OTHER_CLIENT_NAME, 0, 5, 0.4),
    scope("graphs", 1, 5, 0.3),
    scope("camera", 2, 5, 0.3),
    scope("depth", 3, 5, 0.3, 9, 9),
];

// The thread starting the frames: a scope comes after the scopes that ran in it.
const MAIN_SCOPES = [
    scope("render", 1, 0.5, 1),
    scope("render", 1, 2, 1),
    scope("render", 1, 3.5, 1),
    scope("tick", 0, 0, 5),
    scope("wait for the GPU", 0, 5, 2),
];

//------------------------------------------------------------------------------
function frame({
    frame_number,
    frame_ms,
    gpu_scopes,
    client_encoder_ms,
}: {
    frame_number: number;
    frame_ms: number;
    gpu_scopes: Array<FrameProfileScope>;
    client_encoder_ms: number | null;
}): FrameProfile {
    const lanes: FrameProfile["lanes"] = [
        { id: 1, kind: "cpu", name: "Main", has_ended: false, scopes: MAIN_SCOPES },
        {
            id: 2,
            kind: "cpu",
            name: `${OTHER_CLIENT_NAME}'s Encoder`,
            has_ended: false,
            scopes: [scope("encode", 0, 7, 3)],
        },
    ];
    if (client_encoder_ms !== null) {
        lanes.push({
            id: 3,
            kind: "cpu",
            name: `${CLIENT_NAME}'s Encoder`,
            has_ended: false,
            scopes: [scope("encode", 0, 7, client_encoder_ms), scope("send", 0, 7 + client_encoder_ms, 0.25)],
        });
    }
    lanes.push({ id: 4, kind: "gpu", name: "GPU", has_ended: false, scopes: gpu_scopes });

    return {
        frame_number,
        start: frame_number * frame_ms,
        duration: frame_ms,
        dropped_event_count: 0,
        gpu_times: "calibrated",
        frame_lane_id: 1,
        lanes,
    };
}

//------------------------------------------------------------------------------
// A frame rendered for the other client only.
export function otherClientFrame({ frame_number = 1 }: { frame_number?: number } = {}): FrameProfile {
    return frame({ frame_number, frame_ms: 10, gpu_scopes: OTHER_GPU_SCOPES, client_encoder_ms: null });
}

//------------------------------------------------------------------------------
// A frame rendered for both clients, the client's after the other's. Its graph has a depth node,
// then a Mipmap node, and a second one when its duration is given.
export function clientFrame({
    depth_ms,
    mipmap_ms = 0.5,
    second_mipmap_ms,
    frame_ms = 10,
    draw_call_count = 4,
    encoder_ms = 1.5,
    frame_number = 1,
}: {
    depth_ms: number;
    mipmap_ms?: number;
    second_mipmap_ms?: number;
    frame_ms?: number;
    draw_call_count?: number;
    encoder_ms?: number;
    frame_number?: number;
}): FrameProfile {
    const start = 6;
    const nodes = [
        scope("depth", 3, start, depth_ms, draw_call_count, 2 * draw_call_count),
        scope("Mipmap", 3, start + depth_ms, mipmap_ms),
    ];
    if (second_mipmap_ms !== undefined) {
        nodes.push(scope("Mipmap", 3, start + depth_ms + mipmap_ms, second_mipmap_ms));
    }
    const graph_ms = depth_ms + mipmap_ms + (second_mipmap_ms ?? 0);
    const graphs_ms = graph_ms + 0.01;
    const composite_ms = 0.1;

    return frame({
        frame_number,
        frame_ms,
        gpu_scopes: [
            ...OTHER_GPU_SCOPES,
            scope(CLIENT_NAME, 0, start, graphs_ms + composite_ms),
            scope("graphs", 1, start, graphs_ms),
            scope("livelink-mcp camera", 2, start, graph_ms),
            ...nodes,
            scope("composite", 1, start + graphs_ms, composite_ms),
        ],
        client_encoder_ms: encoder_ms,
    });
}
