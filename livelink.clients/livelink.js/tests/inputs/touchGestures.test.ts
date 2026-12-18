import { describe, expect, it } from "vitest";
import { ACTION } from "@3dverse/livelink-camera-controls";
import { touchBindingIncludes } from "../../sources/inputs/touchGestures";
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
