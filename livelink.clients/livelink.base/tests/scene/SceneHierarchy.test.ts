import { describe, expect, it, vi } from "vitest";

import type { LivelinkCore, UUID } from "@3dverse/livelink.core";

import { Scene } from "../../sources/scene/Scene";
import type { Entity } from "../../sources/scene/Entity";
import type { LivelinkInstance } from "../../sources/LivelinkInstance";
import { copy_of, type EntityTemplate, FakeServer, uuid_of } from "../helpers/fake-server";

const NO_PARENT = "00000000-0000-0000-0000-000000000000" as UUID;
const LAMP_SCENE = "lamp-scene" as UUID;
const CAR_SCENE = "car-scene" as UUID;

const HOUSE: EntityTemplate[] = [
    { name: "house", children: [{ name: "wall", children: [{ name: "shelf" }] }, { name: "door" }] },
    { name: "lamp", scene_ref: LAMP_SCENE, children: [{ name: "shade" }] },
];

//------------------------------------------------------------------------------
function load(roots: EntityTemplate[] = HOUSE) {
    const server = new FakeServer();
    server.scenes.set(LAMP_SCENE, [{ name: "bulb", children: [{ name: "filament" }] }]);
    server.scenes.set(CAR_SCENE, [{ name: "wheel" }]);

    const send = async (persist: boolean) => {
        const registry = scene._entity_registry;
        const update_commands = persist ? registry._flushPersistentEntities() : registry._flushDirtyEntities();
        await server.updateEntities({ update_commands, persist });
    };
    const instance = {
        _updateEntities: () => void send(false),
        _sendChanges: async () => {
            await send(false);
            await send(true);
        },
    } as unknown as LivelinkInstance;
    const scene: Scene = new Scene(instance, server as unknown as LivelinkCore);

    scene._onSceneInfoLoaded({ scene_info: { root_entities: server.load(roots) } } as never);

    const deleted: bigint[] = [];
    scene.addEventListener("on-entities-deleted", ({ entity_ids }) => deleted.push(...entity_ids));

    const entity = async (name: string): Promise<Entity> =>
        (await scene.findEntity({
            entity_uuid: uuid_of(name),
            linkage: server.node(name).core.lineage!.value,
        }))!;
    const children = async (name: string) => names(await (await entity(name)).getChildren());
    const roots_now = async () => names((await scene.getInfo()).root_entities);

    return { server, scene, another: new AnotherClient(scene, server), deleted, entity, children, roots_now };
}

/** Changes the scene on the server, which tells this client. */
class AnotherClient {
    constructor(
        private readonly scene: Scene,
        private readonly server: FakeServer,
    ) {}

    async creates(name: string, { parent, scene_ref }: { parent?: string; scene_ref?: UUID } = {}): Promise<void> {
        const { core } = this.server.create({
            debug_name: { value: name },
            ...(parent && { lineage: { parentUUID: uuid_of(parent) } }),
            ...(scene_ref && { scene_ref: { value: scene_ref } }),
        });
        const parent_rtid = parent ? this.server.node(parent).core.euid.rtid : 0n;
        await this.scene._onEntitiesCreated({
            created_entities: new Map([[parent_rtid, [copy_of(core)]]]),
            emitter: null,
        } as never);
    }

    deletes(name: string): void {
        this.scene._onEntitiesDeleted({
            deleted_entity_euids: this.server.remove(name),
            deleted_entity_rtids: [],
            emitter: null,
        } as never);
    }

    moves(name: string, new_parent: string | null): void {
        this.server.move(name, new_parent);
        this.#tellUpdate(name, { lineage: { parentUUID: new_parent ? uuid_of(new_parent) : NO_PARENT } });
    }

    references(name: string, scene_ref: UUID | undefined): void {
        this.server.setScene(name, scene_ref);
        if (scene_ref) {
            this.#tellUpdate(name, { scene_ref: { value: scene_ref } });
        } else {
            this.#tellUpdate(name, {}, ["scene_ref"]);
        }
    }

    #tellUpdate(name: string, updated_components: object, deleted_components: string[] = []): void {
        this.scene._updateEntityFromEvent({
            entity_euid: uuid_of(name),
            updated_components: updated_components as never,
            deleted_components: deleted_components as never,
            emitter: null,
        });
    }
}

const names = (entities: Entity[]) => entities.map(({ name }) => name);
const settled = () => new Promise(resolve => setTimeout(resolve, 0));

//------------------------------------------------------------------------------
// Bug: the scene asked the server for the children at each call, and answered the root entities of
// the scene as it was loaded.
describe("the hierarchy", () => {
    it("is asked to the server once", async () => {
        const { server, children } = load();

        expect(await children("house")).toEqual(["wall", "door"]);
        expect(await children("house")).toEqual(["wall", "door"]);
        expect(server.requests).toEqual(["getChildren house"]);
    });

    it("lists the children in the order of the server, whichever was found first", async () => {
        const { entity, children } = load();
        await entity("door");

        expect(await children("house")).toEqual(["wall", "door"]);
    });

    it("leaves what it answered unchanged by what comes next", async () => {
        const { scene, entity } = load();
        const house = await entity("house");
        const answered = await house.getChildren();

        await scene.newEntity({ name: "window", components: {}, parent: house });

        expect(names(answered)).toEqual(["wall", "door"]);
    });

    it("follows what this client creates, moves and deletes, without asking again", async () => {
        const { server, scene, entity, children, roots_now } = load();
        await children("house");
        await children("door");
        server.requests.length = 0;

        const window = await scene.newEntity({ name: "window", components: {}, parent: await entity("house") });
        await scene.newEntity({ name: "tree", components: {} });
        (await entity("wall")).parent = null;
        window.parent = await entity("door");
        await scene.deleteEntities({ entities: [await entity("lamp")] });

        expect(await children("house")).toEqual(["door"]);
        expect(await children("door")).toEqual(["window"]);
        expect((await roots_now()).sort()).toEqual(["house", "tree", "wall"]);
        expect(await children("window")).toEqual([]);
        expect(server.requests).toEqual([]);
    });

    it("follows what other clients create, move and delete, without asking again", async () => {
        const { server, another, children, roots_now } = load();
        await children("house");
        await children("door");
        server.requests.length = 0;

        await another.creates("window", { parent: "house" });
        await another.creates("tree");
        another.moves("wall", null);
        another.moves("window", "door");
        another.deletes("lamp");

        expect(await children("house")).toEqual(["door"]);
        expect(await children("door")).toEqual(["window"]);
        expect((await roots_now()).sort()).toEqual(["house", "tree", "wall"]);
        expect(server.requests).toEqual([]);
    });

    it("has an entity deleted then restored, with its children", async () => {
        const { another, children } = load();
        await children("house");
        another.deletes("house");

        await another.creates("house");
        await another.creates("door", { parent: "house" });

        expect(await children("house")).toEqual(["door"]);
    });

    it("has an entity another client creates under one not met yet", async () => {
        const { another, children } = load();

        await another.creates("book", { parent: "shelf" });

        expect(await children("shelf")).toEqual(["book"]);
        expect(await children("wall")).toEqual(["shelf"]);
    });

    it("has both what is read and what moved while it was read", async () => {
        const { server, entity } = load();
        const [house, wall, lamp] = [await entity("house"), await entity("wall"), await entity("lamp")];
        let answer!: () => void;
        server.reading = new Promise(resolve => (answer = resolve));

        const read = house.getChildren();
        await Promise.resolve();
        wall.parent = null;
        lamp.parent = house;
        answer();

        expect(names(await read)).toEqual(["door", "lamp"]);
    });
});

//------------------------------------------------------------------------------
describe("an entity deleted", () => {
    // Bug: the entities under it that the server does not list stayed in the scene.
    it.each(["this client", "another client"])("by %s takes all those under it", async author => {
        const { scene, another, entity, deleted, roots_now } = load();
        const lamp = await entity("lamp");
        const gone = [lamp, ...(await lamp.getChildren()), await entity("filament")];
        expect(names(gone)).toEqual(["lamp", "shade", "bulb", "filament"]);

        if (author === "this client") {
            await scene.deleteEntities({ entities: [lamp] });
        } else {
            another.deletes("lamp");
        }

        expect([...scene._entity_registry.all()].filter(one => gone.includes(one))).toEqual([]);
        expect(deleted.sort()).toEqual(gone.map(({ rtid }) => rtid).sort());
        expect(await roots_now()).toEqual(["house"]);
    });

    it("can be deleted along with one under it", async () => {
        const { scene, entity, deleted } = load();
        const [house, shelf] = [await entity("house"), await entity("shelf")];

        // The server deletes the ones it is given in order.
        await scene.deleteEntities({ entities: [shelf, house] });

        expect(deleted).toHaveLength(3);
        expect(new Set(deleted).size).toBe(3);
    });

    it("has no children, without asking the server", async () => {
        const { server, another, entity } = load();
        const house = await entity("house");
        another.deletes("house");

        expect(await house.getChildren()).toEqual([]);
        expect(server.requests).toEqual([]);
    });
});

//------------------------------------------------------------------------------
// An entity referencing a scene has the children that scene brings and its own.
describe("an entity referencing a scene", () => {
    type Loaded = ReturnType<typeof load>;
    const CHANGES: Array<[string, (loaded: Loaded, scene_ref: UUID | undefined) => Promise<void>]> = [
        [
            "this client",
            async ({ entity }, scene_ref) => {
                (await entity("lamp")).scene_ref = scene_ref && { value: scene_ref };
            },
        ],
        ["another client", async ({ another }, scene_ref) => another.references("lamp", scene_ref)],
    ];

    it("has both, asked to the server once", async () => {
        const { server, children } = load();

        expect(await children("lamp")).toEqual(["shade", "bulb"]);
        expect(await children("lamp")).toEqual(["shade", "bulb"]);
        expect(server.requests).toEqual(["getChildren lamp"]);
    });

    it("has them when created, by this client or another", async () => {
        const { scene, another, children } = load([]);

        await scene.newEntity({ name: "lamp", components: { scene_ref: { value: LAMP_SCENE } } });
        await another.creates("car", { scene_ref: CAR_SCENE });

        expect(await children("lamp")).toEqual(["bulb"]);
        expect(await children("car")).toEqual(["wheel"]);
    });

    it("takes those created under it and moved into it, without asking again", async () => {
        const { server, scene, another, entity, children } = load();
        await children("lamp");
        server.requests.length = 0;

        await scene.newEntity({ name: "cord", components: {}, parent: await entity("lamp") });
        await another.creates("plug", { parent: "lamp" });
        (await entity("door")).parent = await entity("lamp");
        another.moves("wall", "lamp");
        await settled();

        expect((await children("lamp")).sort()).toEqual(["bulb", "cord", "door", "plug", "shade", "wall"]);
        expect(server.requests).toEqual([]);
    });

    it.each(CHANGES)("keeps its own children when %s changes then removes the reference", async (_, change) => {
        const loaded = load();
        const { scene, entity, children, deleted } = loaded;
        const [shade, bulb, filament] = [await entity("shade"), await entity("bulb"), await entity("filament")];
        await children("lamp");

        await change(loaded, CAR_SCENE);
        expect(deleted).toEqual([bulb.rtid, filament.rtid]);
        expect(await children("lamp")).toEqual(["shade", "wheel"]);
        expect(await entity("shade")).toBe(shade);

        await change(loaded, undefined);
        expect(await children("lamp")).toEqual(["shade"]);
        expect(await entity("shade")).toBe(shade);
        expect(scene._entity_registry.find({ entity_euid: uuid_of("wheel") })).toEqual([]);
    });

    it.each(CHANGES)("has the children of the scene %s gives it", async (_, change) => {
        const loaded = load([{ name: "lamp", children: [{ name: "shade" }] }]);
        const { children } = loaded;
        expect(await children("lamp")).toEqual(["shade"]);

        await change(loaded, LAMP_SCENE);

        expect(await children("lamp")).toEqual(["shade", "bulb"]);
    });

    it.each(CHANGES)("keeps them all when %s sets the same scene", async (_, change) => {
        const loaded = load();
        const { server, children, deleted } = loaded;
        await children("lamp");
        server.requests.length = 0;

        await change(loaded, LAMP_SCENE);

        expect(await children("lamp")).toEqual(["shade", "bulb"]);
        expect(deleted).toEqual([]);
        expect(server.requests).toEqual([]);
    });

    // Bug: those found while the server still had the previous scene were kept among the children.
    it("loses those found before the server knew of the change", async () => {
        const { scene, entity, children, deleted } = load();
        const lamp = await entity("lamp");
        lamp.scene_ref = { value: CAR_SCENE };
        const bulb = await entity("bulb");

        expect(await children("lamp")).toEqual(["shade", "wheel"]);
        expect(deleted).toEqual([bulb.rtid]);
        expect(scene._entity_registry.get({ entity_rtid: bulb.rtid })).toBeNull();
    });

    it("tells nothing deleted when it was itself deleted before the change", async () => {
        const { scene, another, entity, children } = load();
        const lamp = await entity("lamp");
        await children("lamp");
        another.deletes("lamp");
        let events = 0;
        scene.addEventListener("on-entities-deleted", () => events++);

        lamp.scene_ref = { value: CAR_SCENE };

        expect(events).toBe(0);
    });

    it("has those of the last scene when it changes while they are read", async () => {
        const { server, entity } = load();
        const lamp = await entity("lamp");
        let answer!: () => void;
        server.reading = new Promise(resolve => (answer = resolve));

        const read = lamp.getChildren();
        await settled();
        lamp.scene_ref = { value: CAR_SCENE };
        answer();

        expect(names(await read)).toEqual(["shade", "wheel"]);
    });
});

//------------------------------------------------------------------------------
// Bug: the entities created together got the parent asked for at the same position, when the server
// leaves out those it refuses.
describe("the entities created together", () => {
    const under = (name: string, parentUUID: UUID) => ({ debug_name: { value: name }, lineage: { parentUUID } });

    it("get the parent the server gives them", async () => {
        const { server, scene, children, roots_now } = load();
        await children("house");
        server.refused.add("refused");

        const created = await scene.newEntities({
            components_array: [
                under("refused", uuid_of("lamp")),
                under("window", uuid_of("house")),
                under("book", uuid_of("shelf")),
                under("tree", NO_PARENT),
                { debug_name: { value: "bush" } },
            ],
        });

        expect(created.map(({ parent }) => parent?.name)).toEqual(["house", "shelf", undefined, undefined]);
        expect(await children("house")).toEqual(["wall", "door", "window"]);
        expect(await children("shelf")).toEqual(["book"]);
        expect(await roots_now()).toEqual(["house", "lamp", "tree", "bush"]);
    });
});

//------------------------------------------------------------------------------
describe("an entity another client moves", () => {
    it("has its new parent once told to the listeners", async () => {
        const { another, entity } = load();
        const [wall, door] = [await entity("wall"), await entity("door")];
        const parents: Array<string | undefined> = [];
        wall.addEventListener("on-entity-updated", () => parents.push(wall.parent?.name));

        another.moves("wall", "door");

        expect(parents).toEqual(["door"]);
        expect(wall.parent).toBe(door);
    });

    it("gets a parent not met yet", async () => {
        const { another, entity, children } = load();
        const door = await entity("door");

        await children("house");

        another.moves("door", "shelf");
        expect(await children("house")).toEqual(["wall"]);
        await settled();

        expect(door.parent?.name).toBe("shelf");
        expect(await children("shelf")).toEqual(["door"]);
    });

    it("gets the last parent, whichever was met", async () => {
        const { another, entity } = load();
        const door = await entity("door");

        another.moves("door", "shelf");
        another.moves("door", "lamp");
        await settled();

        expect(door.parent?.name).toBe("lamp");
    });

    it("joins the children read of its new parent, and the root entities, when not met yet", async () => {
        const { another, children, roots_now } = load();
        await children("lamp");

        another.moves("door", "lamp");
        another.moves("shelf", null);
        await settled();

        expect((await children("lamp")).sort()).toEqual(["bulb", "door", "shade"]);
        expect((await roots_now()).sort()).toEqual(["house", "lamp", "shelf"]);
    });

    it("is not read when neither it nor its new parent was met", async () => {
        const { scene, another } = load();

        another.moves("shelf", "door");
        await settled();

        expect(scene._entity_registry.find({ entity_euid: uuid_of("shelf") })).toEqual([]);
    });
});

//------------------------------------------------------------------------------
describe("the hierarchy of a scene referenced twice", () => {
    it("keeps the children of each reference apart", async () => {
        const { scene } = load([
            { name: "left", scene_ref: LAMP_SCENE },
            { name: "right", scene_ref: LAMP_SCENE },
        ]);
        const [left, right] = (await scene.getInfo()).root_entities as [Entity, Entity];
        const [[left_bulb], [right_bulb]] = [await left.getChildren(), await right.getChildren()];

        left.deleteComponent("scene_ref");

        expect(left_bulb).not.toBe(right_bulb);
        expect(scene._entity_registry.find({ entity_euid: uuid_of("bulb") })).toEqual([right_bulb]);
        expect(await right.getChildren()).toEqual([right_bulb]);
    });
});

//------------------------------------------------------------------------------
describe("a read of children that fails", () => {
    it("is told to who asked for them, then tried again", async () => {
        const { server, children } = load();
        vi.spyOn(server, "getChildren").mockRejectedValueOnce(new Error("the session ended"));

        await expect(children("house")).rejects.toThrow("the session ended");
        expect(await children("house")).toEqual(["wall", "door"]);
    });
});
