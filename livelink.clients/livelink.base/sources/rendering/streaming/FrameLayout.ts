//------------------------------------------------------------------------------
import type { Vec2i } from "@3dverse/livelink.core";
import { Rect } from "../surfaces/Rect";

/**
 * Chroma planes in `yuv420p` are half resolution on both axes, so an odd origin or size cannot be
 * expressed on them. Aligning every rect costs at most one pixel per axis and makes the per-view
 * crop exact for both pixel formats.
 */
const ALIGNMENT = 2;

/**
 * Lays out the sizes several cameras ask for inside the one frame a client renders.
 *
 * Places them left to right, wrapping to a new row when the current one would grow past
 * `max_row_width`. Feed the rects to `setFrameLayout` and crop each camera back out with
 * {@link cropFrame}.
 *
 * The size returned is the frame's *content*: the renderer rounds its own frame up to the codec's
 * macroblock multiple, padding on the right and bottom only, so every rect stays valid in the
 * encoded frame.
 *
 * @param params
 * @param params.sizes - The `[width, height]` each camera wants, in pixels.
 * @param params.max_row_width - The width at which the layout wraps to a new row. Four times the
 * widest size by default, which keeps a handful of cameras on one row and a large set roughly
 * square.
 *
 * @returns The content size of the frame, and one rect per size, in the order the sizes were given.
 *
 * @throws If no size is given.
 * @throws RangeError if a size is not positive and finite on both axes.
 *
 * @category Streaming
 */
export function packFrameLayout({ sizes, max_row_width }: { sizes: ReadonlyArray<Vec2i>; max_row_width?: number }): {
    size: Vec2i;
    rects: Array<Rect>;
} {
    if (sizes.length === 0) {
        throw new Error("A frame layout needs at least one view.");
    }

    for (const [width, height] of sizes) {
        if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
            throw new RangeError(`Invalid view size [${width}, ${height}]: both axes must be positive numbers.`);
        }
    }

    const aligned = sizes.map(([width, height]): Vec2i => [align(width), align(height)]);
    const row_limit = max_row_width ?? Math.max(...aligned.map(([width]) => width)) * 4;

    const rects: Array<Rect> = [];
    let cursor_x = 0;
    let row_top = 0;
    let row_height = 0;
    let content_width = 0;

    for (const [width, height] of aligned) {
        // Wrap before placing, never on the first view of a row: one view wider than the limit
        // still has to go somewhere.
        if (cursor_x > 0 && cursor_x + width > row_limit) {
            row_top += row_height;
            cursor_x = 0;
            row_height = 0;
        }

        rects.push(new Rect({ left: cursor_x, top: row_top, width, height }));

        cursor_x += width;
        row_height = Math.max(row_height, height);
        content_width = Math.max(content_width, cursor_x);
    }

    return { size: [content_width, row_top + row_height], rects };
}

function align(value: number): number {
    const floored = Math.floor(value);
    const remainder = floored % ALIGNMENT;
    return remainder === 0 ? floored : floored + (ALIGNMENT - remainder);
}
