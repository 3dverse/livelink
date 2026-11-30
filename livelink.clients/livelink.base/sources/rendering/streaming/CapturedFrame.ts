//------------------------------------------------------------------------------
import type { FrameMetaData } from "./FrameMetaData";
import type { ImageFormat } from "./ImageFormat";

/**
 * A frame captured as an image by an {@link ImageFrameConsumer}.
 *
 * @category Streaming
 */
export type CapturedFrame = {
    /**
     * The encoded image, a complete JPEG, PNG or OpenEXR file.
     */
    image: Uint8Array;

    /**
     * The format the image is encoded in.
     */
    image_format: ImageFormat;

    /**
     * The meta data of the frame: its timestamp and counter, and the pose of its cameras.
     */
    meta_data: FrameMetaData;
};
