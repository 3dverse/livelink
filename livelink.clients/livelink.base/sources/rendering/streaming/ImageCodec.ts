//------------------------------------------------------------------------------
import type { Enums } from "@3dverse/livelink.core";

/**
 * The codec encoding still images: the renderer renders only the frames the client requests, and
 * encodes each one as a complete image, in the format its request names (see {@link ImageFormat}).
 *
 * @category Streaming
 */
export type ImageCodec = Extract<Enums.CodecType, "image">;

/**
 * Whether a codec encodes still images.
 *
 * @category Streaming
 */
export function isImageCodec(codec: Enums.CodecType): codec is ImageCodec {
    return codec === "image";
}
