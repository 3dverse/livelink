import { beforeEach, describe, expect, it } from "vitest";
import { EntityRegistry } from "@livelink.base/scene/EntityRegistry";
import { createMockScene, makeEntity, MockScene } from "../helpers/mock-scene";

let scene: MockScene;
let registry: EntityRegistry;

beforeEach(() => {
    ({ scene, registry } = createMockScene());
});

// The transform maths are tested in livelink.base; this covers the proxied views on top of them.

// ---------------------------------------------------------------------------

describe("dirty tracking via transforms", () => {
    it("mutating local_transform.position marks local_transform dirty", () => {
        const entity = makeEntity(scene);
        entity.local_transform.position[0] = 5;

        const commands = registry._flushDirtyEntities();

        expect(commands).toHaveLength(1);
        expect(commands[0].dirty_components).toContain("local_transform");
    });

    it("assigning local_transform marks local_transform dirty", () => {
        const entity = makeEntity(scene);
        entity.local_transform = { position: [1, 2, 3] };

        const commands = registry._flushDirtyEntities();

        expect(commands).toHaveLength(1);
        expect(commands[0].dirty_components).toContain("local_transform");
    });

    it("assigning global_transform marks local_transform dirty", () => {
        const entity = makeEntity(scene);
        entity.global_transform = { position: [5, 0, 0] };

        const commands = registry._flushDirtyEntities();

        expect(commands).toHaveLength(1);
        expect(commands[0].dirty_components).toContain("local_transform");
    });

    it("mutating global_transform.position through the proxy marks local_transform dirty", () => {
        const entity = makeEntity(scene);
        entity.global_transform.position[0] = 7;

        const commands = registry._flushDirtyEntities();

        expect(commands).toHaveLength(1);
        expect(commands[0].dirty_components).toContain("local_transform");
    });

    it("dirty state is cleared after _flushDirtyEntities()", () => {
        const entity = makeEntity(scene);
        entity.local_transform = { position: [1, 0, 0] };
        registry._flushDirtyEntities();

        expect(registry._flushDirtyEntities()).toHaveLength(0);
    });
});

// ---------------------------------------------------------------------------

describe("mutate-then-flag on the raw stored local_transform", () => {
    // `getComponent` returns the raw stored value, bypassing the transform proxies: flagging must
    // re-sync the two rotation representations and the derived global transform.

    it("re-syncs eulerOrientation and the global transform when orientation was mutated", () => {
        const entity = makeEntity(scene);

        const raw = entity.getComponent("local_transform")!;
        // 90° around Z, mutated element-wise in the stored arrays.
        raw.orientation[2] = Math.SQRT1_2;
        raw.orientation[3] = Math.SQRT1_2;
        entity.updateComponent("local_transform");

        expect(raw.eulerOrientation[2]).toBeCloseTo(90, 4);
        // The proxy view reads the same live array.
        expect(entity.local_transform.eulerOrientation[2]).toBeCloseTo(90, 4);

        // The global transform was flagged dirty and reflects the new rotation.
        const ori = entity.global_transform.orientation;
        expect(ori[2]).toBeCloseTo(Math.SQRT1_2);
        expect(ori[3]).toBeCloseTo(Math.SQRT1_2);
    });

    it("re-syncs orientation when eulerOrientation was mutated", () => {
        const entity = makeEntity(scene);

        const raw = entity.getComponent("local_transform")!;
        raw.eulerOrientation[2] = 90;
        entity.updateComponent("local_transform");

        expect(raw.orientation[2]).toBeCloseTo(Math.SQRT1_2, 4);
        expect(raw.orientation[3]).toBeCloseTo(Math.SQRT1_2, 4);
    });

    it("attributes a raw euler mutation correctly after a server-driven update", () => {
        const entity = makeEntity(scene);

        // Server-driven update rotates via the quaternion alone.
        entity._applyComponentsUpdate({
            components: { local_transform: { orientation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] } },
            dispatch_event: false,
        });

        // The caller then mutates the euler representation: it must win over the server quat.
        const raw = entity.getComponent("local_transform")!;
        raw.eulerOrientation[2] = 45;
        entity.updateComponent("local_transform");

        expect(raw.eulerOrientation[2]).toBeCloseTo(45, 4);
        expect(raw.orientation[2]).toBeCloseTo(Math.sin(Math.PI / 8), 4);
        expect(raw.orientation[3]).toBeCloseTo(Math.cos(Math.PI / 8), 4);
    });
});

// ---------------------------------------------------------------------------

describe("transform views behave as arrays", () => {
    it("spread, compare and serialize the current global values", () => {
        const entity = makeEntity(scene);
        entity.global_transform = { position: [5, 6, 7] };

        expect([...entity.global_transform.position]).toEqual([5, 6, 7]);
        expect(entity.global_transform.position).toEqual([5, 6, 7]);
        expect(JSON.stringify(entity.global_transform.position)).toBe("[5,6,7]");
        expect(Object.keys(entity.global_transform.position)).toEqual(["0", "1", "2"]);
    });

    it("keep their identity while the values change", () => {
        const entity = makeEntity(scene);
        const local_position = entity.local_transform.position;
        const global_position = entity.global_transform.position;

        entity.global_transform = { position: [1, 2, 3] };

        expect(entity.local_transform.position).toBe(local_position);
        expect(entity.global_transform.position).toBe(global_position);
        expect(global_position[2]).toBeCloseTo(3);
    });

    it("convert an element written on a child's global view to its local transform", () => {
        const parent = makeEntity(scene);
        const child = makeEntity(scene, parent);
        parent.local_transform = { position: [10, 0, 0] };

        child.global_transform.position[0] = 15;

        expect(child.local_transform.position[0]).toBeCloseTo(5);
        expect(child.global_transform.position[0]).toBeCloseTo(15);
    });

    it("refuse writing past the end of a field", () => {
        const entity = makeEntity(scene);

        expect(() => {
            (entity.local_transform.position as Array<number>)[3] = 1;
        }).toThrow(TypeError);
    });
});
