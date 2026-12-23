import { describe, expect, it } from "vitest";

import { ClientFrameProfiler } from "../sources/FrameProfiler";
import { CLIENT_ID } from "./fakes";
import { LAYOUT, RENDER_GRAPH_ID, clientSample, otherClientSample } from "./profile";

//------------------------------------------------------------------------------
function profilerOf(samples: Array<ReturnType<typeof clientSample>>): ClientFrameProfiler {
    const profiler = new ClientFrameProfiler({ client_id: CLIENT_ID });
    profiler.consumeFrameProfileLayout({ layout: LAYOUT });
    for (const sample of samples) {
        profiler.consumeFrameProfileSample({ sample });
    }
    return profiler;
}

//------------------------------------------------------------------------------
describe("the frames kept", () => {
    it("are those the client's command buffer ran in", () => {
        const profiler = profilerOf([otherClientSample(), clientSample({ depth_ms: 1 }), otherClientSample()]);

        expect(profiler.frame_count).toBe(1);
    });

    it("leave out a sample of another version than the layout's", () => {
        const profiler = profilerOf([clientSample({ depth_ms: 1, layout_version: LAYOUT.version + 1 })]);

        expect(profiler.frame_count).toBe(0);
    });

    it("leave out a sample received before any layout", () => {
        const profiler = new ClientFrameProfiler({ client_id: CLIENT_ID });

        profiler.consumeFrameProfileSample({ sample: clientSample({ depth_ms: 1 }) });

        expect(profiler.frame_count).toBe(0);
        expect(profiler.has_received_layout).toBe(false);
    });

    it("are dropped when the layout is replaced, their indices holding no longer", () => {
        const profiler = profilerOf([clientSample({ depth_ms: 1 })]);

        profiler.consumeFrameProfileLayout({ layout: { ...LAYOUT, version: LAYOUT.version + 1 } });

        expect(profiler.frame_count).toBe(0);
    });
});

//------------------------------------------------------------------------------
describe("the statistics", () => {
    it("give the median, the minimum and the maximum of each node of the client's graph, in milliseconds", () => {
        const profiler = profilerOf([
            clientSample({ depth_ms: 3 }),
            clientSample({ depth_ms: 1 }),
            clientSample({ depth_ms: 2 }),
        ]);

        const { frame_count, graphs } = profiler.statistics({ skip_frame_count: 0 });

        expect(frame_count).toBe(3);
        expect(graphs).toHaveLength(1);
        expect(graphs[0]).toMatchObject({
            name: "livelink-mcp camera",
            render_graph_id: RENDER_GRAPH_ID,
            view_index: 1,
            total: { median_ms: 2.5, min_ms: 1.5, max_ms: 3.5 },
        });
        expect(graphs[0].nodes[0]).toEqual({
            index: 0,
            name: "depth",
            frame_count: 3,
            median_ms: 2,
            min_ms: 1,
            max_ms: 3,
            draw_call_count: 4,
            instance_count: 8,
        });
    });

    it("leave out the graphs of the other clients, which start outside the client's command buffer", () => {
        const profiler = profilerOf([clientSample({ depth_ms: 1 })]);

        const { graphs } = profiler.statistics({ skip_frame_count: 0 });

        expect(graphs.map(graph => graph.name)).toEqual(["livelink-mcp camera"]);
    });

    it("tell nodes of the same name apart by their index, and in how many frames each ran", () => {
        const profiler = profilerOf([
            clientSample({ depth_ms: 1, second_mipmap_ms: 0.25 }),
            clientSample({ depth_ms: 1 }),
        ]);

        const { graphs } = profiler.statistics({ skip_frame_count: 0 });

        expect(graphs[0].nodes.map(({ index, name, frame_count, median_ms }) => [index, name, frame_count, median_ms]))
            // prettier-ignore
            .toEqual([
                [0, "depth", 2, 1],
                [1, "Mipmap", 2, 0.5],
                [2, "Mipmap", 1, 0.25],
            ]);
    });

    it("take the mean of the two middle values as the median of an even number of frames", () => {
        const profiler = profilerOf([clientSample({ depth_ms: 1 }), clientSample({ depth_ms: 4 })]);

        expect(profiler.statistics({ skip_frame_count: 0 }).graphs[0].nodes[0].median_ms).toBe(2.5);
    });

    it("leave out the first frames, which carry warm-up", () => {
        const profiler = profilerOf([
            clientSample({ depth_ms: 64 }),
            clientSample({ depth_ms: 1 }),
            clientSample({ depth_ms: 1 }),
        ]);

        const { frame_count, graphs } = profiler.statistics({ skip_frame_count: 1 });

        expect(frame_count).toBe(2);
        expect(graphs[0].nodes[0].max_ms).toBe(1);
    });

    it("give the scopes of the client's command buffer", () => {
        const profiler = profilerOf([clientSample({ depth_ms: 1 })]);

        const { command_buffer_scopes } = profiler.statistics({ skip_frame_count: 0 });

        expect(command_buffer_scopes).toEqual([
            { index: 0, name: "graphs", frame_count: 1, median_ms: 1.51, min_ms: 1.51, max_ms: 1.51 },
            { index: 1, name: "composite", frame_count: 1, median_ms: 0.1, min_ms: 0.1, max_ms: 0.1 },
        ]);
    });

    it("give the CPU scopes that ran, with their parent and their runs", () => {
        const profiler = profilerOf([
            clientSample({ depth_ms: 1, frame_ms: 10 }),
            clientSample({ depth_ms: 1, frame_ms: 30 }),
            clientSample({ depth_ms: 1, frame_ms: 20 }),
        ]);

        const { cpu_scopes } = profiler.statistics({ skip_frame_count: 0 });

        expect(cpu_scopes).toEqual([
            {
                index: 0,
                name: "frame",
                parent: null,
                frame_count: 3,
                median_ms: 20,
                min_ms: 10,
                max_ms: 30,
                run_count: 1,
            },
            { index: 2, name: "render", parent: 0, frame_count: 3, median_ms: 2, min_ms: 2, max_ms: 2, run_count: 3 },
        ]);
    });

    it("are empty when no frame is left", () => {
        const profiler = profilerOf([clientSample({ depth_ms: 1 })]);

        expect(profiler.statistics({ skip_frame_count: 1 })).toEqual({
            frame_count: 0,
            graphs: [],
            command_buffer_scopes: [],
            cpu_scopes: [],
        });
    });
});
