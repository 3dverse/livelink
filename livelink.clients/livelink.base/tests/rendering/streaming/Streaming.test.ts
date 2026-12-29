import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Commands, Enums, LivelinkCore, Mat4, Queries, RTID, UUID, Vec2i } from "@3dverse/livelink.core";
import { LivelinkBase } from "../../../sources/LivelinkBase";
import type { AudioConsumer } from "../../../sources/audio/AudioConsumer";
import type { AudioPacket } from "../../../sources/audio/AudioPacket";
import type { FrameProfile, FrameProfileConsumer } from "../../../sources/rendering/profiling/FrameProfileConsumer";
import { EncodedFrameConsumer } from "../../../sources/rendering/streaming/EncodedFrameConsumer";
import type { EncodedFrame } from "../../../sources/rendering/streaming/EncodedFrame";
import { Rect } from "../../../sources/rendering/surfaces/Rect";
import type { Entity } from "../../../sources/scene/Entity";
import { Scene } from "../../../sources/scene/Scene";
import { Session } from "../../../sources/session/Session";
import { makeEntity } from "../../helpers/mock-scene";
import { logger } from "../../../sources/logger";

//------------------------------------------------------------------------------
const SELF_ID = "00000000-0000-4000-8000-000000000001" as UUID;
const OTHER_ID = "00000000-0000-4000-8000-000000000002" as UUID;
const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
// A view matrix rotating 90° around Z and translating to (1, 2, 3).
const ROTATED_90_Z_AT_1_2_3: Mat4 = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1];

/**
 * Records the commands the stream sends; answers a resize with the size asked.
 */
class FakeCore extends EventTarget {
    static instance: FakeCore;

    client_configs: Array<Commands.ClientConfig> = [];
    resizes: Array<Vec2i> = [];
    viewport_configs: Array<Array<Commands.ViewportConfig>> = [];
    frame_captures: Array<Commands.FrameCapture> = [];
    transient_assets: Array<Commands.CreateTransientAssetsCommand> = [];
    transient_asset_results: Array<Commands.TransientAssetResult> = [];
    asset_updates: Array<Commands.UpdateAssetsCommand> = [];
    asset_update_results: Array<Commands.AssetUpdateResult> = [];
    calls: Array<string> = [];

    constructor() {
        super();
        FakeCore.instance = this;
    }

    async configureClient({ client_config }: { client_config: Commands.ClientConfig }): Promise<unknown> {
        this.client_configs.push(client_config);
        return { codec: client_config.encoder_config.codec };
    }

    async resize({ size }: { size: Vec2i }): Promise<{ size: Vec2i }> {
        this.calls.push("resize");
        this.resizes.push(size);
        return { size };
    }

    setViewports({ viewport_configs }: { viewport_configs: Array<Commands.ViewportConfig> }): void {
        this.calls.push("setViewports");
        this.viewport_configs.push(viewport_configs);
    }

    resume(): void {
        this.calls.push("resume");
    }

    suspend(): void {
        this.calls.push("suspend");
    }

    captureFrame({ frame_capture }: { frame_capture: Commands.FrameCapture }): void {
        this.calls.push("captureFrame");
        this.frame_captures.push(frame_capture);
    }

    async createTransientAssets(
        command: Commands.CreateTransientAssetsCommand,
    ): Promise<Array<Commands.TransientAssetResult>> {
        this.calls.push("createTransientAssets");
        this.transient_assets.push(command);
        return this.transient_asset_results;
    }

    async updateAssets(command: Commands.UpdateAssetsCommand): Promise<Array<Commands.AssetUpdateResult>> {
        this.calls.push("updateAssets");
        this.asset_updates.push(command);
        return this.asset_update_results;
    }

    // As the core does, the updates are sent once the editor connection is awaited: a tick later.
    async updateEntities(): Promise<void> {
        await Promise.resolve();
        this.calls.push("updateEntities");
    }

    async updateSceneSettings(): Promise<void> {
        await Promise.resolve();
        this.calls.push("updateSceneSettings");
    }

    input_states: Array<Commands.InputStateData> = [];
    ray_queries: Array<Queries.ScreenSpaceRayQuery> = [];
    ray_response: Queries.ScreenSpaceRayResponse = { entity_rtid: 0n, position: [0, 0, 0], normal: [0, 0, 0] };

    sendInputState({ input_state }: { input_state: Commands.InputStateData }): void {
        this.input_states.push(input_state);
    }

    async castScreenSpaceRay({
        screenSpaceRayQuery,
    }: {
        screenSpaceRayQuery: Queries.ScreenSpaceRayQuery;
    }): Promise<Queries.ScreenSpaceRayResponse> {
        this.ray_queries.push(screenSpaceRayQuery);
        return this.ray_response;
    }

    profile_requests: Array<boolean> = [];

    profileFrames({ enabled }: { enabled: boolean }): void {
        this.profile_requests.push(enabled);
    }

    async connect(): Promise<void> {}

    async disconnect(): Promise<void> {}
}

vi.mock("@3dverse/livelink.core", async importOriginal => ({
    ...(await importOriginal<typeof import("@3dverse/livelink.core")>()),
    DynamicLoader: {
        get Core(): unknown {
            return FakeCore;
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

    /**
     * Joins as the SDKs do, the session registering nothing.
     */
    async joinAs({ is_headless }: { is_headless: boolean }): Promise<void> {
        vi.spyOn(this.session, "registerClient").mockResolvedValue(undefined as never);
        await this._connect({ is_headless });
    }
}

/**
 * Keeps what it is given.
 */
class RecordingConsumer extends EncodedFrameConsumer {
    configured_with: { codec: Enums.CodecType; frame_dimensions: Vec2i } | null = null;
    resized_to: Array<Vec2i> = [];
    frames: Array<EncodedFrame> = [];
    released = false;

    async configure(params: { codec: Enums.CodecType; frame_dimensions: Vec2i }): Promise<EncodedFrameConsumer> {
        this.configured_with = params;
        return this;
    }
    resize({ frame_dimensions }: { frame_dimensions: Vec2i }): void {
        this.resized_to.push(frame_dimensions);
    }
    release(): void {
        this.released = true;
    }
    consumeEncodedFrame({ encoded_frame }: { encoded_frame: EncodedFrame }): void {
        this.frames.push(encoded_frame);
    }
}

let livelink: TestLivelink;
let core: FakeCore;
let camera: Entity;

beforeEach(() => {
    const session = Session.createFromInfo({
        session_info: { session_id: "s1" as UUID, scene_id: "scene" as UUID, is_transient_session: false },
        token: "token",
    });
    session.client_id = SELF_ID;
    livelink = new TestLivelink({ session });
    core = FakeCore.instance;
    camera = makeEntity(livelink.scene);
});

afterEach(async () => {
    await livelink.disconnect();
});

function fullFrame({ width, height }: { width: number; height: number }): void {
    livelink.setFrameLayout({ viewports: [{ camera_entity: camera, rect: new Rect({ width, height }) }] });
}

async function configureAndStream(): Promise<void> {
    await livelink.configureRemoteServer({ codec: "h264" });
    livelink.startStreaming();
}

describe("configuring the remote server", () => {
    it("sizes the frame from the layout, padded for the codec", async () => {
        expect(
            livelink.setFrameLayout({
                viewports: [{ camera_entity: camera, rect: new Rect({ width: 100, height: 50 }) }],
            }),
        ).toEqual([128, 64]);

        await livelink.configureRemoteServer({ codec: "h264" });

        expect(core.client_configs[0].remote_canvas_size).toEqual([128, 64]);
        expect(core.client_configs[0].encoder_config.codec).toBe("h264");
        expect(livelink.isConfigured()).toBe(true);
    });

    it("pads for H.265's larger blocks", async () => {
        livelink.setFrameLayout({ viewports: [], size: [100, 50] });

        await livelink.configureRemoteServer({ codec: "h265" });

        expect(core.client_configs[0].remote_canvas_size).toEqual([128, 64]);
        expect(livelink.setFrameLayout({ viewports: [], size: [130, 50] })).toEqual([192, 64]);
    });

    it("pads an image only to multiples of 8, so a capture keeps the size asked", async () => {
        fullFrame({ width: 1280, height: 720 });

        await livelink.configureRemoteServer({ codec: "image" });

        expect(core.client_configs[0].remote_canvas_size).toEqual([1280, 720]);
    });

    it("configures the image codec apart from the video ones", async () => {
        await livelink.configureRemoteServer({ codec: "image" });
        await livelink.configureRemoteServer({ codec: "h264" });

        expect(core.client_configs.map(({ encoder_config }) => encoder_config)).toEqual([
            { codec: "image", profile: "base", frame_rate: 30, lossy: true },
            { codec: "h264", profile: "main", frame_rate: 60, lossy: true },
        ]);
    });

    it("declares no input device by default", async () => {
        await livelink.configureRemoteServer({});

        expect(Object.values(core.client_configs[0].supported_devices).every(supported => !supported)).toBe(true);
    });

    it("declares the input devices given", async () => {
        const supported_devices = { keyboard: true, mouse: true, gamepad: false, hololens: false, touchscreen: false };

        await livelink.configureRemoteServer({ codec: "image", supported_devices });

        expect(core.client_configs[0].supported_devices).toEqual(supported_devices);
    });

    it("configures the consumer with the codec and the frame dimensions", async () => {
        fullFrame({ width: 1280, height: 720 });
        await livelink.configureRemoteServer({ codec: "h264" });

        const consumer = new RecordingConsumer();
        await livelink.setEncodedFrameConsumer({ encoded_frame_consumer: consumer });

        expect(consumer.configured_with).toEqual({ codec: "h264", frame_dimensions: [1280, 736] });
    });

    it("refuses a consumer before the server is configured", async () => {
        await expect(
            livelink.setEncodedFrameConsumer({ encoded_frame_consumer: new RecordingConsumer() }),
        ).rejects.toThrow("Client not configured.");
    });
});

describe("streaming", () => {
    it("refuses to start before the server is configured", () => {
        expect(() => livelink.startStreaming()).toThrow("not configured");
    });

    it("gives the renderer the layout once streaming, then resumes it", async () => {
        fullFrame({ width: 128, height: 64 });
        await livelink.configureRemoteServer({ codec: "h264" });
        expect(core.calls).toEqual([]);

        livelink.startStreaming();

        expect(core.calls).toEqual(["setViewports", "resume"]);
        expect(core.viewport_configs[0]).toEqual([
            { camera_rtid: camera.rtid, left: 0, top: 0, width: 1, height: 1, render_target_index: -1 },
        ]);
    });

    it("sends a new layout without resizing when the frame keeps its dimensions", async () => {
        fullFrame({ width: 128, height: 64 });
        await configureAndStream();
        core.calls.length = 0;

        livelink.setFrameLayout({
            viewports: [{ camera_entity: camera, rect: new Rect({ width: 64, height: 64 }) }],
            size: [128, 64],
        });

        expect(core.calls).toEqual(["setViewports"]);
        expect(core.viewport_configs.at(-1)![0].width).toBe(0.5);
    });

    it("resizes the renderer, then the consumer to its answer, when the frame dimensions change", async () => {
        fullFrame({ width: 128, height: 64 });
        await livelink.configureRemoteServer({ codec: "h264" });
        const consumer = new RecordingConsumer();
        await livelink.setEncodedFrameConsumer({ encoded_frame_consumer: consumer });
        livelink.startStreaming();
        core.calls.length = 0;

        fullFrame({ width: 256, height: 64 });
        await Promise.resolve();
        await Promise.resolve();

        expect(core.resizes).toEqual([[256, 64]]);
        expect(core.calls).toEqual(["resize", "setViewports"]);
        expect(consumer.resized_to).toEqual([[256, 64]]);
    });

    // Bug: the core rejects a resize the session ended before answering, and nothing caught it.
    it("leaves the consumer as it is when the session ends before the renderer answers a resize", async () => {
        fullFrame({ width: 128, height: 64 });
        await livelink.configureRemoteServer({ codec: "h264" });
        const consumer = new RecordingConsumer();
        await livelink.setEncodedFrameConsumer({ encoded_frame_consumer: consumer });
        livelink.startStreaming();
        const failure = new Error("Disconnected from the session: closed");
        vi.spyOn(core, "resize").mockRejectedValue(failure);
        const debug = vi.spyOn(logger, "debug").mockImplementation(() => {});

        fullFrame({ width: 256, height: 64 });
        await Promise.resolve();
        await Promise.resolve();

        expect(debug).toHaveBeenCalledWith("Remote resize not answered", failure);
        expect(consumer.resized_to).toEqual([]);
    });

    it("gives each viewport relative to the frame, back to front, with its render target", async () => {
        const other_camera = makeEntity(livelink.scene);
        livelink.setFrameLayout({
            viewports: [
                { camera_entity: camera, rect: new Rect({ left: 0, top: 0, width: 64, height: 32 }) },
                {
                    camera_entity: other_camera,
                    rect: new Rect({ left: 64, top: 16, width: 32, height: 16 }),
                    render_target_index: 2,
                },
            ],
            size: [128, 64],
        });
        await configureAndStream();

        expect(core.viewport_configs[0]).toEqual([
            { camera_rtid: camera.rtid, left: 0, top: 0, width: 0.5, height: 0.5, render_target_index: -1 },
            { camera_rtid: other_camera.rtid, left: 0.5, top: 0.25, width: 0.25, height: 0.25, render_target_index: 2 },
        ]);
    });

    it("sizes the frame to the viewports' extent by default, fractions of pixels dropped", () => {
        const other_camera = makeEntity(livelink.scene);

        expect(
            livelink.setFrameLayout({
                viewports: [
                    { camera_entity: camera, rect: new Rect({ left: 0, top: 0, width: 300, height: 200 }) },
                    { camera_entity: other_camera, rect: new Rect({ left: 300, top: 50, width: 100, height: 100 }) },
                ],
            }),
        ).toEqual([416, 224]);
        expect(livelink.setFrameLayout({ viewports: [], size: [64.7, 32.2] })).toEqual([64, 32]);
    });

    it("sends nothing for a layout without viewports", async () => {
        livelink.setFrameLayout({ viewports: [], size: [128, 64] });
        await configureAndStream();

        expect(core.calls).toEqual(["resume"]);
    });

    it("has the renderer create the transient assets given and answers its results", async () => {
        const assets: Array<Commands.TransientAsset> = [
            { asset_type: "mesh", description: { name: "a mesh" }, payload: new Uint8Array([1, 2, 3]) },
            { asset_type: "mesh", description: { name: "a mesh refused" }, payload: new Uint8Array([4]) },
        ];
        core.transient_asset_results = [
            { asset_id: "0b0e8d4c-8a5c-4d2c-9c6c-7f3b1c2d4e5f", error: null },
            { asset_id: null, error: "The payload is 1 byte, the description says 912." },
        ];

        const results = await livelink.createTransientAssets({ assets });

        expect(core.calls).toEqual(["createTransientAssets"]);
        expect(core.transient_assets).toEqual([{ assets }]);
        expect(results).toEqual(core.transient_asset_results);
    });

    it("has the renderer update the assets given and answers its results", async () => {
        const assets: Array<Commands.AssetUpdate> = [
            {
                asset_type: "shader",
                asset_id: "0b0e8d4c-8a5c-4d2c-9c6c-7f3b1c2d4e5f",
                description: { name: "a shader" },
                payload: new Uint8Array([1, 2, 3]),
            },
            {
                asset_type: "mesh",
                asset_id: "5a1c3e7f-2b4d-4f6a-8c0e-9d1b3f5a7c2e",
                description: { name: "a mesh refused" },
                payload: new Uint8Array([4]),
            },
        ];
        core.asset_update_results = [{ error: null }, { error: "The asset is already reloading." }];

        const results = await livelink.updateAssets({ assets });

        expect(core.calls).toEqual(["updateAssets"]);
        expect(core.asset_updates).toEqual([{ assets }]);
        expect(results).toEqual(core.asset_update_results);
    });

    it("suspends and resumes the renderer", async () => {
        livelink.suspendStreaming();
        livelink.resumeStreaming();

        expect(core.calls).toEqual(["suspend", "resume"]);
    });

    it("requests a frame from the renderer, a JPEG composed with the linear filter by default", async () => {
        await livelink.requestFrame();

        expect(core.calls).toEqual(["captureFrame"]);
        expect(core.frame_captures).toEqual([{ image_format: "jpeg", composite_filter: "linear", keeps_alpha: false }]);
    });

    it("requests a frame in the format and with the filter asked", async () => {
        await livelink.requestFrame({ image_format: "exr_zip", composite_filter: "nearest" });

        expect(core.frame_captures).toEqual([
            { image_format: "exr_zip", composite_filter: "nearest", keeps_alpha: false },
        ]);
    });

    it("requests a frame keeping its alpha", async () => {
        await livelink.requestFrame({ image_format: "png", keeps_alpha: true });

        expect(core.frame_captures).toEqual([{ image_format: "png", composite_filter: "linear", keeps_alpha: true }]);
    });

    it("sends the pending entity and scene settings changes before requesting the frame", async () => {
        vi.spyOn(livelink.scene._entity_registry, "_flushDirtyEntities").mockReturnValueOnce([
            {} as ReturnType<typeof livelink.scene._entity_registry._flushDirtyEntities>[number],
        ]);
        vi.spyOn(livelink.scene._settings, "_getAndClearSettingsToUpdate").mockReturnValueOnce({
            display: { maxFPS: 30 },
        } as unknown as ReturnType<typeof livelink.scene._settings._getAndClearSettingsToUpdate>);

        await livelink.requestFrame();

        expect(core.calls).toEqual(["updateEntities", "updateSceneSettings", "captureFrame"]);
    });
});

describe("update loop", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("starts, then restarts at new rates, without doubling the loop", () => {
        vi.useFakeTimers();
        const flushes = vi.spyOn(livelink, "_updateEntities");

        livelink.startUpdateLoop({ updates_per_second: 20 });
        vi.advanceTimersByTime(1000);
        expect(flushes).toHaveBeenCalledTimes(20);

        flushes.mockClear();
        livelink.startUpdateLoop({ updates_per_second: 10 });
        vi.advanceTimersByTime(1000);
        expect(flushes).toHaveBeenCalledTimes(10);
    });

    it("refuses a rate out of range", () => {
        expect(() => livelink.startUpdateLoop({ updates_per_second: 0 })).toThrow(RangeError);
    });
});

describe("update loop in a browser", () => {
    const REFRESH_PERIOD = 1000 / 60;

    let pending: Map<number, (time: number) => void>;

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "performance"] });
        pending = new Map();
        let next_handle = 1;
        vi.stubGlobal("requestAnimationFrame", (callback: (time: number) => void) => {
            pending.set(next_handle, callback);
            return next_handle++;
        });
        vi.stubGlobal("cancelAnimationFrame", (handle: number) => pending.delete(handle));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    /** Runs `count` display frames, advancing the clock to each, with `jitter` added to every other frame time. */
    function runFrames(count: number, { jitter = 0 }: { jitter?: number } = {}): void {
        for (let index = 0; index < count; index++) {
            vi.advanceTimersByTime(REFRESH_PERIOD);
            const batch = pending;
            pending = new Map();
            const time = performance.now() + (index % 2 === 0 ? -jitter : jitter);
            batch.forEach(callback => callback(time));
        }
    }

    // A send that skips a frame leaves the renderer a frame without a new camera pose.
    it("sends on every frame at the refresh rate, even when frames come a little early", () => {
        const flushes = vi.spyOn(livelink, "_updateEntities");
        livelink.startUpdateLoop({ updates_per_second: 60 });

        runFrames(120, { jitter: 0.5 });

        expect(flushes).toHaveBeenCalledTimes(120);
    });

    it("sends on every other frame at half the refresh rate", () => {
        const flushes = vi.spyOn(livelink, "_updateEntities");
        livelink.startUpdateLoop({ updates_per_second: 30 });

        runFrames(120, { jitter: 0.5 });

        expect(flushes).toHaveBeenCalledTimes(60);
    });

    it("sends at most once per frame", () => {
        const flushes = vi.spyOn(livelink, "_updateEntities");
        livelink.startUpdateLoop({ updates_per_second: 125 });

        runFrames(60);

        expect(flushes).toHaveBeenCalledTimes(60);
    });

    it("falls back to the timer while no frame runs, as in a hidden tab", () => {
        const flushes = vi.spyOn(livelink, "_updateEntities");
        livelink.startUpdateLoop({ updates_per_second: 60 });

        vi.advanceTimersByTime(1000);

        expect(flushes.mock.calls.length).toBeGreaterThanOrEqual(50);
    });

    it("leaves the sending to the frames as soon as they run again", () => {
        const flushes = vi.spyOn(livelink, "_updateEntities");
        livelink.startUpdateLoop({ updates_per_second: 60 });
        vi.advanceTimersByTime(1000);
        runFrames(1);
        flushes.mockClear();

        runFrames(60);

        expect(flushes).toHaveBeenCalledTimes(60);
    });

    it("restarts at new rates without leaving the previous frame loop running", () => {
        const flushes = vi.spyOn(livelink, "_updateEntities");
        livelink.startUpdateLoop({ updates_per_second: 60 });
        livelink.startUpdateLoop({ updates_per_second: 30 });

        runFrames(120);

        expect(flushes).toHaveBeenCalledTimes(60);
    });

    describe("driven by an external frame loop", () => {
        it("sends once per call and nothing between them", () => {
            const flushes = vi.spyOn(livelink, "_updateEntities");
            const driver = livelink.driveUpdateLoop();

            for (let index = 0; index < 10; index++) {
                vi.advanceTimersByTime(1000 / 90);
                driver.sendUpdates();
            }

            expect(flushes).toHaveBeenCalledTimes(10);
        });

        // The whole point: a send paced by anything but the caller's frames is a second clock. The
        // frames here stay inside the fallback delay, so they are the only thing that could send.
        it("stops sending on the display's frames", () => {
            livelink.startUpdateLoop({ updates_per_second: 60 });
            const flushes = vi.spyOn(livelink, "_updateEntities");
            const driver = livelink.driveUpdateLoop();

            driver.sendUpdates();
            runFrames(5);

            expect(flushes).toHaveBeenCalledTimes(1);
        });

        // Driving at the display rate while the display's own frames still run must not double the
        // sends: the fallback's clock is the driver's calls, not those frames.
        it("sends once per call even while the display's frames keep running", () => {
            const flushes = vi.spyOn(livelink, "_updateEntities");
            const driver = livelink.driveUpdateLoop();

            for (let index = 0; index < 60; index++) {
                runFrames(1);
                driver.sendUpdates();
            }

            expect(flushes).toHaveBeenCalledTimes(60);
        });

        it("falls back to the timer once the driver stalls", () => {
            const flushes = vi.spyOn(livelink, "_updateEntities");
            const driver = livelink.driveUpdateLoop();
            driver.sendUpdates();
            flushes.mockClear();

            vi.advanceTimersByTime(1000);

            expect(flushes.mock.calls.length).toBeGreaterThanOrEqual(25);
        });

        it("hands the frames back at the rates in force, not at the defaults", () => {
            livelink.startUpdateLoop({ updates_per_second: 60 });
            const driver = livelink.driveUpdateLoop();

            driver.release();
            const flushes = vi.spyOn(livelink, "_updateEntities");
            runFrames(120);

            expect(flushes).toHaveBeenCalledTimes(120);
        });

        it("leaves a replaced driver inert, whichever order it is torn down in", () => {
            const first = livelink.driveUpdateLoop();
            const second = livelink.driveUpdateLoop();
            const flushes = vi.spyOn(livelink, "_updateEntities");

            first.sendUpdates();
            expect(flushes).not.toHaveBeenCalled();

            // Would otherwise restart the paced loop under a driver still sending.
            first.release();
            runFrames(5);
            expect(flushes).not.toHaveBeenCalled();

            second.sendUpdates();

            expect(flushes).toHaveBeenCalledTimes(1);
        });

        it("does nothing, and installs no timer, once disconnected", async () => {
            await livelink.disconnect();
            const flushes = vi.spyOn(livelink, "_updateEntities");

            const driver = livelink.driveUpdateLoop();
            driver.sendUpdates();
            vi.advanceTimersByTime(1000);
            driver.release();
            runFrames(60);

            expect(flushes).not.toHaveBeenCalled();
        });
    });
});

describe("receiving frames", () => {
    function receiveFrame({
        renderer_timestamp,
        clients,
        ws_from_ls = IDENTITY,
    }: {
        renderer_timestamp: number;
        clients: Array<{ client_id: UUID; camera_rtids: Array<RTID>; hovered_entity_rtid?: RTID }>;
        ws_from_ls?: Mat4;
    }): void {
        core.dispatchEvent(
            Object.assign(new Event("on-frame-received"), {
                encoded_frame: new DataView(new ArrayBuffer(4)),
                meta_data: {
                    renderer_timestamp,
                    frame_counter: 7,
                    clients: clients.map(({ client_id, camera_rtids, hovered_entity_rtid = 0n }) => ({
                        client_id,
                        hovered_entity_rtid,
                        ws_hovered_position: [4, 5, 6],
                        ws_hovered_normal: [0, 0, 0],
                        viewports: camera_rtids.map(camera_rtid => ({ camera_rtid, ws_from_ls })),
                    })),
                },
            }),
        );
    }

    it("hands each frame and its meta data to the consumer, and measures the time between frames", async () => {
        fullFrame({ width: 128, height: 64 });
        await livelink.configureRemoteServer({ codec: "h264" });
        const consumer = new RecordingConsumer();
        await livelink.setEncodedFrameConsumer({ encoded_frame_consumer: consumer });
        livelink.startStreaming();

        receiveFrame({ renderer_timestamp: 1000, clients: [{ client_id: SELF_ID, camera_rtids: [camera.rtid] }] });
        receiveFrame({ renderer_timestamp: 1016, clients: [] });

        expect(consumer.frames).toHaveLength(2);
        expect(consumer.frames[0].video_stream.byteLength).toBe(4);
        expect(consumer.frames[0].meta_data.current_client_cameras[0].camera_entity).toBe(camera);
        expect(livelink.frame_dt).toBe(16);
    });

    it("updates the clients from the meta data, before handing the frame on", async () => {
        livelink.session._onClientJoined({
            core: livelink,
            client_info: {
                client_id: OTHER_ID,
                client_type: "user",
                is_headless: false,
                user_id: OTHER_ID,
                username: "other",
            },
        });
        fullFrame({ width: 128, height: 64 });
        const seen_by_consumer: Array<unknown> = [];
        const consumer = new RecordingConsumer();
        const consumeEncodedFrame = consumer.consumeEncodedFrame.bind(consumer);
        consumer.consumeEncodedFrame = (params): void => {
            seen_by_consumer.push(livelink.session.getClient({ client_id: OTHER_ID })?._cursor_data);
            consumeEncodedFrame(params);
        };
        await streamTo(consumer);

        receiveFrame({
            renderer_timestamp: 0,
            clients: [{ client_id: OTHER_ID, camera_rtids: [camera.rtid], hovered_entity_rtid: camera.rtid }],
        });

        expect(seen_by_consumer).toEqual([
            { hovered_entity_rtid: camera.rtid, hovered_ws_position: [4, 5, 6], hovered_ws_normal: [0, 0, 0] },
        ]);
    });

    it("warns about meta data for a client the session does not know", async () => {
        const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
        fullFrame({ width: 128, height: 64 });
        await streamTo(new RecordingConsumer());

        receiveFrame({ renderer_timestamp: 0, clients: [{ client_id: OTHER_ID, camera_rtids: [] }] });

        expect(warn).toHaveBeenCalledWith("Received metadata for unknown client", OTHER_ID);
        warn.mockRestore();
    });

    it("warns once about a client the session does not know, whose meta data comes with every frame", async () => {
        const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
        fullFrame({ width: 128, height: 64 });
        await streamTo(new RecordingConsumer());

        receiveFrame({ renderer_timestamp: 0, clients: [{ client_id: OTHER_ID, camera_rtids: [] }] });
        receiveFrame({ renderer_timestamp: 1, clients: [{ client_id: OTHER_ID, camera_rtids: [] }] });

        expect(warn).toHaveBeenCalledOnce();
        warn.mockRestore();
    });

    async function streamTo(consumer: RecordingConsumer): Promise<void> {
        await livelink.configureRemoteServer({ codec: "h264" });
        await livelink.setEncodedFrameConsumer({ encoded_frame_consumer: consumer });
        livelink.startStreaming();
    }

    it("gives the current client's cameras their pose in the frame", async () => {
        fullFrame({ width: 128, height: 64 });
        const consumer = new RecordingConsumer();
        await streamTo(consumer);

        receiveFrame({
            renderer_timestamp: 0,
            clients: [{ client_id: SELF_ID, camera_rtids: [camera.rtid] }],
            ws_from_ls: ROTATED_90_Z_AT_1_2_3,
        });

        const { meta_data } = consumer.frames[0];
        expect(meta_data.frame_counter).toBe(7);
        expect(meta_data.other_clients_cameras).toEqual([]);
        const [transform] = meta_data.current_client_cameras;
        expect(transform.world_from_view_matrix).toBe(ROTATED_90_Z_AT_1_2_3);
        expect(transform.world_position).toEqual([1, 2, 3]);
        transform.world_orientation.forEach((value, index) =>
            expect(value).toBeCloseTo([0, 0, Math.SQRT1_2, Math.SQRT1_2][index]),
        );
    });

    it("gives the other clients' cameras, and skips the cameras the scene does not know", async () => {
        fullFrame({ width: 128, height: 64 });
        const consumer = new RecordingConsumer();
        await streamTo(consumer);

        receiveFrame({
            renderer_timestamp: 0,
            clients: [
                { client_id: OTHER_ID, camera_rtids: [camera.rtid, 999_999n] },
                { client_id: SELF_ID, camera_rtids: [999_998n] },
            ],
        });

        const { meta_data } = consumer.frames[0];
        expect(meta_data.current_client_cameras).toEqual([]);
        expect(meta_data.other_clients_cameras.map(({ camera_entity }) => camera_entity)).toEqual([camera]);
        expect(meta_data.other_clients_cameras[0].client).toBeNull();
    });

    it("leaves out the other clients' views of the cameras this client's viewports control", async () => {
        const shown = makeEntity(livelink.scene);
        const watched = makeEntity(livelink.scene);
        livelink.setFrameLayout({
            viewports: [
                {
                    camera_entity: camera,
                    rect: new Rect({ width: 64, height: 64 }),
                    is_camera_controlled_by_current_client: true,
                },
                { camera_entity: shown, rect: new Rect({ left: 64, width: 64, height: 64 }) },
            ],
        });
        await livelink.configureRemoteServer({ codec: "h264" });
        const consumer = new RecordingConsumer();
        await livelink.setEncodedFrameConsumer({ encoded_frame_consumer: consumer });
        livelink.startStreaming();

        receiveFrame({
            renderer_timestamp: 0,
            clients: [{ client_id: OTHER_ID, camera_rtids: [camera.rtid, shown.rtid, watched.rtid] }],
        });

        expect(consumer.frames[0].meta_data.other_clients_cameras.map(({ camera_entity }) => camera_entity)).toEqual([
            shown,
            watched,
        ]);
    });

    it("releases the consumer and stops receiving on disconnect", async () => {
        fullFrame({ width: 128, height: 64 });
        await livelink.configureRemoteServer({ codec: "h264" });
        const consumer = new RecordingConsumer();
        await livelink.setEncodedFrameConsumer({ encoded_frame_consumer: consumer });
        livelink.startStreaming();

        await livelink.disconnect();
        receiveFrame({ renderer_timestamp: 0, clients: [] });

        expect(consumer.released).toBe(true);
        expect(consumer.frames).toEqual([]);
    });
});

describe("receiving audio", () => {
    class RecordingAudioConsumer implements AudioConsumer {
        packets: Array<AudioPacket> = [];
        released = false;

        consumeAudioPacket({ audio_packet }: { audio_packet: AudioPacket }): void {
            this.packets.push(audio_packet);
        }
        release(): void {
            this.released = true;
        }
    }

    /**
     * Sends the samples as the renderer does, starting `offset` bytes into a larger message.
     */
    function receiveAudio(samples: Array<number>, { offset = 0 }: { offset?: number } = {}): DataView {
        const packet = new DataView(new ArrayBuffer(offset + samples.length * 4 + 3), offset, samples.length * 4);
        samples.forEach((sample, index) => packet.setFloat32(index * 4, sample, true));
        core.dispatchEvent(Object.assign(new Event("on-audio-received"), { packet }));
        return packet;
    }

    async function startStreaming(): Promise<void> {
        fullFrame({ width: 128, height: 64 });
        await configureAndStream();
    }

    it("hands the packets to the consumer once streaming", async () => {
        const consumer = new RecordingAudioConsumer();
        livelink.setAudioConsumer({ audio_consumer: consumer });

        receiveAudio([0.5, 0.5]);
        await startStreaming();
        receiveAudio([0.25, -0.25]);

        expect(consumer.packets.map(({ samples }) => [...samples])).toEqual([[0.25, -0.25]]);
    });

    it("reads stereo 44.1 kHz float samples, one channel after the other, wherever they sit in the message", async () => {
        const consumer = new RecordingAudioConsumer();
        livelink.setAudioConsumer({ audio_consumer: consumer });
        await startStreaming();

        receiveAudio([0.5, -0.5, 0.25, -0.25], { offset: 3 });

        expect(consumer.packets[0]).toMatchObject({ channel_count: 2, sample_rate: 44100, sample_frame_count: 2 });
        expect([...consumer.packets[0].samples]).toEqual([0.5, -0.5, 0.25, -0.25]);
    });

    it("copies the samples, so a packet outlives its message", async () => {
        const consumer = new RecordingAudioConsumer();
        livelink.setAudioConsumer({ audio_consumer: consumer });
        await startStreaming();

        const message = receiveAudio([0.5, -0.5]);
        message.setFloat32(0, 1, true);

        expect(consumer.packets[0].samples[0]).toBe(0.5);
    });

    it("drops the packets without a consumer, and stops handing them to a consumer removed", async () => {
        const consumer = new RecordingAudioConsumer();
        await startStreaming();
        receiveAudio([0.5, 0.5]);

        livelink.setAudioConsumer({ audio_consumer: consumer });
        receiveAudio([0.25, 0.25]);
        livelink.setAudioConsumer({ audio_consumer: null });
        receiveAudio([0.125, 0.125]);

        expect(consumer.packets).toHaveLength(1);
        expect(consumer.released).toBe(false);
    });

    it("releases the consumer and stops receiving on disconnect", async () => {
        const consumer = new RecordingAudioConsumer();
        livelink.setAudioConsumer({ audio_consumer: consumer });
        await startStreaming();

        await livelink.disconnect();
        receiveAudio([0.5, 0.5]);

        expect(consumer.released).toBe(true);
        expect(consumer.packets).toEqual([]);
    });
});

describe("input and ray casts", () => {
    it("sends the state of an input device to the renderer", () => {
        const input_state = {
            input_operation: "mouse_move",
            input_data: [0.5, 0.5],
        } as unknown as Commands.InputStateData;

        livelink.sendInputState({ input_state });

        expect(core.input_states).toEqual([input_state]);
    });

    it("casts a ray through a camera, and resolves the entity hit", async () => {
        core.ray_response = { entity_rtid: camera.rtid, position: [1, 2, 3], normal: [0, 1, 0] };

        const hit = await livelink.castScreenSpaceRay({ camera_entity: camera, screen_position: [0.25, 0.75] });

        expect(core.ray_queries).toEqual([{ camera_rtid: camera.rtid, pos: [0.25, 0.75], mode: "None" }]);
        expect(hit).toEqual({ entity: camera, world_position: [1, 2, 3], world_normal: [0, 1, 0] });
    });

    it("returns null when the ray hits nothing", async () => {
        const hit = await livelink.castScreenSpaceRay({
            camera_entity: camera,
            screen_position: [0.5, 0.5],
            mode: "HighlightAndKeepOldSelection",
        });

        expect(hit).toBeNull();
        expect(core.ray_queries[0].mode).toBe("HighlightAndKeepOldSelection");
    });
});

describe("the frame profile", () => {
    const PROFILE: FrameProfile = {
        frame_number: 7,
        start: 1000,
        duration: 16,
        dropped_event_count: 0,
        gpu_times: "none",
        frame_lane_id: 1,
        lanes: [
            {
                id: 1,
                kind: "cpu",
                name: "Main",
                has_ended: false,
                scopes: [
                    {
                        name: "tick",
                        kind: "other",
                        index: null,
                        render_graph_id: null,
                        depth: 0,
                        start: 0,
                        duration: 2,
                        draw_call_count: 0,
                        instance_count: 0,
                    },
                ],
            },
        ],
    };

    class RecordingProfileConsumer implements FrameProfileConsumer {
        profiles: Array<FrameProfile> = [];

        consumeFrameProfile({ profile }: { profile: FrameProfile }): void {
            this.profiles.push(profile);
        }
    }

    function receiveProfile(): void {
        core.dispatchEvent(Object.assign(new Event("on-frame-profile-received"), { profile: PROFILE }));
    }

    /**
     * Joins and registers the client with the renderer, which takes no other request before.
     */
    async function joinAndConfigure(): Promise<void> {
        await livelink.joinAs({ is_headless: false });
        fullFrame({ width: 128, height: 64 });
        await livelink.configureRemoteServer({ codec: "h264" });
    }

    it("is asked of the renderer while it has a consumer, once", async () => {
        await joinAndConfigure();

        livelink.setFrameProfileConsumer({ frame_profile_consumer: new RecordingProfileConsumer() });
        livelink.setFrameProfileConsumer({ frame_profile_consumer: new RecordingProfileConsumer() });
        livelink.setFrameProfileConsumer({ frame_profile_consumer: null });
        livelink.setFrameProfileConsumer({ frame_profile_consumer: null });

        expect(core.profile_requests).toEqual([true, false]);
    });

    it("is asked of the renderer once the client is configured, for a consumer set before", async () => {
        await livelink.joinAs({ is_headless: false });
        fullFrame({ width: 128, height: 64 });

        livelink.setFrameProfileConsumer({ frame_profile_consumer: new RecordingProfileConsumer() });
        expect(core.profile_requests).toEqual([]);
        await livelink.configureRemoteServer({ codec: "h264" });

        expect(core.profile_requests).toEqual([true]);
    });

    it("is not asked for a consumer removed before the client is configured", async () => {
        await livelink.joinAs({ is_headless: false });
        fullFrame({ width: 128, height: 64 });

        livelink.setFrameProfileConsumer({ frame_profile_consumer: new RecordingProfileConsumer() });
        livelink.setFrameProfileConsumer({ frame_profile_consumer: null });
        await livelink.configureRemoteServer({ codec: "h264" });

        expect(core.profile_requests).toEqual([]);
    });

    it("hands the frames to its consumer", async () => {
        await joinAndConfigure();
        const consumer = new RecordingProfileConsumer();
        livelink.setFrameProfileConsumer({ frame_profile_consumer: consumer });

        receiveProfile();

        expect(consumer.profiles).toEqual([PROFILE]);
    });

    it("drops what arrives once its consumer is removed", async () => {
        await joinAndConfigure();
        const consumer = new RecordingProfileConsumer();
        livelink.setFrameProfileConsumer({ frame_profile_consumer: consumer });
        livelink.setFrameProfileConsumer({ frame_profile_consumer: null });

        receiveProfile();

        expect(consumer.profiles).toEqual([]);
    });

    it("is refused to a headless client, which the renderer profiles nothing for", async () => {
        await livelink.joinAs({ is_headless: true });

        expect(() =>
            livelink.setFrameProfileConsumer({ frame_profile_consumer: new RecordingProfileConsumer() }),
        ).toThrow("headless");
        expect(core.profile_requests).toEqual([]);
    });
});
