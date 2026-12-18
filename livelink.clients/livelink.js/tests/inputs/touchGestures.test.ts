import { describe, expect, it } from "vitest";
import { ACTION } from "@3dverse/livelink-camera-controls";
import { centroidOf, touchBindingIncludes, touchStickDeflection } from "../../sources/inputs/touchGestures";
import * as CameraControllerPresets from "../../sources/rendering/camera/CameraControllerPresets";

const ROTATE_ACTIONS = [ACTION.TOUCH_ROTATE, ACTION.TOUCH_ZOOM_ROTATE, ACTION.TOUCH_DOLLY_ROTATE];

describe("touchBindingIncludes", () => {
    const { touches } = CameraControllerPresets.pointer_locked_orbital;
    const bindings = { one: touches!.one!, two: touches!.two!, three: touches!.three! };

    it("finds the rotate binding of one finger", () => {
        expect(touchBindingIncludes({ touches: bindings, pointer_count: 1, actions: ROTATE_ACTIONS })).toBe(true);
    });

    // Every finger of a pinch used to start an orbit-point pick.
    it("does not take a two- or three-finger truck for a rotate", () => {
        for (const pointer_count of [2, 3]) {
            expect(touchBindingIncludes({ touches: bindings, pointer_count, actions: ROTATE_ACTIONS })).toBe(false);
        }
    });

    it("matches nothing past three fingers", () => {
        expect(touchBindingIncludes({ touches: bindings, pointer_count: 4, actions: ROTATE_ACTIONS })).toBe(false);
    });
});

describe("centroidOf", () => {
    it("averages the points", () => {
        expect(
            centroidOf([
                [0, 0],
                [10, 0],
                [5, 30],
            ]),
        ).toEqual([5, 10]);
    });

    it("is null with no points", () => {
        expect(centroidOf([])).toBeNull();
    });
});

describe("touchStickDeflection", () => {
    const stick = { dead_zone: 10, full_deflection: 110 };

    it("rests inside the dead zone", () => {
        expect(touchStickDeflection({ ...stick, offset: [6, -8] })).toEqual({ right: 0, up: 0 });
    });

    it("ramps linearly past the dead zone", () => {
        expect(touchStickDeflection({ ...stick, offset: [0, -60] }).up).toBeCloseTo(0.5, 9);
    });

    it("is full at the full deflection radius and stays there", () => {
        expect(touchStickDeflection({ ...stick, offset: [0, -110] }).up).toBeCloseTo(1, 9);
        expect(touchStickDeflection({ ...stick, offset: [0, -400] }).up).toBeCloseTo(1, 9);
    });

    it("reads a drag toward the top of the screen as up, and to the right as right", () => {
        const { right, up } = touchStickDeflection({ ...stick, offset: [200, 0] });
        expect(right).toBeCloseTo(1, 9);
        expect(up).toBeCloseTo(0, 9);

        expect(touchStickDeflection({ ...stick, offset: [0, 200] }).up).toBeCloseTo(-1, 9);
    });

    it("keeps a diagonal's direction and caps its length at one", () => {
        const { right, up } = touchStickDeflection({ ...stick, offset: [300, -300] });
        expect(right).toBeCloseTo(Math.SQRT1_2, 9);
        expect(up).toBeCloseTo(Math.SQRT1_2, 9);
    });
});
