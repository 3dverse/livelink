//------------------------------------------------------------------------------
import type { Rect } from "../surfaces/Rect";

/**
 * The pixel layouts a decoder running outside a browser can hand back.
 *
 * - `rgba` — 4 interleaved bytes per pixel.
 * - `yuv420p` — three planes (Y at full resolution, U then V at half resolution on both axes),
 *   1.5 bytes per pixel. What most video encoders and vision pipelines take.
 *
 * @category Streaming
 */
export type RawPixelFormat = "rgba" | "yuv420p";

/**
 * A decoded frame's pixels in main memory: what a decoder hands back where a browser decoder hands
 * back a `VideoFrame` or an `OffscreenCanvas`. A `FrameDecoder<RawFrame>` produces
 * `DecodedFrame<RawFrame>`.
 *
 * @category Streaming
 */
export type RawFrame = {
    /**
     * The pixel bytes, laid out according to {@link RawFrame.format}.
     */
    pixels: Uint8Array;

    /**
     * How to read {@link RawFrame.pixels}.
     */
    format: RawPixelFormat;

    width: number;

    height: number;
};

/**
 * The bytes one frame of a format occupies: what a decoder reading a raw byte stream cuts it on,
 * having no frame boundaries of its own to go by.
 *
 * @category Streaming
 */
export function computeFrameByteLength({
    format,
    width,
    height,
}: {
    format: RawPixelFormat;
    width: number;
    height: number;
}): number {
    switch (format) {
        case "rgba": {
            return width * height * 4;
        }
        case "yuv420p": {
            return width * height + 2 * Math.ceil(width / 2) * Math.ceil(height / 2);
        }
    }
}

/**
 * Copies a rectangle out of a decoded frame: one camera's image out of the frame all of a client's
 * cameras share.
 *
 * @param params
 * @param params.frame - The full decoded frame.
 * @param params.rect - The region to copy, in pixels. For `yuv420p` it must be even-aligned on both
 * axes, which {@link packFrameLayout} guarantees.
 *
 * @returns A new frame holding that region, sharing nothing with `frame`, or `frame` itself when the
 * rect covers all of it.
 *
 * @throws RangeError if the rect reaches outside the frame, or is odd-aligned on a `yuv420p` one.
 *
 * @category Streaming
 */
export function cropFrame({ frame, rect }: { frame: RawFrame; rect: Rect }): RawFrame {
    const { left, top, width, height } = rect;

    if (left === 0 && top === 0 && width === frame.width && height === frame.height) {
        return frame;
    }

    if (left < 0 || top < 0 || left + width > frame.width || top + height > frame.height) {
        throw new RangeError(
            `Crop [${left}, ${top}, ${width}, ${height}] falls outside a ${frame.width}x${frame.height} frame.`,
        );
    }

    switch (frame.format) {
        case "rgba": {
            return cropInterleaved({ frame, left, top, width, height, bytes_per_pixel: 4 });
        }
        case "yuv420p": {
            return cropYuv420p({ frame, left, top, width, height });
        }
    }
}

function cropInterleaved({
    frame,
    left,
    top,
    width,
    height,
    bytes_per_pixel,
}: {
    frame: RawFrame;
    left: number;
    top: number;
    width: number;
    height: number;
    bytes_per_pixel: number;
}): RawFrame {
    const source_stride = frame.width * bytes_per_pixel;
    const target_stride = width * bytes_per_pixel;
    const pixels = new Uint8Array(target_stride * height);

    for (let row = 0; row < height; ++row) {
        const source_offset = (top + row) * source_stride + left * bytes_per_pixel;
        pixels.set(frame.pixels.subarray(source_offset, source_offset + target_stride), row * target_stride);
    }

    return { pixels, format: frame.format, width, height };
}

function cropYuv420p({
    frame,
    left,
    top,
    width,
    height,
}: {
    frame: RawFrame;
    left: number;
    top: number;
    width: number;
    height: number;
}): RawFrame {
    if (left % 2 !== 0 || top % 2 !== 0 || width % 2 !== 0 || height % 2 !== 0) {
        throw new RangeError(
            `A yuv420p crop must be even-aligned on both axes, got [${left}, ${top}, ${width}, ${height}].`,
        );
    }

    const source_chroma_width = Math.ceil(frame.width / 2);
    const source_chroma_height = Math.ceil(frame.height / 2);
    const chroma_width = width / 2;
    const chroma_height = height / 2;

    const luma_size = frame.width * frame.height;
    const chroma_size = source_chroma_width * source_chroma_height;

    const pixels = new Uint8Array(width * height + 2 * chroma_width * chroma_height);

    for (let row = 0; row < height; ++row) {
        const source_offset = (top + row) * frame.width + left;
        pixels.set(frame.pixels.subarray(source_offset, source_offset + width), row * width);
    }

    for (let plane = 0; plane < 2; ++plane) {
        const source_plane_start = luma_size + plane * chroma_size;
        const target_plane_start = width * height + plane * chroma_width * chroma_height;

        for (let row = 0; row < chroma_height; ++row) {
            const source_offset = source_plane_start + (top / 2 + row) * source_chroma_width + left / 2;
            pixels.set(
                frame.pixels.subarray(source_offset, source_offset + chroma_width),
                target_plane_start + row * chroma_width,
            );
        }
    }

    return { pixels, format: "yuv420p", width, height };
}
