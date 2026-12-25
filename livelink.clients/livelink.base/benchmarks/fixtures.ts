import type { Components, UUID } from "@3dverse/livelink.core";
import { Entity } from "../sources/scene/Entity";
import { createMockScene, type MockScene } from "../tests/helpers/mock-scene";
import type { EntityRegistry } from "../sources/scene/EntityRegistry";

/**
 * The scene of an application with many entities, a few of which move every frame.
 */
export const SCENE_ENTITY_COUNT = 100_000;
export const MOVING_ENTITY_COUNT = 1_000;

/**
 * How deep the moving entities sit under the root, for the world transforms.
 */
export const HIERARCHY_DEPTH = 4;

const LOCAL_TRANSFORM: Components.LocalTransform = {
    position: [1, 2, 3],
    orientation: [0, 0, 0, 1],
    scale: [1, 1, 1],
    eulerOrientation: [0, 0, 0],
    globalEulerOrientation: [0, 0, 0],
};

let next_rtid = 1n;

export function makeBenchEntity({
    scene,
    parent = null,
    has_transform,
}: {
    scene: MockScene;
    parent?: Entity | null;
    has_transform: boolean;
}): Entity {
    return new Entity({
        scene,
        parent,
        components: {
            euid: { value: crypto.randomUUID() as UUID, rtid: next_rtid++ },
            ...(has_transform ? { local_transform: LOCAL_TRANSFORM } : {}),
        },
    });
}

/**
 * Entities with a local transform, each at the end of its own chain of parents.
 */
export function makeMovingEntities({ count, depth }: { count: number; depth: number }): {
    scene: MockScene;
    registry: EntityRegistry;
    entities: Array<Entity>;
    roots: Array<Entity>;
} {
    const { scene, registry } = createMockScene();
    const entities: Array<Entity> = [];
    const roots: Array<Entity> = [];
    for (let i = 0; i < count; i++) {
        let parent: Entity | null = null;
        for (let level = 1; level < depth; level++) {
            parent = makeBenchEntity({ scene, parent, has_transform: true });
            if (level === 1) {
                roots.push(parent);
            }
        }
        entities.push(makeBenchEntity({ scene, parent, has_transform: true }));
    }
    return { scene, registry, entities, roots };
}
