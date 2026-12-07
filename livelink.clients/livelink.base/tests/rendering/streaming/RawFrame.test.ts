import { describe, expect, it } from "vitest";
import { RawFrame } from "../../../sources/rendering/streaming/RawFrame";
import { Rect } from "../../../sources/rendering/surfaces/Rect";

const U_BASE = 100;
const V_BASE = 200;
const CHROMA_ROW_STEP = 10;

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
    return new RawFrame({ pixels, format: "rgba", width, height });
}

/**
 * A yuv420p frame whose luma encodes x, and whose chroma planes encode their own coordinates, each
 * from a base of its own: a crop can be checked positionally in the three planes.
 */
function makeYuvFrame({ width, height }: { width: number; height: number }): RawFrame {
    const chroma_width = Math.ceil(width / 2);
    const chroma_height = Math.ceil(height / 2);
    const chroma_size = chroma_width * chroma_height;
    const pixels = new Uint8Array(width * height + 2 * chroma_size);

    for (let y = 0; y < height; ++y) {
        for (let x = 0; x < width; ++x) {
            pixels[y * width + x] = x;
        }
    }
    for (let y = 0; y < chroma_height; ++y) {
        for (let x = 0; x < chroma_width; ++x) {
            const value = y * CHROMA_ROW_STEP + x;
            pixels[width * height + y * chroma_width + x] = U_BASE + value;
            pixels[width * height + chroma_size + y * chroma_width + x] = V_BASE + value;
        }
    }

    return new RawFrame({ pixels, format: "yuv420p", width, height });
}

describe("RawFrame.byteLength", () => {
    it("counts 4 bytes per pixel for rgba", () => {
        expect(RawFrame.byteLength({ format: "rgba", width: 64, height: 32 })).toBe(64 * 32 * 4);
    });

    it("counts 1.5 bytes per pixel for yuv420p", () => {
        expect(RawFrame.byteLength({ format: "yuv420p", width: 64, height: 32 })).toBe(64 * 32 * 1.5);
    });

    it("rounds the chroma planes of an odd yuv420p frame up", () => {
        expect(RawFrame.byteLength({ format: "yuv420p", width: 7, height: 5 })).toBe(7 * 5 + 2 * 4 * 3);
    });
});

describe("RawFrame", () => {
    it("holds the pixels it is given", () => {
        const pixels = new Uint8Array(8 * 4 * 4);
        const frame = new RawFrame({ pixels, format: "rgba", width: 8, height: 4 });

        expect(frame.pixels).toBe(pixels);
        expect([frame.format, frame.width, frame.height]).toEqual(["rgba", 8, 4]);
    });

    it("rejects pixels that are not the bytes of its format and size", () => {
        expect(() => new RawFrame({ pixels: new Uint8Array(124), format: "rgba", width: 8, height: 4 })).toThrow(
            /holds 128 bytes, got 124/,
        );
        expect(() => new RawFrame({ pixels: new Uint8Array(128), format: "yuv420p", width: 8, height: 4 })).toThrow(
            /holds 48 bytes, got 128/,
        );
    });

    it("rejects a size that is not made of whole pixels", () => {
        expect(() => new RawFrame({ pixels: new Uint8Array(0), format: "rgba", width: 2.5, height: 4 })).toThrow(
            /whole pixels/,
        );
        expect(() => new RawFrame({ pixels: new Uint8Array(0), format: "rgba", width: 8, height: -1 })).toThrow(
            /whole pixels/,
        );
    });
});

describe("RawFrame.crop (rgba)", () => {
    it("copies the whole frame when the rect covers it", () => {
        const frame = makeRgbaFrame({ width: 8, height: 4 });
        const cropped = frame.crop({ rect: new Rect({ width: 8, height: 4 }) });

        expect(cropped).toEqual(frame);
        expect(cropped.pixels).not.toBe(frame.pixels);
        expect(cropped.pixels.buffer).not.toBe(frame.pixels.buffer);
    });

    it("copies the requested region only", () => {
        const frame = makeRgbaFrame({ width: 8, height: 4 });
        const cropped = frame.crop({ rect: new Rect({ left: 2, top: 1, width: 4, height: 2 }) });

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
        const cropped = frame.crop({ rect: new Rect({ left: 2, top: 1, width: 4, height: 2 }) });

        cropped.pixels[0] = 99;
        expect(frame.pixels[(1 * 8 + 2) * 4]).toBe(2);
    });

    it("rejects a region reaching outside the frame", () => {
        const frame = makeRgbaFrame({ width: 8, height: 4 });
        expect(() => frame.crop({ rect: new Rect({ left: 6, top: 0, width: 4, height: 2 }) })).toThrow(/outside/);
        expect(() => frame.crop({ rect: new Rect({ left: 0, top: 3, width: 2, height: 2 }) })).toThrow(/outside/);
    });

    it("rejects a region that is not made of whole pixels", () => {
        const frame = makeRgbaFrame({ width: 8, height: 4 });
        expect(() => frame.crop({ rect: new Rect({ left: 0.5, top: 0, width: 4, height: 2 }) })).toThrow(
            /whole pixels/,
        );
        expect(() => frame.crop({ rect: new Rect({ left: 0, top: 0, width: 2.5, height: 2 }) })).toThrow(
            /whole pixels/,
        );
    });
});

describe("RawFrame.crop (yuv420p)", () => {
    const rect = new Rect({ left: 2, top: 2, width: 4, height: 2 });

    // The crop's chroma is the 2x1 block at (1, 1) of each plane.
    const chroma = 1 * CHROMA_ROW_STEP + 1;
    const expected_pixels = [
        ...[2, 3, 4, 5],
        ...[2, 3, 4, 5],
        ...[U_BASE + chroma, U_BASE + chroma + 1],
        ...[V_BASE + chroma, V_BASE + chroma + 1],
    ];

    it("crops all three planes, chroma at half resolution", () => {
        const cropped = makeYuvFrame({ width: 8, height: 4 }).crop({ rect });

        expect(cropped.format).toBe("yuv420p");
        expect(cropped.width).toBe(4);
        expect(cropped.height).toBe(2);
        expect(Array.from(cropped.pixels)).toEqual(expected_pixels);
    });

    it("crops a frame of odd dimensions, whose chroma planes are rounded up", () => {
        const cropped = makeYuvFrame({ width: 7, height: 5 }).crop({ rect });

        expect(Array.from(cropped.pixels)).toEqual(expected_pixels);
    });

    it("rejects an odd-aligned rect, which the chroma planes cannot express", () => {
        const frame = makeYuvFrame({ width: 8, height: 4 });
        expect(() => frame.crop({ rect: new Rect({ left: 1, top: 0, width: 4, height: 2 }) })).toThrow(/even-aligned/);
        expect(() => frame.crop({ rect: new Rect({ left: 0, top: 0, width: 3, height: 2 }) })).toThrow(/even-aligned/);
    });
});
