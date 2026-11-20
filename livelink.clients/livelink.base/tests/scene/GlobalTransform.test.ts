import { beforeEach, describe, expect, it } from "vitest";
import { EntityRegistry } from "../../sources/scene/EntityRegistry";
import { createMockScene, makeEntity, MockScene } from "../helpers/mock-scene";

let scene: MockScene;
let registry: EntityRegistry;

beforeEach(() => {
    ({ scene, registry } = createMockScene());
});

// ---------------------------------------------------------------------------

describe("root entity global transform", () => {
    it("global position equals local position", () => {
        const entity = makeEntity(scene);
        entity.updateComponent("local_transform", { position: [3, 4, 5] });

        const pos = entity.global_transform.position;

        expect(pos[0]).toBeCloseTo(3);
        expect(pos[1]).toBeCloseTo(4);
        expect(pos[2]).toBeCloseTo(5);
    });

    it("global orientation equals local orientation", () => {
        const entity = makeEntity(scene);
        // 90° around Z: [0, 0, sin(π/4), cos(π/4)]
        const q: [number, number, number, number] = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
        entity.updateComponent("local_transform", { orientation: q });

        const ori = entity.global_transform.orientation;

        expect(ori[0]).toBeCloseTo(0);
        expect(ori[1]).toBeCloseTo(0);
        expect(ori[2]).toBeCloseTo(Math.SQRT1_2);
        expect(ori[3]).toBeCloseTo(Math.SQRT1_2);
    });

    it("global scale equals local scale", () => {
        const entity = makeEntity(scene);
        entity.updateComponent("local_transform", { scale: [2, 3, 4] });

        const s = entity.global_transform.scale;

        expect(s[0]).toBeCloseTo(2);
        expect(s[1]).toBeCloseTo(3);
        expect(s[2]).toBeCloseTo(4);
    });
});

// ---------------------------------------------------------------------------

describe("child entity global transform", () => {
    it("child global position = parent position + local position (no rotation)", () => {
        const parent = makeEntity(scene);
        const child = makeEntity(scene, parent);

        parent.updateComponent("local_transform", { position: [10, 0, 0] });
        child.updateComponent("local_transform", { position: [3, 0, 0] });

        const pos = child.global_transform.position;

        expect(pos[0]).toBeCloseTo(13);
        expect(pos[1]).toBeCloseTo(0);
        expect(pos[2]).toBeCloseTo(0);
    });

    it("child global scale = parent scale * local scale", () => {
        const parent = makeEntity(scene);
        const child = makeEntity(scene, parent);

        parent.updateComponent("local_transform", { scale: [2, 2, 2] });
        child.updateComponent("local_transform", { scale: [3, 3, 3] });

        const s = child.global_transform.scale;

        expect(s[0]).toBeCloseTo(6);
        expect(s[1]).toBeCloseTo(6);
        expect(s[2]).toBeCloseTo(6);
    });

    it("child global transform updates lazily when parent moves", () => {
        const parent = makeEntity(scene);
        const child = makeEntity(scene, parent);

        parent.updateComponent("local_transform", { position: [5, 0, 0] });
        child.updateComponent("local_transform", { position: [1, 0, 0] });
        expect(child.global_transform.position[0]).toBeCloseTo(6);

        parent.updateComponent("local_transform", { position: [10, 0, 0] });
        expect(child.global_transform.position[0]).toBeCloseTo(11);
    });

    it("child global transform reflects an externally-applied parent update by the time on-entity-updated fires", () => {
        // Simulates a network update (Entity#_applyComponentsUpdate), not a local mutation.
        const parent = makeEntity(scene);
        const child = makeEntity(scene, parent);

        parent.updateComponent("local_transform", { position: [5, 0, 0] });
        child.updateComponent("local_transform", { position: [1, 0, 0] });
        expect(child.global_transform.position[0]).toBeCloseTo(6);

        let observedDuringEvent = -1;
        parent.addEventListener("on-entity-updated", event => {
            if (event.includes("local_transform")) {
                observedDuringEvent = child.global_transform.position[0];
            }
        });

        parent._applyComponentsUpdate({
            components: { local_transform: { position: [10, 0, 0] } },
            dispatch_event: true,
            emitter: null,
        });

        expect(observedDuringEvent).toBeCloseTo(11);
    });
});

// ---------------------------------------------------------------------------

describe("setting global transform derives local transform", () => {
    it("setting global_transform.position on a root entity updates local position", () => {
        const entity = makeEntity(scene);
        entity.global_transform = { position: [7, 8, 9] };

        const lp = entity.getComponent("local_transform")!.position;

        expect(lp[0]).toBeCloseTo(7);
        expect(lp[1]).toBeCloseTo(8);
        expect(lp[2]).toBeCloseTo(9);
    });

    it("setting global_transform.position on a child derives the correct local position", () => {
        const parent = makeEntity(scene);
        const child = makeEntity(scene, parent);

        parent.updateComponent("local_transform", { position: [10, 0, 0] });
        child.global_transform = { position: [15, 0, 0] };

        const lp = child.getComponent("local_transform")!.position;

        expect(lp[0]).toBeCloseTo(5);
        expect(lp[1]).toBeCloseTo(0);
        expect(lp[2]).toBeCloseTo(0);
    });

    it("setting global_transform.scale on a child derives the correct local scale", () => {
        const parent = makeEntity(scene);
        const child = makeEntity(scene, parent);

        parent.updateComponent("local_transform", { scale: [4, 4, 4] });
        child.global_transform = { scale: [8, 8, 8] };

        const ls = child.getComponent("local_transform")!.scale;

        expect(ls[0]).toBeCloseTo(2);
        expect(ls[1]).toBeCloseTo(2);
        expect(ls[2]).toBeCloseTo(2);
    });
});

// ---------------------------------------------------------------------------

// Every path writing `local_transform` or the parent drops the entity's cached world transform, and
// its descendants see the change by their parent's world transform being another object. Every
// test here primes the child's cache first: an unread child computes regardless, and would pass
// without any invalidation at all.
describe("descendants follow every transform write path", () => {
    it("child global transform follows a parent written through the wholesale global_transform setter", () => {
        const parent = makeEntity(scene);
        const child = makeEntity(scene, parent);

        parent.updateComponent("local_transform", { position: [5, 0, 0] });
        child.updateComponent("local_transform", { position: [1, 0, 0] });
        expect(child.global_transform.position[0]).toBeCloseTo(6);

        parent.global_transform = { position: [10, 0, 0] };

        expect(child.global_transform.position[0]).toBeCloseTo(11);
        expect(child.ls_to_ws[12]).toBeCloseTo(11);
    });

    it("grandchild global transform follows a grandparent written through the wholesale setter", () => {
        const grandparent = makeEntity(scene);
        const parent = makeEntity(scene, grandparent);
        const child = makeEntity(scene, parent);

        grandparent.updateComponent("local_transform", { position: [5, 0, 0] });
        parent.updateComponent("local_transform", { position: [1, 0, 0] });
        child.updateComponent("local_transform", { position: [2, 0, 0] });
        expect(child.global_transform.position[0]).toBeCloseTo(8);

        grandparent.global_transform = { position: [10, 0, 0] };

        expect(child.global_transform.position[0]).toBeCloseTo(13);
    });

    it("child global transform reflects a wholesale parent write by the time on-entity-updated fires", () => {
        const parent = makeEntity(scene);
        const child = makeEntity(scene, parent);

        parent.updateComponent("local_transform", { position: [5, 0, 0] });
        child.updateComponent("local_transform", { position: [1, 0, 0] });
        expect(child.global_transform.position[0]).toBeCloseTo(6);

        let observedDuringEvent = -1;
        parent.addEventListener("on-entity-updated", event => {
            if (event.includes("local_transform")) {
                observedDuringEvent = child.global_transform.position[0];
            }
        });

        parent.global_transform = { position: [10, 0, 0] };

        expect(observedDuringEvent).toBeCloseTo(11);
    });

    it("_setGlobalTransform moves descendants without flagging the entity for broadcast", () => {
        // The other clients' camera poses go through this path on every frame and must not be sent
        // back.
        const parent = makeEntity(scene);
        const child = makeEntity(scene, parent);
        expect(child.global_transform.position[0]).toBeCloseTo(0);

        parent._setGlobalTransform({ global_transform: { position: [10, 0, 0] }, emitter: null });

        expect(child.global_transform.position[0]).toBeCloseTo(10);
        expect(registry._flushDirtyEntities()).toHaveLength(0);
    });

    it("child global transform follows an engine-driven reparent through _set_parent", () => {
        const parentA = makeEntity(scene);
        const parentB = makeEntity(scene);
        const child = makeEntity(scene, parentA);

        parentA.updateComponent("local_transform", { position: [5, 0, 0] });
        parentB.updateComponent("local_transform", { position: [100, 0, 0] });
        child.updateComponent("local_transform", { position: [1, 0, 0] });
        expect(child.global_transform.position[0]).toBeCloseTo(6);

        child._set_parent(parentB);

        expect(child.global_transform.position[0]).toBeCloseTo(101);
    });
});

// ---------------------------------------------------------------------------

describe("ls_to_ws matrix", () => {
    it("is identity for a root entity at the origin with unit scale", () => {
        const entity = makeEntity(scene);
        const m = entity.ls_to_ws;

        // gl-matrix identity: diagonal is 1, rest is 0
        expect(m[0]).toBeCloseTo(1); // col 0 row 0
        expect(m[5]).toBeCloseTo(1); // col 1 row 1
        expect(m[10]).toBeCloseTo(1); // col 2 row 2
        expect(m[15]).toBeCloseTo(1); // col 3 row 3
        expect(m[12]).toBeCloseTo(0); // tx
        expect(m[13]).toBeCloseTo(0); // ty
        expect(m[14]).toBeCloseTo(0); // tz
    });

    it("translation appears at indices [12], [13], [14] (column-major)", () => {
        const entity = makeEntity(scene);
        entity.updateComponent("local_transform", { position: [1, 2, 3] });

        const m = entity.ls_to_ws;

        expect(m[12]).toBeCloseTo(1);
        expect(m[13]).toBeCloseTo(2);
        expect(m[14]).toBeCloseTo(3);
    });

    it("non-uniform scale appears on the diagonal", () => {
        const entity = makeEntity(scene);
        entity.updateComponent("local_transform", { scale: [2, 3, 4] });

        const m = entity.ls_to_ws;

        expect(m[0]).toBeCloseTo(2);
        expect(m[5]).toBeCloseTo(3);
        expect(m[10]).toBeCloseTo(4);
    });

    it("90° Z rotation rotates the x-axis to the y-axis (column-major)", () => {
        const entity = makeEntity(scene);
        // [0, 0, sin(π/4), cos(π/4)] = 90° around Z
        entity.updateComponent("local_transform", { orientation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] });

        const m = entity.ls_to_ws;

        // Column 0 (transformed x-axis): should point along +Y
        expect(m[0]).toBeCloseTo(0);
        expect(m[1]).toBeCloseTo(1);
        // Column 1 (transformed y-axis): should point along -X
        expect(m[4]).toBeCloseTo(-1);
        expect(m[5]).toBeCloseTo(0);
    });
});

// ---------------------------------------------------------------------------

describe("ws_to_ls of a transform that cannot be inverted", () => {
    it("keeps the last valid inverse once the scale drops to zero", () => {
        const entity = makeEntity(scene);
        entity.updateComponent("local_transform", { position: [10, 0, 0] });
        const valid = [...entity.ws_to_ls];

        entity.updateComponent("local_transform", { scale: [0, 0, 0] });

        expect([...entity.ws_to_ls]).toEqual(valid);
    });

    it("is the identity for a transform never invertible", () => {
        const entity = makeEntity(scene);
        entity.updateComponent("local_transform", { scale: [0, 0, 0] });

        expect([...entity.ws_to_ls]).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    });

    it("lets a child under a parent scaled to zero be moved by its global position", () => {
        const parent = makeEntity(scene);
        const child = makeEntity(scene, parent);
        parent.updateComponent("local_transform", { scale: [0, 0, 0] });

        child.global_transform = { position: [1, 2, 3] };
        parent._setGlobalTransform({ global_transform: { position: [4, 5, 6] }, emitter: null });
        child._setGlobalTransform({ global_transform: { position: [1, 2, 3] }, emitter: null });

        expect(child.getComponent("local_transform")!.position.every(Number.isFinite)).toBe(true);
    });
});

// ---------------------------------------------------------------------------

describe("global_aabb", () => {
    it("default aabb (no local_aabb component) spans [-1,1] in each axis", () => {
        const entity = makeEntity(scene);
        const aabb = entity.global_aabb;

        expect(aabb.min[0]).toBeCloseTo(-1);
        expect(aabb.min[1]).toBeCloseTo(-1);
        expect(aabb.min[2]).toBeCloseTo(-1);
        expect(aabb.max[0]).toBeCloseTo(1);
        expect(aabb.max[1]).toBeCloseTo(1);
        expect(aabb.max[2]).toBeCloseTo(1);
    });

    it("default aabb center is at the origin", () => {
        const entity = makeEntity(scene);
        const { center } = entity.global_aabb;

        expect(center[0]).toBeCloseTo(0);
        expect(center[1]).toBeCloseTo(0);
        expect(center[2]).toBeCloseTo(0);
    });

    it("default aabb longest_edge_length is 2 (unit cube edge)", () => {
        const entity = makeEntity(scene);
        expect(entity.global_aabb.longest_edge_length).toBeCloseTo(2);
    });

    it("translation moves the aabb center", () => {
        const entity = makeEntity(scene);
        entity.updateComponent("local_transform", { position: [5, 0, 0] });
        const { center, min, max } = entity.global_aabb;

        expect(center[0]).toBeCloseTo(5);
        expect(min[0]).toBeCloseTo(4);
        expect(max[0]).toBeCloseTo(6);
    });

    it("uniform scale grows the aabb and its longest_edge_length", () => {
        const entity = makeEntity(scene);
        entity.updateComponent("local_transform", { scale: [3, 3, 3] });
        const aabb = entity.global_aabb;

        expect(aabb.min[0]).toBeCloseTo(-3);
        expect(aabb.max[0]).toBeCloseTo(3);
        expect(aabb.longest_edge_length).toBeCloseTo(6);
    });
});

// ---------------------------------------------------------------------------

describe("dirty tracking via transforms", () => {
    it("assigning global_transform marks local_transform dirty", () => {
        const entity = makeEntity(scene);
        entity.global_transform = { position: [5, 0, 0] };

        const commands = registry._flushDirtyEntities();

        expect(commands).toHaveLength(1);
        expect(commands[0].dirty_components).toContain("local_transform");
    });

    it("assigning global_transform gives an entity without local_transform one", () => {
        const entity = makeEntity(scene);
        expect(entity.getComponent("local_transform")).toBeUndefined();

        entity.global_transform = { position: [5, 0, 0] };

        expect(entity.getComponent("local_transform")!.position[0]).toBeCloseTo(5);
    });

    it("mutate-then-flag refreshes the global transform", () => {
        const entity = makeEntity(scene);
        entity.updateComponent("local_transform", { position: [1, 0, 0] });
        expect(entity.global_transform.position[0]).toBeCloseTo(1);

        entity.getComponent("local_transform")!.position[0] = 4;
        entity.updateComponent("local_transform");

        expect(entity.global_transform.position[0]).toBeCloseTo(4);
    });

    it("deleting local_transform resets the global transform to the identity", () => {
        const entity = makeEntity(scene);
        entity.updateComponent("local_transform", { position: [1, 2, 3] });
        expect(entity.global_transform.position[0]).toBeCloseTo(1);

        entity.deleteComponent("local_transform");

        expect(entity.global_transform.position).toEqual([0, 0, 0]);
    });
});

// ---------------------------------------------------------------------------

describe("world transform cache", () => {
    it("returns the same frozen transform while nothing changed", () => {
        const parent = makeEntity(scene);
        const child = makeEntity(scene, parent);
        parent.updateComponent("local_transform", { position: [1, 0, 0] });

        const first = child.global_transform;

        expect(child.global_transform).toBe(first);
        expect(Object.isFrozen(first)).toBe(true);
        expect(Object.isFrozen(first.position)).toBe(true);
    });

    it("recomputes a child once its parent moved, and only then", () => {
        const parent = makeEntity(scene);
        const child = makeEntity(scene, parent);
        const before = child.global_transform;

        parent.updateComponent("local_transform", { position: [3, 0, 0] });
        const after = child.global_transform;

        expect(after).not.toBe(before);
        expect(after.position[0]).toBeCloseTo(3);
        expect(child.global_transform).toBe(after);
    });

    it("keeps a sibling's cache when another sibling moves", () => {
        const parent = makeEntity(scene);
        const moved = makeEntity(scene, parent);
        const still = makeEntity(scene, parent);
        const before = still.global_transform;

        moved.updateComponent("local_transform", { position: [3, 0, 0] });

        expect(still.global_transform).toBe(before);
    });
});

// ---------------------------------------------------------------------------

describe("global euler angles", () => {
    it("come back as set while they describe the orientation", () => {
        const entity = makeEntity(scene);

        // 180° around X and around Z together equal 180° around Y: the angles set are kept.
        entity.global_transform = { eulerOrientation: [180, 0, 180] };

        expect(entity.global_transform.eulerOrientation).toEqual([180, 0, 180]);
    });

    it("are derived from the orientation once it no longer matches them", () => {
        const entity = makeEntity(scene);
        entity.global_transform = { eulerOrientation: [0, 0, 45] };

        entity.global_transform = { orientation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] };

        expect(entity.global_transform.eulerOrientation[2]).toBeCloseTo(90);
    });
});

// ---------------------------------------------------------------------------

describe("server updates of local_transform", () => {
    it("derive the euler angles of a quaternion sent alone, in the arrays callers hold", () => {
        const entity = makeEntity(scene);
        entity.updateComponent("local_transform", { position: [0, 0, 0] });
        const euler = entity.getComponent("local_transform")!.eulerOrientation;

        entity._applyComponentsUpdate({
            components: { local_transform: { orientation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] } },
            dispatch_event: false,
        });

        expect(entity.getComponent("local_transform")!.eulerOrientation).toBe(euler);
        expect(euler[2]).toBeCloseTo(90);
    });
});

// ---------------------------------------------------------------------------

describe("_setGlobalTransform", () => {
    it("dispatches the update with its emitter", () => {
        const entity = makeEntity(scene);
        const emitters: Array<unknown> = [];
        entity.addEventListener("on-entity-updated", event => emitters.push(event.emitter));

        entity._setGlobalTransform({ global_transform: { position: [1, 2, 3] }, emitter: null });

        expect(emitters).toEqual([null]);
        expect(entity.getComponent("local_transform")!.position).toEqual([1, 2, 3]);
    });
});
