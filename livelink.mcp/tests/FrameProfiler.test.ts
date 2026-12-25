import { describe, expect, it } from "vitest";

import { ClientFrameProfiler } from "../sources/FrameProfiler";
import { CLIENT_ID } from "./fakes";
import { CLIENT_NAME, clientFrame, otherClientFrame, RENDER_GRAPH_ID } from "./profile";

//------------------------------------------------------------------------------
function profilerOf(frames: Array<ReturnType<typeof clientFrame>>): ClientFrameProfiler {
    const profiler = new ClientFrameProfiler({ client_id: CLIENT_ID });
    for (const profile of frames) {
        profiler.consumeFrameProfile({ profile });
    }
    return profiler;
}

//------------------------------------------------------------------------------
describe("the frames kept", () => {
    it("are those holding the GPU's work for the client, told from another client of the same user", () => {
        const profiler = profilerOf([otherClientFrame(), clientFrame({ depth_ms: 1 }), otherClientFrame()]);

        expect(profiler.frame_count).toBe(1);
    });

    it("are none before the renderer sends a frame, which a frame of another client tells it does", () => {
        const profiler = new ClientFrameProfiler({ client_id: CLIENT_ID });
        expect(profiler.has_received_frame).toBe(false);

        profiler.consumeFrameProfile({ profile: otherClientFrame() });

        expect(profiler.frame_count).toBe(0);
        expect(profiler.has_received_frame).toBe(true);
    });

    it("are waited for", async () => {
        const profiler = new ClientFrameProfiler({ client_id: CLIENT_ID });

        const missed = profiler.expectFrame({ timeout_ms: 1 });
        profiler.consumeFrameProfile({ profile: otherClientFrame() });
        const came = profiler.expectFrame({ timeout_ms: 1000 });
        profiler.consumeFrameProfile({ profile: clientFrame({ depth_ms: 1 }) });

        expect(await came()).toBe(true);
        expect(await missed()).toBe(false);
    });
});

//------------------------------------------------------------------------------
describe("the statistics", () => {
    it("give the median, the minimum and the maximum of each node of the client's graph, in milliseconds", () => {
        const profiler = profilerOf([
            clientFrame({ depth_ms: 3 }),
            clientFrame({ depth_ms: 1 }),
            clientFrame({ depth_ms: 2 }),
        ]);

        const { frame_count, gpu_times, gpu_scopes } = profiler.statistics({ skip_frame_count: 0 });

        expect(frame_count).toBe(3);
        expect(gpu_times).toBe("calibrated");
        const [graphs] = gpu_scopes;
        expect(graphs.scopes).toHaveLength(1);
        expect(graphs.scopes[0]).toMatchObject({
            name: "livelink-mcp camera",
            kind: "graph",
            render_graph_id: RENDER_GRAPH_ID,
            frame_count: 3,
            median_ms: 2.5,
            min_ms: 1.5,
            max_ms: 3.5,
        });
        expect(graphs.scopes[0].scopes[0]).toEqual({
            name: "depth",
            kind: "node",
            index: 0,
            frame_count: 3,
            median_ms: 2,
            min_ms: 1,
            max_ms: 3,
            draw_call_count: 4,
            instance_count: 8,
            scopes: [],
        });
    });

    it("give the GPU's work for the client, and the scopes it is made of in the order they ran", () => {
        const profiler = profilerOf([clientFrame({ depth_ms: 1 })]);

        const { gpu, gpu_scopes } = profiler.statistics({ skip_frame_count: 0 });

        expect(gpu).toEqual({ median_ms: 1.61, min_ms: 1.61, max_ms: 1.61 });
        expect(gpu_scopes.map(({ name, median_ms }) => [name, median_ms])).toEqual([
            ["graphs", 1.51],
            ["composite", 0.1],
        ]);
    });

    it("leave out the GPU's work for the other clients", () => {
        const profiler = profilerOf([clientFrame({ depth_ms: 1 })]);

        const { gpu_scopes } = profiler.statistics({ skip_frame_count: 0 });

        expect(gpu_scopes[0].scopes.map(graph => graph.name)).toEqual(["livelink-mcp camera"]);
        expect(JSON.stringify(gpu_scopes)).not.toContain(CLIENT_NAME);
    });

    it("tell nodes of the same name apart by their index, and in how many frames each ran", () => {
        const profiler = profilerOf([
            clientFrame({ depth_ms: 1, second_mipmap_ms: 0.25 }),
            clientFrame({ depth_ms: 1 }),
        ]);

        const [graph] = profiler.statistics({ skip_frame_count: 0 }).gpu_scopes[0].scopes;

        expect(graph.scopes.map(({ name, index, frame_count, median_ms }) => [name, index, frame_count, median_ms]))
            // prettier-ignore
            .toEqual([
                ["depth", 0, 2, 1],
                ["Mipmap", 1, 2, 0.5],
                ["Mipmap", 2, 1, 0.25],
            ]);
    });

    it("keep a node its own when the node of the same name before it stops running", () => {
        const profiler = profilerOf([
            clientFrame({ depth_ms: 1, second_mipmap_ms: 0.25 }),
            clientFrame({ depth_ms: 1, mipmap_ms: null, second_mipmap_ms: 0.25 }),
        ]);

        const [graph] = profiler.statistics({ skip_frame_count: 0 }).gpu_scopes[0].scopes;

        expect(graph.scopes.map(({ name, index, frame_count, median_ms }) => [name, index, frame_count, median_ms]))
            // prettier-ignore
            .toEqual([
                ["depth", 0, 2, 1],
                ["Mipmap", 1, 1, 0.5],
                ["Mipmap", 2, 2, 0.25],
            ]);
    });

    it("take the mean of the two middle values as the median of an even number of frames", () => {
        const profiler = profilerOf([clientFrame({ depth_ms: 1 }), clientFrame({ depth_ms: 4 })]);

        const [graph] = profiler.statistics({ skip_frame_count: 0 }).gpu_scopes[0].scopes;

        expect(graph.scopes[0].median_ms).toBe(2.5);
    });

    it("leave out the first frames, which carry warm-up", () => {
        const profiler = profilerOf([
            clientFrame({ depth_ms: 64 }),
            clientFrame({ depth_ms: 1 }),
            clientFrame({ depth_ms: 1 }),
        ]);

        const { frame_count, gpu_scopes } = profiler.statistics({ skip_frame_count: 1 });

        expect(frame_count).toBe(2);
        expect(gpu_scopes[0].scopes[0].scopes[0].max_ms).toBe(1);
    });

    it("give the whole frames", () => {
        const profiler = profilerOf([
            clientFrame({ depth_ms: 1, frame_ms: 10 }),
            clientFrame({ depth_ms: 1, frame_ms: 30 }),
            clientFrame({ depth_ms: 1, frame_ms: 20 }),
        ]);

        expect(profiler.statistics({ skip_frame_count: 0 }).frame).toEqual({ median_ms: 20, min_ms: 10, max_ms: 30 });
    });

    it("give the scopes of the renderer's threads, with their parent and their runs of a frame added", () => {
        const profiler = profilerOf([clientFrame({ depth_ms: 1 }), clientFrame({ depth_ms: 1 })]);

        const { cpu_scopes } = profiler.statistics({ skip_frame_count: 0 });

        expect(cpu_scopes).toEqual([
            {
                name: "tick",
                lane: "Main",
                parent: null,
                frame_count: 2,
                median_ms: 5,
                min_ms: 5,
                max_ms: 5,
                run_count: 1,
            },
            {
                name: "render",
                lane: "Main",
                parent: "tick",
                frame_count: 2,
                median_ms: 3,
                min_ms: 3,
                max_ms: 3,
                run_count: 3,
            },
            {
                name: "wait for the GPU",
                lane: "Main",
                parent: null,
                frame_count: 2,
                median_ms: 2,
                min_ms: 2,
                max_ms: 2,
                run_count: 1,
            },
        ]);
    });

    it("give the scopes of the client's encoder apart, and leave out the other clients' encoders", () => {
        const profiler = profilerOf([
            clientFrame({ depth_ms: 1, encoder_ms: 1 }),
            clientFrame({ depth_ms: 1, encoder_ms: 2 }),
        ]);

        const { encoder_scopes, cpu_scopes } = profiler.statistics({ skip_frame_count: 0 });

        expect(encoder_scopes.map(({ name, lane, median_ms }) => [name, lane, median_ms])).toEqual([
            ["encode", `${CLIENT_NAME}'s Encoder`, 1.5],
            ["send", `${CLIENT_NAME}'s Encoder`, 0.25],
        ]);
        expect(cpu_scopes.every(({ lane }) => lane === "Main")).toBe(true);
    });

    it("are empty when no frame is left", () => {
        const profiler = profilerOf([clientFrame({ depth_ms: 1 })]);

        expect(profiler.statistics({ skip_frame_count: 1 })).toEqual({
            frame_count: 0,
            gpu_times: "none",
            frame: { median_ms: 0, min_ms: 0, max_ms: 0 },
            gpu: { median_ms: 0, min_ms: 0, max_ms: 0 },
            gpu_scopes: [],
            encoder_scopes: [],
            cpu_scopes: [],
        });
    });
});
