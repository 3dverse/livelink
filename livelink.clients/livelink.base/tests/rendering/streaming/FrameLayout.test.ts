import { describe, expect, it } from "vitest";
import type { Vec2i } from "@3dverse/livelink.core";
import { FrameLayout, type FrameLayoutView } from "../../../sources/rendering/streaming/FrameLayout";
import type { FrameViewport } from "../../../sources/rendering/streaming/FrameViewport";
import { RawFrame } from "../../../sources/rendering/streaming/RawFrame";
import type { RemoteStream } from "../../../sources/rendering/streaming/RemoteStream";
import { Rect } from "../../../sources/rendering/surfaces/Rect";
import type { Entity } from "../../../sources/scene/Entity";

/**
 * An RGBA frame whose every pixel holds its own coordinates.
 */
function makeFrame({ width, height }: { width: number; height: number }): RawFrame {
    const pixels = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; ++y) {
        for (let x = 0; x < width; ++x) {
            pixels.set([x, y, 0, 255], (y * width + x) * 4);
        }
    }
    return new RawFrame({ pixels, format: "rgba", width, height });
}

function viewsOf(sizes: ReadonlyArray<Vec2i>): Array<FrameLayoutView> {
    return sizes.map(size => ({ camera_entity: {} as Entity, size }));
}

describe("FrameLayout.pack", () => {
    it("puts a single view at the origin, filling the frame", () => {
        const { size, viewports } = FrameLayout.pack({ views: viewsOf([[512, 512]]) });

        expect(size).toEqual([512, 512]);
        expect(viewports).toHaveLength(1);
        expect(viewports[0].rect.left).toBe(0);
        expect(viewports[0].rect.top).toBe(0);
        expect(viewports[0].rect.width).toBe(512);
        expect(viewports[0].rect.height).toBe(512);
    });

    it("gives each view its viewport, in order, with what the view says of it", () => {
        const first = {} as Entity;
        const second = {} as Entity;

        const { viewports } = FrameLayout.pack({
            views: [
                { camera_entity: first, size: [256, 256] },
                {
                    camera_entity: second,
                    size: [256, 256],
                    render_target_index: 10,
                    is_camera_controlled_by_current_client: true,
                },
            ],
        });

        expect(viewports[0].camera_entity).toBe(first);
        expect(viewports[0]).not.toHaveProperty("size");
        expect(viewports[1].camera_entity).toBe(second);
        expect(viewports[1].render_target_index).toBe(10);
        expect(viewports[1].is_camera_controlled_by_current_client).toBe(true);
    });

    it("lays views out left to right within the row limit", () => {
        const {
            size,
            viewports: [first, second],
        } = FrameLayout.pack({
            views: viewsOf([
                [256, 256],
                [256, 256],
            ]),
            max_row_width: 1024,
        });

        expect(size).toEqual([512, 256]);
        expect(first.rect.left).toBe(0);
        expect(second.rect.left).toBe(256);
        expect(second.rect.top).toBe(0);
    });

    it("wraps to a new row once the limit is exceeded", () => {
        const { size, viewports } = FrameLayout.pack({
            views: viewsOf([
                [256, 256],
                [256, 256],
                [256, 256],
            ]),
            max_row_width: 512,
        });

        expect(viewports[0].rect.top).toBe(0);
        expect(viewports[1].rect.top).toBe(0);
        // Third view no longer fits the 512px row.
        expect(viewports[2].rect.left).toBe(0);
        expect(viewports[2].rect.top).toBe(256);
        expect(size).toEqual([512, 512]);
    });

    it("wraps by default at the side of the square holding all the views", () => {
        const sixteen = FrameLayout.pack({ views: viewsOf(Array.from({ length: 16 }, (): Vec2i => [256, 256])) });
        expect(sixteen.size).toEqual([1024, 1024]);

        const hundred = FrameLayout.pack({ views: viewsOf(Array.from({ length: 100 }, (): Vec2i => [256, 256])) });
        expect(hundred.size).toEqual([2560, 2560]);
    });

    it("never wraps by default under the widest view", () => {
        const { size, viewports } = FrameLayout.pack({
            views: viewsOf([
                [1024, 16],
                [64, 16],
            ]),
        });

        expect(viewports[1].rect.left).toBe(0);
        expect(viewports[1].rect.top).toBe(16);
        expect(size).toEqual([1024, 32]);
    });

    it("places a view wider than the row limit rather than looping forever", () => {
        const { size, viewports } = FrameLayout.pack({ views: viewsOf([[2048, 128]]), max_row_width: 512 });

        expect(viewports[0].rect.left).toBe(0);
        expect(size).toEqual([2048, 128]);
    });

    it("uses the tallest view of a row as that row's height", () => {
        const { size, viewports } = FrameLayout.pack({
            views: viewsOf([
                [256, 128],
                [256, 256],
                [256, 64],
            ]),
            max_row_width: 512,
        });

        // Row 0 is 256 tall because of the second view, so row 1 starts there.
        expect(viewports[2].rect.top).toBe(256);
        expect(size).toEqual([512, 320]);
    });

    it("rounds odd sizes up to even, so a yuv420p crop stays expressible", () => {
        const { size, viewports } = FrameLayout.pack({ views: viewsOf([[255, 127]]) });

        expect(viewports[0].rect.width).toBe(256);
        expect(viewports[0].rect.height).toBe(128);
        expect(size).toEqual([256, 128]);
    });

    it("drops fractions of pixels", () => {
        const { size } = FrameLayout.pack({ views: viewsOf([[256.9, 1.5]]) });

        expect(size).toEqual([256, 2]);
    });

    it("keeps every rect even-aligned across a multi-row layout", () => {
        const { viewports } = FrameLayout.pack({
            views: viewsOf([
                [251, 121],
                [63, 255],
                [129, 33],
            ]),
            max_row_width: 300,
        });

        for (const { rect } of viewports) {
            expect(rect.left % 2).toBe(0);
            expect(rect.top % 2).toBe(0);
            expect(rect.width % 2).toBe(0);
            expect(rect.height % 2).toBe(0);
        }
    });

    it("returns the extent of its rects, which is what setFrameLayout derives from them", () => {
        const { size, viewports } = FrameLayout.pack({
            views: viewsOf([
                [256, 128],
                [256, 256],
                [256, 64],
            ]),
            max_row_width: 512,
        });

        expect(size).toEqual([
            Math.max(...viewports.map(({ rect }) => rect.right)),
            Math.max(...viewports.map(({ rect }) => rect.bottom)),
        ]);
    });

    it("rejects an empty view list", () => {
        expect(() => FrameLayout.pack({ views: [] })).toThrow(/at least one view/);
    });

    it("rejects a size under one pixel or not finite", () => {
        expect(() => FrameLayout.pack({ views: viewsOf([[0, 256]]) })).toThrow(RangeError);
        expect(() => FrameLayout.pack({ views: viewsOf([[256, -1]]) })).toThrow(RangeError);
        expect(() => FrameLayout.pack({ views: viewsOf([[0.5, 256]]) })).toThrow(RangeError);
        expect(() => FrameLayout.pack({ views: viewsOf([[Number.NaN, 256]]) })).toThrow(RangeError);
        expect(() => FrameLayout.pack({ views: viewsOf([[256, Number.POSITIVE_INFINITY]]) })).toThrow(RangeError);
    });

    it("rejects a row width that is not a positive number", () => {
        const views = viewsOf([[256, 256]]);

        expect(() => FrameLayout.pack({ views, max_row_width: 0 })).toThrow(RangeError);
        expect(() => FrameLayout.pack({ views, max_row_width: -512 })).toThrow(RangeError);
        expect(() => FrameLayout.pack({ views, max_row_width: Number.NaN })).toThrow(RangeError);
    });
});

describe("FrameLayout", () => {
    const left: FrameViewport = { camera_entity: {} as Entity, rect: new Rect({ width: 4, height: 2 }) };
    const right: FrameViewport = { camera_entity: {} as Entity, rect: new Rect({ left: 4, width: 2, height: 4 }) };

    it("has by default the size of the extent of its viewports", () => {
        expect(new FrameLayout({ viewports: [left, right] }).size).toEqual([6, 4]);
        expect(new FrameLayout({ viewports: [] }).size).toEqual([0, 0]);
    });

    it("keeps the size it is given", () => {
        expect(new FrameLayout({ viewports: [left], size: [16, 8] }).size).toEqual([16, 8]);
    });

    it("does not follow the size it was made from", () => {
        const size: Vec2i = [16, 8];
        const layout = new FrameLayout({ viewports: [left], size });
        size[0] = 32;

        expect(layout.size).toEqual([16, 8]);
    });

    it("does not follow the array of viewports it was made from", () => {
        const viewports = [left];
        const layout = new FrameLayout({ viewports });
        viewports.push(right);

        expect(layout.viewports).toEqual([left]);
    });

    it("is what setFrameLayout takes", () => {
        const layout: Parameters<RemoteStream["setFrameLayout"]>[0] = new FrameLayout({ viewports: [left] });
        expect(layout.viewports).toEqual([left]);
    });

    it("crops the image of each viewport out of a frame, in their order", () => {
        const layout = new FrameLayout({ viewports: [left, right] });
        // The renderer pads the frame on the right and bottom.
        const [first, second] = layout.crop({ frame: makeFrame({ width: 8, height: 8 }) });

        expect([first.width, first.height]).toEqual([4, 2]);
        expect(Array.from(first.pixels.subarray(0, 2))).toEqual([0, 0]);
        expect([second.width, second.height]).toEqual([2, 4]);
        expect(Array.from(second.pixels.subarray(0, 2))).toEqual([4, 0]);
        expect(Array.from(second.pixels.subarray(-4, -2))).toEqual([5, 3]);
    });

    it("crops the image of one viewport out of a frame", () => {
        const layout = new FrameLayout({ viewports: [left, right] });
        const cropped = layout.cropViewport({ frame: makeFrame({ width: 8, height: 8 }), viewport: right });

        expect([cropped.width, cropped.height]).toEqual([2, 4]);
        expect(Array.from(cropped.pixels.subarray(0, 2))).toEqual([4, 0]);
    });

    it("rejects a viewport of another layout", () => {
        const layout = new FrameLayout({ viewports: [left] });

        expect(() => layout.cropViewport({ frame: makeFrame({ width: 8, height: 8 }), viewport: right })).toThrow(
            /not one of this frame layout/,
        );
    });

    it("rejects a frame smaller than the layout", () => {
        const layout = new FrameLayout({ viewports: [left], size: [8, 8] });
        const frame = makeFrame({ width: 4, height: 8 });

        expect(() => layout.crop({ frame })).toThrow(/smaller than its 8x8 layout/);
        expect(() => layout.cropViewport({ frame, viewport: left })).toThrow(/smaller than its 8x8 layout/);
    });

    it("crops the views it packed", () => {
        const layout = FrameLayout.pack({
            views: viewsOf([
                [4, 2],
                [2, 2],
            ]),
        });
        const [, second] = layout.crop({ frame: makeFrame({ width: 8, height: 8 }) });

        expect(layout.viewports[1].rect.top).toBe(2);
        expect(Array.from(second.pixels.subarray(0, 2))).toEqual([
            layout.viewports[1].rect.left,
            layout.viewports[1].rect.top,
        ]);
    });
});
