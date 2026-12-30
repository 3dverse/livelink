//------------------------------------------------------------------------------
import type { MouseButtons, Touches } from "@3dverse/livelink-camera-controls";
import { Vec3 } from "@3dverse/livelink.core";

/**
 * Default camera speed of every preset, in km/h: a jog, since a true walk feels slow on a flat screen. See
 * {@link CameraController.speed_kmh} for what a speed means to a drag and to a held input.
 *
 * Declared here rather than beside the presets because that module is re-exported as the
 * `CameraControllerPresets` namespace, which callers enumerate to list the presets; a non-preset export
 * there widens every entry's type.
 *
 * @category Camera
 */
export const default_speed_kmh = 10;

/**
 * Aim of the pointer lock:
 *  - `"off"`: disable pointer lock.
 *  - `"always"`: lock pointer as soon as the pointer is down and never unlock it.
 *  - `"on-drag"`: lock pointer as soon as the first pointer is down and unlock it when ell the pointers are up.
 *
 * @category Camera
 */
export type LockMousePointerAim = "off" | "always" | "on-drag";

/**
 * Set of options to be used at `CameraController` creation.
 *
 * Without `target` nor `forward_target_distance`, the target defaults in front of the camera entity at its distance
 * from the world origin, which preserves the point of view of the camera entity.
 *
 * @category Camera
 */
export type CameraControllerInitOptions = {
    /** Set the default target. Takes precedence over `forward_target_distance`. */
    target?: Vec3;
    /**
     * Set the default target at a distance in the direction of the camera from its current position, through
     * {@link CameraController.setForwardTarget}.
     */
    forward_target_distance?: number;
    /**
     * Move continuously while a key is held or a gamepad stick is pushed, at
     * {@link CameraController.speed_kmh}. Omitted, held inputs do nothing.
     */
    motion_input?: {
        /** Bind the keyboard: WASD or the arrow keys, Q and E or the right Control and Shift keys. */
        keyboard?: boolean;
        /** Read the first connected gamepad's left stick and triggers. */
        gamepad?: boolean;
    };
};

/**
 * A preset of the properties of the `CameraController` class. You can refer to
 * https://www.npmjs.com/package/@3dverse/livelink-camera-controls for more information. Properties documented with
 * [custom] prefix are not part of the livelink-camera-controls package.
 *
 * @category Camera
 */
export type CameraControllerPreset = {
    // Unique identifier for the preset
    id: string;

    // livelink-camera-controls/CameraControls properties
    /** Mouse buttons bindings */
    mouseButtons?: Partial<MouseButtons>;
    /** Touch bindings */
    touches?: Partial<Touches>;
    /** Speed of drag for truck and pedestal **/
    truckSpeed?: number;
    /** Scale the truck speed with the target distance and the field of view */
    scaleTruckSpeed?: boolean;
    /** Multiplier of the truck speed for touch drags only */
    touchTruckSpeedFactor?: number;
    /** Rotation of a locked pointer, in degrees per unit of `PointerEvent.movementX` */
    pointerRotateSensitivity?: number;
    /** Speed of dollying */
    dollySpeed?: number;
    /** Speed of azimuth rotation */
    azimuthRotateSpeed?: number;
    /**	Speed of polar rotation. */
    polarRotateSpeed?: number;
    /** Dolly-in to the cursor coords (mouse pointer or pinch center) */
    dollyToCursor?: boolean;
    /** Infinity Dolly for wheel and pinch. Use this with minDistance and maxDistance */
    infinityDolly?: boolean;
    /** Minimum distance for dolly. The value must be higher than 0 */
    minDistance?: number;
    /** Maximum distance for dolly */
    maxDistance?: number;

    // CameraController properties
    // TODO: might be integrated to livelink-camera-controls
    /** [custom] Invert the movement direction of the dolly action on middle button only */
    invert_middle_button_dolly?: boolean;
    /** [custom] Orbit on cursor options */
    orbit_on_cursor?: {
        /** Enable for the rotate action to pick the orbit target on the pointer down */
        enabled: boolean;
        /** Enable to use the previous target when none is picked to prevent target shift on truck and dolly actions. */
        cancel_target_offset?: boolean;
    };
    /** [custom] Middle button emulation options */
    middle_button_emulation?: {
        /** Enable for holding the left and right buttons together to act as the middle button */
        enabled: boolean;
    };
    /** [custom] Last button preemption options. Ignored while `middle_button_emulation` applies. */
    last_button_preemption?: {
        /** Enable for the last pressed button to preempt the buttons held before it */
        enabled: boolean;
    };
    /** [custom] Double click or double tap to target options */
    double_click_to_target?: {
        /** Enable for a double click or a double tap to look at the point picked under the pointer */
        enabled: boolean;
    };
    /** [custom] Touch stick options: two or three fingers drive held-input motion as a gamepad stick would */
    touch_stick?: {
        /** Enable for two- and three-finger drags to act as a stick */
        enabled: boolean;
        /** Offset, in CSS pixels, under which the stick reads as centered */
        dead_zone_in_pixels?: number;
        /** Offset, in CSS pixels, from which the stick moves at full speed */
        full_deflection_in_pixels?: number;
    };
    /** [custom] Lock pointer options */
    lock_pointer?: {
        /** Aim of the pointer lock */
        aim: LockMousePointerAim;
        /** Threshold in pixels of the pointer movement before to lock it when `lock_pointer.aim = "on-drag"` */
        on_drag_threshold_in_pixels?: number;
    };
    /** [custom] Set of options to be used only at controller creation */
    init_options?: CameraControllerInitOptions;
};
