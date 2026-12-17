import type * as THREE from "three";

import type { TransformControls } from "../types/ThreeTransformControls";

//------------------------------------------------------------------------------
/**
 * three's TransformControls with the state of the current drag, which its types leave out.
 */
export type GizmoControls = TransformControls & {
    readonly object: THREE.Object3D | undefined;
    /**
     * Angle rotated so far, in radians.
     */
    readonly rotationAngle: number;
    /**
     * Where the drag started on the dragging plane, relative to the object's world position.
     */
    readonly pointStart: THREE.Vector3;
    readonly worldPositionStart: THREE.Vector3;
    readonly worldQuaternionStart: THREE.Quaternion;
};
