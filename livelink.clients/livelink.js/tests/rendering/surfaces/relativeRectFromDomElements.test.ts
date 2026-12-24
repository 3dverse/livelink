import { describe, expect, it } from "vitest";
import { InvalidSizeError } from "../../../sources/rendering/surfaces/InvalidSizeError";
import { OutOfBoundsError } from "../../../sources/rendering/surfaces/OutOfBoundsError";
import { relativeRectFromDomElements } from "../../../sources/rendering/surfaces/relativeRectFromDomElements";

describe("relativeRectFromDomElements", () => {
    function mockElement(rect: Partial<DOMRect>): HTMLElement {
        const full = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: (): void => {} };
        return { getBoundingClientRect: () => ({ ...full, ...rect }) } as unknown as HTMLElement;
    }

    it("returns correct relative rect for a centered element", () => {
        const parent = mockElement({ left: 0, top: 0, width: 1000, height: 500 });
        const element = mockElement({ left: 250, top: 125, width: 500, height: 250 });

        const r = relativeRectFromDomElements({ element, parent });

        expect(r.left).toBeCloseTo(0.25);
        expect(r.top).toBeCloseTo(0.25);
        expect(r.width).toBeCloseTo(0.5);
        expect(r.height).toBeCloseTo(0.5);
    });

    it("returns default rect when element fills the parent exactly", () => {
        const parent = mockElement({ left: 0, top: 0, width: 800, height: 600 });
        const element = mockElement({ left: 0, top: 0, width: 800, height: 600 });

        const r = relativeRectFromDomElements({ element, parent });

        expect(r.left).toBe(0);
        expect(r.top).toBe(0);
        expect(r.width).toBeCloseTo(1);
        expect(r.height).toBeCloseTo(1);
    });

    it("clamps an element that exceeds its parent by a fraction of a pixel", () => {
        const parent = mockElement({ left: 1680, top: 10, width: 1181.015625, height: 600.015625 });
        const right = mockElement({ left: 2270.515625, top: 310.015625, width: 590.515625, height: 300.015625 });
        const topLeft = mockElement({ left: 1679.984375, top: 9.984375, width: 590.515625, height: 300.015625 });

        const r = relativeRectFromDomElements({ element: right, parent });
        expect(r.left).toBeCloseTo(0.5);
        expect(r.top).toBeCloseTo(0.5);
        expect(r.right).toBeLessThanOrEqual(1);
        expect(r.bottom).toBeLessThanOrEqual(1);

        const l = relativeRectFromDomElements({ element: topLeft, parent });
        expect(l.left).toBe(0);
        expect(l.top).toBe(0);
    });

    it("throws OutOfBoundsError when element exceeds its parent by a whole pixel", () => {
        const parent = mockElement({ left: 0, top: 0, width: 800, height: 600 });
        const element = mockElement({ left: 400, top: 0, width: 401, height: 600 });

        expect(() => relativeRectFromDomElements({ element, parent })).toThrow(OutOfBoundsError);
    });

    it("throws InvalidSizeError when element has zero width", () => {
        const parent = mockElement({ left: 0, top: 0, width: 800, height: 600 });
        const element = mockElement({ left: 0, top: 0, width: 0, height: 600 });

        expect(() => relativeRectFromDomElements({ element, parent })).toThrow(InvalidSizeError);
    });

    it("throws InvalidSizeError when element has zero height", () => {
        const parent = mockElement({ left: 0, top: 0, width: 800, height: 600 });
        const element = mockElement({ left: 0, top: 0, width: 800, height: 0 });

        expect(() => relativeRectFromDomElements({ element, parent })).toThrow(InvalidSizeError);
    });

    it("throws OutOfBoundsError when element extends beyond parent", () => {
        const parent = mockElement({ left: 0, top: 0, width: 800, height: 600 });
        const element = mockElement({ left: 700, top: 0, width: 200, height: 100 });

        expect(() => relativeRectFromDomElements({ element, parent })).toThrow(OutOfBoundsError);
    });

    it("throws OutOfBoundsError when element has negative relative position", () => {
        const parent = mockElement({ left: 100, top: 100, width: 800, height: 600 });
        const element = mockElement({ left: 50, top: 100, width: 200, height: 100 });

        expect(() => relativeRectFromDomElements({ element, parent })).toThrow(OutOfBoundsError);
    });
});

// ---------------------------------------------------------------------------

describe("InvalidSizeError", () => {
    it("stores the rect and formats the message", () => {
        const rect = { width: 0, height: 100 } as DOMRect;
        const err = new InvalidSizeError(rect);

        expect(err).toBeInstanceOf(Error);
        expect(err.rect).toBe(rect);
        expect(err.message).toContain("0");
        expect(err.message).toContain("100");
    });
});

describe("OutOfBoundsError", () => {
    it("stores both rects", () => {
        const rect = { width: 200, height: 100 } as DOMRect;
        const parentRect = { width: 800, height: 600 } as DOMRect;
        const err = new OutOfBoundsError(rect, parentRect);

        expect(err).toBeInstanceOf(Error);
        expect(err.rect).toBe(rect);
        expect(err.parentRect).toBe(parentRect);
    });
});
