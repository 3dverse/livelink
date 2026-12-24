import { beforeEach, describe, expect, it, vi } from "vitest";

import type { LivelinkCore, UUID } from "@3dverse/livelink.core";
import { LivelinkBase, type LivelinkProgressCallback } from "../sources/LivelinkBase";
import { logger } from "../sources/logger";
import type { Entity } from "../sources/scene/Entity";
import type { SceneBase } from "../sources/scene/Scene";
import type { Session, SessionSelector } from "../sources/session/Session";
import type { SessionInfo } from "../sources/session/SessionInfo";

//------------------------------------------------------------------------------
// The shared factories only use the SDK class's session class and its own join: both are fakes
// here, and no Livelink instance is ever constructed.

type FakeSession = Session & { fake_id: string };

const SCENE_ID = "00000000-0000-4000-8000-000000000001" as UUID;

function info(session_id: string, is_transient_session = false): SessionInfo {
    return { session_id: session_id as UUID, scene_id: SCENE_ID, is_transient_session };
}

/**
 * Sessions as the API would list them, and what was asked of it.
 */
const api = {
    listed: [] as Array<SessionInfo>,
    created: [] as Array<{ scene_id: UUID; token: string; is_transient?: boolean; options?: Record<string, boolean> }>,
};

const FakeSessions = {
    async create(params: {
        scene_id: UUID;
        token: string;
        is_transient?: boolean;
        options?: Record<string, boolean>;
    }): Promise<FakeSession> {
        api.created.push(params);
        return { session_id: "created" as UUID, fake_id: "created" } as FakeSession;
    },

    async find({ session_selector }: { scene_id: UUID; token: string; session_selector: SessionSelector }) {
        const selected = session_selector({ sessions: api.listed });
        return selected ? ({ session_id: selected.session_id, fake_id: selected.session_id } as FakeSession) : null;
    },
};

/**
 * Sessions whose join fails, and the joins asked.
 */
const joins = { failing: new Set<string>(), asked: [] as Array<{ session: string; is_headless?: boolean }> };

class TestLivelink extends LivelinkBase<Entity, SceneBase<Entity>, Session> {
    static readonly _session_class = FakeSessions;

    static async join({
        session,
        is_headless,
    }: {
        session: FakeSession;
        is_headless?: boolean;
        onProgress?: LivelinkProgressCallback;
    }): Promise<{ joined: string }> {
        joins.asked.push({ session: session.fake_id, is_headless });
        if (joins.failing.has(session.fake_id)) {
            throw new Error("join failed");
        }
        return { joined: session.fake_id };
    }

    protected _createScene(_: { core: LivelinkCore }): SceneBase<Entity> {
        throw new Error("never constructed");
    }
}

beforeEach(() => {
    api.listed = [];
    api.created = [];
    joins.failing.clear();
    joins.asked = [];
});

describe("LivelinkBase.start", () => {
    it("creates a session with the SDK's session class, then joins it with the SDK's join", async () => {
        const stages: Array<string> = [];

        const livelink = await TestLivelink.start({
            scene_id: SCENE_ID,
            token: "token",
            is_transient: true,
            session_options: { option: true },
            onProgress: stage => stages.push(stage),
        });

        expect(livelink).toEqual({ joined: "created" });
        expect(api.created).toEqual([
            { scene_id: SCENE_ID, token: "token", is_transient: true, options: { option: true } },
        ]);
        expect(joins.asked).toEqual([{ session: "created", is_headless: undefined }]);
        expect(stages).toEqual(["creating-session"]);
    });

    it("passes is_headless through, leaving its default to the SDK", async () => {
        await TestLivelink.start({ scene_id: SCENE_ID, token: "token", is_headless: false });

        expect(joins.asked).toEqual([{ session: "created", is_headless: false }]);
    });
});

describe("LivelinkBase.join_or_start", () => {
    it("joins the session found, by default one as transient as asked", async () => {
        api.listed = [info("lasting"), info("transient", true)];

        const livelink = await TestLivelink.join_or_start({ scene_id: SCENE_ID, token: "token", is_transient: true });

        expect(livelink).toEqual({ joined: "transient" });
        expect(api.created).toEqual([]);
    });

    it("starts a session when none is found", async () => {
        const livelink = await TestLivelink.join_or_start({ scene_id: SCENE_ID, token: "token", is_headless: true });

        expect(livelink).toEqual({ joined: "created" });
        expect(joins.asked).toEqual([{ session: "created", is_headless: true }]);
    });

    it("tries the other sessions when a join fails, then starts one", async () => {
        api.listed = [info("first"), info("second")];
        joins.failing.add("first");
        joins.failing.add("second");

        const livelink = await TestLivelink.join_or_start({ scene_id: SCENE_ID, token: "token" });

        expect(joins.asked.map(({ session }) => session)).toEqual(["first", "second", "created"]);
        expect(livelink).toEqual({ joined: "created" });
    });

    it("logs the session found by its id only: the session holds the token", async () => {
        api.listed = [info("lasting")];
        const debug = vi.spyOn(logger, "debug").mockImplementation(() => {});

        await TestLivelink.join_or_start({ scene_id: SCENE_ID, token: "token" });

        expect(debug).toHaveBeenCalledWith(expect.stringContaining("lasting"));
        expect(debug.mock.calls.flat().every(argument => typeof argument === "string")).toBe(true);
        debug.mockRestore();
    });
});
