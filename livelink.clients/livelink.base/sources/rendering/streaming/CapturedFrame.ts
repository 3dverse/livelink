//------------------------------------------------------------------------------
import type { FrameMetaData } from "./FrameMetaData";
import type { ImageCodec } from "./ImageCodec";

/**
 * A frame captured as an image by an {@link ImageFrameConsumer}.
 *
 * @category Streaming
 */
export type CapturedFrame = {
    /**
     * The encoded image, a complete JPEG or PNG file.
     */
    image: Uint8Array;

    /**
     * The codec the image is encoded with.
     */
    codec: ImageCodec;

    /**
     * The meta data of the frame: its timestamp and counter, and the pose of its cameras.
     */
    meta_data: FrameMetaData;
};
