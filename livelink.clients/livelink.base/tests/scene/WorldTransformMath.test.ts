import { describe, expect, it } from "vitest";
import type { Components, Mat4, Quat, Vec3 } from "@3dverse/livelink.core";
import {
    aabbToWorld,
    computeWorldTransform,
    IDENTITY_LOCAL_TRANSFORM,
    localTransformFromGlobal,
} from "../../sources/scene/WorldTransformMath";

// 90° around Z: [0, 0, sin(π/4), cos(π/4)]
const QUARTER_TURN_Z: Quat = [0, 0, Math.SQRT1_2, Math.SQRT1_2];

function local(patch: Partial<Components.LocalTransform>): Components.LocalTransform {
    return {
        position: [0, 0, 0],
        orientation: [0, 0, 0, 1],
        scale: [1, 1, 1],
        eulerOrientation: [0, 0, 0],
        globalEulerOrientation: [0, 0, 0],
        ...patch,
    };
}

function expectClose(actual: ReadonlyArray<number>, expected: ReadonlyArray<number>): void {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value));
}

const parent = computeWorldTransform({
    local: local({ position: [10, 0, 0], orientation: QUARTER_TURN_Z, scale: [2, 2, 2] }),
    parent: null,
    previous_ws_to_ls: null,
});

describe("computeWorldTransform", () => {
    it("places a child through its parent's position, rotation and scale", () => {
        const world = computeWorldTransform({
            local: local({ position: [1, 0, 0], scale: [3, 1, 1] }),
            parent,
            previous_ws_to_ls: null,
        });

        // The parent turns x into y and doubles it.
        expectClose(world.transform.position, [10, 2, 0]);
        expectClose(world.transform.orientation, QUARTER_TURN_Z);
        expectClose(world.transform.scale, [6, 2, 2]);
    });

    it("gives back the euler angles recorded as global while they match the orientation", () => {
        // 180° around Y and (180, 0, 180) describe the same orientation.
        const world = computeWorldTransform({
            local: local({ orientation: [0, 1, 0, 0], globalEulerOrientation: [180, 0, 180] }),
            parent: null,
            previous_ws_to_ls: null,
        });

        expect(world.transform.eulerOrientation).toEqual([180, 0, 180]);
    });

    it("derives the euler angles from the orientation once the recorded ones no longer match", () => {
        const world = computeWorldTransform({
            local: local({ orientation: QUARTER_TURN_Z, globalEulerOrientation: [45, 0, 0] }),
            parent: null,
            previous_ws_to_ls: null,
        });

        expectClose(world.transform.eulerOrientation, [0, 0, 90]);
    });

    it("keeps the previous inverse for a transform that has none, else the identity", () => {
        const flat = local({ scale: [1, 0, 1] });
        const previous: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1];

        expect(computeWorldTransform({ local: flat, parent: null, previous_ws_to_ls: previous }).ws_to_ls).toEqual(
            previous,
        );
        expect(computeWorldTransform({ local: flat, parent: null, previous_ws_to_ls: null }).ws_to_ls).toEqual([
            1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
        ]);
    });

    it("returns a frozen transform", () => {
        const world = computeWorldTransform({ local: IDENTITY_LOCAL_TRANSFORM, parent: null, previous_ws_to_ls: null });

        expect(Object.isFrozen(world)).toBe(true);
        expect(Object.isFrozen(world.transform.position)).toBe(true);
        expect(Object.isFrozen(world.ls_to_ws)).toBe(true);
    });
});

describe("localTransformFromGlobal", () => {
    it("is the inverse of computeWorldTransform under a rotated and scaled parent", () => {
        const global = { position: [4, 5, 6] as Vec3, orientation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] as Quat };

        const patch = localTransformFromGlobal({ global, parent });
        const world = computeWorldTransform({ local: local(patch), parent, previous_ws_to_ls: null });

        expectClose(world.transform.position, global.position);
        expectClose(world.transform.orientation, global.orientation);
    });

    it("converts only the fields set", () => {
        expect(Object.keys(localTransformFromGlobal({ global: { scale: [4, 4, 4] }, parent }))).toEqual(["scale"]);
    });

    it("takes the euler angles over a quaternion, and records them as the global angles", () => {
        const patch = localTransformFromGlobal({
            global: { orientation: QUARTER_TURN_Z, eulerOrientation: [0, 0, 0] },
            parent: null,
        });

        expectClose(patch.orientation!, [0, 0, 0, 1]);
        expect(patch.globalEulerOrientation).toEqual([0, 0, 0]);
    });
});

describe("aabbToWorld", () => {
    it("bounds the transformed corners of a rotated box", () => {
        const { ls_to_ws } = computeWorldTransform({
            local: local({ position: [1, 1, 1], orientation: QUARTER_TURN_Z }),
            parent: null,
            previous_ws_to_ls: null,
        });

        const aabb = aabbToWorld({ local_aabb: { min: [0, 0, 0], max: [2, 1, 1] }, ls_to_ws });

        expectClose(aabb.min, [0, 1, 1]);
        expectClose(aabb.max, [1, 3, 2]);
        expectClose(aabb.center, [0.5, 2, 1.5]);
        expect(aabb.longest_edge_length).toBeCloseTo(2);
    });

    it("bounds the unit cube around the origin when no box is given", () => {
        const aabb = aabbToWorld({ ls_to_ws: parent.ls_to_ws });

        // Scaled by 2 and moved by 10 along x; the quarter turn keeps a cube a cube.
        expectClose(aabb.min, [8, -2, -2]);
        expectClose(aabb.max, [12, 2, 2]);
        expect(aabb.longest_edge_length).toBeCloseTo(4);
    });
});
