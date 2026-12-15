import { describe, expect, it, vi } from "vitest";

import type { LivelinkCore, RTID, UUID } from "@3dverse/livelink.core";

import { Scene } from "../../sources/scene/Scene";
import { Entity } from "../../sources/scene/Entity";
import type { EntitiesDeletedEvent } from "../../sources/scene/SceneEvents";
import type { LivelinkInstance } from "../../sources/LivelinkInstance";

//------------------------------------------------------------------------------
// A core taking the deletions, as the server would, without telling this client about them.
function makeScene(): { scene: Scene; deleted: UUID[][] } {
    const deleted: UUID[][] = [];
    const core = {
        deleteEntities: async ({ entity_uuids }: { entity_uuids: UUID[] }) => void deleted.push(entity_uuids),
    } as unknown as LivelinkCore;
    return { scene: new Scene({} as LivelinkInstance, core), deleted };
}

const entity = (scene: Scene, id: string, rtid: bigint, parent: Entity | null = null) =>
    new Entity({ scene, parent, components: { euid: { value: id as UUID, rtid: rtid as RTID } } });

//------------------------------------------------------------------------------
describe("Scene.deleteEntities", () => {
    // Bug: the scene told nothing of the entities this client deleted, so its listeners kept them.
    it("tells the entities it deleted, as deleted by this client", async () => {
        const { scene, deleted } = makeScene();
        const events: EntitiesDeletedEvent[] = [];
        scene.addEventListener("on-entities-deleted", event => events.push(event));
        const [chair, table] = [entity(scene, "chair", 1n), entity(scene, "table", 2n)];

        await scene.deleteEntities({ entities: [chair, table] });

        expect(deleted).toEqual([["chair", "table"]]);
        expect(events).toHaveLength(1);
        expect([events[0]!.includes(chair), events[0]!.includes(table)]).toEqual([true, true]);
        expect(events[0]!.entity_ids).toEqual([1n as RTID, 2n as RTID]);
        expect(events[0]!.isLocal()).toBe(true);
    });
});

//------------------------------------------------------------------------------
// Bug: those under each entity the server listed were gone through again, though removed already
// with the one above, and by recursion: a deep hierarchy took seconds, or overflowed the stack.
describe("the deletion of a hierarchy the server lists whole", () => {
    const DEPTH = 20_000;

    function aChain(scene: Scene, depth: number): Entity[] {
        const chain: Entity[] = [];
        for (let level = 0; level < depth; level++) {
            chain.push(entity(scene, `level ${level}`, BigInt(level + 1), chain.at(-1)));
        }
        return chain;
    }

    const deletedByAnother = (scene: Scene, entities: Entity[]) =>
        scene._onEntitiesDeleted({
            deleted_entity_euids: entities.map(({ id }) => id),
            deleted_entity_rtids: [],
            emitter: null,
        } as never);

    it("goes through it once", () => {
        const { scene } = makeScene();
        const chain = aChain(scene, 10);
        const collect = vi.spyOn(Entity.prototype, "_collectBranch");

        deletedByAnother(scene, chain);

        expect(collect).toHaveBeenCalledTimes(1);
        collect.mockRestore();
    });

    it("removes it however deep", () => {
        const { scene } = makeScene();
        const chain = aChain(scene, DEPTH);

        deletedByAnother(scene, [chain[0]!]);

        expect([...scene._entity_registry.all()]).toEqual([]);
    });
});
