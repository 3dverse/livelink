import { describe, expect, it } from "vitest";
import { packFrameLayout } from "../../../sources/rendering/streaming/FrameLayout";

describe("packFrameLayout", () => {
    it("puts a single view at the origin, filling the frame", () => {
        const { size, rects } = packFrameLayout({ sizes: [[512, 512]] });

        expect(size).toEqual([512, 512]);
        expect(rects).toHaveLength(1);
        expect(rects[0].left).toBe(0);
        expect(rects[0].top).toBe(0);
        expect(rects[0].width).toBe(512);
        expect(rects[0].height).toBe(512);
    });

    it("lays views out left to right within the row limit", () => {
        const {
            size,
            rects: [first, second],
        } = packFrameLayout({
            sizes: [
                [256, 256],
                [256, 256],
            ],
            max_row_width: 1024,
        });

        expect(size).toEqual([512, 256]);
        expect(first.left).toBe(0);
        expect(second.left).toBe(256);
        expect(second.top).toBe(0);
    });

    it("wraps to a new row once the limit is exceeded", () => {
        const { size, rects } = packFrameLayout({
            sizes: [
                [256, 256],
                [256, 256],
                [256, 256],
            ],
            max_row_width: 512,
        });

        expect(rects[0].top).toBe(0);
        expect(rects[1].top).toBe(0);
        // Third view no longer fits the 512px row.
        expect(rects[2].left).toBe(0);
        expect(rects[2].top).toBe(256);
        expect(size).toEqual([512, 512]);
    });

    it("places a view wider than the row limit rather than looping forever", () => {
        const { size, rects } = packFrameLayout({ sizes: [[2048, 128]], max_row_width: 512 });

        expect(rects[0].left).toBe(0);
        expect(size).toEqual([2048, 128]);
    });

    it("uses the tallest view of a row as that row's height", () => {
        const { size, rects } = packFrameLayout({
            sizes: [
                [256, 128],
                [256, 256],
                [256, 64],
            ],
            max_row_width: 512,
        });

        // Row 0 is 256 tall because of the second view, so row 1 starts there.
        expect(rects[2].top).toBe(256);
        expect(size).toEqual([512, 320]);
    });

    it("rounds odd sizes up to even, so a yuv420p crop stays expressible", () => {
        const { size, rects } = packFrameLayout({ sizes: [[255, 127]] });

        expect(rects[0].width).toBe(256);
        expect(rects[0].height).toBe(128);
        expect(size).toEqual([256, 128]);
    });

    it("keeps every rect even-aligned across a multi-row layout", () => {
        const { rects } = packFrameLayout({
            sizes: [
                [251, 121],
                [63, 255],
                [129, 33],
            ],
            max_row_width: 300,
        });

        for (const rect of rects) {
            expect(rect.left % 2).toBe(0);
            expect(rect.top % 2).toBe(0);
            expect(rect.width % 2).toBe(0);
            expect(rect.height % 2).toBe(0);
        }
    });

    it("returns the extent of its rects, which is what setFrameLayout derives from them", () => {
        const { size, rects } = packFrameLayout({
            sizes: [
                [256, 128],
                [256, 256],
                [256, 64],
            ],
            max_row_width: 512,
        });

        expect(size).toEqual([Math.max(...rects.map(rect => rect.right)), Math.max(...rects.map(rect => rect.bottom))]);
    });

    it("rejects an empty view list", () => {
        expect(() => packFrameLayout({ sizes: [] })).toThrow(/at least one view/);
    });

    it("rejects a non-positive or non-finite size", () => {
        expect(() => packFrameLayout({ sizes: [[0, 256]] })).toThrow(RangeError);
        expect(() => packFrameLayout({ sizes: [[256, -1]] })).toThrow(RangeError);
        expect(() => packFrameLayout({ sizes: [[Number.NaN, 256]] })).toThrow(RangeError);
    });
});
