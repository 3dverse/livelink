//------------------------------------------------------------------------------
import type { Components, Mat4, Quat, Vec3 } from "@3dverse/livelink.core";
import { mat4, quat, vec3 } from "gl-matrix";

//------------------------------------------------------------------------------
import type { Transform } from "./Transform";
import type { Aabb } from "./Aabb";
import { quaternionFromEuler, quaternionToEuler } from "../maths";

/**
 * An entity's transform in world space, with its matrices. Never mutated: a change produces a new
 * one, so its identity tells whether it changed.
 */
export type WorldTransform = {
    readonly transform: Readonly<Transform>;
    readonly ls_to_ws: Readonly<Mat4>;
    readonly ws_to_ls: Readonly<Mat4>;
};

/**
 * The local transform of an entity that has none.
 */
export const IDENTITY_LOCAL_TRANSFORM: Readonly<Components.LocalTransform> = Object.freeze({
    position: Object.freeze([0, 0, 0]) as Vec3,
    orientation: Object.freeze([0, 0, 0, 1]) as Quat,
    scale: Object.freeze([1, 1, 1]) as Vec3,
    eulerOrientation: Object.freeze([0, 0, 0]) as Vec3,
    globalEulerOrientation: Object.freeze([0, 0, 0]) as Vec3,
});

/**
 * The bounds of an entity that has no `local_aabb`.
 */
const DEFAULT_LOCAL_AABB = { min: [-1, -1, -1] as Vec3, max: [1, 1, 1] as Vec3 };

/**
 * The world transform of an entity, from its local transform and its parent's world transform:
 * the position goes through the parent's matrix, the orientations and scales multiply.
 *
 * The euler angles are the ones the local transform records as global (`globalEulerOrientation`)
 * while they still match the orientation, so the angles a caller set come back as set rather
 * than as an equivalent triplet; otherwise they are derived from the orientation.
 *
 * A transform scaled to zero on an axis has no inverse: `ws_to_ls` then keeps the previous
 * inverse, or the identity when there is none, so that what goes through it stays finite.
 */
export function computeWorldTransform({
    local,
    parent,
    previous_ws_to_ls,
}: {
    local: Readonly<Components.LocalTransform>;
    parent: WorldTransform | null;
    previous_ws_to_ls: Readonly<Mat4> | null;
}): WorldTransform {
    const position: Vec3 = parent
        ? (vec3.transformMat4([0, 0, 0], local.position, parent.ls_to_ws) as Vec3)
        : [...local.position];
    const orientation: Quat = parent
        ? (quat.multiply([0, 0, 0, 1], parent.transform.orientation, local.orientation) as Quat)
        : [...local.orientation];
    const scale: Vec3 = parent
        ? (vec3.multiply([0, 0, 0], parent.transform.scale, local.scale) as Vec3)
        : [...local.scale];
    const eulerOrientation = eulerOrientationOf({ orientation, recorded: local.globalEulerOrientation });

    const ls_to_ws = mat4.fromRotationTranslationScale(newMat4(), orientation, position, scale) as Mat4;
    const ws_to_ls =
        (mat4.invert(newMat4(), ls_to_ws) as Mat4 | null) ??
        ((previous_ws_to_ls ? [...previous_ws_to_ls] : mat4.identity(newMat4())) as Mat4);

    return Object.freeze({
        transform: Object.freeze({
            position: Object.freeze(position) as Vec3,
            orientation: Object.freeze(orientation) as Quat,
            scale: Object.freeze(scale) as Vec3,
            eulerOrientation: Object.freeze(eulerOrientation) as Vec3,
        }),
        ls_to_ws: Object.freeze(ls_to_ws) as Mat4,
        ws_to_ls: Object.freeze(ws_to_ls) as Mat4,
    });
}

/**
 * The local transform patch moving an entity to the global values set, under its parent's world
 * transform. Only the fields set are converted; the others keep their local value.
 *
 * Euler angles win over a quaternion when both are set, and are recorded as the global angles.
 */
export function localTransformFromGlobal({
    global,
    parent,
}: {
    global: Partial<Transform>;
    parent: WorldTransform | null;
}): Partial<Components.LocalTransform> {
    const patch: Partial<Components.LocalTransform> = {};

    if (global.position) {
        patch.position = parent
            ? (vec3.transformMat4([0, 0, 0], global.position, parent.ws_to_ls) as Vec3)
            : [...global.position];
    }

    const orientation = global.eulerOrientation ? quaternionFromEuler(global.eulerOrientation) : global.orientation;
    if (orientation) {
        const local_orientation: Quat = parent
            ? (quat.multiply([0, 0, 0, 1], quat.conjugate([0, 0, 0, 1], parent.transform.orientation), orientation) as Quat)
            : [...orientation];
        patch.orientation = local_orientation;
        patch.eulerOrientation = quaternionToEuler(local_orientation);
    }

    if (global.eulerOrientation) {
        patch.globalEulerOrientation = [...global.eulerOrientation];
    }

    if (global.scale) {
        patch.scale = parent ? (vec3.divide([0, 0, 0], global.scale, parent.transform.scale) as Vec3) : [...global.scale];
    }

    return patch;
}

/**
 * A local bounding box in world space: the box around its eight corners once transformed, their
 * center, and the longest of its transformed edges.
 */
export function aabbToWorld({
    local_aabb = DEFAULT_LOCAL_AABB,
    ls_to_ws,
}: {
    local_aabb?: { min: Vec3; max: Vec3 };
    ls_to_ws: Readonly<Mat4>;
}): Aabb {
    const { min: lo, max: hi } = local_aabb;
    const corners = [
        [lo[0], lo[1], lo[2]],
        [hi[0], lo[1], lo[2]],
        [lo[0], hi[1], lo[2]],
        [lo[0], lo[1], hi[2]],
        [hi[0], hi[1], hi[2]],
        [lo[0], hi[1], hi[2]],
        [hi[0], lo[1], hi[2]],
        [hi[0], hi[1], lo[2]],
    ].map(corner => vec3.transformMat4([0, 0, 0], corner as Vec3, ls_to_ws) as Vec3);

    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    const center: Vec3 = [0, 0, 0];
    for (const corner of corners) {
        vec3.min(min, min, corner);
        vec3.max(max, max, corner);
        vec3.add(center, center, corner);
    }
    vec3.scale(center, center, 1 / 8);

    // Each corner with the three corners it shares an edge with.
    const edges: Array<[number, Array<number>]> = [
        [0, [1, 2, 3]],
        [6, [1, 3, 4]],
        [5, [2, 3, 4]],
        [7, [1, 2, 4]],
    ];
    let longest_edge_length = 0;
    for (const [from, tos] of edges) {
        for (const to of tos) {
            longest_edge_length = Math.max(longest_edge_length, vec3.distance(corners[from], corners[to]));
        }
    }

    return { min, max, center, longest_edge_length };
}

/**
 * The recorded euler angles if they still describe the orientation, else angles derived from it.
 */
function eulerOrientationOf({ orientation, recorded }: { orientation: Quat; recorded: Vec3 }): Vec3 {
    const recorded_orientation = quaternionFromEuler(recorded);
    const still_matches = recorded_orientation.every((value, index) => Math.abs(value - orientation[index]) < 1e-6);
    return still_matches ? [...recorded] : quaternionToEuler(orientation);
}

/**
 * A 4x4 matrix of plain numbers: gl-matrix's own `create` makes 32-bit floats.
 */
function newMat4(): Mat4 {
    return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
}
