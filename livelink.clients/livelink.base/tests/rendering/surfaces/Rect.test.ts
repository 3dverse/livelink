import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Rect } from "../../../sources/rendering/surfaces/Rect";
import { RelativeRect } from "../../../sources/rendering/surfaces/RelativeRect";
import { logger } from "../../../sources/logger";

// ---------------------------------------------------------------------------

describe("Rect construction", () => {
    it("derives width and height when right and bottom are given", () => {
        const r = new Rect({ left: 10, top: 20, right: 110, bottom: 70 });
        expect(r.width).toBe(100);
        expect(r.height).toBe(50);
    });

    it("derives right and bottom when width and height are given", () => {
        const r = new Rect({ left: 10, top: 20, width: 100, height: 50 });
        expect(r.right).toBe(110);
        expect(r.bottom).toBe(70);
    });

    it("defaults left and top to 0", () => {
        const r = new Rect({ width: 100, height: 50 });
        expect(r.left).toBe(0);
        expect(r.top).toBe(0);
        expect(r.right).toBe(100);
        expect(r.bottom).toBe(50);
    });

    it("prefers explicit right/bottom over width/height for right and bottom fields", () => {
        const r = new Rect({ left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100 });
        expect(r.right).toBe(200);
        expect(r.bottom).toBe(100);
    });
});

// ---------------------------------------------------------------------------

describe("Rect validation", () => {
    beforeEach(() => vi.spyOn(logger, "error").mockImplementation(() => {}));
    afterEach(() => vi.restoreAllMocks());

    it("logs error when neither right nor width is provided", () => {
        new Rect({ height: 50 });
        expect(logger.error).toHaveBeenCalled();
    });

    it("logs error when neither bottom nor height is provided", () => {
        new Rect({ width: 100 });
        expect(logger.error).toHaveBeenCalled();
    });

    it("logs error for negative left", () => {
        new Rect({ left: -1, width: 100, height: 50 });
        expect(logger.error).toHaveBeenCalled();
    });

    it("logs error for negative top", () => {
        new Rect({ top: -1, width: 100, height: 50 });
        expect(logger.error).toHaveBeenCalled();
    });

    it("logs error for negative width", () => {
        new Rect({ width: -10, height: 50 });
        expect(logger.error).toHaveBeenCalled();
    });

    it("logs error when left >= right", () => {
        new Rect({ left: 100, right: 50, height: 50 });
        expect(logger.error).toHaveBeenCalled();
    });

    it("logs error when top >= bottom", () => {
        new Rect({ top: 100, bottom: 50, width: 50 });
        expect(logger.error).toHaveBeenCalled();
    });

    it("logs error when left + width is inconsistent with right", () => {
        new Rect({ left: 10, right: 100, width: 50, height: 50 });
        expect(logger.error).toHaveBeenCalled();
    });

    it("logs error when top + height is inconsistent with bottom", () => {
        new Rect({ top: 10, bottom: 100, width: 50, height: 50 });
        expect(logger.error).toHaveBeenCalled();
    });

    it("does not log error for a valid rect", () => {
        new Rect({ left: 10, top: 10, width: 100, height: 50 });
        expect(logger.error).not.toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------

describe("RelativeRect", () => {
    beforeEach(() => vi.spyOn(logger, "error").mockImplementation(() => {}));
    afterEach(() => vi.restoreAllMocks());

    it("default covers the full [0,1] x [0,1] area", () => {
        const d = RelativeRect.default;
        expect(d.left).toBe(0);
        expect(d.top).toBe(0);
        expect(d.right).toBe(1);
        expect(d.bottom).toBe(1);
        expect(d.width).toBe(1);
        expect(d.height).toBe(1);
    });

    it("constructor defaults width and height to 1", () => {
        const r = new RelativeRect({});
        expect(r.width).toBe(1);
        expect(r.height).toBe(1);
    });

    it("accepts valid relative values without logging an error", () => {
        new RelativeRect({ left: 0.1, top: 0.2, width: 0.5, height: 0.4 });
        expect(logger.error).not.toHaveBeenCalled();
    });

    it("logs error when a value exceeds the [0,1] range", () => {
        new RelativeRect({ left: 0, top: 0, width: 1.5, height: 1 });
        expect(logger.error).toHaveBeenCalled();
    });
});
