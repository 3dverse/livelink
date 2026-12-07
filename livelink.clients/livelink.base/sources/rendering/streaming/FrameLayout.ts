//------------------------------------------------------------------------------
import type { Vec2i } from "@3dverse/livelink.core";

//------------------------------------------------------------------------------
import type { FrameViewport } from "./FrameViewport";
import type { RawFrame } from "./RawFrame";
import { Rect } from "../surfaces/Rect";

/**
 * Chroma planes in `yuv420p` are half resolution on both axes, so an odd origin or size cannot be
 * expressed on them. Aligning every rect costs at most one pixel per axis and lets
 * {@link RawFrame.crop} take each view out of a frame of either pixel format.
 */
const ALIGNMENT = 2;

/**
 * A viewport to place in a frame: a {@link FrameViewport} whose rect is yet to be decided, and the
 * size it asks for.
 *
 * @category Streaming
 */
export type FrameLayoutView = Omit<FrameViewport, "rect"> & {
    /**
     * The `[width, height]` asked for, in pixels. Fractions of pixels are dropped, and an odd
     * size is rounded up to the next even one.
     */
    size: Vec2i;
};

/**
 * The frame a client renders: its viewports, and the size of its content. What `setFrameLayout`
 * takes.
 *
 * The renderer's frame is that size rounded up to the multiple its codec needs, padded on the
 * right and bottom only: every viewport's rect stays valid in the encoded frame.
 *
 * A layout does not change: another layout is another object.
 *
 * ```typescript
 * // One frame for two cameras, each asking for its own size.
 * const layout = FrameLayout.pack({
 *     views: [
 *         { camera_entity: front_camera, size: [640, 480] },
 *         { camera_entity: top_camera, size: [320, 240] },
 *     ],
 * });
 * livelink.setFrameLayout(layout);
 *
 * // In the consumer of a decoder handing back RawFrames: one image per camera.
 * consumeDecodedFrame({ decoded_frame }: { decoded_frame: DecodedFrame<RawFrame> }): void {
 *     const [front_image, top_image] = layout.crop({ frame: decoded_frame.pixels });
 * }
 * ```
 *
 * @category Streaming
 */
export class FrameLayout {
    /**
     * The viewports of the frame, back to front.
     */
    readonly viewports: ReadonlyArray<FrameViewport>;

    /**
     * The size of the frame's content, in pixels.
     */
    readonly size: Vec2i;

    /**
     * @param params
     * @param params.viewports - The viewports of the frame, back to front.
     * @param params.size - The size of the frame's content, in pixels. By default the extent of
     * the viewports: from the frame's origin to their furthest right and bottom edges.
     */
    constructor({ viewports, size }: { viewports: ReadonlyArray<FrameViewport>; size?: Vec2i }) {
        this.viewports = [...viewports];
        this.size = size
            ? [...size]
            : [
                  Math.max(0, ...viewports.map(({ rect }) => rect.right)),
                  Math.max(0, ...viewports.map(({ rect }) => rect.bottom)),
              ];
    }

    /**
     * Lays several views out inside one frame.
     *
     * Places them left to right, wrapping to a new row when the current one would grow past
     * `max_row_width`. Every rect is even-aligned, so that {@link FrameLayout.crop} takes each
     * view back out of a frame of either pixel format.
     *
     * @param params
     * @param params.views - The views, each with the size it asks for.
     * @param params.max_row_width - The width at which the layout wraps to a new row. By default
     * the side of the square holding the area of all the views, and no less than the widest view:
     * the frame comes out roughly square.
     *
     * @returns The layout: one viewport per view, in the order the views were given, and the size
     * containing them all.
     *
     * @throws If no view is given.
     * @throws RangeError if a size is not a finite number of at least one pixel on both axes, or
     * if `max_row_width` is not a positive number.
     */
    static pack({
        views,
        max_row_width,
    }: {
        views: ReadonlyArray<FrameLayoutView>;
        max_row_width?: number;
    }): FrameLayout {
        if (views.length === 0) {
            throw new Error("A frame layout needs at least one view.");
        }

        for (const {
            size: [width, height],
        } of views) {
            if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
                throw new RangeError(`Invalid view size [${width}, ${height}]: both axes must be at least one pixel.`);
            }
        }

        if (max_row_width !== undefined && !(max_row_width > 0)) {
            throw new RangeError(`Invalid row width ${max_row_width}: it must be a positive number.`);
        }

        const sizes = views.map(({ size: [width, height] }): Vec2i => [align(width), align(height)]);
        const row_limit = max_row_width ?? defaultRowLimit({ sizes });

        const viewports: Array<FrameViewport> = [];
        let cursor_x = 0;
        let row_top = 0;
        let row_height = 0;
        let content_width = 0;

        views.forEach(({ size: _size, ...viewport }, index) => {
            const [width, height] = sizes[index];

            // Wrap before placing, never on the first view of a row: one view wider than the
            // limit still has to go somewhere.
            if (cursor_x > 0 && cursor_x + width > row_limit) {
                row_top += row_height;
                cursor_x = 0;
                row_height = 0;
            }

            viewports.push({ ...viewport, rect: new Rect({ left: cursor_x, top: row_top, width, height }) });

            cursor_x += width;
            row_height = Math.max(row_height, height);
            content_width = Math.max(content_width, cursor_x);
        });

        return new FrameLayout({ viewports, size: [content_width, row_top + row_height] });
    }

    /**
     * Takes the image of each viewport out of a decoded frame.
     *
     * @param params
     * @param params.frame - A frame rendered with this layout.
     *
     * @returns One frame per viewport, in the order of the viewports, sharing nothing with `frame`.
     *
     * @throws RangeError if the frame is smaller than the layout, or as {@link RawFrame.crop} does.
     */
    crop({ frame }: { frame: RawFrame }): Array<RawFrame> {
        this.#checkFrame({ frame });
        return this.viewports.map(({ rect }) => frame.crop({ rect }));
    }

    /**
     * Takes the image of one viewport out of a decoded frame.
     *
     * @param params
     * @param params.frame - A frame rendered with this layout.
     * @param params.viewport - One of the viewports of this layout: the object itself, as
     * {@link FrameLayout.viewports} holds it, not another one equal to it.
     *
     * @returns A frame holding the viewport's image, sharing nothing with `frame`.
     *
     * @throws If the viewport is not one of this layout.
     * @throws RangeError if the frame is smaller than the layout, or as {@link RawFrame.crop} does.
     */
    cropViewport({ frame, viewport }: { frame: RawFrame; viewport: FrameViewport }): RawFrame {
        if (!this.viewports.includes(viewport)) {
            throw new Error("The viewport is not one of this frame layout.");
        }

        this.#checkFrame({ frame });
        return frame.crop({ rect: viewport.rect });
    }

    /**
     * A frame rendered with the layout is at least its size: the renderer only pads it.
     */
    #checkFrame({ frame }: { frame: RawFrame }): void {
        const [width, height] = this.size;
        if (frame.width < width || frame.height < height) {
            throw new RangeError(
                `A ${frame.width}x${frame.height} frame is smaller than its ${width}x${height} layout.`,
            );
        }
    }
}

/**
 * The side of the square holding the area of all the sizes, and no less than the widest.
 */
function defaultRowLimit({ sizes }: { sizes: ReadonlyArray<Vec2i> }): number {
    const area = sizes.reduce((sum, [width, height]) => sum + width * height, 0);
    const widest = Math.max(...sizes.map(([width]) => width));
    return Math.max(widest, Math.ceil(Math.sqrt(area)));
}

function align(value: number): number {
    const floored = Math.floor(value);
    const remainder = floored % ALIGNMENT;
    return remainder === 0 ? floored : floored + (ALIGNMENT - remainder);
}
