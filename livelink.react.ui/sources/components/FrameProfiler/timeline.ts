//------------------------------------------------------------------------------
import type { FrameProfileLayout, FrameProfileSample } from "@3dverse/livelink";

//------------------------------------------------------------------------------
const NS_PER_MS = 1e6;

/**
 * The rows of the GPU track, from the command buffers down to the nodes of their graphs.
 */
const GPU_ROW = { command_buffer: 0, command_buffer_scope: 1, graph: 2, node: 3 } as const;
const GPU_ROW_COUNT = 4;

/**
 * The renderer's CPU scopes that do no work: waiting for the GPU to finish, and sleeping to hold
 * the frame rate.
 */
const IDLE_SCOPE_NAMES = ["wait for the GPU", "pacing"];

/**
 * The renderer's first CPU scope is the frame.
 */
const FRAME_SCOPE_INDEX = 0;

//------------------------------------------------------------------------------
/**
 * A frame measured, with the layout its indices refer to.
 */
export type ProfiledFrame = { layout: FrameProfileLayout; sample: FrameProfileSample };

/**
 * Something that ran during a frame, placed on the frame's timeline.
 */
export type Span = {
    track: "cpu" | "gpu";
    row: number;

    /**
     * In milliseconds from the start of the frame.
     */
    start_ms: number;
    duration_ms: number;

    name: string;

    /**
     * What the span is, and what it did besides taking time.
     */
    detail: string;
};

/**
 * A frame as a flame chart draws it.
 */
export type FrameTimeline = {
    spans: Array<Span>;
    cpu_row_count: number;
    gpu_row_count: number;

    /**
     * The range the spans cover, in milliseconds from the start of the frame. GPU work measured in
     * an earlier frame starts before 0.
     */
    start_ms: number;
    end_ms: number;
};

/**
 * A render graph node over the frames kept.
 */
export type NodeCost = {
    key: string;
    graph: string;
    node: string;
    median_ms: number;
    max_ms: number;
    draw_call_count: number;
};

/**
 * A CPU scope of the renderer over the frames kept.
 */
export type CpuScopeCost = {
    key: string;
    scope: string;

    /**
     * The scope it runs in, empty for the frame.
     */
    parent: string;

    /**
     * The median time of the scope without the scopes running in it.
     */
    self_median_ms: number;

    /**
     * The median time of the scope with the scopes running in it.
     */
    total_median_ms: number;

    run_count: number;
};

//------------------------------------------------------------------------------
function toMs({ layout }: ProfiledFrame, ticks: number): number {
    return (ticks * layout.ns_per_tick) / NS_PER_MS;
}

//------------------------------------------------------------------------------
function isIdle(layout: FrameProfileLayout, index: number): boolean {
    return IDLE_SCOPE_NAMES.includes(layout.cpu_scopes[index].name);
}

//------------------------------------------------------------------------------
/**
 * The time the renderer's CPU spent on a frame, in milliseconds: its first scope is the frame.
 */
export function cpuFrameMs(frame: ProfiledFrame): number {
    return toMs(frame, frame.sample.cpu_scopes.find(scope => scope.index === FRAME_SCOPE_INDEX)?.duration ?? 0);
}

//------------------------------------------------------------------------------
/**
 * The part of a frame's CPU time the renderer spent idle, in milliseconds.
 */
export function cpuIdleMs(frame: ProfiledFrame): number {
    const { cpu_scopes } = frame.layout;
    const isCounted = (index: number): boolean => {
        // In the frame, and not in an idle scope already counted.
        let is_in_frame = false;
        for (let parent = cpu_scopes[index].parent; parent !== null; parent = cpu_scopes[parent].parent) {
            if (isIdle(frame.layout, parent)) {
                return false;
            }
            is_in_frame ||= parent === FRAME_SCOPE_INDEX;
        }
        return is_in_frame;
    };
    const ticks = frame.sample.cpu_scopes
        .filter(({ index }) => isIdle(frame.layout, index) && isCounted(index))
        .reduce((sum, { duration }) => sum + duration, 0);
    return toMs(frame, ticks);
}

//------------------------------------------------------------------------------
/**
 * The time the GPU spent on the command buffers of a frame, in milliseconds.
 */
export function gpuFrameMs(frame: ProfiledFrame): number {
    const ticks = frame.sample.gpu_command_buffers.reduce((sum, { scopes }) => {
        const last = scopes.at(-1);
        return last ? sum + last.start + last.duration - scopes[0].start : sum;
    }, 0);
    return toMs(frame, ticks);
}

//------------------------------------------------------------------------------
function median(values: Array<number>): number {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

//------------------------------------------------------------------------------
function graphLabel({ name, view_index }: FrameProfileLayout["gpu_graphs"][number]): string {
    return view_index < 0 ? name : `${name} (view ${view_index})`;
}

//------------------------------------------------------------------------------
/**
 * Place what ran during a frame on its timeline.
 *
 * The CPU's times count from the start of the frame. The GPU's are on its own clock: they are
 * placed so that its work ends when the renderer read its results, which is when it ended at the
 * latest.
 */
export function buildFrameTimeline(frame: ProfiledFrame): FrameTimeline {
    const { layout, sample } = frame;
    const spans: Array<Span> = [];

    // A parent comes before its children.
    const depths: Array<number> = [];
    for (const { parent } of layout.cpu_scopes) {
        depths.push(parent === null ? 0 : depths[parent] + 1);
    }
    for (const { index, start, duration, run_count } of sample.cpu_scopes) {
        spans.push({
            track: "cpu",
            row: depths[index],
            start_ms: toMs(frame, start),
            duration_ms: toMs(frame, duration),
            name: layout.cpu_scopes[index].name,
            detail: run_count > 1 ? `CPU scope, ${run_count} runs added, from the first` : "CPU scope",
        });
    }

    const blocks = [...sample.gpu_command_buffers, ...sample.gpu_graphs];
    const gpu_end = Math.max(
        0,
        ...blocks.flatMap(({ origin, scopes }) => scopes.map(scope => origin + scope.start + scope.duration)),
    );
    const onFrame = (gpu_ticks: number): number => toMs(frame, sample.gpu_read - (gpu_end - gpu_ticks));
    const pushBlock = ({
        origin,
        scopes,
        row,
        name,
        detail,
    }: {
        origin: number;
        scopes: Array<{ start: number; duration: number }>;
        row: number;
        name: string;
        detail: string;
    }): void => {
        const last = scopes.at(-1);
        if (!last) {
            return;
        }
        const start = origin + scopes[0].start;
        const duration = last.start + last.duration - scopes[0].start;
        spans.push({ track: "gpu", row, start_ms: onFrame(start), duration_ms: toMs(frame, duration), name, detail });
    };

    for (const { index, origin, scopes } of sample.gpu_command_buffers) {
        const command_buffer = layout.gpu_command_buffers[index];
        pushBlock({ origin, scopes, row: GPU_ROW.command_buffer, name: command_buffer.name, detail: "Command buffer" });
        for (const scope of scopes) {
            spans.push({
                track: "gpu",
                row: GPU_ROW.command_buffer_scope,
                start_ms: onFrame(origin + scope.start),
                duration_ms: toMs(frame, scope.duration),
                name: command_buffer.scopes[scope.index],
                detail: `Scope of ${command_buffer.name}`,
            });
        }
    }

    for (const { index, origin, scopes } of sample.gpu_graphs) {
        const graph = layout.gpu_graphs[index];
        const label = graphLabel(graph);
        pushBlock({ origin, scopes, row: GPU_ROW.graph, name: label, detail: "Render graph" });
        for (const node of scopes) {
            spans.push({
                track: "gpu",
                row: GPU_ROW.node,
                start_ms: onFrame(origin + node.start),
                duration_ms: toMs(frame, node.duration),
                name: graph.scopes[node.index],
                detail: `Node ${node.index} of ${label}, ${node.draw_call_count} draw calls, ${node.instance_count} instances`,
            });
        }
    }

    return {
        spans,
        cpu_row_count: Math.max(0, ...depths) + 1,
        gpu_row_count: GPU_ROW_COUNT,
        start_ms: Math.min(0, ...spans.map(span => span.start_ms)),
        end_ms: Math.max(cpuFrameMs(frame), ...spans.map(span => span.start_ms + span.duration_ms)),
    };
}

//------------------------------------------------------------------------------
/**
 * The costliest render graph nodes over frames, by their median time. A node is told by its index
 * in its graph, names repeating.
 */
export function costliestNodes({ frames, count }: { frames: Array<ProfiledFrame>; count: number }): Array<NodeCost> {
    const runs = new Map<string, { graph: string; node: string; ms: Array<number>; draw_calls: Array<number> }>();
    for (const frame of frames) {
        for (const { index, scopes } of frame.sample.gpu_graphs) {
            const graph = frame.layout.gpu_graphs[index];
            for (const node of scopes) {
                const key = `${graph.render_graph_id}:${graph.view_index}:${graph.name}:${node.index}`;
                const run = runs.get(key) ?? {
                    graph: graphLabel(graph),
                    node: graph.scopes[node.index],
                    ms: [],
                    draw_calls: [],
                };
                run.ms.push(toMs(frame, node.duration));
                run.draw_calls.push(node.draw_call_count);
                runs.set(key, run);
            }
        }
    }

    return [...runs.entries()]
        .map(([key, { graph, node, ms, draw_calls }]) => ({
            key,
            graph,
            node,
            median_ms: median(ms),
            max_ms: Math.max(...ms),
            draw_call_count: median(draw_calls),
        }))
        .sort((a, b) => b.median_ms - a.median_ms)
        .slice(0, count);
}

//------------------------------------------------------------------------------
/**
 * The costliest CPU scopes over frames, by the median of their own time: the scopes running in a
 * scope are counted apart, or the frame and what holds most of it would always come first. The
 * scopes doing no work are left out.
 */
export function costliestCpuScopes({
    frames,
    count,
}: {
    frames: Array<ProfiledFrame>;
    count: number;
}): Array<CpuScopeCost> {
    const runs = new Map<
        string,
        { scope: string; parent: string; self: Array<number>; total: Array<number>; run_counts: Array<number> }
    >();
    for (const frame of frames) {
        const { cpu_scopes } = frame.layout;
        const children_ticks = new Map<number, number>();
        for (const { index, duration } of frame.sample.cpu_scopes) {
            const { parent } = cpu_scopes[index];
            if (parent !== null) {
                children_ticks.set(parent, (children_ticks.get(parent) ?? 0) + duration);
            }
        }

        for (const { index, duration, run_count } of frame.sample.cpu_scopes) {
            if (isIdle(frame.layout, index)) {
                continue;
            }
            const { name, parent } = cpu_scopes[index];
            const parent_name = parent === null ? "" : cpu_scopes[parent].name;
            const key = `${parent_name}/${name}`;
            const run = runs.get(key) ?? { scope: name, parent: parent_name, self: [], total: [], run_counts: [] };
            run.self.push(toMs(frame, Math.max(0, duration - (children_ticks.get(index) ?? 0))));
            run.total.push(toMs(frame, duration));
            run.run_counts.push(run_count);
            runs.set(key, run);
        }
    }

    return [...runs.entries()]
        .map(([key, { scope, parent, self, total, run_counts }]) => ({
            key,
            scope,
            parent,
            self_median_ms: median(self),
            total_median_ms: median(total),
            run_count: median(run_counts),
        }))
        .sort((a, b) => b.self_median_ms - a.self_median_ms)
        .slice(0, count);
}
