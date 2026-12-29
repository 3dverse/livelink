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
 * The hold an external frame loop has on a client's update loop, as returned by
 * {@link Livelink.driveUpdateLoop}.
 *
 * @category Main
 *
 * @experimental
 */
export type UpdateLoopDriver = {
    /**
     * Send the pending entity and scene settings changes now. Every call sends: the caller's frames
     * are the rate.
     */
    sendUpdates(): void;

    /**
     * Give the sending back to the client's own update loop, at the rates in force when it was taken
     * over. Inert once another driver has taken over.
     */
    release(): void;
};

/**
 * The rates a loop runs at when the caller names none. Named so that the rates a loop starts with
 * and the rates a driver hands the sending back to cannot drift apart.
 *
 * @internal
 */
export const DEFAULT_UPDATE_LOOP_RATES: Required<UpdateLoopRates> = {
    updates_per_second: 30,
    broadcasts_per_second: 1,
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
 * The timer updating while whatever would otherwise drive the loop is not running.
 */
type FallbackTimer = {
    /**
     * Record that the loop was just driven, keeping the timer quiet for the next
     * {@link FRAME_FALLBACK_DELAY_IN_MS}.
     */
    markFrame(): void;

    /**
     * Stop the timer.
     */
    stop(): void;
};

/**
 * Start the timer that updates only once nothing has driven the loop for
 * {@link FRAME_FALLBACK_DELAY_IN_MS}.
 *
 * The clock is the caller's `markFrame` and not the frames of any particular loop: a driver that
 * stopped must be covered even where the display's own frames keep running, as they may in a tab
 * behind an immersive session.
 */
function startFallbackTimer(update: () => void, interval_in_ms: number): FallbackTimer {
    let last_frame_time = performance.now();

    const timer = setInterval(() => {
        if (performance.now() - last_frame_time >= FRAME_FALLBACK_DELAY_IN_MS) {
            update();
        }
    }, interval_in_ms);

    return {
        markFrame: (): void => {
            last_frame_time = performance.now();
        },
        stop: (): void => clearInterval(timer),
    };
}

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

    // Frames stop altogether in a hidden tab: the timer takes over until they run again.
    const fallback = startFallbackTimer(update, interval_in_ms);

    const onFrame = (time: number): void => {
        frame_handle = requestAnimationFrame(onFrame);
        fallback.markFrame();
        if (time < next_due - interval_in_ms * FRAME_PACING_TOLERANCE) {
            return;
        }
        // Behind by more than an interval, after a stall: resume from now rather than update in a burst.
        next_due = (time > next_due + interval_in_ms ? time : next_due) + interval_in_ms;
        update();
    };
    let frame_handle = requestAnimationFrame(onFrame);

    return () => {
        cancelAnimationFrame(frame_handle);
        fallback.stop();
    };
}

/**
 * An update loop whose cadence its caller owns.
 *
 * @internal
 */
export type DrivenUpdateLoop = {
    /**
     * Update now.
     */
    update(): void;

    /**
     * Stop the loop, its timer fallback included.
     */
    stop(): void;
};

/**
 * Call `update` only when the caller asks, keeping the timer fallback {@link startUpdateLoop} has:
 * an update still goes out once nothing has driven the loop for
 * {@link FRAME_FALLBACK_DELAY_IN_MS}, so a driver that stalls or dies without stopping the loop
 * cannot strand the changes waiting to be sent.
 *
 * For a caller that owns a frame loop of its own and must update from inside it rather than
 * alongside it. An immersive WebXR session is one: its single `XRSession.requestAnimationFrame`
 * chain is what writes the camera pose, and a second chain on the same session gets no ordering
 * guarantee against it, so an update driven from anywhere else carries the pose of the frame before.
 *
 * Unpaced, deliberately: the caller's frames are the cadence. Pacing them against `interval_in_ms`
 * would reintroduce the second clock this exists to remove — at 90 Hz, a 60/s pace sends on two
 * frames out of three.
 *
 * @returns The loop. `interval_in_ms` governs only how often the fallback looks at the clock.
 *
 * @internal
 */
export function startDrivenUpdateLoop(update: () => void, interval_in_ms: number): DrivenUpdateLoop {
    const fallback = startFallbackTimer(update, interval_in_ms);

    return {
        update: (): void => {
            // Marked first: the loop was driven whatever the update then does, and a throw must not
            // leave the fallback believing the driver is gone.
            fallback.markFrame();
            update();
        },
        stop: (): void => fallback.stop(),
    };
}
