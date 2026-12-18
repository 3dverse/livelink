//------------------------------------------------------------------------------
/**
 * Camera controller presets module.
 *
 * @packageDocumentation
 * @category Camera
 */
import { ACTION } from "@3dverse/livelink-camera-controls";
import { CameraControllerPreset } from "./CameraControllerPreset";
import { Vec3 } from "@3dverse/livelink.core";

/**
 * Default camera speed of every preset, in km/h: a walk. See {@link CameraController.speed_kmh} for what a
 * speed means to a drag and to a held input.
 *
 * @category Camera
 */
export const default_speed_kmh = 5;

/** Metres per second, the unit `truckSpeed` carries once `scaleTruckSpeed` is off. */
const DEFAULT_SPEED = default_speed_kmh / 3.6;

/**
 * The default camera controller preset designed to function as a simple orbital camera.
 *
 * Mouse controls:
 *  + Hold left button: rotate.
 *  + Hold middle button or wheel: dolly.
 *  + Hold right button: truck.
 *  + Hold several buttons: the last pressed one preempts the others.
 *
 * Touch controls:
 *  + 1 finger: rotate.
 *  + 2 fingers: truck or dolly with pinch gesture.
 *  + 3 fingers: truck.
 *
 * @category Camera
 */
export const orbital: CameraControllerPreset = Object.freeze({
    id: "orbital",

    //--------------------------------------------------------------------------
    // livelink-camera-controls/CameraControls properties
    /** Invert speed for the camera to follow the mouse cursor direction during truck action */
    truckSpeed: -DEFAULT_SPEED,
    scaleTruckSpeed: false,

    //--------------------------------------------------------------------------
    // CameraController properties
    middle_button_emulation: { enabled: false },
    last_button_preemption: { enabled: true },

    /** CameraController init options */
    init_options: {
        /** init target at world origin*/
        target: [0, 0, 0] as Vec3,
        motion_input: { keyboard: true, gamepad: true },
    },
});

/**
 * A camera controller preset designed as an orbital camera locked on the pointer.
 *
 * Features:
 *  + Pick orbit point under the pointer on 3D objects or use previous obit point if none is picked.
 *  + Dolly and truck in the direction of the pointer movement.
 *  + Dolly to pointer.
 *  + Infinity dolly to "go through walls".
 *  + Lock pointer on mouse drag after a threshold distance of 10 pixels.
 *  + Unlock the pointer when all mouse buttons are released.
 *
 * Mouse controls:
 *  + Hold left button: rotate
 *  + Hold middle button or wheel: dolly
 *  + Hold right button: truck
 *  + Hold several buttons: the last pressed one preempts the others
 *
 * Touch controls:
 *  + 1 finger: rotate
 *  + 2 fingers: truck or dolly with pinch gesture
 *  + 3 fingers: truck
 *
 * @category Camera
 */
export const pointer_locked_orbital: CameraControllerPreset = Object.freeze({
    id: "pointer_locked_orbital",

    //--------------------------------------------------------------------------
    // livelink-camera-controls/CameraControls properties
    mouseButtons: {
        left: ACTION.ROTATE,
        middle: ACTION.DOLLY,
        wheel: ACTION.DOLLY,
        right: ACTION.TRUCK,
    },
    touches: {
        one: ACTION.TOUCH_ROTATE,
        two: ACTION.TOUCH_DOLLY_TRUCK,
        three: ACTION.TOUCH_TRUCK,
    },
    /** Invert speed for the camera to follow the mouse cursor direction during truck action */
    truckSpeed: -DEFAULT_SPEED,
    scaleTruckSpeed: false,
    dollyToCursor: true,
    /** Allow to "pass through wall" thanks to `infinityDolly: true` and `minDistance: 0.5` */
    infinityDolly: true,
    minDistance: 0.5,
    maxDistance: Infinity,

    //--------------------------------------------------------------------------
    // CameraController properties
    middle_button_emulation: { enabled: false },
    last_button_preemption: { enabled: true },
    invert_middle_button_dolly: true,
    orbit_on_cursor: {
        enabled: true,
        cancel_target_offset: true,
    },

    lock_pointer: {
        aim: "on-drag" as const,
        /** Useful to detect simple click because once locked, the pointer position remains unchanged */
        on_drag_threshold_in_pixels: 10,
    },

    /** CameraController init options */
    init_options: {
        motion_input: { keyboard: true, gamepad: true },
    },
});

/**
 * A camera controller preset functioning as a fly-mode camera, like the one in the 3dverse editor.
 *
 * Mouse controls:
 *  + Hold left button: screen pan
 *  + Hold middle button: truck
 *  + Wheel: screen pan forward/backward
 *  + Hold right button: rotate
 *  + Hold left and right buttons together: truck, as the middle button
 *
 * Touch controls:
 *  + 1 finger: rotate
 *  + 2 fingers: truck or dolly with pinch gesture
 *  + 3 fingers: screen pan
 *
 * @category Camera
 */
export const fly: CameraControllerPreset = Object.freeze({
    id: "fly",

    //--------------------------------------------------------------------------
    // livelink-camera-controls/CameraControls properties
    mouseButtons: {
        left: ACTION.SCREEN_PAN,
        middle: ACTION.TRUCK,
        wheel: ACTION.SCREEN_PAN,
        right: ACTION.ROTATE,
    },
    touches: {
        one: ACTION.TOUCH_ROTATE,
        two: ACTION.TOUCH_SCREEN_PAN,
        three: ACTION.TOUCH_TRUCK,
    },
    /** Invert speed for the camera to follow the mouse cursor direction during truck action. */
    truckSpeed: -DEFAULT_SPEED,
    scaleTruckSpeed: false,

    /** Allow to "pass through wall" thanks to `infinityDolly: true` and `minDistance: 0.5` */
    infinityDolly: true,
    minDistance: 0.5,
    maxDistance: Infinity,

    //--------------------------------------------------------------------------
    // CameraController properties
    lock_pointer: {
        aim: "on-drag" as const,
        /** Useful to detect simple click because once locked, the pointer position remains unchanged */
        on_drag_threshold_in_pixels: 10,
    },

    /** CameraController init options */
    init_options: {
        /** In order to achieve FPS look the target distance is set to epsilon */
        forward_target_distance: 1e-3,
        motion_input: { keyboard: true, gamepad: true },
    },
});
