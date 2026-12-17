import * as THREE from "three";

import type { GizmoControls } from "./controls";
import type { GizmoColors } from "./options";

//------------------------------------------------------------------------------
type SingleAxis = "X" | "Y" | "Z";

const AXIS_COMPONENT: Readonly<Record<SingleAxis, 0 | 1 | 2>> = { X: 0, Y: 1, Z: 2 };

/**
 * Radius of three's rotation rings, in gizmo units; the view ring is larger.
 */
export const RING_RADIUS = 0.5;
export const VIEW_RING_RADIUS = 0.75;

/**
 * three's TransformControls scales the gizmo by the distance to the camera, times this factor of the
 * vertical field of view, clamped, then by a quarter of its size.
 */
const SCREEN_FACTOR = 1.9;
const MAX_SCREEN_FACTOR = 7;
const SIZE_DIVISOR = 4;

//------------------------------------------------------------------------------
/**
 * The world size of one gizmo unit, which TransformControls scales to stay the same size on screen.
 */
export function getGizmoUnit({
    center,
    camera,
    size,
}: {
    center: THREE.Vector3;
    camera: Readonly<THREE.Camera>;
    size: number;
}): number {
    const camera_position = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const perspective = camera as Readonly<THREE.PerspectiveCamera>;
    const factor = perspective.isPerspectiveCamera
        ? center.distanceTo(camera_position) *
          Math.min(
              (SCREEN_FACTOR * Math.tan(THREE.MathUtils.degToRad(perspective.fov) / 2)) / perspective.zoom,
              MAX_SCREEN_FACTOR,
          )
        : 1;
    return (factor * size) / SIZE_DIVISOR;
}

//------------------------------------------------------------------------------
/**
 * The axis being rotated around, in world space, derived from the dragged handle: `rotationAxis` is
 * only updated on the first pointer move, so it still holds the previous drag's axis when a drag
 * starts. Local axes follow the entity's orientation at drag start; the view ring turns around the
 * direction from the entity to the camera.
 */
export function getWorldRotationAxis({
    controls,
    camera,
}: {
    controls: GizmoControls;
    camera: Readonly<THREE.Camera>;
}): THREE.Vector3 | null {
    if (controls.axis === "E") {
        const camera_position = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
        return camera_position.sub(controls.worldPositionStart).normalize();
    }
    return isSingleAxis(controls.axis) ? getWorldAxis({ controls, axis: controls.axis }) : null;
}

//------------------------------------------------------------------------------
/**
 * The direction of a single axis being moved along, in world space, or null for other handles.
 */
export function getWorldTranslationAxis(controls: GizmoControls): THREE.Vector3 | null {
    return isSingleAxis(controls.axis) ? getWorldAxis({ controls, axis: controls.axis }) : null;
}

//------------------------------------------------------------------------------
/**
 * The two axes of a plane being moved in, in world space, and the axis normal to it, or null for
 * other handles.
 */
export function getWorldPlane(
    controls: GizmoControls,
): { u: THREE.Vector3; v: THREE.Vector3; normal: SingleAxis } | null {
    const planes = {
        XY: ["X", "Y", "Z"],
        YZ: ["Y", "Z", "X"],
        XZ: ["X", "Z", "Y"],
    } as const;
    const axis = controls.axis;
    if (axis !== "XY" && axis !== "YZ" && axis !== "XZ") {
        return null;
    }
    const [u, v, normal] = planes[axis];
    return { u: getWorldAxis({ controls, axis: u }), v: getWorldAxis({ controls, axis: v }), normal };
}

//------------------------------------------------------------------------------
/**
 * Color of a handle: its axis color, or the active color for other handles.
 */
export function getAxisColor({ axis, colors }: { axis: string | null; colors: GizmoColors }): THREE.Color {
    return new THREE.Color(isSingleAxis(axis) ? getSingleAxisColor({ axis, colors }) : colors.active);
}

//------------------------------------------------------------------------------
export function getSingleAxisColor({
    axis,
    colors,
}: {
    axis: SingleAxis;
    colors: GizmoColors;
}): THREE.ColorRepresentation {
    return { X: colors.x, Y: colors.y, Z: colors.z }[axis];
}

//------------------------------------------------------------------------------
export function isSingleAxis(axis: string | null): axis is SingleAxis {
    return axis === "X" || axis === "Y" || axis === "Z";
}

//------------------------------------------------------------------------------
/**
 * A unit axis in world space: local axes follow the entity's orientation at drag start.
 */
function getWorldAxis({ controls, axis }: { controls: GizmoControls; axis: SingleAxis }): THREE.Vector3 {
    const direction = new THREE.Vector3().setComponent(AXIS_COMPONENT[axis], 1);
    if (controls.space === "local") {
        direction.applyQuaternion(controls.worldQuaternionStart);
    }
    return direction.normalize();
}
