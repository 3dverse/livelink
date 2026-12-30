import { describe, expect, it } from "vitest";
import { CameraController } from "../../../sources/rendering/camera/CameraController";
import * as CameraControllerPresets from "../../../sources/rendering/camera/CameraControllerPresets";

/**
 * `speed_kmh` reads and writes `truckSpeed` and the motion input alone, so the accessor is exercised on a
 * bare instance: a real one needs a camera entity and a live viewport.
 */
function controllerWith(truckSpeed: number): CameraController & { motionInput: { speed: number } } {
    const controller = Object.create(CameraController.prototype);
    return Object.assign(controller, { truckSpeed, motionInput: { speed: 0 } });
}

describe("CameraController.speed_kmh", () => {
    it("round-trips", () => {
        const controller = controllerWith(1);
        controller.speed_kmh = 3;
        expect(controller.speed_kmh).toBeCloseTo(3, 9);
    });

    it("drives the drag gain and the held-input speed with the same value", () => {
        const controller = controllerWith(1);
        controller.speed_kmh = 3;

        expect(controller.motionInput.speed).toBeCloseTo(3 / 3.6, 9);
        expect(Math.abs(controller.truckSpeed)).toBeCloseTo(controller.motionInput.speed, 9);
    });

    it("keeps the preset's drag inversion", () => {
        const inverted = controllerWith(-1);
        inverted.speed_kmh = 3;
        expect(inverted.truckSpeed).toBeLessThan(0);

        const upright = controllerWith(1);
        upright.speed_kmh = 3;
        expect(upright.truckSpeed).toBeGreaterThan(0);
    });

    it("keeps the drag inversion across a speed of zero", () => {
        const controller = controllerWith(-1);

        controller.speed_kmh = 0;
        controller.speed_kmh = 3;

        expect(controller.truckSpeed).toBeLessThan(0);
    });
});

describe("camera controller presets", () => {
    const presets = [
        CameraControllerPresets.orbital,
        CameraControllerPresets.pointer_locked_orbital,
        CameraControllerPresets.fly,
    ];

    it("all move at the same speed", () => {
        const speeds = presets.map(preset => Math.abs(preset.truckSpeed!));
        expect(new Set(speeds).size).toBe(1);
    });

    it("all keep their drag inversion", () => {
        expect(presets.map(preset => [preset.id, Math.sign(preset.truckSpeed!)])).toEqual(
            presets.map(preset => [preset.id, -1]),
        );
    });

    it("all take their drag gain in metres, independent of the target distance", () => {
        expect(presets.map(preset => preset.scaleTruckSpeed)).toEqual([false, false, false]);
    });

    it("all answer held inputs", () => {
        expect(presets.map(preset => preset.init_options?.motion_input !== undefined)).toEqual([true, true, true]);
    });

    it("inverts the right stick in the orbital presets only", () => {
        const inverted = { enabled: true, invertAimX: true, invertAimY: true };
        expect(presets.map(preset => preset.init_options?.motion_input?.gamepad)).toEqual([inverted, inverted, true]);
    });

    it("all give a touch drag five seconds of travel per viewport height", () => {
        expect(presets.map(preset => preset.touchTruckSpeedFactor)).toEqual([5, 5, 5]);
    });

    it("drive fly's two- and three-finger drags with a touch stick", () => {
        expect(CameraControllerPresets.fly.touch_stick?.enabled).toBe(true);
    });

    it("moves at 10 km/h by default", () => {
        expect(Math.abs(CameraControllerPresets.fly.truckSpeed!) * 3.6).toBeCloseTo(10, 9);
    });
});
