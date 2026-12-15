import { describe, expect, it } from "vitest";

import type { LivelinkCore, RTID, UUID } from "@3dverse/livelink.core";

import { Scene } from "../../sources/scene/Scene";
import type { Entity } from "../../sources/scene/Entity";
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

const entity = (id: string, rtid: bigint) => ({ id, rtid, name: id }) as unknown as Entity;

//------------------------------------------------------------------------------
describe("Scene.deleteEntities", () => {
    // Bug: the scene told nothing of the entities this client deleted, so its listeners kept them.
    it("tells the entities it deleted, as deleted by this client", async () => {
        const { scene, deleted } = makeScene();
        const events: EntitiesDeletedEvent[] = [];
        scene.addEventListener("on-entities-deleted", event => events.push(event));
        const [chair, table] = [entity("chair", 1n), entity("table", 2n)];
        scene._entity_registry.add({ entity: chair });
        scene._entity_registry.add({ entity: table });

        await scene.deleteEntities({ entities: [chair, table] });

        expect(deleted).toEqual([["chair", "table"]]);
        expect(events).toHaveLength(1);
        expect([events[0]!.includes(chair), events[0]!.includes(table)]).toEqual([true, true]);
        expect(events[0]!.entity_ids).toEqual([1n as RTID, 2n as RTID]);
        expect(events[0]!.isLocal()).toBe(true);
    });
});
