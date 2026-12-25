//------------------------------------------------------------------------------
import type {
    FrameProfile,
    FrameProfileConsumer,
    FrameProfileLane,
    FrameProfileScope,
    UUID,
} from "@3dverse/livelink-agent";

/**
 * What the renderer ends the name of a client's encoder thread with.
 */
const ENCODER_LANE_SUFFIX = "'s Encoder";

/**
 * The decimals kept of a time in milliseconds: down to the renderer's tick of 100 nanoseconds.
 */
const MS_DECIMALS = 4;

/**
 * Half the renderer's tick, in milliseconds: what two times that are the same tick may differ by
 * once converted.
 */
const TIME_TOLERANCE_MS = 0.00005;

/**
 * The time something took over the frames measured, in milliseconds.
 */
export type DurationStatistics = { median_ms: number; min_ms: number; max_ms: number };

/**
 * A scope over the frames measured.
 */
export type ScopeProfile = DurationStatistics & {
    name: string;

    /**
     * The number of frames measured in which the scope ran.
     */
    frame_count: number;
};

/**
 * A scope of the GPU's work for the client over the frames measured, with the medians of what it
 * drew itself and the scopes running in it: a render graph holds its passes and its nodes. A node
 * and a pass are told by their index, names repeating; other scopes of the same name are apart, in
 * the order they ran.
 */
export type GpuScopeProfile = ScopeProfile & {
    kind: FrameProfileScope["kind"];

    /**
     * The index of a node in its render graph, or of a render pass.
     */
    index?: number;

    /**
     * The id of the render graph of a graph.
     */
    render_graph_id?: string;

    draw_call_count: number;
    instance_count: number;
    scopes: Array<GpuScopeProfile>;
};

/**
 * A scope of a thread of the renderer over the frames measured, its runs of a frame added.
 */
export type CpuScopeProfile = ScopeProfile & {
    /**
     * The thread the scope ran on.
     */
    lane: string;

    /**
     * The scope this one runs in, null when it runs in none.
     */
    parent: string | null;

    /**
     * The median of the times the scope ran in a frame.
     */
    run_count: number;
};

/**
 * What the renderer spent on the frames of a client.
 */
export type ProfileStatistics = {
    /**
     * The number of frames measured.
     */
    frame_count: number;

    /**
     * How the renderer places the GPU's times among the others: `calibrated` on the clock of its
     * threads, `estimated` taking the GPU's work to end when it read its results.
     */
    gpu_times: FrameProfile["gpu_times"];

    /**
     * The whole frames, each up to the start of the next one.
     */
    frame: DurationStatistics;

    /**
     * The GPU's work for the client.
     */
    gpu: DurationStatistics;

    /**
     * What that work is made of: the client's render graphs with their nodes, then what follows
     * them.
     */
    gpu_scopes: Array<GpuScopeProfile>;

    /**
     * The scopes of the thread encoding and sending the client's frames.
     */
    encoder_scopes: Array<CpuScopeProfile>;

    /**
     * The scopes of the renderer's other threads, the one starting the frames first.
     */
    cpu_scopes: Array<CpuScopeProfile>;
};

/**
 * A frame the renderer rendered for the client, with the scope of the GPU's work for it.
 */
type ClientFrame = { profile: FrameProfile; gpu_lane: FrameProfileLane; gpu_scope: number };

type ScopeIdentity = Pick<FrameProfileScope, "name" | "kind" | "index" | "render_graph_id"> & {
    lane: string;
    parent: string | null;
    parent_key: string | null;
};
type ScopeRun = { ms: number; run_count: number; draw_call_count: number; instance_count: number };

const NO_DURATION: DurationStatistics = { median_ms: 0, min_ms: 0, max_ms: 0 };

/**
 * Keeps, of the profile of every frame the renderer renders, the frames it rendered for a client,
 * and tells what it spent on them.
 *
 * The renderer profiles every client's frames, and renders one for a client capturing images only
 * when a capture asks: the frames of the client are those holding the GPU's work for it, a scope
 * the renderer names after the client and ends with its id.
 */
export class ClientFrameProfiler implements FrameProfileConsumer {
    readonly #client_id: UUID;

    #frames: Array<ClientFrame> = [];
    #has_received_frame = false;
    #onFrame: (() => void) | null = null;

    constructor({ client_id }: { client_id: UUID }) {
        this.#client_id = client_id;
    }

    /**
     * The number of frames of the client kept.
     */
    get frame_count(): number {
        return this.#frames.length;
    }

    /**
     * Whether the renderer sent the profile of a frame, of the client or not.
     */
    get has_received_frame(): boolean {
        return this.#has_received_frame;
    }

    /**
     *
     */
    consumeFrameProfile({ profile }: { profile: FrameProfile }): void {
        this.#has_received_frame = true;

        for (const gpu_lane of profile.lanes.filter(({ kind }) => kind === "gpu")) {
            const gpu_scope = gpu_lane.scopes.findIndex(({ kind, name }) => kind === "client" && this.#names({ name }));
            if (gpu_scope >= 0) {
                this.#frames.push({ profile, gpu_lane, gpu_scope });
                this.#onFrame?.();
                return;
            }
        }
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
            this.#onFrame = (): void => {
                has_come = true;
                resolve();
            };
        });

        return async () => {
            let timer: ReturnType<typeof setTimeout>;
            const late = new Promise<void>(resolve => (timer = setTimeout(resolve, timeout_ms)));
            await Promise.race([coming, late]).finally(() => clearTimeout(timer));
            this.#onFrame = null;
            return has_come;
        };
    }

    /**
     * What the renderer spent on the frames kept, past the first ones.
     */
    statistics({ skip_frame_count }: { skip_frame_count: number }): ProfileStatistics {
        const frames = this.#frames.slice(skip_frame_count);
        if (frames.length === 0) {
            return {
                frame_count: 0,
                gpu_times: "none",
                frame: NO_DURATION,
                gpu: NO_DURATION,
                gpu_scopes: [],
                encoder_scopes: [],
                cpu_scopes: [],
            };
        }

        const gpu_runs = new ScopeRuns();
        const encoder_runs = new ScopeRuns();
        const cpu_runs = new ScopeRuns();
        for (const { profile, gpu_lane, gpu_scope } of frames) {
            addScopesIn({ runs: gpu_runs, lane: gpu_lane, scope: gpu_scope });

            const isFrameLane = ({ id }: FrameProfileLane): boolean => id === profile.frame_lane_id;
            const cpu_lanes = profile.lanes.filter(({ kind }) => kind === "cpu");
            for (const lane of [...cpu_lanes.filter(isFrameLane), ...cpu_lanes.filter(lane => !isFrameLane(lane))]) {
                if (!lane.name.endsWith(ENCODER_LANE_SUFFIX)) {
                    addLaneScopes({ runs: cpu_runs, lane });
                } else if (this.#names({ name: lane.name.slice(0, -ENCODER_LANE_SUFFIX.length) })) {
                    addLaneScopes({ runs: encoder_runs, lane });
                }
            }

            gpu_runs.endFrame();
            encoder_runs.endFrame();
            cpu_runs.endFrame();
        }

        return {
            frame_count: frames.length,
            gpu_times: frames[frames.length - 1].profile.gpu_times,
            frame: durations(frames.map(({ profile }) => profile.duration)),
            gpu: durations(frames.map(({ gpu_lane, gpu_scope }) => gpu_lane.scopes[gpu_scope].duration)),
            gpu_scopes: gpuScopeProfiles({ runs: gpu_runs, parent_key: null }),
            encoder_scopes: cpuScopeProfiles(encoder_runs),
            cpu_scopes: cpuScopeProfiles(cpu_runs),
        };
    }

    /**
     * Whether a name the renderer gives is the client's: its user's name, then its id in brackets.
     */
    #names({ name }: { name: string }): boolean {
        return name.endsWith(` (${this.#client_id})`);
    }
}

/**
 * The runs of scopes over frames, the runs of a scope in a frame added, in the order the scopes
 * were first met.
 */
class ScopeRuns {
    readonly scopes = new Map<string, ScopeIdentity & { runs: Array<ScopeRun> }>();
    #frame = new Map<string, ScopeIdentity & ScopeRun>();

    /**
     *
     */
    add({
        key,
        identity,
        scope,
    }: {
        key: string;
        identity: ScopeIdentity;
        scope: Pick<FrameProfileScope, "duration" | "draw_call_count" | "instance_count">;
    }): void {
        const run = this.#frame.get(key) ?? { ...identity, ms: 0, run_count: 0, draw_call_count: 0, instance_count: 0 };
        run.ms += scope.duration;
        run.run_count++;
        run.draw_call_count += scope.draw_call_count;
        run.instance_count += scope.instance_count;
        this.#frame.set(key, run);
    }

    /**
     *
     */
    endFrame(): void {
        for (const [key, { ms, run_count, draw_call_count, instance_count, ...identity }] of this.#frame) {
            const run = { ms, run_count, draw_call_count, instance_count };
            const scope = this.scopes.get(key) ?? { ...identity, runs: [] };
            scope.runs.push(run);
            this.scopes.set(key, scope);
        }
        this.#frame = new Map();
    }
}

/**
 * The index, among the scopes of a lane, of the scope each one runs in: null for a scope running in
 * none, or in one that comes with a later frame.
 */
function scopeParents({ scopes }: Pick<FrameProfileLane, "scopes">): Array<number | null> {
    const parents = new Array<number | null>(scopes.length).fill(null);
    const order = scopes
        .map((_, index) => index)
        .sort((a, b) => scopes[a].start - scopes[b].start || scopes[a].depth - scopes[b].depth);

    // The last scope met at each depth.
    const last: Array<number | undefined> = [];
    for (const index of order) {
        const { depth, start } = scopes[index];
        const candidate = depth > 0 ? last[depth - 1] : undefined;
        if (candidate !== undefined) {
            const { start: parent_start, duration } = scopes[candidate];
            if (start <= parent_start + duration + TIME_TOLERANCE_MS) {
                parents[index] = candidate;
            }
        }
        last[depth] = index;
        last.length = depth + 1;
    }
    return parents;
}

/**
 * The scopes running in each scope of a lane, in the order they ran, under null those running in
 * none.
 */
function scopeChildren(lane: FrameProfileLane): Map<number | null, Array<number>> {
    const children = new Map<number | null, Array<number>>();
    scopeParents(lane).forEach((parent, index) => children.set(parent, [...(children.get(parent) ?? []), index]));
    for (const indices of children.values()) {
        indices.sort((a, b) => lane.scopes[a].start - lane.scopes[b].start);
    }
    return children;
}

/**
 * Add the scopes running in a scope of a lane, each apart: a node and a pass are told by their
 * index, the other scopes of the same name running in the same scope by their order.
 */
function addScopesIn({ runs, lane, scope }: { runs: ScopeRuns; lane: FrameProfileLane; scope: number }): void {
    const children = scopeChildren(lane);
    const add = ({ parent, parent_key }: { parent: number; parent_key: string | null }): void => {
        const met = new Map<string, number>();
        for (const index of children.get(parent) ?? []) {
            const { name, kind, index: scope_index, render_graph_id } = lane.scopes[index];
            const place = scope_index === null ? name : `${kind} ${scope_index}`;
            const rank = met.get(place) ?? 0;
            met.set(place, rank + 1);

            const key = `${parent_key ?? ""}/${place}#${rank}`;
            const identity = {
                name,
                kind,
                index: scope_index,
                render_graph_id,
                lane: lane.name,
                parent: lane.scopes[parent].name,
                parent_key,
            };
            runs.add({ key, identity, scope: lane.scopes[index] });
            add({ parent: index, parent_key: key });
        }
    };
    add({ parent: scope, parent_key: null });
}

/**
 * Add the scopes of a lane, those of the same name running in the same scopes together.
 */
function addLaneScopes({ runs, lane }: { runs: ScopeRuns; lane: FrameProfileLane }): void {
    const children = scopeChildren(lane);
    const add = ({ parent, parent_key }: { parent: number | null; parent_key: string | null }): void => {
        for (const index of children.get(parent) ?? []) {
            const { name, kind, index: scope_index, render_graph_id } = lane.scopes[index];
            const key = `${parent_key ?? lane.name}/${name}`;
            const identity = {
                name,
                kind,
                index: scope_index,
                render_graph_id,
                lane: lane.name,
                parent: parent === null ? null : lane.scopes[parent].name,
                parent_key,
            };
            runs.add({ key, identity, scope: lane.scopes[index] });
            add({ parent: index, parent_key: key });
        }
    };
    add({ parent: null, parent_key: null });
}

/**
 *
 */
function scopeProfile({ name, runs }: { name: string; runs: Array<ScopeRun> }): ScopeProfile {
    return { name, frame_count: runs.length, ...durations(runs.map(({ ms }) => ms)) };
}

/**
 * The scopes running in a scope, null for the scope they were added in, each with its own.
 */
function gpuScopeProfiles({
    runs,
    parent_key,
}: {
    runs: ScopeRuns;
    parent_key: string | null;
}): Array<GpuScopeProfile> {
    return [...runs.scopes.entries()]
        .filter(([, scope]) => scope.parent_key === parent_key)
        .map(([key, scope]) => ({
            ...scopeProfile(scope),
            kind: scope.kind,
            ...(scope.index !== null && { index: scope.index }),
            ...(scope.render_graph_id !== null && { render_graph_id: scope.render_graph_id }),
            draw_call_count: median(scope.runs.map(run => run.draw_call_count)),
            instance_count: median(scope.runs.map(run => run.instance_count)),
            scopes: gpuScopeProfiles({ runs, parent_key: key }),
        }));
}

/**
 *
 */
function cpuScopeProfiles(runs: ScopeRuns): Array<CpuScopeProfile> {
    return [...runs.scopes.values()].map(scope => ({
        ...scopeProfile(scope),
        lane: scope.lane,
        parent: scope.parent,
        run_count: median(scope.runs.map(run => run.run_count)),
    }));
}

/**
 *
 */
function durations(ms: Array<number>): DurationStatistics {
    return { median_ms: rounded(median(ms)), min_ms: rounded(Math.min(...ms)), max_ms: rounded(Math.max(...ms)) };
}

/**
 *
 */
function rounded(ms: number): number {
    return Number(ms.toFixed(MS_DECIMALS));
}

/**
 *
 */
function median(values: Array<number>): number {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
