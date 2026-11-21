//------------------------------------------------------------------------------
import type { Enums } from "@3dverse/livelink.core";

/**
 * The codecs encoding still images: the renderer encodes each frame as a complete image, and
 * renders only the frames the client requests.
 *
 * @category Streaming
 */
export type ImageCodec = Extract<Enums.CodecType, "jpeg" | "png">;

/**
 * Whether a codec encodes still images.
 *
 * @category Streaming
 */
export function isImageCodec(codec: Enums.CodecType): codec is ImageCodec {
    return codec === "jpeg" || codec === "png";
}
