import type { RelativeRect } from "@livelink.base/rendering/surfaces/RelativeRect";
import type { DecodedFrame } from "@livelink.base/rendering/streaming/DecodedFrame";
import type { DecodedPixels } from "../streaming/RemoteFrameProxy";

/**
 * @category Rendering Contexts
 */
export type FrameSection = DecodedFrame<DecodedPixels> & { section: RelativeRect };

/**
 * @category Rendering Contexts
 */
export abstract class ContextProvider {
    /**
     *
     */
    abstract drawFrameSection({
        frame_section,
        viewport,
    }: {
        frame_section: FrameSection;
        viewport: RelativeRect;
    }): void;

    /**
     *
     */
    refreshSize(): void {}

    /**
     *
     */
    abstract release(): void;
}
