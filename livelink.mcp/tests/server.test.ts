import { describe, it, expect, vi } from "vitest";

import type { UUID } from "@3dverse/livelink-agent";

import {
    FakeEntity,
    FakeLivelink,
    FakeScene,
    SCENE_ID,
    SESSION_ID,
    asLivelink,
    makeHarness,
    textOf,
    uuid,
} from "./fakes";
import { clientFrame, otherClientFrame } from "./profile";

//------------------------------------------------------------------------------
// A scene of two roots, the first with a child that has a child.
function makeScene(): { scene: FakeScene; cube: FakeEntity; lamp: FakeEntity; arm: FakeEntity; hand: FakeEntity } {
    const scene = new FakeScene();
    const cube = scene.add(
        new FakeEntity({ id: uuid(1), name: "cube", components: { local_transform: { position: [0, 0, 0] } } }),
    );
    const lamp = scene.add(new FakeEntity({ id: uuid(2), name: "lamp", components: { point_light: {} } }));
    const arm = scene.add(new FakeEntity({ id: uuid(3), name: "arm" }), cube);
    const hand = scene.add(new FakeEntity({ id: uuid(4), name: "hand" }), arm);
    return { scene, cube, lamp, arm, hand };
}

//------------------------------------------------------------------------------
describe("sessions", () => {
    it("joins a session and tells whether it is transient and loaded", async () => {
        const livelink = new FakeLivelink(new FakeScene(), { is_transient: true });
        const { callJson } = await makeHarness({ livelink });

        expect(await callJson("join_session", { session_id: SESSION_ID })).toEqual({
            session_id: SESSION_ID,
            scene_id: SCENE_ID,
            scene_name: "Test scene",
            is_transient: true,
            has_been_created: false,
            scene_loaded: true,
            camera_entity_id: uuid(1000),
            frame_dimensions: [1280, 720],
        });
    });

    it("joins a session already joined without connecting again", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { callJson, connector } = await makeHarness({ livelink });

        await callJson("join_session", { session_id: SESSION_ID });
        await callJson("join_session", { session_id: SESSION_ID });

        expect(connector.join).toHaveBeenCalledOnce();
    });

    it("connects once for joins of the same session made at the same time", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { callJson, connector } = await makeHarness({ livelink });

        const [first, second] = await Promise.all([
            callJson("join_session", { session_id: SESSION_ID }),
            callJson("join_session", { session_id: SESSION_ID }),
        ]);

        expect(connector.join).toHaveBeenCalledOnce();
        expect(second).toEqual(first);
    });

    it("joins again after a join that failed", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { call, callJson, connector } = await makeHarness({ livelink });
        connector.join.mockRejectedValueOnce(new Error("refused"));

        expect((await call("join_session", { session_id: SESSION_ID })).isError).toBe(true);
        await callJson("join_session", { session_id: SESSION_ID });

        expect(connector.join).toHaveBeenCalledTimes(2);
    });

    it("fails a join that never settles at its deadline, and disconnects it if it connects later", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { call, connector, sessions } = await makeHarness({ livelink, timeout_ms: 50 });
        let connect!: () => void;
        connector.join.mockReturnValueOnce(
            new Promise(resolve => (connect = (): void => resolve(asLivelink(livelink)))),
        );

        const result = await call("join_session", { session_id: SESSION_ID });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain(`Joining session ${SESSION_ID} did not complete within 0.05s.`);

        connect();
        await vi.waitFor(() => expect(livelink.disconnect).toHaveBeenCalledOnce());
        expect(sessions.session_ids).toEqual([]);
    });

    it("reports a scene that does not finish loading instead of failing the join", async () => {
        const scene = new FakeScene();
        scene.loaded = new Promise(() => {});
        const { callJson } = await makeHarness({ livelink: new FakeLivelink(scene), timeout_ms: 50 });

        expect(await callJson("join_session", { session_id: SESSION_ID })).toMatchObject({ scene_loaded: false });
    });

    it("starts a transient session by default", async () => {
        const { callJson, connector } = await makeHarness({ livelink: new FakeLivelink(new FakeScene()) });

        await callJson("start_session", { scene_id: SCENE_ID });

        expect(connector.start).toHaveBeenCalledWith({ scene_id: SCENE_ID, is_transient: true });
    });

    it("leaves a session", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { callJson, sessions } = await makeHarness({ livelink });
        await callJson("join_session", { session_id: SESSION_ID });

        await callJson("leave_session", { session_id: SESSION_ID });

        expect(livelink.disconnect).toHaveBeenCalledOnce();
        expect(sessions.session_ids).toEqual([]);
    });

    it("forgets a session the server disconnected", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { call, callJson } = await makeHarness({ livelink });
        await callJson("join_session", { session_id: SESSION_ID });

        livelink.dropConnection();
        const result = await call("get_entity", { session_id: SESSION_ID, entity_id: uuid(1) });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain(`Session ${SESSION_ID} is not joined`);
    });

    it("refuses an operation on a session not joined", async () => {
        const { call } = await makeHarness({ livelink: new FakeLivelink(new FakeScene()) });

        const result = await call("get_scene", { session_id: SESSION_ID });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("join it first with join_session or start_session");
    });
});

//------------------------------------------------------------------------------
describe("reading the scene", () => {
    it("shows the tree from the roots down to the depth asked", async () => {
        const { scene } = makeScene();
        const { callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });
        await callJson("join_session", { session_id: SESSION_ID });

        expect(await callJson("get_scene", { session_id: SESSION_ID, depth: 1 })).toEqual({
            entity_count: 5,
            root_entities: [
                {
                    id: uuid(1),
                    name: "cube",
                    components: ["local_transform"],
                    children: [{ id: uuid(3), name: "arm", components: [] }],
                },
                { id: uuid(2), name: "lamp", components: ["point_light"], children: [] },
                {
                    id: uuid(1004),
                    name: "livelink-mcp camera",
                    components: ["camera", "perspective_lens", "local_transform"],
                    children: [],
                },
            ],
            truncated: false,
        });
    });

    it("shows the tree under an entity", async () => {
        const { scene } = makeScene();
        const { callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });
        await callJson("join_session", { session_id: SESSION_ID });

        expect(await callJson("get_scene", { session_id: SESSION_ID, entity_id: uuid(1), depth: 1 })).toEqual({
            entity: { id: uuid(1), name: "cube" },
            children: [{ id: uuid(3), name: "arm", components: [] }],
            truncated: false,
        });
    });

    it("stops at the number of entities asked and says so", async () => {
        const { scene } = makeScene();
        const { callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });
        await callJson("join_session", { session_id: SESSION_ID });

        const tree = (await callJson("get_scene", { session_id: SESSION_ID, depth: 3, max_entities: 2 })) as {
            root_entities: Array<{ children?: unknown }>;
            truncated: boolean;
        };

        expect(tree.root_entities).toHaveLength(2);
        expect(tree.root_entities[0].children).toBeUndefined();
        expect(tree.truncated).toBe(true);
    });

    it("reads an entity with its components, runtime ids as strings", async () => {
        const scene = new FakeScene();
        scene.add(
            new FakeEntity({ id: uuid(1), name: "cube", components: { scene_ref: { value: uuid(9), rtid: 42n } } }),
        );
        const { callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });
        await callJson("join_session", { session_id: SESSION_ID });

        expect(await callJson("get_entity", { session_id: SESSION_ID, entity_id: uuid(1) })).toEqual({
            id: uuid(1),
            name: "cube",
            parent_id: null,
            is_visible: true,
            components: { scene_ref: { value: uuid(9), rtid: "42" } },
        });
    });

    it("says when an entity is not found", async () => {
        const { call, callJson } = await makeHarness({ livelink: new FakeLivelink(new FakeScene()) });
        await callJson("join_session", { session_id: SESSION_ID });

        const result = await call("get_entity", { session_id: SESSION_ID, entity_id: uuid(7) });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain(`No entity ${uuid(7)} in session ${SESSION_ID}.`);
    });

    it("finds entities by name or by components, not both", async () => {
        const { scene } = makeScene();
        const { call, callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });
        await callJson("join_session", { session_id: SESSION_ID });

        expect(await callJson("find_entities", { session_id: SESSION_ID, names: ["arm"] })).toEqual([
            { id: uuid(3), name: "arm", parent_id: uuid(1), linkage: [] },
        ]);
        expect(await callJson("find_entities", { session_id: SESSION_ID, with_components: ["point_light"] })).toEqual([
            { id: uuid(2), name: "lamp", parent_id: null, linkage: [] },
        ]);

        const both = await call("find_entities", {
            session_id: SESSION_ID,
            names: ["arm"],
            with_components: ["mesh_ref"],
        });
        expect(both.isError).toBe(true);
        expect(textOf(both)).toContain("Give either names or with_components.");
    });
});

//------------------------------------------------------------------------------
describe("editing the scene", () => {
    it("sets, resets and removes components, and hides the entity", async () => {
        const scene = new FakeScene();
        const cube = scene.add(
            new FakeEntity({
                id: uuid(1),
                name: "cube",
                components: {
                    local_transform: { position: [0, 0, 0], scale: [1, 1, 1] },
                    mesh_ref: {},
                    point_light: {},
                },
            }),
        );
        const { callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });
        await callJson("join_session", { session_id: SESSION_ID });

        const updated = await callJson("update_entity", {
            session_id: SESSION_ID,
            entity_id: uuid(1),
            components: { local_transform: { position: [1, 2, 3] }, mesh_ref: "default", point_light: null },
            is_visible: false,
        });

        expect(cube.updateComponent).toHaveBeenCalledWith("local_transform", { position: [1, 2, 3] });
        expect(cube.updateComponent).toHaveBeenCalledWith("mesh_ref", "default");
        expect(cube.deleteComponent).toHaveBeenCalledWith("point_light");
        expect(updated).toMatchObject({
            is_visible: false,
            components: { local_transform: { position: [1, 2, 3], scale: [1, 1, 1] }, mesh_ref: { default: true } },
        });
    });

    it("refuses an unknown component without changing anything", async () => {
        const scene = new FakeScene();
        const cube = scene.add(new FakeEntity({ id: uuid(1), name: "cube" }));
        const { call, callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });
        await callJson("join_session", { session_id: SESSION_ID });

        const result = await call("update_entity", {
            session_id: SESSION_ID,
            entity_id: uuid(1),
            components: { local_transform: { position: [1, 2, 3] }, local_transfrom: {} },
        });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("Unknown component: local_transfrom.");
        expect(cube.updateComponent).not.toHaveBeenCalled();
    });

    it("refuses to write the components identifying an entity", async () => {
        const scene = new FakeScene();
        const cube = scene.add(new FakeEntity({ id: uuid(1), name: "cube" }));
        const { call, callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });
        await callJson("join_session", { session_id: SESSION_ID });

        const result = await call("update_entity", {
            session_id: SESSION_ID,
            entity_id: uuid(1),
            components: { lineage: null, euid: null },
        });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("lineage, euid identify an entity");
        expect(cube.deleteComponent).not.toHaveBeenCalled();
    });

    it("creates an entity under a parent, default components given empty", async () => {
        const { scene, cube } = makeScene();
        const { callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });
        await callJson("join_session", { session_id: SESSION_ID });

        const created = await callJson("create_entity", {
            session_id: SESSION_ID,
            name: "ball",
            components: { local_transform: { position: [0, 1, 0] }, mesh_ref: "default" },
            parent_id: uuid(1),
        });

        expect(scene.newEntity).toHaveBeenCalledWith({
            name: "ball",
            components: { local_transform: { position: [0, 1, 0] }, mesh_ref: {} },
            parent: cube,
        });
        expect(created).toMatchObject({ name: "ball", parent_id: uuid(1) });
    });

    it("creates entities one at a time", async () => {
        const scene = new FakeScene();
        const { callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });
        await callJson("join_session", { session_id: SESSION_ID });
        scene.newEntity.mockClear();
        const create = scene.newEntity.getMockImplementation()!;
        let release!: () => void;
        scene.newEntity.mockImplementationOnce(async params => {
            await new Promise<void>(resolve => (release = resolve));
            return create(params);
        });

        const first = callJson("create_entity", { session_id: SESSION_ID, name: "first" });
        const second = callJson("create_entity", { session_id: SESSION_ID, name: "second" });
        await vi.waitFor(() => expect(scene.newEntity).toHaveBeenCalledOnce());
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(scene.newEntity).toHaveBeenCalledOnce();

        release();
        await Promise.all([first, second]);
        expect(scene.newEntity.mock.calls.map(([{ name }]) => name)).toEqual(["first", "second"]);
    });

    it("leaves the session when a creation misses its deadline", async () => {
        const scene = new FakeScene();
        const livelink = new FakeLivelink(scene);
        const { call, callJson, sessions } = await makeHarness({ livelink, timeout_ms: 50 });
        await callJson("join_session", { session_id: SESSION_ID });
        scene.newEntity.mockReturnValueOnce(new Promise(() => {}));

        const result = await call("create_entity", { session_id: SESSION_ID, name: "lost" });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("The session was left");
        expect(livelink.disconnect).toHaveBeenCalledOnce();
        expect(sessions.session_ids).toEqual([]);
    });

    it("deletes nothing when an entity is not found", async () => {
        const { scene } = makeScene();
        const { call, callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });
        await callJson("join_session", { session_id: SESSION_ID });

        const result = await call("delete_entities", {
            session_id: SESSION_ID,
            entities: [{ entity_id: uuid(1) }, { entity_id: uuid(7) }],
        });

        expect(result.isError).toBe(true);
        expect(scene.deleteEntities).not.toHaveBeenCalled();
    });

    it("deletes entities", async () => {
        const { scene, cube, lamp } = makeScene();
        const { callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });
        await callJson("join_session", { session_id: SESSION_ID });

        await callJson("delete_entities", {
            session_id: SESSION_ID,
            entities: [{ entity_id: uuid(1), linkage: [uuid(60), uuid(61)] }, { entity_id: uuid(2) }],
        });

        expect(scene.findEntity).toHaveBeenCalledWith({ entity_uuid: uuid(1), linkage: [uuid(60), uuid(61)] });
        expect(scene.deleteEntities).toHaveBeenCalledWith({ entities: [cube, lamp] });
    });

    it("fires an event at its targets", async () => {
        const { scene, cube, lamp } = makeScene();
        const { callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });
        await callJson("join_session", { session_id: SESSION_ID });

        await callJson("fire_event", {
            session_id: SESSION_ID,
            event_map_id: uuid(50),
            event_name: "open",
            emitter: { entity_id: uuid(1) },
            targets: [{ entity_id: uuid(2), linkage: [uuid(60), uuid(61)] }],
            data_object: { speed: 2 },
        });

        expect(scene.findEntity).toHaveBeenCalledWith({ entity_uuid: uuid(2), linkage: [uuid(60), uuid(61)] });

        expect(scene.fireEvent).toHaveBeenCalledWith({
            event_map_id: uuid(50),
            event_name: "open",
            emitter_entity: cube,
            target_entities: [lamp],
            data_object: { speed: 2 },
        });
    });
});

//------------------------------------------------------------------------------
describe("the client's frame", () => {
    it("is set up on joining: sized, configured for JPEG, streamed, then given the client's camera", async () => {
        const scene = new FakeScene();
        const livelink = new FakeLivelink(scene);
        const { callJson } = await makeHarness({ livelink });

        const joined = await callJson("join_session", { session_id: SESSION_ID, width: 640, height: 358 });

        expect(livelink.calls).toEqual([
            "setFrameLayout",
            "configureRemoteServer:image",
            "setEncodedFrameConsumer",
            "startStreaming",
            "setFrameLayout",
        ]);
        expect(livelink.layouts[0]).toEqual({ viewports: [], size: [640, 358] });
        // The camera covers the frame as encoded, padding included, so none shows in the images.
        const [{ camera_entity, rect }] = livelink.layouts[1].viewports;
        expect(rect).toMatchObject({ left: 0, top: 0, width: 640, height: 360 });
        expect(joined).toMatchObject({ camera_entity_id: camera_entity.id, frame_dimensions: [640, 360] });
        expect(scene.newEntity).toHaveBeenCalledWith({
            name: "livelink-mcp camera",
            components: {
                camera: { renderGraphRef: "398ee642-030a-45e7-95df-7147f6c43392", dataJSON: {} },
                perspective_lens: {},
                local_transform: { position: [0, 2, 10], orientation: [0, 0, 0, 1] },
            },
            options: { delete_on_client_disconnection: true },
        });
    });

    it("gives the camera the components asked, each field over its default", async () => {
        const scene = new FakeScene();
        const { callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });

        await callJson("start_session", {
            scene_id: SCENE_ID,
            camera: {
                camera: { dataJSON: { grid: false } },
                local_transform: { position: [1, 2, 3] },
                point_light: "default",
            },
        });

        expect(scene.newEntity.mock.lastCall![0].components).toEqual({
            camera: { renderGraphRef: "398ee642-030a-45e7-95df-7147f6c43392", dataJSON: { grid: false } },
            perspective_lens: {},
            point_light: {},
            local_transform: { position: [1, 2, 3], orientation: [0, 0, 0, 1] },
        });
    });

    it("keeps a default component given as default", async () => {
        const scene = new FakeScene();
        const { callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });

        await callJson("start_session", { scene_id: SCENE_ID, camera: { camera: "default" } });

        expect(scene.newEntity.mock.lastCall![0].components.camera).toEqual({
            renderGraphRef: "398ee642-030a-45e7-95df-7147f6c43392",
            dataJSON: {},
        });
    });

    it("refuses camera components that do not exist, without joining", async () => {
        const { call, connector } = await makeHarness({ livelink: new FakeLivelink(new FakeScene()) });

        const result = await call("join_session", { session_id: SESSION_ID, camera: { lense: {} } });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("Unknown component: lense.");
        expect(connector.join).not.toHaveBeenCalled();
    });

    it("disconnects a client whose frame cannot be set up, and fails the join", async () => {
        const scene = new FakeScene();
        const livelink = new FakeLivelink(scene);
        const { call, sessions } = await makeHarness({ livelink });
        scene.newEntity.mockRejectedValueOnce(new Error("no camera"));

        const result = await call("join_session", { session_id: SESSION_ID });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("no camera");
        expect(livelink.disconnect).toHaveBeenCalledOnce();
        expect(sessions.session_ids).toEqual([]);
    });

    it("captures the frame as a JPEG image, with the frame's number and the camera's pose", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { call, callJson } = await makeHarness({ livelink });
        await callJson("join_session", { session_id: SESSION_ID });

        const result = await call("capture_image", { session_id: SESSION_ID });

        expect(result.isError).toBeFalsy();
        const [image, text] = result.content;
        expect(image).toEqual({
            type: "image",
            data: Buffer.from([0xff, 0xd8, 1]).toString("base64"),
            mimeType: "image/jpeg",
        });
        expect(JSON.parse((text as { text: string }).text)).toEqual({
            frame_counter: 1,
            camera: { entity_id: uuid(1000), position: [0, 2, 10], orientation: [0, 0, 0, 1] },
            assets_loaded: true,
        });
    });

    it("captures PNG images when the join asks for them", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { call, callJson } = await makeHarness({ livelink });
        await callJson("start_session", { scene_id: SCENE_ID, image_format: "png" });

        const result = await call("capture_image", { session_id: SESSION_ID });

        expect(livelink.calls).toContain("configureRemoteServer:image");
        expect(livelink.requestFrame).toHaveBeenCalledWith(expect.objectContaining({ image_format: "png" }));
        expect(result.content[0]).toMatchObject({ type: "image", mimeType: "image/png" });
    });

    it("captures a PNG keeping the alpha when asked", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { call, callJson } = await makeHarness({ livelink });
        await callJson("start_session", { scene_id: SCENE_ID, image_format: "png" });

        const result = await call("capture_image", { session_id: SESSION_ID, alpha: true });

        expect(result.isError).toBeFalsy();
        expect(livelink.requestFrame).toHaveBeenCalledWith(
            expect.objectContaining({ image_format: "png", keeps_alpha: true }),
        );
    });

    it("keeps no alpha unless asked", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { call, callJson } = await makeHarness({ livelink });
        await callJson("start_session", { scene_id: SCENE_ID, image_format: "png" });

        await call("capture_image", { session_id: SESSION_ID });

        expect(livelink.requestFrame).toHaveBeenCalledWith(expect.objectContaining({ keeps_alpha: false }));
    });

    it("refuses a capture keeping the alpha on a session capturing JPEG images", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { call, callJson } = await makeHarness({ livelink });
        await callJson("join_session", { session_id: SESSION_ID });

        const result = await call("capture_image", { session_id: SESSION_ID, alpha: true });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("A JPEG holds no alpha");
        expect(livelink.requestFrame).not.toHaveBeenCalled();
    });

    it("captures anyway when the assets do not finish loading, and says so", async () => {
        const scene = new FakeScene();
        scene.assets_loaded = new Promise(() => {});
        const { call, callJson } = await makeHarness({ livelink: new FakeLivelink(scene), timeout_ms: 50 });
        await callJson("join_session", { session_id: SESSION_ID });

        const result = await call("capture_image", { session_id: SESSION_ID });

        expect(JSON.parse((result.content[1] as { text: string }).text)).toMatchObject({ assets_loaded: false });
    });

    it("captures one at a time", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { call, callJson } = await makeHarness({ livelink });
        await callJson("join_session", { session_id: SESSION_ID });

        const results = await Promise.all([
            call("capture_image", { session_id: SESSION_ID }),
            call("capture_image", { session_id: SESSION_ID }),
        ]);

        expect(livelink.requestFrame).toHaveBeenCalledTimes(2);
        expect(results.map(result => (result.content[0] as { data: string }).data)).toEqual([
            Buffer.from([0xff, 0xd8, 1]).toString("base64"),
            Buffer.from([0xff, 0xd8, 2]).toString("base64"),
        ]);
    });

    it("fails a capture whose frame does not arrive, and keeps the session", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { call, callJson, sessions } = await makeHarness({ livelink, timeout_ms: 50 });
        await callJson("join_session", { session_id: SESSION_ID });
        livelink.answers_frames = false;

        const result = await call("capture_image", { session_id: SESSION_ID });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("No frame was captured within 0.05s.");
        expect(sessions.session_ids).toEqual([SESSION_ID]);
    });

    it("fails the join when the connection drops while the frame is set up", async () => {
        const scene = new FakeScene();
        const livelink = new FakeLivelink(scene);
        const { call, sessions } = await makeHarness({ livelink });
        const create = scene.newEntity.getMockImplementation()!;
        scene.newEntity.mockImplementationOnce(async params => {
            livelink.dropConnection();
            return create(params);
        });

        const result = await call("join_session", { session_id: SESSION_ID });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain(`Session ${SESSION_ID} was disconnected while joining.`);
        expect(sessions.session_ids).toEqual([]);
    });

    it("refuses to delete the client's camera", async () => {
        const scene = new FakeScene();
        const { call, callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });
        const { camera_entity_id } = (await callJson("join_session", { session_id: SESSION_ID })) as {
            camera_entity_id: string;
        };

        const result = await call("delete_entities", {
            session_id: SESSION_ID,
            entities: [{ entity_id: camera_entity_id }],
        });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("is this client's camera");
        expect(scene.deleteEntities).not.toHaveBeenCalled();
    });

    it("refuses to leave the client's camera without its camera or a lens, and lets it switch lens", async () => {
        const scene = new FakeScene();
        const { call, callJson } = await makeHarness({ livelink: new FakeLivelink(scene) });
        const { camera_entity_id } = (await callJson("join_session", { session_id: SESSION_ID })) as {
            camera_entity_id: string;
        };
        const update = (components: Record<string, unknown>): ReturnType<typeof call> =>
            call("update_entity", { session_id: SESSION_ID, entity_id: camera_entity_id, components });

        for (const components of [{ camera: null }, { perspective_lens: null }]) {
            const result = await update(components);
            expect(result.isError).toBe(true);
            expect(textOf(result)).toContain("is this client's camera");
        }
        expect(scene.entities.get(camera_entity_id as UUID)!.deleteComponent).not.toHaveBeenCalled();

        expect((await update({ perspective_lens: null, orthographic_lens: "default" })).isError).toBeFalsy();
    });

    it("refuses a capture on a session not joined", async () => {
        const { call } = await makeHarness({ livelink: new FakeLivelink(new FakeScene()) });

        const result = await call("capture_image", { session_id: SESSION_ID });

        expect(textOf(result)).toContain("join it first with join_session or start_session");
    });
});

//------------------------------------------------------------------------------
describe("picking", () => {
    it("asks the renderer through the client's camera, at the center of the pixel", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { callJson } = await makeHarness({ livelink });
        const joined = (await callJson("join_session", { session_id: SESSION_ID, width: 640, height: 358 })) as {
            camera_entity_id: UUID;
        };

        await callJson("pick_entity", { session_id: SESSION_ID, x: 0, y: 359 });

        const [{ camera_entity, screen_position }] = livelink.castScreenSpaceRay.mock.lastCall!;
        expect((camera_entity as FakeEntity).id).toBe(joined.camera_entity_id);
        // The images are the frame as encoded: 640x360.
        expect(screen_position[0]).toBeCloseTo(0.5 / 640);
        expect(screen_position[1]).toBeCloseTo(359.5 / 360);
    });

    it("answers the entity hit, with its linkage, the point and the normal", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { callJson } = await makeHarness({ livelink });
        await callJson("join_session", { session_id: SESSION_ID });
        const door = new FakeEntity({ id: uuid(7), name: "door", components: { lineage: { value: [uuid(9)] } } });
        livelink.castScreenSpaceRay.mockResolvedValueOnce({
            entity: door,
            world_position: [1, 2, 3],
            world_normal: [0, 0, 1],
        });

        expect(await callJson("pick_entity", { session_id: SESSION_ID, x: 10, y: 20 })).toEqual({
            hit: true,
            entity: { id: uuid(7), name: "door", linkage: [uuid(9)] },
            world_position: [1, 2, 3],
            world_normal: [0, 0, 1],
        });
    });

    it("answers a hit on an entity this client does not know, and a miss", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { callJson } = await makeHarness({ livelink });
        await callJson("join_session", { session_id: SESSION_ID });
        livelink.castScreenSpaceRay.mockResolvedValueOnce({
            entity: null,
            world_position: [1, 2, 3],
            world_normal: [0, 1, 0],
        });

        expect(await callJson("pick_entity", { session_id: SESSION_ID, x: 1, y: 1 })).toEqual({
            hit: true,
            entity: null,
            world_position: [1, 2, 3],
            world_normal: [0, 1, 0],
        });
        expect(await callJson("pick_entity", { session_id: SESSION_ID, x: 1, y: 1 })).toEqual({ hit: false });
    });

    it("refuses a pixel outside the images, without asking the renderer", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { call, callJson } = await makeHarness({ livelink });
        await callJson("join_session", { session_id: SESSION_ID, width: 640, height: 358 });

        const result = await call("pick_entity", { session_id: SESSION_ID, x: 640, y: 0 });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("Pixel (640, 0) is outside the images, which are 640x360.");
        expect(livelink.castScreenSpaceRay).not.toHaveBeenCalled();
    });
});

//------------------------------------------------------------------------------
describe("component types", () => {
    it("serves the component types", async () => {
        const { client } = await makeHarness({ livelink: new FakeLivelink(new FakeScene()) });

        const resource = await client.readResource({ uri: "livelink://component-types" });

        expect(resource.contents).toEqual([
            {
                uri: "livelink://component-types",
                mimeType: "text/plain",
                text: "export type LocalTransform = { position: Vec3 };",
            },
        ]);
    });
});

//------------------------------------------------------------------------------
describe("profiling the frames", () => {
    type ProfileAnswer = {
        frame_count: number;
        assets_loaded: boolean;
        gpu_scopes: Array<ScopeAnswer>;
    };
    type ScopeAnswer = { name: string; min_ms: number; median_ms: number; max_ms: number; scopes: Array<ScopeAnswer> };

    // The first node of the client's graph.
    function depthOf({ gpu_scopes }: ProfileAnswer): ScopeAnswer {
        return gpu_scopes[0].scopes[0].scopes[0];
    }

    // A renderer profiling every frame of the client, its depth node taking as many milliseconds
    // as the frame's number.
    function profiledLivelink(): FakeLivelink {
        const livelink = new FakeLivelink(new FakeScene());
        livelink.profileOf = (frame_number): ReturnType<typeof clientFrame> =>
            clientFrame({ depth_ms: frame_number, frame_number });
        return livelink;
    }

    it("captures the frames to measure after those to skip, and answers what the renderer spent", async () => {
        const livelink = profiledLivelink();
        const { callJson } = await makeHarness({ livelink });
        await callJson("join_session", { session_id: SESSION_ID });

        const profile = (await callJson("profile_frames", {
            session_id: SESSION_ID,
            frame_count: 3,
            skip_frame_count: 2,
        })) as ProfileAnswer;

        expect(livelink.requestFrame).toHaveBeenCalledTimes(5);
        expect(profile.frame_count).toBe(3);
        expect(profile.assets_loaded).toBe(true);
        expect(profile.gpu_scopes[0].scopes[0].name).toBe("livelink-mcp camera");
        expect(depthOf(profile)).toMatchObject({ name: "depth", min_ms: 3, median_ms: 4, max_ms: 5 });
    });

    it("measures 30 frames after 5 skipped by default", async () => {
        const livelink = profiledLivelink();
        const { callJson } = await makeHarness({ livelink });
        await callJson("join_session", { session_id: SESSION_ID });

        const profile = (await callJson("profile_frames", { session_id: SESSION_ID })) as ProfileAnswer;

        expect(livelink.requestFrame).toHaveBeenCalledTimes(35);
        expect(profile.frame_count).toBe(30);
    });

    it("has the renderer profile while it measures only", async () => {
        const livelink = profiledLivelink();
        const { callJson } = await makeHarness({ livelink });
        await callJson("join_session", { session_id: SESSION_ID });

        await callJson("profile_frames", { session_id: SESSION_ID, frame_count: 1, skip_frame_count: 0 });

        expect(livelink.profile_consumers).toEqual([expect.anything(), null]);
    });

    it("captures again for a frame the renderer measured without the GPU's work for the client", async () => {
        const livelink = profiledLivelink();
        livelink.profileOf = (frame_number): ReturnType<typeof clientFrame> =>
            frame_number === 2
                ? otherClientFrame({ frame_number })
                : clientFrame({ depth_ms: frame_number, frame_number });
        const { callJson } = await makeHarness({ livelink });
        await callJson("join_session", { session_id: SESSION_ID });

        const profile = (await callJson("profile_frames", {
            session_id: SESSION_ID,
            frame_count: 2,
            skip_frame_count: 0,
        })) as ProfileAnswer;

        expect(livelink.requestFrame).toHaveBeenCalledTimes(3);
        expect(depthOf(profile)).toMatchObject({ min_ms: 1, max_ms: 3 });
    });

    it("fails when the renderer sends no profile, and stops asking for it", async () => {
        const livelink = new FakeLivelink(new FakeScene());
        const { call, callJson } = await makeHarness({ livelink });
        await callJson("join_session", { session_id: SESSION_ID });

        const result = await call("profile_frames", { session_id: SESSION_ID });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("sent no frame profile");
        expect(livelink.requestFrame).toHaveBeenCalledTimes(3);
        expect(livelink.profile_consumer).toBeNull();
    });

    it("fails when the renderer measures too few of the client's frames, and says how many", async () => {
        const livelink = profiledLivelink();
        livelink.profileOf = (): ReturnType<typeof otherClientFrame> => otherClientFrame();
        const { call, callJson } = await makeHarness({ livelink });
        await callJson("join_session", { session_id: SESSION_ID });

        const result = await call("profile_frames", { session_id: SESSION_ID, frame_count: 2, skip_frame_count: 1 });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("measured 0 of the 3 frames to measure in 6 captures");
        expect(livelink.profile_consumer).toBeNull();
    });

    it("refuses a profile while another runs in the session", async () => {
        const livelink = profiledLivelink();
        const { call, callJson } = await makeHarness({ livelink });
        await callJson("join_session", { session_id: SESSION_ID });

        const [first, second] = await Promise.all([
            call("profile_frames", { session_id: SESSION_ID, frame_count: 2 }),
            call("profile_frames", { session_id: SESSION_ID, frame_count: 2 }),
        ]);

        expect(first.isError).toBeFalsy();
        expect(second.isError).toBe(true);
        expect(textOf(second)).toContain("already being profiled");
    });

    it("refuses a profile on a session not joined", async () => {
        const { call } = await makeHarness({ livelink: profiledLivelink() });

        const result = await call("profile_frames", { session_id: SESSION_ID });

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("is not joined");
    });
});
