//------------------------------------------------------------------------------
import type { Rect } from "../surfaces/Rect";

/**
 * The pixel layouts a decoder running outside a browser can hand back.
 *
 * - `rgba` — 4 interleaved bytes per pixel.
 * - `yuv420p` — three planes of 8 bits values, one after the other: Y at full resolution, then U,
 *   then V, both at half resolution on both axes, rounded up. 1.5 bytes per pixel. What most video
 *   encoders and vision pipelines take.
 *
 * In both, the rows are tightly packed: none is padded to a stride.
 *
 * @category Streaming
 */
export type RawPixelFormat = "rgba" | "yuv420p";

const RGBA_BYTES_PER_PIXEL = 4;

/**
 * A decoded frame's pixels in main memory: what a decoder hands back where a browser decoder hands
 * back a `VideoFrame` or an `OffscreenCanvas`. A `FrameDecoder<RawFrame>` produces
 * `DecodedFrame<RawFrame>`.
 *
 * It does not say how the colors of a `yuv420p` frame are encoded (their matrix and range): that
 * is the decoder's to know.
 *
 * @category Streaming
 */
export class RawFrame {
    /**
     * The pixel bytes, laid out according to {@link RawFrame.format}. They are not copied: the
     * frame holds the array it was given.
     */
    readonly pixels: Uint8Array;

    /**
     * How to read {@link RawFrame.pixels}.
     */
    readonly format: RawPixelFormat;

    /**
     * The width of the frame, in pixels.
     */
    readonly width: number;

    /**
     * The height of the frame, in pixels.
     */
    readonly height: number;

    /**
     * The bytes one frame of a format occupies: what a decoder reading a raw byte stream cuts it
     * on, having no frame boundaries of its own to go by.
     */
    static byteLength({ format, width, height }: { format: RawPixelFormat; width: number; height: number }): number {
        switch (format) {
            case "rgba": {
                return width * height * RGBA_BYTES_PER_PIXEL;
            }
            case "yuv420p": {
                return width * height + 2 * Math.ceil(width / 2) * Math.ceil(height / 2);
            }
        }
    }

    /**
     * @param params
     * @param params.pixels - The pixel bytes, as many as {@link RawFrame.byteLength} gives.
     * @param params.format - How the bytes are laid out.
     * @param params.width - The width of the frame, in pixels.
     * @param params.height - The height of the frame, in pixels.
     *
     * @throws RangeError if the size is not made of whole pixels, or if the pixels are not the
     * bytes of a frame of that format and size.
     */
    constructor({
        pixels,
        format,
        width,
        height,
    }: {
        pixels: Uint8Array;
        format: RawPixelFormat;
        width: number;
        height: number;
    }) {
        if (!Number.isInteger(width) || !Number.isInteger(height) || width < 0 || height < 0) {
            throw new RangeError(`A frame of ${width}x${height} is not made of whole pixels.`);
        }

        const byte_length = RawFrame.byteLength({ format, width, height });
        if (pixels.byteLength !== byte_length) {
            throw new RangeError(
                `A ${width}x${height} ${format} frame holds ${byte_length} bytes, got ${pixels.byteLength}.`,
            );
        }

        this.pixels = pixels;
        this.format = format;
        this.width = width;
        this.height = height;
    }

    /**
     * Copies a rectangle out of the frame: one camera's image out of the frame all of a client's
     * cameras share.
     *
     * @param params
     * @param params.rect - The region to copy, in whole pixels. For `yuv420p` it must be
     * even-aligned on both axes, which {@link FrameLayout.pack} guarantees.
     *
     * @returns A new frame holding that region, sharing nothing with this one.
     *
     * @throws RangeError if the rect is not made of whole pixels, reaches outside the frame, or is
     * odd-aligned on a `yuv420p` one.
     */
    crop({ rect }: { rect: Rect }): RawFrame {
        const { left, top, width, height } = rect;

        if (![left, top, width, height].every(Number.isInteger)) {
            throw new RangeError(`Crop [${left}, ${top}, ${width}, ${height}] is not made of whole pixels.`);
        }

        if (left < 0 || top < 0 || width < 0 || height < 0 || left + width > this.width || top + height > this.height) {
            throw new RangeError(
                `Crop [${left}, ${top}, ${width}, ${height}] falls outside a ${this.width}x${this.height} frame.`,
            );
        }

        switch (this.format) {
            case "rgba": {
                return this.#cropRgba({ left, top, width, height });
            }
            case "yuv420p": {
                return this.#cropYuv420p({ left, top, width, height });
            }
        }
    }

    #cropRgba({ left, top, width, height }: { left: number; top: number; width: number; height: number }): RawFrame {
        const source_stride = this.width * RGBA_BYTES_PER_PIXEL;
        const target_stride = width * RGBA_BYTES_PER_PIXEL;
        const pixels = new Uint8Array(target_stride * height);

        for (let row = 0; row < height; ++row) {
            const source_offset = (top + row) * source_stride + left * RGBA_BYTES_PER_PIXEL;
            pixels.set(this.pixels.subarray(source_offset, source_offset + target_stride), row * target_stride);
        }

        return new RawFrame({ pixels, format: "rgba", width, height });
    }

    #cropYuv420p({ left, top, width, height }: { left: number; top: number; width: number; height: number }): RawFrame {
        if (left % 2 !== 0 || top % 2 !== 0 || width % 2 !== 0 || height % 2 !== 0) {
            throw new RangeError(
                `A yuv420p crop must be even-aligned on both axes, got [${left}, ${top}, ${width}, ${height}].`,
            );
        }

        const source_chroma_width = Math.ceil(this.width / 2);
        const source_chroma_height = Math.ceil(this.height / 2);
        const chroma_width = width / 2;
        const chroma_height = height / 2;

        const luma_size = this.width * this.height;
        const chroma_size = source_chroma_width * source_chroma_height;

        const pixels = new Uint8Array(width * height + 2 * chroma_width * chroma_height);

        for (let row = 0; row < height; ++row) {
            const source_offset = (top + row) * this.width + left;
            pixels.set(this.pixels.subarray(source_offset, source_offset + width), row * width);
        }

        for (let plane = 0; plane < 2; ++plane) {
            const source_plane_start = luma_size + plane * chroma_size;
            const target_plane_start = width * height + plane * chroma_width * chroma_height;

            for (let row = 0; row < chroma_height; ++row) {
                const source_offset = source_plane_start + (top / 2 + row) * source_chroma_width + left / 2;
                pixels.set(
                    this.pixels.subarray(source_offset, source_offset + chroma_width),
                    target_plane_start + row * chroma_width,
                );
            }
        }

        return new RawFrame({ pixels, format: "yuv420p", width, height });
    }
}
