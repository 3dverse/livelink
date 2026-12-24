import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LivelinkCore, RTID, SceneSettingsRecord, UpdateEntityCommand, UUID } from "@3dverse/livelink.core";
import { LivelinkBase } from "../sources/LivelinkBase";
import type { Entity } from "../sources/scene/Entity";
import { Scene } from "../sources/scene/Scene";
import { Session } from "../sources/session/Session";
import { logger } from "../sources/logger";

//------------------------------------------------------------------------------
const SESSION_ENDED = "Disconnected from the session: forcibly_closed";
const UPDATES_PER_SECOND = 100;
const ONE_UPDATE_IN_MS = 1000 / UPDATES_PER_SECOND;

/**
 * A core whose session ended: it rejects what it is asked, as the core does.
 */
class EndedCore extends EventTarget {
    static instance: EndedCore;

    calls: Array<string> = [];

    constructor() {
        super();
        EndedCore.instance = this;
    }

    async updateEntities({ persist }: { persist: boolean }): Promise<void> {
        this.calls.push(persist ? "broadcastEntities" : "updateEntities");
        throw new Error(SESSION_ENDED);
    }

    async updateSceneSettings({ persist }: { persist: boolean }): Promise<void> {
        this.calls.push(persist ? "broadcastSceneSettings" : "updateSceneSettings");
        throw new Error(SESSION_ENDED);
    }

    async highlightEntities(): Promise<void> {
        throw new Error(SESSION_ENDED);
    }

    async setEntityVisibility(): Promise<void> {
        throw new Error(SESSION_ENDED);
    }

    async findEntities(): Promise<void> {
        throw new Error(SESSION_ENDED);
    }

    async disconnect(): Promise<void> {}
}

vi.mock("@3dverse/livelink.core", async importOriginal => ({
    ...(await importOriginal<typeof import("@3dverse/livelink.core")>()),
    DynamicLoader: {
        get Core(): unknown {
            return EndedCore;
        },
    },
}));

class TestLivelink extends LivelinkBase<Entity, Scene, Session> {
    constructor({ session }: { session: Session }) {
        super({ session });
    }

    protected _createScene({ core }: { core: LivelinkCore }): Scene {
        return new Scene(this, core);
    }

    listen(): void {
        this._installCoreEventListeners();
    }
}

//------------------------------------------------------------------------------
describe("once the session ended", () => {
    let livelink: TestLivelink;

    beforeEach(() => {
        vi.useFakeTimers();
        vi.spyOn(logger, "warn").mockImplementation(() => {});
        const session = Session.createFromInfo({
            session_info: { session_id: "s1" as UUID, scene_id: "scene" as UUID, is_transient_session: false },
            token: "token",
        });
        livelink = new TestLivelink({ session });
    });

    afterEach(async () => {
        await livelink.disconnect();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    // Bug: the scene dropped the promise of the core, so the caller was told the highlight was sent
    // and the rejection was caught by nothing.
    it("rejects a highlight the core rejected", async () => {
        await expect(livelink.scene.highlightEntities({ entities: [] })).rejects.toThrow(SESSION_ENDED);
    });

    it("warns of the changes it could not send before it reads children", async () => {
        const registry = livelink.scene._entity_registry;
        const changes = [{} as UpdateEntityCommand];
        vi.spyOn(registry, "_flushDirtyEntities").mockReturnValue(changes);
        vi.spyOn(registry, "_flushPersistentEntities").mockReturnValue(changes);

        await livelink._sendChanges();

        expect(EndedCore.instance.calls).toEqual(["updateEntities", "broadcastEntities"]);
        expect(logger.warn).toHaveBeenCalledWith(expect.any(String), new Error(SESSION_ENDED));
    });

    // Bug: nothing caught these rejections either. Vitest fails the run for one left unhandled.
    it("warns of an entity it could not show or hide", async () => {
        const entity = livelink.scene["_instantiateEntity"]({
            parent: null,
            components: { euid: { value: "lamp" as UUID, rtid: 1n as RTID } },
        });

        entity.is_visible = false;
        await vi.advanceTimersByTimeAsync(0);

        expect(logger.warn).toHaveBeenCalledWith(expect.any(String), new Error(SESSION_ENDED));
    });

    it("warns of the entities created under a parent it could not read", async () => {
        livelink.listen();
        const created_entities = new Map([[2n, [{ euid: { value: "bulb", rtid: 3n } }]]]);

        EndedCore.instance.dispatchEvent(
            Object.assign(new Event("on-entities-created"), { created_entities, emitter: null }),
        );
        await vi.advanceTimersByTimeAsync(0);

        expect(logger.warn).toHaveBeenCalledWith(expect.any(String), new Error(SESSION_ENDED));
    });

    // Bug: the update loop dropped the promises of the updates it sends, whose rejections were
    // caught by nothing.
    it("warns of the updates its loop could not send", async () => {
        const registry = livelink.scene._entity_registry;
        const settings = livelink.scene._settings;
        const changes = [{} as UpdateEntityCommand];
        const changed_settings = { display: {} } as unknown as SceneSettingsRecord;
        vi.spyOn(registry, "_flushDirtyEntities").mockReturnValue(changes);
        vi.spyOn(registry, "_flushPersistentEntities").mockReturnValue(changes);
        vi.spyOn(settings, "_getAndClearSettingsToUpdate").mockReturnValue(changed_settings);
        vi.spyOn(settings, "_getAndClearSettingsToBroadcast").mockReturnValue(changed_settings);

        livelink.startUpdateLoop({ updates_per_second: UPDATES_PER_SECOND, broadcasts_per_second: UPDATES_PER_SECOND });
        await vi.advanceTimersByTimeAsync(ONE_UPDATE_IN_MS);
        await vi.advanceTimersByTimeAsync(0);

        expect(EndedCore.instance.calls).toEqual([
            "updateEntities",
            "updateSceneSettings",
            "broadcastEntities",
            "broadcastSceneSettings",
        ]);
        const warnings = vi.mocked(logger.warn).mock.calls;
        expect(warnings).toEqual(EndedCore.instance.calls.map(() => [expect.any(String), new Error(SESSION_ENDED)]));
    });
});
