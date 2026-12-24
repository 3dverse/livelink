import { describe, it } from "vitest";
import { createMockScene } from "../tests/helpers/mock-scene";
import { SCENE_ENTITY_COUNT, makeBenchEntity } from "./fixtures";

const BYTES_PER_KILOBYTE = 1024;

// Node only, hence not in the shared globals.
const { gc, process } = globalThis as unknown as {
    gc?: () => void;
    process: { memoryUsage(): { heapUsed: number } };
};

function collectGarbage(): void {
    if (!gc) {
        throw new Error("Run with --expose-gc: npm run bench:memory.");
    }
    gc();
}

/**
 * The heap an entity takes once its scene holds many, the mock scene's own left out.
 */
function heapPerEntity({ has_transform }: { has_transform: boolean }): number {
    const { scene } = createMockScene();
    collectGarbage();
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < SCENE_ENTITY_COUNT; i++) {
        makeBenchEntity({ scene, has_transform });
    }
    collectGarbage();
    const after = process.memoryUsage().heapUsed;
    // The scene stays reachable until here.
    void scene._entity_registry;
    return (after - before) / SCENE_ENTITY_COUNT;
}

describe(`heap per entity, over ${SCENE_ENTITY_COUNT} entities`, () => {
    for (const has_transform of [false, true]) {
        it(has_transform ? "with a local transform" : "without components", () => {
            const bytes = heapPerEntity({ has_transform });
            console.log(
                `${has_transform ? "with a local transform" : "without components"}: ` +
                    `${(bytes / BYTES_PER_KILOBYTE).toFixed(2)} kB per entity`,
            );
        });
    }
});
