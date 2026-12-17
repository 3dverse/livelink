import { beforeEach, describe, expect, it } from "vitest";

import type { LivelinkCore } from "@3dverse/livelink.core";

import { Scene } from "../../sources/scene/Scene";
import type { Entity } from "../../sources/scene/Entity";
import type { LivelinkInstance } from "../../sources/LivelinkInstance";
import { FakeServer, uuid_of } from "../helpers/fake-server";

//------------------------------------------------------------------------------
// Bug: the entities under the one shown or hidden kept their visibility, and this client asked the
// server to show or hide each child of an entity another client did, which the server had done.
describe("the visibility of an entity", () => {
    let server: FakeServer;
    let scene: Scene;
    let house: Entity;
    let wall: Entity;
    let shelf: Entity;
    let lamp: Entity;
    let events: string[];

    const find = async (name: string) => (await scene.findEntity({ entity_uuid: uuid_of(name) }))!;
    const visible = () => [house, wall, shelf, lamp].filter(entity => entity.is_visible).map(({ name }) => name);

    const AUTHORS: Array<[string, (entity: Entity, is_visible: boolean) => void]> = [
        ["local", (entity, is_visible) => (entity.is_visible = is_visible)],
        [
            "external",
            (entity, is_visible) =>
                scene._onEntityVisibilityChanged({ entity_rtid: entity.rtid, is_visible, emitter: null } as never),
        ],
    ];

    beforeEach(async () => {
        server = new FakeServer();
        const instance = { _updateEntities: () => {}, _sendChanges: async () => {} } as unknown as LivelinkInstance;
        scene = new Scene(instance, server as unknown as LivelinkCore);
        const root_entities = server.load([
            { name: "house", children: [{ name: "wall", children: [{ name: "shelf" }] }, { name: "door" }] },
            { name: "lamp" },
        ]);
        scene._onSceneInfoLoaded({ scene_info: { root_entities } } as never);
        [house, wall, shelf, lamp] = [await find("house"), await find("wall"), await find("shelf"), await find("lamp")];

        events = [];
        for (const entity of [house, wall, shelf, lamp]) {
            entity.addEventListener("on-entity-visibility-changed", ({ change_source, is_visible }) =>
                events.push(`${entity.name} ${is_visible ? "shown" : "hidden"} ${change_source}, ${visible()}`),
            );
        }
    });

    it.each(AUTHORS)("is that of all those under it (%s)", (source, set) => {
        set(house, false);

        expect(visible()).toEqual(["lamp"]);
        expect(events).toEqual(["house", "wall", "shelf"].map(name => `${name} hidden ${source}, lamp`));
    });

    it.each(AUTHORS)("changes those under it that differ only (%s)", (source, set) => {
        set(wall, false);
        events.length = 0;

        set(house, false);
        expect(events).toEqual([`house hidden ${source}, lamp`]);

        set(house, true);
        expect(visible()).toEqual(["house", "wall", "shelf", "lamp"]);
    });

    it.each(AUTHORS)("reaches those moved under it since (%s)", (_, set) => {
        lamp.parent = wall;
        shelf.parent = null;

        set(house, false);

        expect(visible()).toEqual(["shelf"]);
    });

    it.each(AUTHORS)("leaves those overriding another entity, as the server does (%s)", (_, set) => {
        shelf.overrider = {};

        set(house, false);

        expect(visible()).toEqual(["shelf", "lamp"]);
    });

    it("is asked to the server once by the client changing it, never by the others", () => {
        house.is_visible = false;
        expect(server.requests).toEqual(["hide house"]);

        scene._onEntityVisibilityChanged({ entity_rtid: house.rtid, is_visible: true, emitter: null } as never);
        expect(server.requests).toEqual(["hide house"]);
    });
});
