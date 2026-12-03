import { describe, expect, it } from "vitest";
import { computeFrameByteLength, cropFrame, type RawFrame } from "../../../sources/rendering/streaming/RawFrame";
import { Rect } from "../../../sources/rendering/surfaces/Rect";

/**
 * An RGBA frame whose every pixel encodes its own coordinates, so a crop can be checked positionally.
 */
function makeRgbaFrame({ width, height }: { width: number; height: number }): RawFrame {
    const pixels = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; ++y) {
        for (let x = 0; x < width; ++x) {
            const offset = (y * width + x) * 4;
            pixels[offset] = x;
            pixels[offset + 1] = y;
            pixels[offset + 2] = 0;
            pixels[offset + 3] = 255;
        }
    }
    return { pixels, format: "rgba", width, height };
}

/**
 * A yuv420p frame whose luma encodes x and whose chroma planes are filled with distinct constants.
 */
function makeYuvFrame({ width, height }: { width: number; height: number }): RawFrame {
    const chroma_width = width / 2;
    const chroma_height = height / 2;
    const pixels = new Uint8Array(width * height + 2 * chroma_width * chroma_height);

    for (let y = 0; y < height; ++y) {
        for (let x = 0; x < width; ++x) {
            pixels[y * width + x] = x;
        }
    }
    for (let i = 0; i < chroma_width * chroma_height; ++i) {
        pixels[width * height + i] = 100 + (i % 2);
        pixels[width * height + chroma_width * chroma_height + i] = 200 + (i % 2);
    }

    return { pixels, format: "yuv420p", width, height };
}

describe("computeFrameByteLength", () => {
    it("counts 4 bytes per pixel for rgba", () => {
        expect(computeFrameByteLength({ format: "rgba", width: 64, height: 32 })).toBe(64 * 32 * 4);
    });

    it("counts 1.5 bytes per pixel for yuv420p", () => {
        expect(computeFrameByteLength({ format: "yuv420p", width: 64, height: 32 })).toBe(64 * 32 * 1.5);
    });
});

describe("cropFrame (rgba)", () => {
    it("returns the same object when the rect covers the whole frame", () => {
        const frame = makeRgbaFrame({ width: 8, height: 4 });
        expect(cropFrame({ frame, rect: new Rect({ width: 8, height: 4 }) })).toBe(frame);
    });

    it("copies the requested region only", () => {
        const frame = makeRgbaFrame({ width: 8, height: 4 });
        const cropped = cropFrame({ frame, rect: new Rect({ left: 2, top: 1, width: 4, height: 2 }) });

        expect(cropped.width).toBe(4);
        expect(cropped.height).toBe(2);
        expect(cropped.pixels.byteLength).toBe(4 * 2 * 4);

        // Top-left of the crop is the source pixel (2, 1).
        expect(cropped.pixels[0]).toBe(2);
        expect(cropped.pixels[1]).toBe(1);
        // Bottom-right of the crop is the source pixel (5, 2).
        const last = (1 * 4 + 3) * 4;
        expect(cropped.pixels[last]).toBe(5);
        expect(cropped.pixels[last + 1]).toBe(2);
    });

    it("does not alias the source buffer", () => {
        const frame = makeRgbaFrame({ width: 8, height: 4 });
        const cropped = cropFrame({ frame, rect: new Rect({ left: 2, top: 1, width: 4, height: 2 }) });

        cropped.pixels[0] = 99;
        expect(frame.pixels[(1 * 8 + 2) * 4]).toBe(2);
    });

    it("rejects a region reaching outside the frame", () => {
        const frame = makeRgbaFrame({ width: 8, height: 4 });
        expect(() => cropFrame({ frame, rect: new Rect({ left: 6, top: 0, width: 4, height: 2 }) })).toThrow(
            RangeError,
        );
        expect(() => cropFrame({ frame, rect: new Rect({ left: -2, top: 0, width: 2, height: 2 }) })).toThrow(
            RangeError,
        );
    });
});

describe("cropFrame (yuv420p)", () => {
    it("crops all three planes, chroma at half resolution", () => {
        const frame = makeYuvFrame({ width: 8, height: 4 });
        const cropped = cropFrame({ frame, rect: new Rect({ left: 2, top: 2, width: 4, height: 2 }) });

        expect(cropped.format).toBe("yuv420p");
        expect(cropped.width).toBe(4);
        expect(cropped.height).toBe(2);
        // 4x2 luma + two 2x1 chroma planes.
        expect(cropped.pixels.byteLength).toBe(4 * 2 + 2 * 2 * 1);

        // Luma row 0 of the crop is source row 2, starting at x = 2.
        expect(Array.from(cropped.pixels.subarray(0, 4))).toEqual([2, 3, 4, 5]);

        // Chroma comes from the right plane: U in the 100s, V in the 200s.
        const u = cropped.pixels.subarray(8, 10);
        const v = cropped.pixels.subarray(10, 12);
        expect(u.every(value => value >= 100 && value < 102)).toBe(true);
        expect(v.every(value => value >= 200 && value < 202)).toBe(true);
    });

    it("rejects an odd-aligned rect, which the chroma planes cannot express", () => {
        const frame = makeYuvFrame({ width: 8, height: 4 });
        expect(() => cropFrame({ frame, rect: new Rect({ left: 1, top: 0, width: 4, height: 2 }) })).toThrow(
            /even-aligned/,
        );
        expect(() => cropFrame({ frame, rect: new Rect({ left: 0, top: 0, width: 3, height: 2 }) })).toThrow(
            /even-aligned/,
        );
    });
});
