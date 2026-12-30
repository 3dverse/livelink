//------------------------------------------------------------------------------
import { Components, Quat, Vec2, Vec3 } from "@3dverse/livelink.core";
import CameraControls, { Clock, ACTION, MotionInput, MOUSE_BUTTON } from "@3dverse/livelink-camera-controls";
import type { MouseButtons, Touches } from "@3dverse/livelink-camera-controls";

//------------------------------------------------------------------------------
import type { Entity } from "../../scene/Entity";
import type { Viewport } from "./Viewport";
import { CameraControllerInitOptions, CameraControllerPreset, LockMousePointerAim } from "./CameraControllerPreset";
import * as CameraControllerPresets from "./CameraControllerPresets";
import { centroidOf, touchBindingIncludes, touchStickDeflection } from "../../inputs/touchGestures";
import { RotationSuspension } from "./RotationSuspension";
import { Matrix4, Quaternion, Vector3 } from "threejs-math";

/**
 *
 */
enum MouseEventButton {
    // Usually the left button or the un-initialized state
    main = 0,
    // Usually the wheel button or the middle button (if present)
    auxilary = 1,
    // Usually the right button
    secondary = 2,
    // Typically the Browser Back button
    fourth = 3,
    // Typically the Browser Forward button
    fifth = 4,
}

/**
 * The three mouse button bindings of `CameraControls`, without the wheel.
 */
type MouseButtonActions = Pick<MouseButtons, "left" | "middle" | "right">;

/**
 * Maximum delay between two taps for them to be considered a double tap.
 */
const MAX_DOUBLE_TAP_DELAY_IN_MS = 300;

/**
 * Maximum distance between two taps for them to be considered a double tap.
 */
const MAX_DOUBLE_TAP_DISTANCE_IN_PIXELS = 40;

/**
 * Number of `smoothTime` constants after which a transition is considered visually arrived: past
 * that less than 0.1% of the travel is left, whatever its distance.
 */
const TRAVEL_SETTLE_TIME_CONSTANTS = 5;

//------------------------------------------------------------------------------
/**
 * Longest step the controller integrates, in seconds. A backgrounded tab or a stalled main thread resumes
 * with an arbitrarily long gap, which a held input would otherwise turn into a leap across the scene.
 */
const MAX_UPDATE_DELTA = 0.1;

//------------------------------------------------------------------------------
/** How still the cursor must be, in milliseconds, before the point under it is worth a round trip. */
const ORBIT_PREFETCH_REST_IN_MS = 50;

//------------------------------------------------------------------------------
/** How far the pointer may have moved since, in viewport fractions, for a prefetched point to still stand. */
const ORBIT_PREFETCH_TOLERANCE = 0.02;

//------------------------------------------------------------------------------
/**
 * How long a prefetched point stays usable. The camera epoch retires it the moment the camera moves, but
 * nothing reports geometry moving under a still cursor, so it ages out too: longer spares more presses a
 * round trip, shorter pivots less often about where a moving object used to be.
 */
const ORBIT_PREFETCH_MAX_AGE_IN_MS = 1000;

//------------------------------------------------------------------------------
/** Longest a drag waits for its orbit point before giving up and rotating about the one it already has. */
const ORBIT_PICK_TIMEOUT_IN_MS = 200;

/**
 * A camera controller based on the `camera-controls` library.
 *
 * It drives the camera entity's `local_transform`, so its state is in the space that transform is expressed
 * in: **its parent's local space**, or world space with no parent. A parented camera is therefore carried by
 * its parent and placed within it, which is how it can follow a moving entity and still be orbited.
 *
 * `travel` and `travelToPointOfView` take world space either way. What is read back — `position`,
 * `orientation`, `direction`, `getPosition`, `getTarget`, `distance` — is in that space and is not converted;
 * the camera's place in the world is the viewport's `camera_projection`.
 *
 * @noInheritDoc
 * @category Camera
 */
export class CameraController extends CameraControls {
    /**
     *
     */
    #camera_entity: Entity;

    /**
     *
     */
    #viewport: Viewport;

    /**
     *
     */
    #clock: Clock = new Clock();

    /**
     *
     */
    #update_frame: number | null = null;

    /**
     * Seconds the controller has actually stepped. A hidden tab runs no frames and so stops accruing it,
     * which is why a travel's settle deadline is measured in it rather than in wall clock.
     */
    #stepped_time_in_s = 0;

    /**
     * Invert the movement direction of the dolly action on middle button only
     */
    invert_middle_button_dolly = false;

    /**
     * Orbit on cursor options
     * @default - { enabled: false, cancel_target_offset: false }
     */
    orbit_on_cursor: {
        /** Enable for the rotate action to pick the orbit target on the pointer down */
        enabled: boolean;
        /** Enable to use the previous target when none is picked to prevent target shift on truck and dolly actions. */
        cancel_target_offset: boolean;
    } = {
        enabled: false,
        cancel_target_offset: false,
    };

    /**
     *
     */
    #orbit_on_cursor: {
        orbit_point: Vec3;
        /** Number of the latest press. A pick answering for an earlier one is dropped. */
        press: number;
        wheel_timer: number;
        prefetch: {
            screen_position: Vec2 | null;
            world_position: Vec3 | null;
            pending: boolean;
            rest_timer: ReturnType<typeof setTimeout> | undefined;
            time: number;
            camera_epoch: number;
        };
    } = {
        orbit_point: [0, 0, 0],
        press: 0,
        wheel_timer: 0,
        prefetch: {
            screen_position: null,
            world_position: null,
            pending: false,
            rest_timer: undefined,
            time: 0,
            camera_epoch: -1,
        },
    };

    /**
     * Bumped on every camera move, so a prefetched point can tell whether the pose it was picked from still
     * holds. A world point under a cursor that has not moved is only still under it while the camera has not
     * either, and the wheel and held inputs both move it without a pointermove.
     */
    #camera_epoch = 0;

    /**
     *
     */
    #rotation_suspension = new RotationSuspension(this);

    /**
     * Lock pointer options
     * @default - { aim: "off", on_drag_threshold_in_pixels: 0 }
     */
    lock_pointer: {
        /** Aim of the pointer lock */
        aim: LockMousePointerAim;
        /** Threshold in pixels of the pointer movement before to lock it when `lock_pointer.aim = "on-drag"` */
        on_drag_threshold_in_pixels: number;
    } = {
        aim: "off",
        on_drag_threshold_in_pixels: 0,
    };

    /**
     *
     */
    #lock_pointer: {
        down_position: Vec2 | null;
    } = {
        down_position: null,
    };

    /**
     * Middle button emulation options
     * @default - { enabled: true }
     */
    middle_button_emulation: {
        /** Enable for holding the left and right buttons together to act as the middle button */
        enabled: boolean;
    } = {
        enabled: true,
    };

    /**
     * Last button preemption options
     * @default - { enabled: false }
     */
    last_button_preemption: {
        /** Enable for the last pressed button to preempt the buttons held before it */
        enabled: boolean;
    } = {
        enabled: false,
    };

    /**
     *
     */
    #multi_button: {
        /** Held buttons in press order, most recent last. `PointerEvent.buttons` carries no order. */
        press_order: number[];
        previous_buttons: number;
        /** Bindings saved while an override is applied. */
        saved_bindings: MouseButtonActions | null;
    } = {
        press_order: [],
        previous_buttons: 0,
        saved_bindings: null,
    };

    /**
     * Double click or double tap to target options
     * @default - { enabled: true }
     */
    double_click_to_target: {
        /** Enable for a double click or a double tap to look at the point picked under the pointer */
        enabled: boolean;
    } = {
        enabled: true,
    };

    /**
     *
     */
    #double_tap: {
        time: number;
        position: Vec2;
    } = {
        time: 0,
        position: [0, 0],
    };

    /**
     * Touch stick options: two or three fingers drive held-input motion as a gamepad stick would. Disabled, or
     * without held inputs, those gestures do what `touches` binds them to.
     * @default - { enabled: false, dead_zone_in_pixels: 10, full_deflection_in_pixels: 100 }
     */
    touch_stick: {
        /** Enable for two- and three-finger drags to act as a stick */
        enabled: boolean;
        /** Offset, in CSS pixels, under which the stick reads as centered */
        dead_zone_in_pixels: number;
        /** Offset, in CSS pixels, from which the stick moves at full speed */
        full_deflection_in_pixels: number;
    } = {
        enabled: false,
        dead_zone_in_pixels: 10,
        full_deflection_in_pixels: 100,
    };

    /**
     *
     */
    #touch_stick: {
        /** Touches that went down on the viewport, by pointer id. */
        pointers: Map<number, Vec2>;
        /** Centroid of the touches when their count last changed: the stick's centre. */
        origin: Vec2 | null;
        /** Whether the stick wrote the motion axes, which then have to be zeroed. */
        active: boolean;
        /** The `touches` bindings the stick overrides, or `null` when it does not. */
        saved_bindings: Pick<Touches, "two" | "three"> | null;
    } = {
        pointers: new Map(),
        origin: null,
        active: false,
        saved_bindings: null,
    };

    /**
     *
     */
    #travel: {
        count: number;
        enabled: boolean;
    } = {
        count: 0,
        enabled: true,
    };

    /**
     * Set of options used by `CameraController.initController`
     */
    init_options: Readonly<CameraControllerInitOptions> = {};

    /**
     *
     */
    public readonly preset: CameraControllerPreset;

    /**
     * Speed of the camera in km/h: the one value every translation is expressed in, independent of the target
     * distance and of the field of view, so the presets stay in step. A held input — a key, a gamepad stick or
     * {@link CameraController.touch_stick} — travels at it; a drag of one viewport height covers one second of
     * it, or `touchTruckSpeedFactor` seconds for a finger.
     */
    get speed_kmh(): number {
        return Math.abs(this.truckSpeed) * 3.6;
    }

    set speed_kmh(speed_kmh: number) {
        const metres_per_second = speed_kmh / 3.6;
        // The sign of `truckSpeed` is the preset's drag inversion, not part of the speed. A speed of zero
        // leaves it as `-0`, which carries the inversion that `<` alone cannot see.
        const inverted = this.truckSpeed < 0 || Object.is(this.truckSpeed, -0);
        this.truckSpeed = inverted ? -metres_per_second : metres_per_second;
        if (this.motionInput) {
            this.motionInput.speed = metres_per_second;
        }
    }

    /**
     *
     */
    get #isPointerLockActive(): boolean {
        return this._domElement?.ownerDocument.pointerLockElement === this._domElement;
    }

    /**
     *
     */
    constructor({
        camera_entity,
        viewport,
        activate = true,
        preset = CameraControllerPresets.orbital,
    }: {
        camera_entity: Entity;
        viewport: Viewport;
        activate?: boolean;
        preset?: CameraControllerPreset;
    }) {
        super(camera_entity.local_transform as Components.LocalTransform, getLens(camera_entity), viewport);

        this.#camera_entity = camera_entity;
        this.#viewport = viewport;

        this.#viewport.is_camera_controlled_by_current_client = true;

        // apply presets by deep merging properties
        this.preset = preset;
        this.#deepMerge(this, preset);

        this.#initController();
        this.#syncTouchStickBindings();

        if (activate) {
            this.activate();
        }

        this.#viewport.rendering_surface.addEventListener("on-rendering-surface-resized", this.onViewportResize);
    }

    /**
     *
     */
    onViewportResize = (): void => {
        this.aspectRatio = this.#viewport.aspect_ratio;
    };

    /**
     *
     */
    release(): void {
        this.#viewport.is_camera_controlled_by_current_client = false;
        this.#viewport.rendering_surface.removeEventListener("on-rendering-surface-resized", this.onViewportResize);
        this.removeEventListener("update", this.#onCameraUpdate);
        this.removeEventListener("pinchstart", this.#onPinchStart);
        this.deactivate();
        this.dispose();
        this.motionInput?.dispose();
    }

    /**
     * Advances the camera by the time since the previous step, which every caller must go through: the cap is
     * the only thing standing between a gap with no frames and a leap across the scene.
     */
    #step(): void {
        const delta = Math.min(this.#clock.getDelta(), MAX_UPDATE_DELTA);
        this.#stepped_time_in_s += delta;
        this.update(delta);
    }

    /**
     *
     */
    activate(): void {
        if (this.#update_frame !== null) {
            return;
        }

        // A frame callback, not a timer: a timer's period is clamped to a whole millisecond and never phase
        // locked to the frames that consume the pose, so at a constant speed the camera advances by zero on
        // one frame and by double on the next.
        const step = (): void => {
            this.#update_frame = requestAnimationFrame(step);
            this.#step();
        };
        this.#clock.getDelta();
        this.#update_frame = requestAnimationFrame(step);

        this._domElement?.addEventListener("pointerdown", this.#onPointerDown);
        this._domElement?.addEventListener("pointerup", this.#onPointerStateChange);
        this._domElement?.addEventListener("pointercancel", this.#onPointerStateChange);
        // A second button going down or back up is reported as a `pointermove` with an updated `buttons`,
        // `pointerdown` and `pointerup` are not fired for chorded presses. On the document and in the
        // capture phase, to run before the `CameraControls` handler and to see the moves that leave the
        // viewport.
        this._domElement?.ownerDocument.addEventListener("pointermove", this.#onPointerStateChange, {
            capture: true,
        });
        this._domElement?.addEventListener("mousedown", this.#onMouseDownLock);
        this._domElement?.addEventListener("dblclick", this.#onDoubleClick);
        this._domElement?.addEventListener("touchend", this.#onTouchEnd);

        this.motionInput?.enable();
    }

    /**
     *
     */
    deactivate(): void {
        this._domElement?.removeEventListener("pointerdown", this.#onPointerDown);
        this._domElement?.removeEventListener("pointerup", this.#onPointerStateChange);
        this._domElement?.removeEventListener("pointercancel", this.#onPointerStateChange);
        this._domElement?.ownerDocument.removeEventListener("pointermove", this.#onPointerStateChange, {
            capture: true,
        });
        this._domElement?.removeEventListener("mousedown", this.#onMouseDownLock);
        this._domElement?.removeEventListener("mouseup", this.#onMouseUpLock);
        this._domElement?.removeEventListener("mousemove", this.#onMouseMoveLock);
        this._domElement?.removeEventListener("dblclick", this.#onDoubleClick);
        this._domElement?.removeEventListener("touchend", this.#onTouchEnd);

        this.motionInput?.disable();
        this.#syncMouseButtons(0);
        this.#touch_stick.pointers.clear();
        this.#touch_stick.origin = null;
        this.#releaseTouchStick();
        clearTimeout(this.#orbit_on_cursor.prefetch.rest_timer);

        if (this.#update_frame === null) {
            return;
        }

        cancelAnimationFrame(this.#update_frame);
        this.#update_frame = null;
    }

    /**
     * Sets the target at the given distance in front of the camera, keeping the camera in place. A short distance
     * achieves an FPS-like look, a long one an orbital look.
     *
     * @param distance - Distance between the camera and the new target.
     * @param enable_transition - Interpolate to the new target instead of setting it immediately.
     *
     * @returns A promise resolving once the camera has come to rest.
     */
    setForwardTarget(distance: number, enable_transition: boolean = false): Promise<void> {
        const target = computeForwardPoint({
            position: this.getPosition(new Vector3()).toArray() as Vec3,
            orientation: this.#camera_entity.local_transform.orientation,
            distance,
        });
        return this.setTarget(...target, enable_transition);
    }

    /**
     * Moves the camera to `position` and makes it look at `look_at`, which becomes the orbit target. User input is
     * ignored for the duration of the travel.
     *
     * The focal offset is reset and the zoom restored to its initial value. A controller created with
     * {@link CameraControllerInitOptions.forward_target_distance} gets it re-applied once arrived.
     *
     * @param options
     * @param options.position - Destination position of the camera, in world space.
     * @param options.look_at - Point the camera looks at from its destination, in world space.
     * @param options.enable_transition - Interpolate to the destination instead of setting it immediately. Defaults
     * to `true`.
     * @param options.reset_focal_offset - Reset the focal offset to zero. Defaults to `true`.
     * @param options.zoom_to_initial - Zoom to the initial zoom level. Defaults to `true`.
     *
     * @returns A promise resolving once the camera has visually arrived.
     */
    async travel({
        position,
        look_at,
        enable_transition = true,
        reset_focal_offset = true,
        zoom_to_initial = true,
    }: {
        position: Vec3;
        look_at: Vec3;
        enable_transition?: boolean;
        reset_focal_offset?: boolean;
        zoom_to_initial?: boolean;
    }): Promise<void> {
        this.#beginTravel();
        try {
            if (reset_focal_offset) {
                this.setFocalOffset(0, 0, 0, enable_transition);
            }
            if (zoom_to_initial) {
                this.zoomTo(this._zoom0, enable_transition);
            }
            await this.#waitForTransition(
                this.setLookAt(
                    ...this.#toControllerSpace(position),
                    ...this.#toControllerSpace(look_at),
                    enable_transition,
                ),
            );

            const { forward_target_distance } = this.init_options;
            if (forward_target_distance !== undefined) {
                await this.setForwardTarget(forward_target_distance);
            }

            this.#seedFallbackOrbitPoint();
        } finally {
            this.#endTravel();
        }
    }

    /**
     * Points the void-pick fallback at the target the camera holds now.
     *
     * `orbit_on_cursor.cancel_target_offset` re-applies this point when a press picks nothing, which re-offsets
     * the camera about a point it no longer sits in front of unless it is kept current. It must not fall back to
     * the world origin.
     */
    #seedFallbackOrbitPoint(): void {
        this.#orbit_on_cursor.orbit_point = this.getTarget(new Vector3()).toArray() as Vec3;
    }

    /**
     * Moves the camera to the given point of view, as stored on a `label` component or read from another client.
     *
     * The orbit target lands in front of the destination, at the current target distance or at
     * {@link CameraControllerInitOptions.forward_target_distance} when the controller has one. Everything else
     * behaves as {@link CameraController.travel}.
     *
     * @param options
     * @param options.position - Destination position of the camera.
     * @param options.orientation - Orientation of the camera once arrived.
     * @param options.enable_transition - Interpolate to the destination instead of setting it immediately. Defaults
     * to `true`.
     * @param options.reset_focal_offset - Reset the focal offset to zero. Defaults to `true`.
     * @param options.zoom_to_initial - Zoom to the initial zoom level. Defaults to `true`.
     *
     * @returns A promise resolving once the camera has visually arrived.
     */
    travelToPointOfView({
        position,
        orientation,
        target_distance,
        enable_transition = true,
        reset_focal_offset = true,
        zoom_to_initial = true,
    }: {
        position: Vec3;
        orientation: Quat;
        target_distance?: number;
        enable_transition?: boolean;
        reset_focal_offset?: boolean;
        zoom_to_initial?: boolean;
    }): Promise<void> {
        const { forward_target_distance } = this.init_options;
        return this.travel({
            position,
            look_at: computeForwardPoint({
                position,
                orientation,
                distance: target_distance ?? forward_target_distance ?? this.distance,
            }),
            enable_transition,
            reset_focal_offset,
            zoom_to_initial,
        });
    }

    /**
     *
     */
    #beginTravel(): void {
        if (this.#travel.count++ > 0) {
            return;
        }

        this.#travel.enabled = this.enabled;

        // `enabled` only discards user input, all the methods keep working.
        this.enabled = false;
        this.motionInput?.disable();
    }

    /**
     *
     */
    #endTravel(): void {
        if (--this.#travel.count > 0) {
            return;
        }

        this.enabled = this.#travel.enabled;
        if (this.#travel.enabled) {
            this.motionInput?.enable();
        }
    }

    /**
     *
     */
    async #waitForTransition(transition: Promise<void>): Promise<void> {
        // `transition` settles on the `rest` event, an absolute threshold over deltas mixing radians,
        // world units and zoom: it fires well after the camera has visually arrived, and never at all
        // when the camera was already moving as the transition started. Time bounds it reliably
        // instead, as the residual of `smoothDamp` depends on elapsed time over `smoothTime` alone
        // and not on the distance — unless `maxSpeed` is lowered from its default, which this ignores.
        // The deadline counts stepped time rather than wall clock: a backgrounded tab runs no frames, so a
        // plain timer would end a travel the camera never made and leave the pose it was given behind.
        const settle_time_in_s = this.smoothTime * TRAVEL_SETTLE_TIME_CONSTANTS;
        const stepped_time_at_start = this.#stepped_time_in_s;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            await Promise.race([
                transition,
                new Promise<void>(resolve => {
                    const settle = (): void => {
                        const remaining = settle_time_in_s - (this.#stepped_time_in_s - stepped_time_at_start);
                        if (remaining <= 0) {
                            resolve();
                            return;
                        }
                        timer = setTimeout(settle, remaining * 1000);
                    };
                    timer = setTimeout(settle, settle_time_in_s * 1000);
                }),
            ]);
        } finally {
            clearTimeout(timer);
        }
    }

    /**
     *
     */
    #deepMerge<T extends object, U extends object>(target: T, ...sources: U[]): T & U {
        const isObject = (value: unknown): value is Record<string | symbol, unknown> => {
            return typeof value === "object" && value !== null && !Array.isArray(value);
        };

        sources.forEach(source => {
            if (!isObject(source)) {
                return;
            }

            Reflect.ownKeys(source).forEach(key => {
                const targetValue = (target as Record<string | symbol, unknown>)[key];
                const sourceValue = (source as Record<string | symbol, unknown>)[key];
                let value: unknown;

                if (isObject(targetValue) && isObject(sourceValue)) {
                    value = this.#deepMerge(
                        Object.create(Object.getPrototypeOf(targetValue)),
                        targetValue,
                        sourceValue,
                    );
                } else {
                    value = window.structuredClone(sourceValue);
                }

                (target as Record<string | symbol, unknown>)[key] = value;
            });
        });

        return target as T & U;
    }

    /**
     *
     */
    #initController(): void {
        const { target, forward_target_distance } = this.init_options;
        if (target) {
            this.setLookAt(...this.#camera_entity.local_transform.position, ...target);
        } else if (forward_target_distance !== undefined) {
            // Preserve the point of view of the camera entity with a specified forward target distance.
            this.setForwardTarget(forward_target_distance);
        } else {
            // Preserve the point of view of the camera entity, `CameraControls` would default to the world origin.
            this.setForwardTarget(Math.max(this.distance, this.minDistance));
        }

        this.#seedFallbackOrbitPoint();

        const { motion_input } = this.init_options;
        if (motion_input) {
            this.motionInput = new MotionInput(this, motion_input);
            this.motionInput.speed = Math.abs(this.truckSpeed);
        }

        this.saveState();
        this.addEventListener("update", this.#onCameraUpdate);
        this.addEventListener("pinchstart", this.#onPinchStart);
    }

    /**
     * The `local_transform`: the controller's state is in the camera entity's parent's space.
     */
    #onCameraUpdate = (): void => {
        this.#camera_epoch++;
        this.position.toArray(this.#camera_entity.local_transform.position);
        this.orientation.toArray(this.#camera_entity.local_transform.orientation);
    };

    /**
     * `world` in the controller's own space: the camera entity's parent's local space, or `world` itself with
     * no parent. Every world-space point crossing the public API goes through here.
     *
     * A parented camera inherits two limits from that space: the orbit's up is the parent's +Y, so a parent
     * that is not upright tilts it, and `distance` is a length in the parent's space, so a scaled parent
     * scales it.
     */
    #toControllerSpace(world: Vec3): Vec3 {
        const { parent } = this.#camera_entity;
        if (!parent) {
            return world;
        }
        return new Vector3()
            .fromArray(world)
            .applyMatrix4(new Matrix4().fromArray([...parent.ws_to_ls]))
            .toArray() as Vec3;
    }

    /**
     * The other way round: a point of the controller's space in world space.
     */
    #toWorldSpace(local: Vec3): Vec3 {
        const { parent } = this.#camera_entity;
        if (!parent) {
            return local;
        }
        return new Vector3()
            .fromArray(local)
            .applyMatrix4(new Matrix4().fromArray([...parent.ls_to_ws]))
            .toArray() as Vec3;
    }

    /**
     *
     */
    #lockPointer(): void {
        // `lockPointer()` of livelink-camera-controls does not work from pointer down event. It locks pointer with
        // ROTATE as current action without any the possibility to change it.
        if (!this._domElement) {
            return;
        }

        const { ownerDocument } = this._domElement;
        if (!this.#isPointerLockActive) {
            this._domElement.requestPointerLock?.();
            ownerDocument.removeEventListener("pointerlockchange", this.#onPointerLockChange);
            ownerDocument.removeEventListener("pointerlockerror", this.#onPointerLockError);
            ownerDocument.addEventListener("pointerlockchange", this.#onPointerLockChange);
            ownerDocument.addEventListener("pointerlockerror", this.#onPointerLockError);
        }
    }

    /**
     *
     */
    #unlockPointer(): void {
        if (!this._domElement) {
            return;
        }

        const { ownerDocument } = this._domElement;
        ownerDocument.removeEventListener("pointerlockchange", this.#onPointerLockChange);
        ownerDocument.removeEventListener("pointerlockerror", this.#onPointerLockError);
        if (this.#isPointerLockActive) {
            ownerDocument.exitPointerLock?.();
        }
    }

    /**
     *
     */
    #onPointerLockChange = (): void => {
        if (this.#isPointerLockActive) {
            return;
        }
        this.#unlockPointer();
    };

    /**
     *
     */
    #onPointerLockError = (): void => {
        // Retry a bit later to handle the case where the lock request occurs right after the user pressed escape key to
        //  unlock the pointer. After that, pointer lock fails with an error:
        //      "SecurityError: The user has exited the lock before this request was completed."
        // https://issues.chromium.org/issues/40779661
        // So retrying a bit later is worth it.
        setTimeout(() => {
            this.#lockPointer();
        }, 500);
    };

    /**
     *
     */
    #onMouseDownLock = (event: MouseEvent): void => {
        if (!this._domElement) {
            return;
        }

        if (this.#isPointerLockActive || this.lock_pointer.aim === "off") {
            return;
        }

        this.#lock_pointer.down_position = [event.clientX, event.clientY];
        this._domElement.addEventListener("mousemove", this.#onMouseMoveLock);
        if (this.lock_pointer.aim !== "always") {
            this._domElement.addEventListener("mouseup", this.#onMouseUpLock);
        }
    };

    /**
     *
     */
    #onMouseUpLock = (event: MouseEvent): void => {
        // Hold the lock as long as another button is down. A press count cannot be used: relocking on drag
        // goes through `#unlockPointer`, which would lose it.
        if (event.buttons !== 0 || !this._domElement) {
            return;
        }

        if (!this.#isPointerLockActive) {
            this._domElement.removeEventListener("mousemove", this.#onMouseMoveLock);
            return;
        }

        this.#unlockPointer();
    };

    /**
     *
     */
    #onMouseMoveLock = (event: MouseEvent): void => {
        const { on_drag_threshold_in_pixels } = this.lock_pointer;
        const { down_position } = this.#lock_pointer;

        if (!down_position || !this._domElement || this.#isPointerLockActive) {
            this._domElement?.removeEventListener("mousemove", this.#onMouseMoveLock);
            return;
        }

        // Do not lock pointer while drag distance threshold is not reached
        if (on_drag_threshold_in_pixels > 0) {
            const { clientX, clientY } = event;
            const distance = Math.sqrt(
                Math.pow(clientX - down_position[0], 2) + Math.pow(clientY - down_position[1], 2),
            );
            if (distance < on_drag_threshold_in_pixels) {
                return;
            }
        }

        // Lock Pointer
        this._domElement.removeEventListener("mousemove", this.#onMouseMoveLock);

        // Must try to unlock in case the user unlocked it manually with ESC key
        this.#unlockPointer();
        this.#lockPointer();
    };

    /**
     * Resolves what several simultaneously held mouse buttons do, by rewriting `mouseButtons`. Left alone,
     * `CameraControls` ORs the action of every held button; it also rebuilds that action from
     * `mouseButtons` on every pointer move, so rewriting the bindings while the buttons are held is all it
     * takes. `middle_button_emulation` takes precedence over `last_button_preemption`.
     *
     * Driven by `PointerEvent.buttons` only, so bindings left dangling by a lost pointer up are restored
     * on the next pointer event.
     */
    #syncMouseButtons(buttons: number): void {
        if (buttons === this.#multi_button.previous_buttons) {
            return;
        }
        this.#multi_button.previous_buttons = buttons;
        this.#updateButtonPressOrder(buttons);

        const { press_order, saved_bindings } = this.#multi_button;
        const bindings: MouseButtonActions = saved_bindings ?? {
            left: this.mouseButtons.left,
            middle: this.mouseButtons.middle,
            right: this.mouseButtons.right,
        };

        const override = this.#resolveMouseButtons({ buttons, press_order, bindings });

        if (override) {
            this.#multi_button.saved_bindings = bindings;
            Object.assign(this.mouseButtons, override.bindings);
        } else if (saved_bindings) {
            this.#multi_button.saved_bindings = null;
            Object.assign(this.mouseButtons, saved_bindings);
        }

        this.#syncDollyDirection({ buttons, bindings, override });
    }

    /**
     * Inverts `dollySpeed` while the dolly is being driven by the middle button, or by the chord standing
     * in for it. Cannot be keyed on `pointerdown`/`pointerup`: those are not fired for chorded presses, so
     * a middle button pressed or released alongside another one would leave the speed the wrong way round.
     */
    #syncDollyDirection({
        buttons,
        bindings,
        override,
    }: {
        buttons: number;
        bindings: MouseButtonActions;
        override: { bindings: MouseButtonActions; emulates_middle_button: boolean } | null;
    }): void {
        if (!this.invert_middle_button_dolly || bindings.middle !== ACTION.DOLLY) {
            return;
        }

        const effective = override?.bindings ?? bindings;
        const is_middle_dolly_active =
            override?.emulates_middle_button ||
            ((buttons & MOUSE_BUTTON.MIDDLE) !== 0 && effective.middle === ACTION.DOLLY);

        this.dollySpeed = is_middle_dolly_active ? -Math.abs(this.dollySpeed) : Math.abs(this.dollySpeed);
    }

    /**
     * `pointerdown` and `pointerup` are not fired for chorded button presses, so the press order has to be
     * tracked from the `PointerEvent.buttons` transitions.
     */
    #updateButtonPressOrder(buttons: number): void {
        const { press_order } = this.#multi_button;
        for (const button of [MOUSE_BUTTON.LEFT, MOUSE_BUTTON.MIDDLE, MOUSE_BUTTON.RIGHT]) {
            const index = press_order.indexOf(button);
            if ((buttons & button) === 0) {
                if (index !== -1) {
                    press_order.splice(index, 1);
                }
            } else if (index === -1) {
                press_order.push(button);
            }
        }
    }

    /**
     * The bindings to apply for the currently held buttons, or `null` to leave them alone.
     */
    #resolveMouseButtons({
        buttons,
        press_order,
        bindings,
    }: {
        buttons: number;
        press_order: number[];
        bindings: MouseButtonActions;
    }): { bindings: MouseButtonActions; emulates_middle_button: boolean } | null {
        const chord_mask = MOUSE_BUTTON.LEFT | MOUSE_BUTTON.RIGHT;
        if (
            this.middle_button_emulation.enabled &&
            (buttons & chord_mask) === chord_mask &&
            bindings.middle !== ACTION.NONE
        ) {
            // The middle action has to go to `right`: `CameraControls` tears the drag down on
            // `contextmenu` when `mouseButtons.right` is `ACTION.NONE`.
            return {
                bindings: { left: ACTION.NONE, middle: bindings.middle, right: bindings.middle },
                emulates_middle_button: true,
            };
        }

        if (this.last_button_preemption.enabled && press_order.length > 1) {
            const newest = press_order[press_order.length - 1];
            return {
                bindings: {
                    left: newest === MOUSE_BUTTON.LEFT ? bindings.left : ACTION.NONE,
                    middle: newest === MOUSE_BUTTON.MIDDLE ? bindings.middle : ACTION.NONE,
                    right: newest === MOUSE_BUTTON.RIGHT ? bindings.right : ACTION.NONE,
                },
                emulates_middle_button: false,
            };
        }

        return null;
    }

    /**
     *
     */
    #isPointerAction({
        event,
        touch_actions,
        mouse_actions,
    }: {
        event: PointerEvent;
        touch_actions?: ACTION[];
        mouse_actions?: ACTION[];
    }): boolean {
        // PointerEvent triggered by touch
        if (touch_actions && touch_actions.length > 0 && event.pointerType === "touch") {
            return touchBindingIncludes({
                touches: this.touches,
                pointer_count: this._activePointers.length,
                actions: touch_actions,
            });
        }

        // PointerEvent triggered by mouse
        if (!mouse_actions || mouse_actions.length === 0) {
            return false;
        }
        let mouse_action: ACTION;
        switch (event.button) {
            case MouseEventButton.main:
                mouse_action = this.mouseButtons.left;
                break;
            case MouseEventButton.secondary:
                mouse_action = this.mouseButtons.right;
                break;
            case MouseEventButton.auxilary:
                mouse_action = this.mouseButtons.middle;
                break;
            default:
                return false;
        }
        return mouse_actions.includes(mouse_action);
    }

    /**
     *
     */
    #isPointerRotateAction(event: PointerEvent): boolean {
        const { ROTATE, TOUCH_ROTATE, TOUCH_ZOOM_ROTATE, TOUCH_DOLLY_ROTATE } = ACTION;
        return this.#isPointerAction({
            event,
            touch_actions: [TOUCH_ROTATE, TOUCH_ZOOM_ROTATE, TOUCH_DOLLY_ROTATE],
            mouse_actions: [ROTATE],
        });
    }

    /**
     *
     */
    #onPointerDown = (event: PointerEvent): void => {
        // Must come first for the check below to see the resolved bindings.
        this.#syncMouseButtons(event.buttons);
        this.#orbit_on_cursor.press++;

        if (event.pointerType === "touch") {
            this.#syncTouchStickBindings();
            this.#trackTouch(event);
        }

        if (this.orbit_on_cursor.enabled && this.#isPointerRotateAction(event)) {
            // orbit on cursor changes orbit when rotate action is used (except if bound to wheel)
            this.#setOrbitPointUnderPointer(event);
        }
    };

    /**
     *
     */
    #onPointerStateChange = (event: PointerEvent): void => {
        this.#syncMouseButtons(event.buttons);

        if (event.pointerType === "touch") {
            this.#trackTouch(event);
        }

        if (this.orbit_on_cursor.enabled && event.pointerType === "mouse" && event.buttons === 0) {
            this.#prefetchOrbitPoint(event);
        }
    };

    /**
     * Takes the two- and three-finger bindings off `touches` while the stick drives those gestures, and puts
     * them back once it no longer does. Called on every touch down, so that `touch_stick.enabled` can change at
     * any time.
     */
    #syncTouchStickBindings(): void {
        const is_stick_on = this.touch_stick.enabled && this.motionInput !== null;
        const { saved_bindings } = this.#touch_stick;

        if (is_stick_on && !saved_bindings) {
            this.#touch_stick.saved_bindings = { two: this.touches.two, three: this.touches.three };
            this.touches.two = ACTION.NONE;
            this.touches.three = ACTION.NONE;
        } else if (!is_stick_on && saved_bindings) {
            this.#touch_stick.saved_bindings = null;
            this.touches.two = saved_bindings.two;
            this.touches.three = saved_bindings.three;
        }
    }

    /**
     *
     */
    #trackTouch(event: PointerEvent): void {
        const { pointers } = this.#touch_stick;
        const previous_count = pointers.size;

        if (event.type === "pointerdown") {
            pointers.set(event.pointerId, [event.clientX, event.clientY]);
        } else if (event.type === "pointermove") {
            // The move listener is on the document: it also hears touches that went down elsewhere.
            if (!pointers.has(event.pointerId)) {
                return;
            }
            pointers.set(event.pointerId, [event.clientX, event.clientY]);
        } else {
            pointers.delete(event.pointerId);
        }

        // Adding or lifting a finger moves the centroid; re-centring there keeps that from reading as a push.
        if (pointers.size !== previous_count) {
            this.#touch_stick.origin = centroidOf(pointers.values());
        }

        this.#updateTouchStick();
    }

    /**
     *
     */
    #updateTouchStick(): void {
        const axes = this.motionInput?.axes;
        const { pointers, origin } = this.#touch_stick;
        const finger_count = pointers.size;

        if (!axes || !origin || !this.touch_stick.enabled || (finger_count !== 2 && finger_count !== 3)) {
            this.#releaseTouchStick();
            return;
        }

        const [x, y] = centroidOf(pointers.values())!;
        const { right, up } = touchStickDeflection({
            offset: [x - origin[0], y - origin[1]],
            dead_zone: this.touch_stick.dead_zone_in_pixels,
            full_deflection: this.touch_stick.full_deflection_in_pixels,
        });

        axes.right = right;
        axes.forward = finger_count === 2 ? up : 0;
        axes.up = finger_count === 3 ? up : 0;
        this.#touch_stick.active = true;
    }

    /**
     * Zeroes the motion axes once the stick's fingers lift. An application driving {@link MotionInput.axes}
     * itself is overwritten for the duration of the gesture and left at zero after it, so it has to write
     * them again.
     */
    #releaseTouchStick(): void {
        if (!this.#touch_stick.active || !this.motionInput) {
            return;
        }

        this.#touch_stick.active = false;
        Object.assign(this.motionInput.axes, { forward: 0, right: 0, up: 0 });
    }

    /**
     *
     */
    #onDoubleClick = (event: MouseEvent): void => {
        if (!this.double_click_to_target.enabled || !this.enabled) {
            return;
        }

        // A locked pointer freezes the event coordinates, the aim is then the center of the viewport.
        const screen_position: Vec2 = this.#isPointerLockActive
            ? [0.5, 0.5]
            : this.#viewport.getScreenPositionFromEvent({ event });

        this.#pickAndLookAt(screen_position);
    };

    /**
     *
     */
    #onTouchEnd = (event: TouchEvent): void => {
        if (!this.double_click_to_target.enabled || !this.enabled) {
            return;
        }

        // Ignore multi finger gestures
        if (event.touches.length > 0 || event.changedTouches.length !== 1) {
            return;
        }

        const { clientX, clientY } = event.changedTouches[0];
        const { time, position } = this.#double_tap;
        const now = Date.now();
        const distance = Math.hypot(clientX - position[0], clientY - position[1]);

        if (now - time > MAX_DOUBLE_TAP_DELAY_IN_MS || distance > MAX_DOUBLE_TAP_DISTANCE_IN_PIXELS) {
            this.#double_tap = { time: now, position: [clientX, clientY] };
            return;
        }

        this.#double_tap.time = 0;
        this.#pickAndLookAt(this.#viewport._getScreenPosition({ position: [clientX, clientY] }));
    };

    /**
     *
     */
    async #pickAndLookAt(screen_position: Vec2): Promise<void> {
        if (this.#travel.count > 0) {
            return;
        }

        const result = await this.#viewport.castScreenSpaceRay({
            screen_position,
            mode: "None",
        });
        if (!result) {
            return;
        }

        // `travel` takes world space; `getPosition` gives the controller's space.
        await this.travel({
            position: this.#toWorldSpace(this.getPosition(new Vector3()).toArray() as Vec3),
            look_at: result.world_position,
        });
    }

    /**
     * Puts the orbit point under the pointer that has just gone down.
     *
     * A hovering mouse has had the point under it picked already, so the pivot is in place before the drag
     * turns a pixel. Without one — a touch, or a press made mid-sweep — the pick is a round trip to the
     * renderer and rotation waits for it: turning about the old pivot and re-pivoting part way through
     * either jumps the camera by what the ease still owed or swings it about the new point, and both read
     * worse than a few frames of stillness.
     */
    #setOrbitPointUnderPointer(event: PointerEvent): void {
        if (this.#travel.count > 0) {
            return;
        }

        const screen_position = this.#viewport.getScreenPositionFromEvent({ event });
        const prefetched = this.#prefetchedOrbitPointAt(screen_position);

        if (prefetched) {
            this.#setOrbitPointAt(prefetched.world_position);
            return;
        }

        void this.#pickAndSetOrbitPoint(screen_position);
    }

    /**
     *
     */
    async #pickAndSetOrbitPoint(screen_position: Vec2): Promise<void> {
        const { press } = this.#orbit_on_cursor;
        this.#rotation_suspension.suspend();
        try {
            const { world_position } = await this.#castOrbitPoint(screen_position);
            if (press === this.#orbit_on_cursor.press) {
                this.#setOrbitPointAt(world_position);
            }
        } finally {
            this.#rotation_suspension.resume();
        }
    }

    /**
     * Puts the orbit point under a pinch as it starts, for the zoom to go by the distance to what is there. The
     * zoom waits for the pick, and goes by the current distance when there is nothing to use.
     */
    #onPinchStart = async ({ clientX, clientY }: { clientX: number; clientY: number }): Promise<void> => {
        if (!this.orbit_on_cursor.enabled || !this.dollyToCursor) {
            return;
        }

        const { press } = this.#orbit_on_cursor;
        this.suspendPinch();
        try {
            const { world_position } = await this.#castOrbitPoint(
                this.#viewport._getScreenPosition({ position: [clientX, clientY] }),
            );
            if (
                world_position &&
                press === this.#orbit_on_cursor.press &&
                this.#isWithinOrbitDistance(world_position)
            ) {
                this.#setOrbitPointAt(world_position);
            }
        } finally {
            this.resumePinch();
        }
    };

    /**
     * Whether the camera can orbit `world_position` from where it is. `setOrbitPoint` clamps the distance, which
     * moves the camera when it cannot.
     */
    #isWithinOrbitDistance(world_position: Vec3): boolean {
        const distance = this.position.distanceTo(new Vector3(...this.#toControllerSpace(world_position)));
        return distance >= this.minDistance && distance <= this.maxDistance;
    }

    /**
     *
     */
    #setOrbitPointAt(world_position: Vec3 | null): void {
        if (this.#travel.count > 0) {
            // Picked from a pose the travel has already left, and it would outlive the travel's own target.
            return;
        }

        if (world_position) {
            // In the controller's space, as the fallback `#initController` seeds it with is.
            const orbit_point = this.#toControllerSpace(world_position);
            this.#orbit_on_cursor.orbit_point = orbit_point;
            this.setOrbitPoint(...orbit_point);
        } else if (this.orbit_on_cursor.cancel_target_offset) {
            // Truck and dolly actions move the target offset, so reset to previous orbit point when void is picked
            this.setOrbitPoint(...this.#orbit_on_cursor.orbit_point);
        }

        // Prevent camera jump while using dolly by holding mouse button and moving cursor
        this.#step();
    }

    /**
     * Picks the point under a hovering mouse, so that a drag starting there needs no round trip.
     */
    #prefetchOrbitPoint(event: PointerEvent): void {
        const screen_position = this.#viewport.getScreenPositionFromEvent({ event });
        if (screen_position.some(coordinate => coordinate < 0 || coordinate > 1)) {
            return;
        }

        // Cast once the cursor settles, not every interval while it travels: a press lands where the cursor
        // stopped, so each point swept on the way there would be a round trip answered for nothing.
        const { prefetch } = this.#orbit_on_cursor;
        clearTimeout(prefetch.rest_timer);
        prefetch.rest_timer = setTimeout(() => {
            void this.#castPrefetchedOrbitPoint(screen_position);
        }, ORBIT_PREFETCH_REST_IN_MS);
    }

    /**
     *
     */
    async #castPrefetchedOrbitPoint(screen_position: Vec2): Promise<void> {
        const { prefetch } = this.#orbit_on_cursor;
        if (prefetch.pending) {
            return;
        }

        prefetch.pending = true;
        const camera_epoch = this.#camera_epoch;
        const { timed_out, world_position } = await this.#castOrbitPoint(screen_position);
        prefetch.pending = false;

        // A cast that never answered says nothing about the point under the cursor, and one the camera
        // outran answers about a pose that is gone. Neither may stand in for the press's own pick.
        if (timed_out || camera_epoch !== this.#camera_epoch) {
            return;
        }

        prefetch.screen_position = screen_position;
        prefetch.world_position = world_position;
        prefetch.camera_epoch = camera_epoch;
        prefetch.time = performance.now();
    }

    /**
     *
     */
    #prefetchedOrbitPointAt(screen_position: Vec2): { world_position: Vec3 | null } | null {
        const { prefetch } = this.#orbit_on_cursor;
        if (!prefetch.screen_position || prefetch.camera_epoch !== this.#camera_epoch) {
            return null;
        }

        // The epoch only catches a camera that moved: geometry animating under a still cursor leaves the
        // point where the object was, and nothing dispatches an update to say so.
        if (performance.now() - prefetch.time > ORBIT_PREFETCH_MAX_AGE_IN_MS) {
            return null;
        }

        const moved = Math.hypot(
            prefetch.screen_position[0] - screen_position[0],
            prefetch.screen_position[1] - screen_position[1],
        );
        return moved <= ORBIT_PREFETCH_TOLERANCE ? prefetch : null;
    }

    /**
     *
     */
    async #castOrbitPoint(screen_position: Vec2): Promise<{ timed_out: boolean; world_position: Vec3 | null }> {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const result = await Promise.race([
                this.#viewport.castScreenSpaceRay({ screen_position, mode: "None" }),
                new Promise<"timed-out">(resolve => {
                    timer = setTimeout(resolve, ORBIT_PICK_TIMEOUT_IN_MS, "timed-out");
                }),
            ]).catch(() => "timed-out" as const);

            if (result === "timed-out") {
                return { timed_out: true, world_position: null };
            }
            return { timed_out: false, world_position: result?.world_position ?? null };
        } finally {
            clearTimeout(timer);
        }
    }
}

/**
 * Returns the point at `distance` in front of `position` along `orientation`.
 */
function computeForwardPoint({
    position,
    orientation,
    distance,
}: {
    position: Vec3;
    orientation: Quat;
    distance: number;
}): Vec3 {
    return new Vector3(0, 0, -1)
        .applyQuaternion(new Quaternion(...orientation))
        .multiplyScalar(distance)
        .add(new Vector3(...position))
        .toArray() as Vec3;
}

/**
 *
 */
function getLens(camera_entity: Entity): Components.PerspectiveLens | Components.OrthographicLens {
    const lens = camera_entity.perspective_lens || camera_entity.orthographic_lens;
    if (!lens) {
        throw new Error("Camera entity must have a perspective or orthographic lens");
    }
    return lens;
}
