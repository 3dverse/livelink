import { describe, expect, it } from "vitest";

import { getDraggedPoses, getPivotPose, getTopmost, type GizmoPose, type GizmoTarget } from "../sources/gizmo/pivot";

//------------------------------------------------------------------------------
const IDENTITY = [0, 0, 0, 1] as const;
const ONE = [1, 1, 1] as const;
const QUARTER_TURN_Y = [0, Math.SQRT1_2, 0, Math.SQRT1_2] as const;

const at = (x: number, y: number, z: number): GizmoPose => ({ position: [x, y, z], orientation: IDENTITY, scale: ONE });

const target = (pose: GizmoPose, half_size: number | null): GizmoTarget => ({
    ...pose,
    box:
        half_size === null
            ? null
            : {
                  min: pose.position.map(value => value - half_size) as [number, number, number],
                  max: pose.position.map(value => value + half_size) as [number, number, number],
              },
});

function expectPose(actual: GizmoPose, expected: GizmoPose): void {
    actual.position.forEach((value, index) => expect(value).toBeCloseTo(expected.position[index]!));
    // A quaternion and its opposite are the same orientation.
    const sign = Math.sign(actual.orientation[3] || 1) * Math.sign(expected.orientation[3] || 1);
    actual.orientation.forEach((value, index) => expect(value * sign).toBeCloseTo(expected.orientation[index]!));
    actual.scale.forEach((value, index) => expect(value).toBeCloseTo(expected.scale[index]!));
}

//------------------------------------------------------------------------------
describe("The gizmo's pivot", () => {
    const left = target(at(-2, 0, 0), 1);
    const right = target({ position: [4, 0, 0], orientation: QUARTER_TURN_Y, scale: [2, 2, 2] }, 1);

    it("stands at the center of their boxes, an entity drawing nothing counting by its origin", () => {
        expect(getPivotPose({ targets: [left, right], pivot: "center" }).position).toEqual([1, 0, 0]);
        expect(getPivotPose({ targets: [left, target(at(0, 0, 6), null)], pivot: "center" }).position).toEqual([
            -1.5, 0, 2.5,
        ]);
        expect(getPivotPose({ targets: [left, right], pivot: "individual" }).position).toEqual([1, 0, 0]);
    });

    it("stands at the active entity's origin, the last, and takes its orientation and scale", () => {
        expect(getPivotPose({ targets: [left, right], pivot: "active" })).toEqual({
            position: [4, 0, 0],
            orientation: QUARTER_TURN_Y,
            scale: [2, 2, 2],
        });
        expect(getPivotPose({ targets: [right, left], pivot: "center" }).orientation).toEqual(IDENTITY);
    });

    it("carries the entities along with it, turning around it", () => {
        const gizmo_start = at(1, 0, 0);
        const gizmo: GizmoPose = { position: [1, 0, 0], orientation: QUARTER_TURN_Y, scale: ONE };
        const [a, b] = getDraggedPoses({ starts: [at(-2, 0, 0), at(4, 0, 0)], gizmo_start, gizmo, pivot: "center" });
        expectPose(a!, { position: [1, 0, 3], orientation: QUARTER_TURN_Y, scale: ONE });
        expectPose(b!, { position: [1, 0, -3], orientation: QUARTER_TURN_Y, scale: ONE });
    });

    it("scales the entities away from it", () => {
        const [a] = getDraggedPoses({
            starts: [at(3, 0, 0)],
            gizmo_start: at(1, 0, 0),
            gizmo: { ...at(1, 0, 0), scale: [2, 2, 2] },
            pivot: "active",
        });
        expectPose(a!, { position: [5, 0, 0], orientation: IDENTITY, scale: [2, 2, 2] });
    });

    it("turns and scales each around its own origin, moving them alike", () => {
        const [a, b] = getDraggedPoses({
            starts: [at(-2, 0, 0), { ...at(4, 0, 0), scale: [3, 3, 3] }],
            gizmo_start: { ...at(1, 0, 0), scale: [3, 3, 3] },
            gizmo: { position: [1, 5, 0], orientation: QUARTER_TURN_Y, scale: [6, 3, 3] },
            pivot: "individual",
        });
        expectPose(a!, { position: [-2, 5, 0], orientation: QUARTER_TURN_Y, scale: [2, 1, 1] });
        expectPose(b!, { position: [4, 5, 0], orientation: QUARTER_TURN_Y, scale: [6, 3, 3] });
    });

    it("moves only the entities under none of the others", () => {
        type Held = { name: string; parent: Held | null };
        const root: Held = { name: "root", parent: null };
        const child: Held = { name: "child", parent: root };
        const grandchild: Held = { name: "grandchild", parent: child };
        const other: Held = { name: "other", parent: null };
        expect(getTopmost([grandchild, root, other]).map(({ name }) => name)).toEqual(["root", "other"]);
    });
});
