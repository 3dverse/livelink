import { bench, describe } from "vitest";
import { createMockScene } from "../tests/helpers/mock-scene";
import { HIERARCHY_DEPTH, MOVING_ENTITY_COUNT, makeBenchEntity, makeMovingEntities } from "./fixtures";

/**
 * Entities created per iteration: enough to time, few enough to iterate.
 */
const CREATED_ENTITY_COUNT = 10_000;

describe(`create ${CREATED_ENTITY_COUNT} entities`, () => {
    bench("without components", () => {
        const { scene } = createMockScene();
        for (let i = 0; i < CREATED_ENTITY_COUNT; i++) {
            makeBenchEntity({ scene, has_transform: false });
        }
    });

    bench("with a local transform", () => {
        const { scene } = createMockScene();
        for (let i = 0; i < CREATED_ENTITY_COUNT; i++) {
            makeBenchEntity({ scene, has_transform: true });
        }
    });
});

describe(`move ${MOVING_ENTITY_COUNT} entities and flush, nobody listening`, () => {
    const { registry, entities } = makeMovingEntities({ count: MOVING_ENTITY_COUNT, depth: 1 });
    let frame = 0;

    bench("patch the position", () => {
        frame++;
        for (const entity of entities) {
            entity.updateComponent("local_transform", { position: [frame, 0, 0] });
        }
        registry._flushDirtyEntities();
        registry._flushPersistentEntities();
    });

    bench("mutate the position, then flag", () => {
        frame++;
        for (const entity of entities) {
            entity.getComponent("local_transform")!.position[0] = frame;
            entity.updateComponent("local_transform");
        }
        registry._flushDirtyEntities();
        registry._flushPersistentEntities();
    });
});

describe(`move ${MOVING_ENTITY_COUNT} entities and flush, one listener each`, () => {
    const { registry, entities } = makeMovingEntities({ count: MOVING_ENTITY_COUNT, depth: 1 });
    let frame = 0;
    for (const entity of entities) {
        entity.addEventListener("on-entity-updated", () => {});
    }

    bench("patch the position", () => {
        frame++;
        for (const entity of entities) {
            entity.updateComponent("local_transform", { position: [frame, 0, 0] });
        }
        registry._flushDirtyEntities();
        registry._flushPersistentEntities();
    });
});

describe(`receive the moves of ${MOVING_ENTITY_COUNT} entities, nobody listening`, () => {
    const { entities } = makeMovingEntities({ count: MOVING_ENTITY_COUNT, depth: 1 });
    let frame = 0;

    bench("apply the server's update", () => {
        frame++;
        for (const entity of entities) {
            entity._applyComponentsUpdate({
                components: { local_transform: { position: [frame, 0, 0] } },
                dispatch_event: true,
                emitter: null,
            });
        }
    });
});

describe(`world transforms of ${MOVING_ENTITY_COUNT} entities, ${HIERARCHY_DEPTH} levels deep`, () => {
    const { registry, entities, roots } = makeMovingEntities({ count: MOVING_ENTITY_COUNT, depth: HIERARCHY_DEPTH });
    let frame = 0;

    bench("read while nothing moved", () => {
        for (const entity of entities) {
            void entity.global_transform;
        }
    });

    bench("read after each root moved", () => {
        frame++;
        for (const root of roots) {
            root.updateComponent("local_transform", { position: [frame, 0, 0] });
        }
        registry._flushDirtyEntities();
        registry._flushPersistentEntities();
        for (const entity of entities) {
            void entity.global_transform;
        }
    });

    bench("read the world bounding box", () => {
        for (const entity of entities) {
            void entity.global_aabb;
        }
    });
});
