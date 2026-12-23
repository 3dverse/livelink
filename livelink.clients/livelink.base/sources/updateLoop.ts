/**
 * The rates at which a client flushes its pending changes to the server.
 *
 * Both must be a finite number in the `(0, 125]` range so that the resulting interval is at least 8 milliseconds.
 *
 * @category Main
 */
export type UpdateLoopRates = {
    /**
     * How many times per second the entity and scene setting changes are sent to the server.
     * This is the rate at which own edits become visible to everyone, so it bounds
     * the sample rate of anything animated. In a browser the changes are sent on the frames
     * closest to that rate, so a rate above the display's refresh rate is capped at one per frame.
     *
     * @defaultValue 30
     */
    updates_per_second?: number;

    /**
     * @deprecated
     *
     * How many times per second the transient, non-persisted state of this client — broadcast
     * entities, broadcast scene settings — is sent to the server.
     *
     * @defaultValue 1
     */
    broadcasts_per_second?: number;
};

/**
 * How early a frame may come and still update, as a fraction of the interval: frame times jitter, so
 * without slack a rate equal to the refresh rate would skip frames.
 */
const FRAME_PACING_TOLERANCE = 0.25;

/**
 * How long without a frame before the timer updates instead.
 */
const FRAME_FALLBACK_DELAY_IN_MS = 100;

/**
 * Browser only: undefined in Node, hence not in the shared globals.
 */
type FrameCallbacks = {
    requestAnimationFrame?: (callback: (time: number) => void) => number;
    cancelAnimationFrame?: (handle: number) => void;
};

/**
 * Call `update` at the given interval: on the closest frames in a browser, at most once per frame, and
 * from a timer in Node.
 *
 * @returns The function stopping the loop.
 *
 * @internal
 */
export function startUpdateLoop(update: () => void, interval_in_ms: number): () => void {
    const { requestAnimationFrame, cancelAnimationFrame } = globalThis as unknown as FrameCallbacks;
    if (!requestAnimationFrame || !cancelAnimationFrame) {
        const timer = setInterval(update, interval_in_ms);
        return () => clearInterval(timer);
    }

    let next_due = -Infinity;
    let last_frame_time = performance.now();

    const onFrame = (time: number): void => {
        frame_handle = requestAnimationFrame(onFrame);
        last_frame_time = performance.now();
        if (time < next_due - interval_in_ms * FRAME_PACING_TOLERANCE) {
            return;
        }
        // Behind by more than an interval, after a stall: resume from now rather than update in a burst.
        next_due = (time > next_due + interval_in_ms ? time : next_due) + interval_in_ms;
        update();
    };
    let frame_handle = requestAnimationFrame(onFrame);

    // Frames stop altogether in a hidden tab: the timer takes over until they run again.
    const fallback_timer = setInterval(() => {
        if (performance.now() - last_frame_time >= FRAME_FALLBACK_DELAY_IN_MS) {
            update();
        }
    }, interval_in_ms);

    return () => {
        cancelAnimationFrame(frame_handle);
        clearInterval(fallback_timer);
    };
}
