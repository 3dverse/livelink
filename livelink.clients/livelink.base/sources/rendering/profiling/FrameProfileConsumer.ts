//------------------------------------------------------------------------------
import type { Events } from "@3dverse/livelink.core";

/**
 * A run of a scope of the renderer's code, or of its GPU work. Times are in milliseconds, the
 * start counted from the start of the frame.
 *
 * @category Profiling
 */
export type FrameProfileScope = Events.FrameProfileScope;

/**
 * What ran one after the other on a thread of the renderer, or on its GPU, during a frame.
 *
 * @category Profiling
 */
export type FrameProfileLane = Events.FrameProfileLane;

/**
 * What the renderer measured of one frame: its number, when it started and how long it took, and
 * the lanes with the scopes that ran on them.
 *
 * @category Profiling
 */
export type FrameProfile = Events.FrameProfile;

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
     * Consume the profile of a frame. Frames come in order, each once the GPU's results of the
     * frame are read, which is some frames after its image.
     *
     * @param params
     * @param params.profile - The profile of the frame
     */
    consumeFrameProfile({ profile }: { profile: FrameProfile }): void;
}
