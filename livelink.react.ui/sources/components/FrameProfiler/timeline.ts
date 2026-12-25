//------------------------------------------------------------------------------
import type { FrameProfile, FrameProfileLane, FrameProfileScope } from "@3dverse/livelink";

//------------------------------------------------------------------------------
/**
 * The renderer's scopes that do no work: waiting for the GPU or for the encoder to finish, and
 * sleeping to hold the frame rate.
 */
const IDLE_SCOPE_NAMES = ["wait for the GPU", "wait for the encoder", "pacing"];

/**
 * Half the renderer's tick of 100 nanoseconds, in milliseconds: what two times that are the same
 * tick may differ by once converted.
 */
const TIME_TOLERANCE_MS = 0.00005;

//------------------------------------------------------------------------------
/**
 * Something that ran during a frame, placed on the frame's timeline.
 */
export type Span = {
    kind: FrameProfileLane["kind"];

    /**
     * The row of the span among all the tracks' rows.
     */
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
 * A lane of a frame as a flame chart draws it: a thread of the renderer, or its GPU.
 */
export type Track = {
    kind: FrameProfileLane["kind"];
    label: string;

    /**
     * The first of the track's rows, among all the tracks' rows.
     */
    first_row: number;
    row_count: number;
};

/**
 * A frame as a flame chart draws it.
 */
export type FrameTimeline = {
    /**
     * The thread starting the frames first, then the other threads, then the GPU.
     */
    tracks: Array<Track>;
    spans: Array<Span>;

    /**
     * The range the spans cover, in milliseconds from the start of the frame. A scope that started
     * in an earlier frame starts before 0.
     */
    start_ms: number;
    end_ms: number;
};

/**
 * A scope of the GPU's work no other scope runs in, over the frames kept.
 */
export type GpuScopeCost = {
    key: string;
    scope: string;

    /**
     * The index of a node in its render graph, or of a render pass, null for another scope.
     */
    index: number | null;

    /**
     * The scope it runs in, empty when it runs in none.
     */
    parent: string;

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
     * The scope it runs in, empty when it runs in none.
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
function isIdle({ name }: FrameProfileScope): boolean {
    return IDLE_SCOPE_NAMES.includes(name);
}

//------------------------------------------------------------------------------
function median(values: Array<number>): number {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

//------------------------------------------------------------------------------
function labelOf({ kind, name, id }: FrameProfileLane): string {
    return name || (kind === "gpu" ? "GPU" : `Thread ${id}`);
}

//------------------------------------------------------------------------------
/**
 * The index, among the scopes of a lane, of the scope each one runs in: null for a scope running in
 * none, or in one that comes with a later frame.
 */
export function scopeParents({ scopes }: Pick<FrameProfileLane, "scopes">): Array<number | null> {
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

//------------------------------------------------------------------------------
/**
 * The part of a frame the thread starting the frames spent idle, in milliseconds.
 */
export function cpuIdleMs(frame: FrameProfile): number {
    const lane = frame.lanes.find(({ id }) => id === frame.frame_lane_id);
    if (!lane) {
        return 0;
    }

    // An idle scope running in another is counted with it.
    const parents = scopeParents(lane);
    const isInIdle = (index: number): boolean => {
        for (let parent = parents[index]; parent !== null; parent = parents[parent]) {
            if (isIdle(lane.scopes[parent])) {
                return true;
            }
        }
        return false;
    };
    return lane.scopes
        .filter((scope, index) => isIdle(scope) && !isInIdle(index))
        .reduce((sum, { duration }) => sum + duration, 0);
}

//------------------------------------------------------------------------------
/**
 * The time the GPU spent on a frame, in milliseconds: its scopes running in no other.
 */
export function gpuFrameMs(frame: FrameProfile): number {
    return frame.lanes
        .filter(({ kind }) => kind === "gpu")
        .flatMap(({ scopes }) => scopes)
        .filter(({ depth }) => depth === 0)
        .reduce((sum, { duration }) => sum + duration, 0);
}

//------------------------------------------------------------------------------
function detailOf({ lane, scope }: { lane: FrameProfileLane; scope: FrameProfileScope }): string {
    if (lane.kind === "cpu") {
        return `CPU scope of ${labelOf(lane)}`;
    }
    const what = scope.index === null ? "GPU scope" : `${scope.kind} ${scope.index}`;
    return scope.draw_call_count > 0
        ? `${what}, ${scope.draw_call_count} draw calls, ${scope.instance_count} instances`
        : what;
}

//------------------------------------------------------------------------------
/**
 * What tells a scope from the others running in the same scope: the index of a node or a pass,
 * their names repeating, the name of any other scope.
 */
function placeOf({ name, kind, index }: FrameProfileScope): string {
    return index === null ? name : `${kind} ${index}`;
}

//------------------------------------------------------------------------------
/**
 * Place what ran during a frame on its timeline: a track per lane something ran on, a row per
 * depth of its scopes.
 */
export function buildFrameTimeline(frame: FrameProfile): FrameTimeline {
    const isFrameLane = ({ id }: FrameProfileLane): boolean => id === frame.frame_lane_id;
    const lanes = frame.lanes.filter(({ scopes }) => scopes.length > 0);
    const ordered = [
        ...lanes.filter(lane => isFrameLane(lane)),
        ...lanes.filter(lane => lane.kind === "cpu" && !isFrameLane(lane)),
        ...lanes.filter(lane => lane.kind === "gpu" && !isFrameLane(lane)),
    ];

    const tracks: Array<Track> = [];
    const spans: Array<Span> = [];
    let first_row = 0;
    for (const lane of ordered) {
        const row_count = Math.max(...lane.scopes.map(({ depth }) => depth)) + 1;
        tracks.push({ kind: lane.kind, label: labelOf(lane), first_row, row_count });
        for (const scope of lane.scopes) {
            spans.push({
                kind: lane.kind,
                row: first_row + scope.depth,
                start_ms: scope.start,
                duration_ms: scope.duration,
                name: scope.name,
                detail: detailOf({ lane, scope }),
            });
        }
        first_row += row_count;
    }

    return {
        tracks,
        spans,
        start_ms: Math.min(0, ...spans.map(span => span.start_ms)),
        end_ms: Math.max(frame.duration, ...spans.map(span => span.start_ms + span.duration_ms)),
    };
}

//------------------------------------------------------------------------------
/**
 * The scopes a scope runs in, the outermost first.
 */
function pathOf({
    scopes,
    parents,
    index,
}: {
    scopes: Array<FrameProfileScope>;
    parents: Array<number | null>;
    index: number;
}): Array<FrameProfileScope> {
    const path: Array<FrameProfileScope> = [];
    for (let parent = parents[index]; parent !== null; parent = parents[parent]) {
        path.unshift(scopes[parent]);
    }
    return path;
}

//------------------------------------------------------------------------------
/**
 * The costliest scopes of the GPU's work over frames, by their median time: the scopes no other
 * runs in, such as the nodes of a render graph. A node is told by its index, names repeating; other
 * scopes of the same name running in the same scopes are told apart by their order in the frame.
 */
export function costliestGpuScopes({
    frames,
    count,
}: {
    frames: Array<FrameProfile>;
    count: number;
}): Array<GpuScopeCost> {
    const runs = new Map<
        string,
        { scope: string; index: number | null; parent: string; ms: Array<number>; draw_calls: Array<number> }
    >();
    for (const frame of frames) {
        for (const lane of frame.lanes.filter(({ kind }) => kind === "gpu")) {
            const parents = scopeParents(lane);
            const has_children = new Set(parents);
            const met = new Map<string, number>();
            lane.scopes
                .map((scope, index) => ({ scope, index }))
                .filter(({ index }) => !has_children.has(index))
                .sort((a, b) => a.scope.start - b.scope.start)
                .forEach(({ scope, index }) => {
                    const path = pathOf({ scopes: lane.scopes, parents, index });
                    const place = [lane.name, ...path.map(placeOf), placeOf(scope)].join("/");
                    const rank = met.get(place) ?? 0;
                    met.set(place, rank + 1);

                    const key = `${place}#${rank}`;
                    const run = runs.get(key) ?? {
                        scope: scope.name,
                        index: scope.index,
                        parent: path.at(-1)?.name ?? "",
                        ms: [],
                        draw_calls: [],
                    };
                    run.ms.push(scope.duration);
                    run.draw_calls.push(scope.draw_call_count);
                    runs.set(key, run);
                });
        }
    }

    return [...runs.entries()]
        .map(([key, { scope, index, parent, ms, draw_calls }]) => ({
            key,
            scope,
            index,
            parent,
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
 * scope are counted apart, or what holds most of the frame would always come first. The runs of a
 * scope in a frame are added, whatever the thread. The scopes doing no work are left out.
 */
export function costliestCpuScopes({
    frames,
    count,
}: {
    frames: Array<FrameProfile>;
    count: number;
}): Array<CpuScopeCost> {
    const runs = new Map<
        string,
        { scope: string; parent: string; self: Array<number>; total: Array<number>; run_counts: Array<number> }
    >();
    for (const frame of frames) {
        const in_frame = new Map<
            string,
            { scope: string; parent: string; self: number; total: number; runs: number }
        >();
        for (const lane of frame.lanes.filter(({ kind }) => kind === "cpu")) {
            const parents = scopeParents(lane);
            const children_ms = new Map<number, number>();
            parents.forEach((parent, index) => {
                if (parent !== null) {
                    children_ms.set(parent, (children_ms.get(parent) ?? 0) + lane.scopes[index].duration);
                }
            });

            lane.scopes.forEach((scope, index) => {
                if (isIdle(scope)) {
                    return;
                }
                const parent = parents[index] === null ? "" : lane.scopes[parents[index]].name;
                const key = `${parent}/${scope.name}`;
                const run = in_frame.get(key) ?? { scope: scope.name, parent, self: 0, total: 0, runs: 0 };
                run.self += Math.max(0, scope.duration - (children_ms.get(index) ?? 0));
                run.total += scope.duration;
                run.runs++;
                in_frame.set(key, run);
            });
        }

        for (const [key, { scope, parent, self, total, runs: run_count }] of in_frame) {
            const run = runs.get(key) ?? { scope, parent, self: [], total: [], run_counts: [] };
            run.self.push(self);
            run.total.push(total);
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
