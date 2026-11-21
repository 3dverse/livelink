//------------------------------------------------------------------------------
import type { FrameMetaData } from "./FrameMetaData";

/**
 * @category Streaming
 */
export type EncodedFrame = {
    /**
     * The encoded frame data.
     */
    video_stream: DataView;

    /**
     * Meta data about the frame.
     */
    meta_data: FrameMetaData;
};
