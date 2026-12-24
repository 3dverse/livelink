import { describe, expect, it } from "vitest";
import { RotationSuspension } from "../../../sources/rendering/camera/RotationSuspension";

const SPEEDS = { azimuthRotateSpeed: 1, polarRotateSpeed: 1, pointerRotateSensitivity: 0.1 };

describe("RotationSuspension", () => {
    it("zeroes every rotate speed while held", () => {
        const controls = { ...SPEEDS };
        new RotationSuspension(controls).suspend();

        expect(controls).toEqual({ azimuthRotateSpeed: 0, polarRotateSpeed: 0, pointerRotateSensitivity: 0 });
    });

    it("gives the speeds back on release", () => {
        const controls = { ...SPEEDS };
        const suspension = new RotationSuspension(controls);

        suspension.suspend();
        suspension.resume();

        expect(controls).toEqual(SPEEDS);
    });

    // A pinch: each finger starts a pick, and the second starts before the first has landed.
    it("gives the speeds back when two holds overlap", () => {
        const controls = { ...SPEEDS };
        const suspension = new RotationSuspension(controls);

        suspension.suspend();
        suspension.suspend();
        suspension.resume();
        suspension.resume();

        expect(controls).toEqual(SPEEDS);
    });

    it("keeps rotation off until the last overlapping hold is released", () => {
        const controls = { ...SPEEDS };
        const suspension = new RotationSuspension(controls);

        suspension.suspend();
        suspension.suspend();
        suspension.resume();

        expect(controls.azimuthRotateSpeed).toBe(0);
    });

    it("ignores a release with nothing held", () => {
        const controls = { ...SPEEDS };
        const suspension = new RotationSuspension(controls);

        suspension.resume();
        controls.azimuthRotateSpeed = 2;
        suspension.suspend();
        suspension.resume();

        expect(controls.azimuthRotateSpeed).toBe(2);
    });
});
