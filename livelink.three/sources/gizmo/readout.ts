import type { GizmoMode, GizmoReadoutOptions, GizmoSpace } from "./options";

//------------------------------------------------------------------------------
type Vec3 = readonly [number, number, number];
type Quat = readonly [number, number, number, number];

//------------------------------------------------------------------------------
/**
 * The transform of the controlled object when the drag started, and now.
 */
export type GizmoDrag = {
    readonly mode: GizmoMode;
    readonly space: GizmoSpace;
    /**
     * Handle being dragged, as named by three's TransformControls: `X`, `XY`, `XYZ`, `E`...
     */
    readonly axis: string;
    readonly start: { readonly position: Vec3; readonly orientation: Quat; readonly scale: Vec3 };
    readonly current: { readonly position: Vec3; readonly scale: Vec3 };
    /**
     * Angle rotated so far, in radians.
     */
    readonly rotation_angle: number;
};

type ReadoutFormat = Pick<GizmoReadoutOptions, "digits" | "unit">;

const AXIS_INDEX: Readonly<Record<string, 0 | 1 | 2>> = { X: 0, Y: 1, Z: 2 };

//------------------------------------------------------------------------------
/**
 * Describes the change made by a drag, e.g. `X +1.250 m`, `Y +37.5°` or `×1.25`.
 */
export function formatGizmoDrag({ drag, format }: { drag: GizmoDrag; format: ReadoutFormat }): string {
    switch (drag.mode) {
        case "translate":
            return formatTranslation({ drag, format });
        case "rotate":
            return `${axisLabel(drag.axis)}${signed(toDegrees(drag.rotation_angle), format.digits.angle)}°`;
        case "scale":
            return formatScale({ drag, format });
    }
}

//------------------------------------------------------------------------------
/**
 * Formats a snapping step with its unit, e.g. `0.25 m`, `15°` or `×0.25`.
 */
export function formatGizmoStep({ mode, step, unit }: { mode: GizmoMode; step: number; unit: string }): string {
    switch (mode) {
        case "translate":
            return `${step} ${unit}`;
        case "rotate":
            return `${step}°`;
        case "scale":
            return `×${step}`;
    }
}

//------------------------------------------------------------------------------
function formatTranslation({ drag, format }: { drag: GizmoDrag; format: ReadoutFormat }): string {
    const delta = subtract(drag.current.position, drag.start.position);
    const index = AXIS_INDEX[drag.axis];
    const digits = format.digits.distance;

    if (index === undefined) {
        return `${length(delta).toFixed(digits)} ${format.unit}`;
    }

    // Along the dragged axis, which follows the entity in local space.
    const unit_axis: [number, number, number] = [0, 0, 0];
    unit_axis[index] = 1;
    const direction = drag.space === "local" ? rotate(unit_axis, drag.start.orientation) : unit_axis;
    return `${axisLabel(drag.axis)}${signed(dot(delta, direction), digits)} ${format.unit}`;
}

//------------------------------------------------------------------------------
function formatScale({ drag, format }: { drag: GizmoDrag; format: ReadoutFormat }): string {
    const index = AXIS_INDEX[drag.axis] ?? 0;
    const start = drag.start.scale[index];
    const factor = start === 0 ? 1 : drag.current.scale[index] / start;
    return `${axisLabel(drag.axis)}×${factor.toFixed(format.digits.scale)}`;
}

//------------------------------------------------------------------------------
/**
 * Prefix naming a single axis, empty for planes and free handles.
 */
function axisLabel(axis: string): string {
    return axis in AXIS_INDEX ? `${axis} ` : "";
}

//------------------------------------------------------------------------------
function signed(value: number, digits: number): string {
    const text = value.toFixed(digits);
    return value > 0 && Number(text) !== 0 ? `+${text}` : text;
}

//------------------------------------------------------------------------------
function toDegrees(radians: number): number {
    return (radians * 180) / Math.PI;
}

//------------------------------------------------------------------------------
function subtract(a: Vec3, b: Vec3): Vec3 {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

//------------------------------------------------------------------------------
function dot(a: Vec3, b: Vec3): number {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

//------------------------------------------------------------------------------
function length(a: Vec3): number {
    return Math.sqrt(dot(a, a));
}

//------------------------------------------------------------------------------
/**
 * Rotates a vector by a unit quaternion `[x, y, z, w]`.
 */
function rotate(v: Vec3, [qx, qy, qz, qw]: Quat): Vec3 {
    const tx = 2 * (qy * v[2] - qz * v[1]);
    const ty = 2 * (qz * v[0] - qx * v[2]);
    const tz = 2 * (qx * v[1] - qy * v[0]);
    return [
        v[0] + qw * tx + (qy * tz - qz * ty),
        v[1] + qw * ty + (qz * tx - qx * tz),
        v[2] + qw * tz + (qx * ty - qy * tx),
    ];
}
