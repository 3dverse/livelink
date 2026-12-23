//------------------------------------------------------------------------------
import type { Events } from "@3dverse/livelink.core";

/**
 * What the samples of the frame profile refer to by index: the renderer's CPU scopes, its command
 * buffers and its render graphs with their nodes.
 *
 * @category Profiling
 */
export type FrameProfileLayout = Events.FrameProfileLayout;

/**
 * What the renderer measured of one frame: the CPU scopes, the command buffers and the render
 * graph nodes that ran, by their index in the layout of the sample's version. Times are in ticks
 * of the layout's `ns_per_tick`.
 *
 * @category Profiling
 */
export type FrameProfileSample = Events.FrameProfileSample;

/**
 * Whatever consumes the profile of the frames the renderer renders: what its CPU and its GPU
 * spent each frame on.
 *
 * Set it with {@link LivelinkBase.setFrameProfileConsumer}.
 *
 * @category Profiling
 */
export interface FrameProfileConsumer {
    /**
     * Consume a layout, which the samples consumed from now on refer to. One comes first, then
     * another whenever what the renderer measures changes.
     *
     * @param params
     * @param params.layout - The layout
     */
    consumeFrameProfileLayout({ layout }: { layout: FrameProfileLayout }): void;

    /**
     * Consume the sample of a frame, of the version of the last layout consumed.
     *
     * @param params
     * @param params.sample - The sample
     */
    consumeFrameProfileSample({ sample }: { sample: FrameProfileSample }): void;
}
