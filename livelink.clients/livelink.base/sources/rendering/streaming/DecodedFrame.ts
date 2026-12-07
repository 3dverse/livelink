//------------------------------------------------------------------------------
import type { Vec2i } from "@3dverse/livelink.core";

//------------------------------------------------------------------------------
import type { FrameMetaData } from "./FrameMetaData";

/**
 * A frame decoded from the stream.
 *
 * @typeParam Pixels - What the decoded pixels are held in, which depends on the platform decoding
 * the frames: a `VideoFrame` or an `OffscreenCanvas` in a browser.
 *
 * @category Streaming
 */
export type DecodedFrame<Pixels> = {
    /**
     * The decoded frame data.
     */
    pixels: Pixels;

    /**
     * Frame dimensions in pixels.
     */
    dimensions_in_pixels: Vec2i;

    /**
     * Meta data about the frame.
     */
    meta_data: FrameMetaData;
};
