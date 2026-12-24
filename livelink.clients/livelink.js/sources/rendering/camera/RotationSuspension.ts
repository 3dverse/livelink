//------------------------------------------------------------------------------
/**
 * The rotate speeds of a `CameraControls`, the three ways a drag can turn the camera.
 */
type RotateSpeeds = {
    azimuthRotateSpeed: number;
    polarRotateSpeed: number;
    pointerRotateSensitivity: number;
};

/**
 * Holds a drag's rotation off by zeroing the rotate speeds, and gives them back once every hold is released.
 *
 * Holds nest, because overlapping orbit-point picks each take one: the speeds are saved on the first and
 * restored on the last, never in between.
 */
export class RotationSuspension {
    /**
     *
     */
    #controls: RotateSpeeds;

    /**
     *
     */
    #holds = 0;

    /**
     *
     */
    #saved: RotateSpeeds = { azimuthRotateSpeed: 0, polarRotateSpeed: 0, pointerRotateSensitivity: 0 };

    /**
     *
     */
    constructor(controls: RotateSpeeds) {
        this.#controls = controls;
    }

    /**
     * Zeroes the rotate speeds, saving them if no other hold already has.
     */
    suspend(): void {
        if (this.#holds++ > 0) {
            return;
        }

        const { azimuthRotateSpeed, polarRotateSpeed, pointerRotateSensitivity } = this.#controls;
        this.#saved = { azimuthRotateSpeed, polarRotateSpeed, pointerRotateSensitivity };
        this.#controls.azimuthRotateSpeed = 0;
        this.#controls.polarRotateSpeed = 0;
        this.#controls.pointerRotateSensitivity = 0;
    }

    /**
     * Releases one hold, restoring the saved speeds with the last.
     */
    resume(): void {
        if (this.#holds === 0 || --this.#holds > 0) {
            return;
        }

        Object.assign(this.#controls, this.#saved);
    }
}
