//------------------------------------------------------------------------------
import React, { useCallback, useContext, useEffect, useRef, useState } from "react";
import type { FrameProfile, FrameProfileConsumer } from "@3dverse/livelink";
import { LivelinkContext } from "@3dverse/livelink-react";

//------------------------------------------------------------------------------
import styles from "./style.module.css";
import {
    buildFrameTimeline,
    costliestCpuScopes,
    costliestGpuScopes,
    cpuIdleMs,
    gpuFrameMs,
    type CpuScopeCost,
    type FrameTimeline,
    type GpuScopeCost,
    type Span,
} from "./timeline";

//------------------------------------------------------------------------------
const DEFAULT_HISTORY_LENGTH = 240;
const COSTLIEST_GPU_SCOPE_COUNT = 10;
const COSTLIEST_CPU_SCOPE_COUNT = 10;
const SUMMARY_PERIOD_MS = 250;

/**
 * The frame times the history graph marks: 60 and 30 frames per second.
 */
const FRAME_BUDGETS_MS = [1000 / 60, 1000 / 30];

const HISTORY_HEIGHT = 64;
const HISTORY_GPU_BAR_RATIO = 0.5;
const HISTORY_IDLE_ALPHA = 0.35;
const HISTORY_HEADROOM = 1.1;

const AXIS_HEIGHT = 18;
const TRACK_LABEL_HEIGHT = 16;
const TRACK_GAP = 12;
const ROW_HEIGHT = 18;
const ROW_GAP = 1;
const MIN_SPAN_WIDTH = 1;
const MIN_LABELLED_SPAN_WIDTH = 24;
const SPAN_LABEL_PADDING = 4;
const AXIS_TICK_SPACING = 90;
const AXIS_TICK_STEPS = [1, 2, 5];

const ZOOM_STEP = 1.15;
const MIN_VIEW_MS = 0.0005;
const TOOLTIP_OFFSET = 12;
const DIMMED_FRAME_ALPHA = 0.45;
const DIMMED_SPAN_ALPHA = 0.7;
const BUDGET_LINE_DASH = [4, 4];

/**
 * The smallest size a floating profiler is resized to, and what stays in its parent when moved.
 */
const MIN_PANEL_WIDTH = 360;
const MIN_PANEL_HEIGHT = 140;
const PANEL_GRAB_MARGIN = 48;

const HUE_COUNT = 360;
const HASH_MULTIPLIER = 31;
const SPAN_COLORS = { cpu: { saturation: 38, lightness: 44 }, gpu: { saturation: 55, lightness: 40 } };
const FONT = "11px ui-sans-serif, sans-serif";

//------------------------------------------------------------------------------
type View = { start_ms: number; end_ms: number };
type Geometry = { left: number; top: number; width: number; height: number };
type PanelDrag = { kind: "move" | "resize"; x: number; y: number; geometry: Geometry };
type DrawnSpan = { x: number; y: number; width: number; span: Span };
type Hover = { x: number; y: number; span: Span };
type Summary = {
    frame_ms: number;
    cpu_ms: number;
    gpu_ms: number;
    frame_count: number;
    gpu_scopes: Array<GpuScopeCost>;
    cpu_scopes: Array<CpuScopeCost>;
};
type Shown = {
    frame_number: number;
    frame_ms: number;
    cpu_ms: number;
    gpu_ms: number;
    dropped_event_count: number;
    gpu_times: FrameProfile["gpu_times"];
};
type Palette = { text: string; muted: string; line: string; accent: string; gpu: string; warning: string };

//------------------------------------------------------------------------------
function median(values: Array<number>): number {
    if (values.length === 0) {
        return 0;
    }
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

//------------------------------------------------------------------------------
// The time the thread starting the frames worked on a frame: the frame without its waits.
function cpuBusyMs(frame: FrameProfile): number {
    return frame.duration - cpuIdleMs(frame);
}

//------------------------------------------------------------------------------
function describe({ frame_number, frame_ms, cpu_ms, gpu_ms, dropped_event_count, gpu_times }: Shown): string {
    const notes = [`${frame_number}: ${formatMs(frame_ms)}`, `CPU ${formatMs(cpu_ms)}`, `GPU ${formatMs(gpu_ms)}`];
    if (gpu_times === "estimated") {
        notes.push("GPU times estimated");
    }
    if (dropped_event_count > 0) {
        notes.push(`${dropped_event_count} scopes not recorded`);
    }
    return notes.join(", ");
}

//------------------------------------------------------------------------------
function formatMs(ms: number): string {
    const decimals = Math.abs(ms) >= 10 ? 1 : Math.abs(ms) >= 1 ? 2 : 3;
    return `${ms.toFixed(decimals)} ms`;
}

//------------------------------------------------------------------------------
// The same name always gets the same colour, CPU and GPU apart.
function colorOf({ kind, name }: Pick<Span, "kind" | "name">): string {
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
        hash = (hash * HASH_MULTIPLIER + name.charCodeAt(i)) >>> 0;
    }
    const { saturation, lightness } = SPAN_COLORS[kind];
    return `hsl(${hash % HUE_COUNT} ${saturation}% ${lightness}%)`;
}

//------------------------------------------------------------------------------
function paletteOf(element: HTMLElement): Palette {
    const style = getComputedStyle(element);
    const read = (name: string, fallback: string): string => style.getPropertyValue(name).trim() || fallback;
    return {
        text: read("--3dverse-color-content-primary", "#fff"),
        muted: read("--3dverse-color-content-tertiary", "#999"),
        line: read("--3dverse-color-border-secondary", "#444"),
        accent: read("--3dverse-color-accent", "#6cf"),
        gpu: read("--3dverse-color-positive", "#6c6"),
        warning: read("--3dverse-color-warning", "#fc6"),
    };
}

//------------------------------------------------------------------------------
// Sizes a canvas for the screen's pixels, and gives its context in CSS pixels.
function prepare(
    canvas: HTMLCanvasElement,
): { context: CanvasRenderingContext2D; width: number; height: number } | null {
    const context = canvas.getContext("2d");
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!context || width === 0 || height === 0) {
        return null;
    }

    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.font = FONT;
    context.textBaseline = "middle";
    return { context, width, height };
}

//------------------------------------------------------------------------------
function fit({ context, text, width }: { context: CanvasRenderingContext2D; text: string; width: number }): string {
    if (context.measureText(text).width <= width) {
        return text;
    }
    let length = text.length;
    while (length > 1 && context.measureText(`${text.slice(0, length)}…`).width > width) {
        length--;
    }
    return `${text.slice(0, length)}…`;
}

//------------------------------------------------------------------------------
function drawHistory({
    canvas,
    frames,
    capacity,
    selected,
    palette,
}: {
    canvas: HTMLCanvasElement;
    frames: Array<FrameProfile>;
    capacity: number;
    selected: number | null;
    palette: Palette;
}): void {
    const prepared = prepare(canvas);
    if (!prepared) {
        return;
    }
    const { context, width, height } = prepared;

    const cpu = frames.map(frame => frame.duration);
    const idle = frames.map(cpuIdleMs);
    const gpu = frames.map(gpuFrameMs);
    const top_ms = Math.max(FRAME_BUDGETS_MS[0], ...cpu, ...gpu) * HISTORY_HEADROOM;
    const yOf = (ms: number): number => height - (ms / top_ms) * height;
    const bar_width = width / capacity;

    for (let i = 0; i < frames.length; i++) {
        const x = i * bar_width;
        const alpha = selected === null || selected === i ? 1 : DIMMED_FRAME_ALPHA;
        const cpu_bar_width = Math.max(bar_width - ROW_GAP, MIN_SPAN_WIDTH);
        const busy_y = yOf(cpu[i] - idle[i]);

        // The whole frame, paler, behind the time the CPU worked.
        context.fillStyle = palette.accent;
        context.globalAlpha = alpha * HISTORY_IDLE_ALPHA;
        context.fillRect(x, yOf(cpu[i]), cpu_bar_width, busy_y - yOf(cpu[i]));
        context.globalAlpha = alpha;
        context.fillRect(x, busy_y, cpu_bar_width, height - busy_y);
        context.fillStyle = palette.gpu;
        context.fillRect(
            x,
            yOf(gpu[i]),
            Math.max(bar_width * HISTORY_GPU_BAR_RATIO, MIN_SPAN_WIDTH),
            height - yOf(gpu[i]),
        );
    }
    context.globalAlpha = 1;

    context.strokeStyle = palette.warning;
    context.fillStyle = palette.muted;
    context.setLineDash(BUDGET_LINE_DASH);
    for (const budget_ms of FRAME_BUDGETS_MS) {
        if (budget_ms > top_ms) {
            continue;
        }
        const y = Math.round(yOf(budget_ms)) + 0.5;
        context.beginPath();
        context.moveTo(0, y);
        context.lineTo(width, y);
        context.stroke();
        context.fillText(formatMs(budget_ms), SPAN_LABEL_PADDING, y - TRACK_LABEL_HEIGHT / 2);
    }
    context.setLineDash([]);
}

//------------------------------------------------------------------------------
function flameHeightOf({ tracks }: Pick<FrameTimeline, "tracks">): number {
    const row_count = tracks.reduce((sum, track) => sum + track.row_count, 0);
    const gap_count = Math.max(tracks.length - 1, 0);
    return AXIS_HEIGHT + gap_count * TRACK_GAP + tracks.length * TRACK_LABEL_HEIGHT + row_count * ROW_HEIGHT;
}

//------------------------------------------------------------------------------
// Where a row is drawn: below the axis, the rows above it, the labels of the tracks down to its own and
// the gaps between them.
function rowTop({ row, track_index }: { row: number; track_index: number }): number {
    return AXIS_HEIGHT + track_index * TRACK_GAP + (track_index + 1) * TRACK_LABEL_HEIGHT + row * ROW_HEIGHT;
}

//------------------------------------------------------------------------------
function drawFlameChart({
    canvas,
    timeline,
    view,
    hovered,
    palette,
}: {
    canvas: HTMLCanvasElement;
    timeline: FrameTimeline;
    view: View;
    hovered: Span | null;
    palette: Palette;
}): Array<DrawnSpan> {
    const prepared = prepare(canvas);
    if (!prepared) {
        return [];
    }
    const { context, width, height } = prepared;
    const ms_per_pixel = (view.end_ms - view.start_ms) / width;
    const xOf = (ms: number): number => (ms - view.start_ms) / ms_per_pixel;

    // The axis: ticks at a round step, wide enough apart to read.
    const magnitude = 10 ** Math.floor(Math.log10(AXIS_TICK_SPACING * ms_per_pixel));
    const step_ms =
        magnitude * (AXIS_TICK_STEPS.find(step => step * magnitude >= AXIS_TICK_SPACING * ms_per_pixel) ?? 10);
    context.strokeStyle = palette.line;
    context.fillStyle = palette.muted;
    for (let tick = Math.ceil(view.start_ms / step_ms); tick * step_ms <= view.end_ms; tick++) {
        const x = Math.round(xOf(tick * step_ms)) + 0.5;
        context.beginPath();
        context.moveTo(x, AXIS_HEIGHT);
        context.lineTo(x, height);
        context.stroke();
        context.fillText(formatMs(tick * step_ms), x + SPAN_LABEL_PADDING, AXIS_HEIGHT / 2);
    }

    context.fillStyle = palette.muted;
    const track_of_row: Array<number> = [];
    timeline.tracks.forEach(({ label, first_row, row_count }, track_index) => {
        const top = rowTop({ row: first_row, track_index });
        if (track_index > 0) {
            const y = Math.round(top - TRACK_LABEL_HEIGHT - TRACK_GAP / 2) + 0.5;
            context.beginPath();
            context.moveTo(0, y);
            context.lineTo(width, y);
            context.stroke();
        }
        context.fillText(
            fit({ context, text: label, width: width - 2 * SPAN_LABEL_PADDING }),
            SPAN_LABEL_PADDING,
            top - TRACK_LABEL_HEIGHT / 2,
        );
        for (let row = first_row; row < first_row + row_count; row++) {
            track_of_row[row] = track_index;
        }
    });

    const drawn: Array<DrawnSpan> = [];
    for (const span of timeline.spans) {
        const left = Math.max(xOf(span.start_ms), 0);
        const right = Math.min(xOf(span.start_ms + span.duration_ms), width);
        if (right < 0 || left > width) {
            continue;
        }
        const span_width = Math.max(right - left, MIN_SPAN_WIDTH);
        const y = rowTop({ row: span.row, track_index: track_of_row[span.row] });

        context.fillStyle = colorOf(span);
        context.globalAlpha = hovered === null || hovered === span ? 1 : DIMMED_SPAN_ALPHA;
        context.fillRect(left, y, span_width, ROW_HEIGHT - ROW_GAP);
        context.globalAlpha = 1;
        if (span_width >= MIN_LABELLED_SPAN_WIDTH) {
            context.fillStyle = "#fff";
            context.fillText(
                fit({ context, text: span.name, width: span_width - 2 * SPAN_LABEL_PADDING }),
                left + SPAN_LABEL_PADDING,
                y + ROW_HEIGHT / 2,
            );
        }
        drawn.push({ x: left, y, width: span_width, span });
    }
    return drawn;
}

//------------------------------------------------------------------------------
/**
 * A profiler of the frames the renderer renders: a history of the frame times, a flame chart of a
 * frame, the scopes of the renderer's threads above those of its GPU, and the costliest GPU and CPU
 * scopes of that frame.
 *
 * Click a frame of the history to inspect it, which pauses the profiler. In the flame chart, the
 * wheel zooms, dragging pans and a double click shows the whole frame again.
 *
 * A frame runs up to the start of the next one. A renderer that cannot place the GPU's times on the
 * clock of its threads takes the GPU's work to end when it read its results, which the profiler
 * tells. The renderer profiles every client's frames: the work it does for the session's other
 * clients shows as well.
 *
 * The profiler takes the frame profile consumer of the Livelink instance while it is mounted, and
 * the renderer measures its frames meanwhile.
 *
 * @param props
 * @param props.historyLength - The number of frames kept. 240 by default.
 * @param props.defaultMinified - Whether the profiler starts minified: its header and the history
 * of the frame times. It measures as when unfolded. `false` by default.
 * @param props.floating - Whether the profiler is a panel of its own over its parent, which the
 * header moves and the corner resizes, its content following its size. Place it with `className`
 * or `style`, as an absolutely positioned element. `false` by default: the profiler fills the
 * element it is put in.
 *
 * @category Components
 * @experimental
 */
export const FrameProfiler = ({
    historyLength = DEFAULT_HISTORY_LENGTH,
    defaultMinified = false,
    floating = false,
    className,
    style,
}: {
    historyLength?: number;
    defaultMinified?: boolean;
    floating?: boolean;
    className?: string;
    style?: React.CSSProperties;
}) => {
    //--------------------------------------------------------------------------
    const { instance } = useContext(LivelinkContext);

    const container_ref = useRef<HTMLDivElement>(null);
    const history_canvas_ref = useRef<HTMLCanvasElement>(null);
    const flame_canvas_ref = useRef<HTMLCanvasElement>(null);

    const frames_ref = useRef<Array<FrameProfile>>([]);
    const selected_ref = useRef<number | null>(null);
    const view_ref = useRef<View | null>(null);
    const timeline_ref = useRef<FrameTimeline | null>(null);
    const drawn_ref = useRef<Array<DrawnSpan>>([]);
    const hovered_ref = useRef<Span | null>(null);
    const is_paused_ref = useRef(false);
    const is_dirty_ref = useRef(true);
    const drag_ref = useRef<{ x: number; view: View } | null>(null);

    const [isPaused, setIsPaused] = useState(false);
    const [isMinified, setIsMinified] = useState(defaultMinified);
    const [isZoomed, setIsZoomed] = useState(false);
    const [flameHeight, setFlameHeight] = useState(flameHeightOf({ tracks: [] }));
    const [summary, setSummary] = useState<Summary | null>(null);
    const [shown, setShown] = useState<Shown | null>(null);
    const [hover, setHover] = useState<Hover | null>(null);

    // Where the person put a floating profiler. Until they move or resize it, it is where its
    // class and style place it.
    const [geometry, setGeometry] = useState<Geometry | null>(null);
    const panel_drag_ref = useRef<PanelDrag | null>(null);

    //--------------------------------------------------------------------------
    const pause = useCallback((paused: boolean) => {
        is_paused_ref.current = paused;
        if (!paused) {
            selected_ref.current = null;
        }
        is_dirty_ref.current = true;
        setIsPaused(paused);
    }, []);

    //--------------------------------------------------------------------------
    const setView = useCallback((view: View | null) => {
        view_ref.current = view;
        is_dirty_ref.current = true;
        setIsZoomed(view !== null);
    }, []);

    //--------------------------------------------------------------------------
    // Receive the profile while mounted.
    useEffect(() => {
        if (!instance) {
            return;
        }

        const consumer: FrameProfileConsumer = {
            consumeFrameProfile: ({ profile }) => {
                if (is_paused_ref.current) {
                    return;
                }
                frames_ref.current.push(profile);
                if (frames_ref.current.length > historyLength) {
                    frames_ref.current.shift();
                }
                is_dirty_ref.current = true;
            },
        };
        instance.setFrameProfileConsumer({ frame_profile_consumer: consumer });

        return () => {
            instance.setFrameProfileConsumer({ frame_profile_consumer: null });
            frames_ref.current = [];
        };
    }, [instance, historyLength]);

    //--------------------------------------------------------------------------
    // Draw when something changed, at the screen's rate at most.
    useEffect(() => {
        let animation_frame = 0;
        const draw = (): void => {
            animation_frame = requestAnimationFrame(draw);
            const container = container_ref.current;
            const history_canvas = history_canvas_ref.current;
            const flame_canvas = flame_canvas_ref.current;
            if (!is_dirty_ref.current || !container || !history_canvas || !flame_canvas) {
                return;
            }
            is_dirty_ref.current = false;

            const frames = frames_ref.current;
            const frame = frames[selected_ref.current ?? frames.length - 1];
            const palette = paletteOf(container);
            drawHistory({
                canvas: history_canvas,
                frames,
                capacity: historyLength,
                selected: selected_ref.current,
                palette,
            });
            if (!frame) {
                return;
            }

            const timeline = buildFrameTimeline(frame);
            timeline_ref.current = timeline;
            setFlameHeight(flameHeightOf(timeline));
            drawn_ref.current = drawFlameChart({
                canvas: flame_canvas,
                timeline,
                view: view_ref.current ?? timeline,
                hovered: hovered_ref.current,
                palette,
            });
        };
        animation_frame = requestAnimationFrame(draw);

        const observer = new ResizeObserver(() => (is_dirty_ref.current = true));
        if (container_ref.current) {
            observer.observe(container_ref.current);
        }

        return () => {
            cancelAnimationFrame(animation_frame);
            observer.disconnect();
        };
    }, [historyLength]);

    //--------------------------------------------------------------------------
    // The figures change too fast to read at the frames' rate.
    useEffect(() => {
        const refresh = (): void => {
            const frames = frames_ref.current;
            if (frames.length === 0) {
                setSummary(null);
                return;
            }
            const frame = frames[selected_ref.current ?? frames.length - 1];
            setSummary({
                frame_ms: median(frames.map(({ duration }) => duration)),
                cpu_ms: median(frames.map(cpuBusyMs)),
                gpu_ms: median(frames.map(gpuFrameMs)),
                frame_count: frames.length,
                gpu_scopes: costliestGpuScopes({ frames: [frame], count: COSTLIEST_GPU_SCOPE_COUNT }),
                cpu_scopes: costliestCpuScopes({ frames: [frame], count: COSTLIEST_CPU_SCOPE_COUNT }),
            });
            setShown({
                frame_number: frame.frame_number,
                frame_ms: frame.duration,
                cpu_ms: cpuBusyMs(frame),
                gpu_ms: gpuFrameMs(frame),
                dropped_event_count: frame.dropped_event_count,
                gpu_times: frame.gpu_times,
            });
        };
        const interval = setInterval(refresh, SUMMARY_PERIOD_MS);
        return () => clearInterval(interval);
    }, []);

    //--------------------------------------------------------------------------
    // Zoom around the pointer. Listened to by hand: React's wheel listener cannot keep the page
    // from scrolling.
    useEffect(() => {
        const canvas = flame_canvas_ref.current;
        if (!canvas) {
            return;
        }
        const onWheel = (event: WheelEvent): void => {
            const timeline = timeline_ref.current;
            if (!timeline) {
                return;
            }
            event.preventDefault();

            const view = view_ref.current ?? timeline;
            const span_ms = view.end_ms - view.start_ms;
            const at = (event.clientX - canvas.getBoundingClientRect().left) / canvas.clientWidth;
            const new_span_ms = Math.min(
                Math.max(span_ms * (event.deltaY > 0 ? ZOOM_STEP : 1 / ZOOM_STEP), MIN_VIEW_MS),
                timeline.end_ms - timeline.start_ms,
            );
            const start_ms = view.start_ms + at * (span_ms - new_span_ms);
            setView({ start_ms, end_ms: start_ms + new_span_ms });
        };
        canvas.addEventListener("wheel", onWheel, { passive: false });
        return () => canvas.removeEventListener("wheel", onWheel);
    }, [setView]);

    //--------------------------------------------------------------------------
    const onHistoryClick = (event: React.MouseEvent<HTMLCanvasElement>): void => {
        const canvas = event.currentTarget;
        const at = (event.clientX - canvas.getBoundingClientRect().left) / canvas.clientWidth;
        const index = Math.floor(at * historyLength);
        if (index < 0 || index >= frames_ref.current.length) {
            return;
        }
        selected_ref.current = index;
        pause(true);
    };

    //--------------------------------------------------------------------------
    const onFlamePointerMove = (event: React.PointerEvent<HTMLCanvasElement>): void => {
        const canvas = event.currentTarget;
        const bounds = canvas.getBoundingClientRect();
        const x = event.clientX - bounds.left;
        const y = event.clientY - bounds.top;

        const drag = drag_ref.current;
        if (drag) {
            const ms_per_pixel = (drag.view.end_ms - drag.view.start_ms) / canvas.clientWidth;
            const shift_ms = (drag.x - x) * ms_per_pixel;
            setView({ start_ms: drag.view.start_ms + shift_ms, end_ms: drag.view.end_ms + shift_ms });
            return;
        }

        const hit = drawn_ref.current.find(
            drawn => x >= drawn.x && x <= drawn.x + drawn.width && y >= drawn.y && y <= drawn.y + ROW_HEIGHT,
        );
        if ((hit?.span ?? null) !== hovered_ref.current) {
            hovered_ref.current = hit?.span ?? null;
            is_dirty_ref.current = true;
        }
        setHover(hit ? { x, y, span: hit.span } : null);
    };

    //--------------------------------------------------------------------------
    const onFlamePointerDown = (event: React.PointerEvent<HTMLCanvasElement>): void => {
        const timeline = timeline_ref.current;
        if (!timeline) {
            return;
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        const { start_ms, end_ms } = view_ref.current ?? timeline;
        drag_ref.current = {
            x: event.clientX - event.currentTarget.getBoundingClientRect().left,
            view: { start_ms, end_ms },
        };
    };

    //--------------------------------------------------------------------------
    const onFlamePointerLeave = (): void => {
        drag_ref.current = null;
        hovered_ref.current = null;
        is_dirty_ref.current = true;
        setHover(null);
    };

    //--------------------------------------------------------------------------
    // Move a floating profiler by its header, resize it by its corner.
    const onPanelPointerDown =
        (kind: PanelDrag["kind"]) =>
        (event: React.PointerEvent<HTMLElement>): void => {
            const container = container_ref.current;
            if (!floating || !container || (event.target as HTMLElement).closest("button")) {
                return;
            }
            event.currentTarget.setPointerCapture(event.pointerId);
            panel_drag_ref.current = {
                kind,
                x: event.clientX,
                y: event.clientY,
                geometry: {
                    left: container.offsetLeft,
                    top: container.offsetTop,
                    width: container.offsetWidth,
                    height: container.offsetHeight,
                },
            };
        };

    //--------------------------------------------------------------------------
    const onPanelPointerMove = (event: React.PointerEvent<HTMLElement>): void => {
        const drag = panel_drag_ref.current;
        const parent = container_ref.current?.offsetParent;
        if (!drag || !parent) {
            return;
        }
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        const { left, top, width, height } = drag.geometry;

        if (drag.kind === "resize") {
            setGeometry({
                left,
                top,
                width: Math.max(width + dx, MIN_PANEL_WIDTH),
                height: Math.max(height + dy, MIN_PANEL_HEIGHT),
            });
        } else {
            // The header stays within reach.
            setGeometry({
                left: Math.min(Math.max(left + dx, PANEL_GRAB_MARGIN - width), parent.clientWidth - PANEL_GRAB_MARGIN),
                top: Math.min(Math.max(top + dy, 0), parent.clientHeight - PANEL_GRAB_MARGIN),
                width,
                height,
            });
        }
        is_dirty_ref.current = true;
    };

    //--------------------------------------------------------------------------
    const onPanelPointerUp = (): void => {
        panel_drag_ref.current = null;
    };

    //--------------------------------------------------------------------------
    // Minified, the profiler takes the height of what is left of it.
    const placed: React.CSSProperties =
        floating && geometry
            ? {
                  left: geometry.left,
                  top: geometry.top,
                  right: "auto",
                  bottom: "auto",
                  width: geometry.width,
                  height: isMinified ? "auto" : geometry.height,
                  maxWidth: "none",
                  maxHeight: "none",
              }
            : {};

    //--------------------------------------------------------------------------
    return (
        <div
            ref={container_ref}
            className={`${styles.container} ${floating ? styles.floating : ""} ${className ?? ""} livelink-react-ui-component`}
            style={{ ...style, ...placed }}
            tabIndex={floating ? -1 : undefined}
        >
            <header
                className={`${styles.header} ${floating ? styles.handle : ""}`}
                onPointerDown={onPanelPointerDown("move")}
                onPointerMove={onPanelPointerMove}
                onPointerUp={onPanelPointerUp}
            >
                <span className={styles.title}>Frame profiler</span>
                <span className={styles.badge}>Experimental</span>
                {summary && (
                    <>
                        <Figure label="Frame" value={formatMs(summary.frame_ms)} className={styles.idle} />
                        <Figure label="CPU" value={formatMs(summary.cpu_ms)} className={styles.cpu} />
                        <Figure label="GPU" value={formatMs(summary.gpu_ms)} className={styles.gpu} />
                        <span className={styles.note}>medians of {summary.frame_count} frames</span>
                    </>
                )}
                <span className={styles.spacer} />
                {isZoomed && !isMinified && (
                    <button className={styles.button} onClick={() => setView(null)}>
                        Whole frame
                    </button>
                )}
                {!isMinified && (
                    <button className={styles.button} onClick={() => pause(!isPaused)}>
                        {isPaused ? "Resume" : "Pause"}
                    </button>
                )}
                <button
                    className={styles.button}
                    onClick={() => {
                        // The charts are not drawn while hidden.
                        is_dirty_ref.current = true;
                        setIsMinified(!isMinified);
                    }}
                >
                    {isMinified ? "Expand" : "Minify"}
                </button>
            </header>

            {!summary && <p className={styles.note}>Waiting for the renderer's frame profile…</p>}

            <canvas
                ref={history_canvas_ref}
                className={styles.history}
                style={{ height: HISTORY_HEIGHT }}
                onClick={onHistoryClick}
            />

            <div className={`${styles.body} ${isMinified ? styles.hidden : ""}`}>
                <p className={styles.note}>
                    {isPaused ? "Frame inspected" : "Last frame"}
                    {shown && ` ${describe(shown)}`}
                </p>

                <div className={styles.flame}>
                    <canvas
                        ref={flame_canvas_ref}
                        className={styles.flameCanvas}
                        style={{ height: flameHeight }}
                        onPointerMove={onFlamePointerMove}
                        onPointerDown={onFlamePointerDown}
                        onPointerUp={() => (drag_ref.current = null)}
                        onPointerLeave={onFlamePointerLeave}
                        onDoubleClick={() => setView(null)}
                    />
                    {hover && (
                        <div
                            className={styles.tooltip}
                            style={{ left: hover.x + TOOLTIP_OFFSET, top: hover.y + TOOLTIP_OFFSET }}
                        >
                            <strong>{hover.span.name}</strong>
                            <span>{formatMs(hover.span.duration_ms)}</span>
                            <span className={styles.note}>
                                {hover.span.detail}, at {formatMs(hover.span.start_ms)}
                            </span>
                        </div>
                    )}
                </div>

                {summary && (
                    <div className={styles.tables}>
                        <table className={`${styles.table} ${styles.gpuTable}`}>
                            <thead>
                                <tr>
                                    <th>GPU scopes</th>
                                    <th className={styles.context}>In</th>
                                    <th className={styles.number}>Time</th>
                                    <th className={styles.number}>Draws</th>
                                </tr>
                            </thead>
                            <tbody>
                                {summary.gpu_scopes.map(({ key, scope, index, parent, median_ms, draw_call_count }) => (
                                    <tr key={key} style={shareOf(median_ms, summary.gpu_scopes[0].median_ms)}>
                                        <NameCell kind="gpu" name={index === null ? scope : `${scope} #${index}`} />
                                        <td className={styles.context} title={parent}>
                                            {parent}
                                        </td>
                                        <td className={styles.number}>{formatMs(median_ms)}</td>
                                        <td className={styles.number}>{draw_call_count}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        <table className={`${styles.table} ${styles.cpuTable}`}>
                            <thead>
                                <tr>
                                    <th>CPU scopes</th>
                                    <th className={styles.context}>In</th>
                                    <th className={styles.number}>Self</th>
                                    <th className={styles.number}>Total</th>
                                    <th className={styles.number}>Runs</th>
                                </tr>
                            </thead>
                            <tbody>
                                {summary.cpu_scopes.map(
                                    ({ key, scope, parent, self_median_ms, total_median_ms, run_count }) => (
                                        <tr
                                            key={key}
                                            style={shareOf(self_median_ms, summary.cpu_scopes[0].self_median_ms)}
                                        >
                                            <NameCell kind="cpu" name={scope} />
                                            <td className={styles.context} title={parent}>
                                                {parent}
                                            </td>
                                            <td className={styles.number}>{formatMs(self_median_ms)}</td>
                                            <td className={styles.number}>{formatMs(total_median_ms)}</td>
                                            <td className={styles.number}>{run_count}</td>
                                        </tr>
                                    ),
                                )}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
            {floating && !isMinified && (
                <div
                    className={styles.grip}
                    onPointerDown={onPanelPointerDown("resize")}
                    onPointerMove={onPanelPointerMove}
                    onPointerUp={onPanelPointerUp}
                />
            )}
        </div>
    );
};

//------------------------------------------------------------------------------
// What a row takes of the costliest one, for the bar drawn behind it.
function shareOf(ms: number, top_ms: number): React.CSSProperties {
    return { "--share": top_ms > 0 ? ms / top_ms : 0 } as React.CSSProperties;
}

//------------------------------------------------------------------------------
// A name with the colour it has in the flame chart.
function NameCell({ kind, name }: Pick<Span, "kind" | "name">) {
    return (
        <td className={styles.name} title={name}>
            <span className={styles.swatch} style={{ backgroundColor: colorOf({ kind, name }) }} />
            {name}
        </td>
    );
}

//------------------------------------------------------------------------------
function Figure({ label, value, className }: { label: string; value: string; className: string }) {
    return (
        <span className={styles.figure}>
            <span className={`${styles.swatch} ${className}`} />
            <span className={styles.note}>{label}</span>
            <span className={styles.value}>{value}</span>
        </span>
    );
}
