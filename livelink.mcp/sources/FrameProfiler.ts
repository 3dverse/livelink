//------------------------------------------------------------------------------
import type { FrameProfileConsumer, FrameProfileLayout, FrameProfileSample, UUID } from "@3dverse/livelink-agent";

/**
 * The scope of a command buffer its render graphs run in.
 */
const GRAPHS_SCOPE = "graphs";

const NS_PER_MS = 1e6;

/**
 * The decimals kept of a time in milliseconds: down to the renderer's tick of 100 nanoseconds.
 */
const MS_DECIMALS = 4;

/**
 * The time something took over the frames measured, in milliseconds.
 */
export type DurationStatistics = { median_ms: number; min_ms: number; max_ms: number };

/**
 * A scope over the frames measured.
 */
export type ScopeProfile = DurationStatistics & {
    /**
     * The index of the scope in its list, which tells apart scopes of the same name.
     */
    index: number;
    name: string;

    /**
     * The number of frames measured in which the scope ran.
     */
    frame_count: number;
};

/**
 * A node of a render graph over the frames measured, with the medians of what it drew.
 */
export type NodeProfile = ScopeProfile & { draw_call_count: number; instance_count: number };

/**
 * A CPU scope of the renderer over the frames measured.
 */
export type CpuScopeProfile = ScopeProfile & {
    /**
     * The index of the scope this one runs in, null for the frame.
     */
    parent: number | null;

    /**
     * The median of the times the scope ran in a frame.
     */
    run_count: number;
};

/**
 * A render graph of the client over the frames measured.
 */
export type GraphProfile = {
    name: string;
    render_graph_id: UUID;
    view_index: number;

    /**
     * The time of its nodes added, per frame.
     */
    total: DurationStatistics;

    /**
     * The nodes that ran, in the order of the graph.
     */
    nodes: Array<NodeProfile>;
};

/**
 * What the renderer spent on the frames of a client.
 */
export type FrameProfile = {
    /**
     * The number of frames measured.
     */
    frame_count: number;

    /**
     * The client's render graphs, on the GPU.
     */
    graphs: Array<GraphProfile>;

    /**
     * The scopes of the client's command buffer, on the GPU: its graphs, then what follows them.
     */
    command_buffer_scopes: Array<ScopeProfile>;

    /**
     * The renderer's CPU scopes, the first being the whole frame.
     */
    cpu_scopes: Array<CpuScopeProfile>;
};

type GpuBlock<Key extends "gpu_command_buffers" | "gpu_graphs"> = FrameProfileSample[Key][number];

/**
 * A frame the renderer rendered for the client.
 */
type ClientSample = {
    sample: FrameProfileSample;
    command_buffer: GpuBlock<"gpu_command_buffers">;
    graphs: Array<GpuBlock<"gpu_graphs">>;
};

/**
 * Keeps, of the profile of every frame the renderer renders, the frames it rendered for a client,
 * and tells what it spent on them.
 *
 * The renderer profiles every client's frames, and renders one for a client capturing images only
 * when a capture asks: the frames of the client are those its command buffer ran in. Its graphs
 * are those starting while the command buffer runs its graphs, which the profile does not tell
 * otherwise.
 */
export class ClientFrameProfiler implements FrameProfileConsumer {
    readonly #client_id: UUID;

    #layout: FrameProfileLayout | null = null;
    #samples: Array<ClientSample> = [];
    #has_received_layout = false;
    #onSample: (() => void) | null = null;

    constructor({ client_id }: { client_id: UUID }) {
        this.#client_id = client_id;
    }

    /**
     * The number of frames of the client kept.
     */
    get frame_count(): number {
        return this.#samples.length;
    }

    /**
     * Whether the renderer sent anything.
     */
    get has_received_layout(): boolean {
        return this.#has_received_layout;
    }

    /**
     * The frames kept were measured against the layout replaced, whose indices no longer hold:
     * they are dropped.
     */
    consumeFrameProfileLayout({ layout }: { layout: FrameProfileLayout }): void {
        this.#layout = layout;
        this.#samples = [];
        this.#has_received_layout = true;
    }

    /**
     *
     */
    consumeFrameProfileSample({ sample }: { sample: FrameProfileSample }): void {
        const layout = this.#layout;
        if (layout === null || sample.layout_version !== layout.version) {
            return;
        }

        const command_buffer_index = layout.gpu_command_buffers.findIndex(
            command_buffer => command_buffer.client_id === this.#client_id,
        );
        const command_buffer = sample.gpu_command_buffers.find(block => block.index === command_buffer_index);
        if (command_buffer === undefined) {
            return;
        }

        const graphs_scope_index = layout.gpu_command_buffers[command_buffer_index].scopes.indexOf(GRAPHS_SCOPE);
        const graphs_scope = command_buffer.scopes.find(scope => scope.index === graphs_scope_index);
        const graphs_start = command_buffer.origin + (graphs_scope?.start ?? 0);
        const graphs_end = graphs_start + (graphs_scope?.duration ?? 0);
        const graphs = sample.gpu_graphs.filter(graph => {
            if (graph.scopes.length === 0) {
                return false;
            }
            const start = graph.origin + graph.scopes[0].start;
            return start >= graphs_start && start <= graphs_end;
        });

        this.#samples.push({ sample, command_buffer, graphs });
        this.#onSample?.();
    }

    /**
     * Wait for the next frame of the client, for a time: the profile of a frame arrives apart from
     * its image.
     *
     * @returns A function to call once the frame was asked, answering whether it came.
     */
    expectFrame({ timeout_ms }: { timeout_ms: number }): () => Promise<boolean> {
        let has_come = false;
        const coming = new Promise<void>(resolve => {
            this.#onSample = (): void => {
                has_come = true;
                resolve();
            };
        });

        return async () => {
            let timer: ReturnType<typeof setTimeout>;
            const late = new Promise<void>(resolve => (timer = setTimeout(resolve, timeout_ms)));
            await Promise.race([coming, late]).finally(() => clearTimeout(timer));
            this.#onSample = null;
            return has_come;
        };
    }

    /**
     * What the renderer spent on the frames kept, past the first ones.
     */
    statistics({ skip_frame_count }: { skip_frame_count: number }): FrameProfile {
        const layout = this.#layout;
        const samples = this.#samples.slice(skip_frame_count);
        if (layout === null || samples.length === 0) {
            return { frame_count: 0, graphs: [], command_buffer_scopes: [], cpu_scopes: [] };
        }

        const toMs = (ticks: number): number => Number(((ticks * layout.ns_per_tick) / NS_PER_MS).toFixed(MS_DECIMALS));
        const durations = (ticks: Array<number>): DurationStatistics => ({
            median_ms: toMs(median(ticks)),
            min_ms: toMs(Math.min(...ticks)),
            max_ms: toMs(Math.max(...ticks)),
        });

        const command_buffer_index = samples[0].command_buffer.index;
        const command_buffer_scopes = scopeProfiles({
            names: layout.gpu_command_buffers[command_buffer_index].scopes,
            frames: samples.map(({ command_buffer }) => command_buffer.scopes),
            profileOf: ({ runs }) => durations(runs.map(run => run.duration)),
        });

        const graph_indices = [...new Set(samples.flatMap(({ graphs }) => graphs.map(graph => graph.index)))];
        const graphs = graph_indices
            .sort((a, b) => a - b)
            .map(graph_index => {
                const { name, render_graph_id, view_index, scopes } = layout.gpu_graphs[graph_index];
                const frames = samples.flatMap(sample =>
                    sample.graphs.filter(graph => graph.index === graph_index).map(graph => graph.scopes),
                );
                const total = durations(frames.map(nodes => nodes.reduce((sum, node) => sum + node.duration, 0)));
                const nodes = scopeProfiles({
                    names: scopes,
                    frames,
                    profileOf: ({ runs }) => ({
                        ...durations(runs.map(run => run.duration)),
                        draw_call_count: median(runs.map(run => run.draw_call_count)),
                        instance_count: median(runs.map(run => run.instance_count)),
                    }),
                });
                return { name, render_graph_id, view_index, total, nodes };
            });

        const cpu_scopes = scopeProfiles({
            names: layout.cpu_scopes.map(scope => scope.name),
            frames: samples.map(({ sample }) => sample.cpu_scopes),
            profileOf: ({ index, runs }) => ({
                parent: layout.cpu_scopes[index].parent,
                ...durations(runs.map(run => run.duration)),
                run_count: median(runs.map(run => run.run_count)),
            }),
        });

        return { frame_count: samples.length, graphs, command_buffer_scopes, cpu_scopes };
    }
}

/**
 * The profile of each scope that ran in a frame at least, from its runs over the frames.
 */
function scopeProfiles<Run extends { index: number }, Profile>({
    names,
    frames,
    profileOf,
}: {
    names: Array<string>;
    frames: Array<Array<Run>>;
    profileOf: ({ index, runs }: { index: number; runs: Array<Run> }) => Profile;
}): Array<{ index: number; name: string; frame_count: number } & Profile> {
    const runs_by_index = new Map<number, Array<Run>>();
    for (const run of frames.flat()) {
        runs_by_index.set(run.index, [...(runs_by_index.get(run.index) ?? []), run]);
    }

    return [...runs_by_index.entries()]
        .sort(([a], [b]) => a - b)
        .map(([index, runs]) => ({
            index,
            name: names[index],
            frame_count: runs.length,
            ...profileOf({ index, runs }),
        }));
}

/**
 *
 */
function median(values: Array<number>): number {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
