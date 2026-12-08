import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Commands, UUID } from "@3dverse/livelink.core";
import { Entity, ImageFrameConsumer, Livelink, Rect, Session } from "../sources/index";

// The capture mechanics (requests, timeouts, frames answering every capture) are tested in
// livelink.base; these tests follow an agent through them, as its documentation shows.

//------------------------------------------------------------------------------
// A core answering the client configuration and letting the test deliver frames and loading reports.
class FakeCore extends EventTarget {
    static instance: FakeCore;

    activity_watcher = { setTimeouts: vi.fn() };
    configureClient = vi.fn(async ({ client_config }: { client_config: Commands.ClientConfig }) => ({
        codec: client_config.encoder_config.codec,
    }));
    setViewports = vi.fn();
    resize = vi.fn();
    resume = vi.fn();
    captureFrame = vi.fn();
    sanitizeComponentValue = ({ value }: { value: unknown }): unknown => value;

    constructor() {
        super();
        FakeCore.instance = this;
    }

    async connect({ session }: { session: Session }): Promise<void> {
        session.client_id = "self" as UUID;
    }

    async disconnect(): Promise<void> {}

    deliverFrame({ bytes }: { bytes: Array<number> }): void {
        this.dispatchEvent(
            Object.assign(new Event("on-frame-received"), {
                encoded_frame: new DataView(new Uint8Array(bytes).buffer),
                meta_data: { renderer_timestamp: 0, frame_counter: 1, clients: [] },
            }),
        );
    }

    reportLoading({ loading_payloads }: { loading_payloads: boolean }): void {
        this.dispatchEvent(
            Object.assign(new Event("on-asset-loading-status-received"), {
                loading_payloads,
                pending_requests: 0,
                pending_scenes: 0,
            }),
        );
    }
}

vi.mock("@3dverse/livelink.core", async importOriginal => ({
    ...(await importOriginal<typeof import("@3dverse/livelink.core")>()),
    DynamicLoader: {
        load: async (): Promise<void> => {},
        get Core(): unknown {
            return FakeCore;
        },
    },
}));

//------------------------------------------------------------------------------
function makeSession(): Session {
    return Session.createFromInfo({
        session_info: { session_id: "s1" as UUID, scene_id: "scene" as UUID, is_transient_session: true },
        token: "token",
    });
}

function makeCamera(livelink: Livelink): Entity {
    return new Entity({
        scene: livelink.scene,
        parent: null,
        components: {
            euid: { value: "00000000-0000-4000-8000-000000000001" as UUID, rtid: 42n },
            camera: {
                renderGraphRef: "00000000-0000-4000-8000-000000000002" as UUID,
                renderTargetIndex: -1,
                dataJSON: {},
            },
            perspective_lens: { fovy: 60, nearPlane: 0.1, farPlane: 1000, offset: [0, 0] },
        },
    });
}

function registeredAsHeadless(): boolean {
    const [, init] = vi.mocked(fetch).mock.calls[0] as [string, { body: string }];
    return JSON.parse(init.body).is_headless;
}

beforeEach(() => {
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({
            ok: true,
            status: 201,
            json: async (): Promise<unknown> => ({
                session_token: "key",
                endpoint_info: { ip: "127.0.0.1", port: 1, ssl_port: 2 },
            }),
        })),
    );
});

afterEach(() => {
    vi.unstubAllGlobals();
});

//------------------------------------------------------------------------------
describe("an agent capturing images", () => {
    it("joins headless by default, and cannot configure the remote server then", async () => {
        const livelink = await Livelink.join({ session: makeSession() });

        expect(registeredAsHeadless()).toBe(true);
        await expect(livelink.configureRemoteServer({ codec: "image" })).rejects.toThrow(
            "A headless client renders nothing",
        );

        await livelink.disconnect();
    });

    it("renders through its own camera and receives the frame as a JPEG image", async () => {
        const livelink = await Livelink.join({ session: makeSession(), is_headless: false });
        expect(registeredAsHeadless()).toBe(false);

        livelink.setFrameLayout({
            viewports: [{ camera_entity: makeCamera(livelink), rect: new Rect({ width: 1280, height: 720 }) }],
        });
        await livelink.configureRemoteServer({ codec: "image" });
        const consumer = new ImageFrameConsumer({ livelink });
        await livelink.setEncodedFrameConsumer({ encoded_frame_consumer: consumer });
        livelink.startStreaming();

        expect(FakeCore.instance.configureClient.mock.calls[0][0].client_config).toMatchObject({
            remote_canvas_size: [1280, 720],
            encoder_config: { codec: "image" },
        });
        expect(FakeCore.instance.setViewports).toHaveBeenCalledWith({
            viewport_configs: [expect.objectContaining({ camera_rtid: 42n, width: 1, height: 1 })],
        });

        FakeCore.instance.reportLoading({ loading_payloads: true });
        const loaded = livelink.scene.waitForAssetsLoaded();
        FakeCore.instance.reportLoading({ loading_payloads: false });
        expect(await loaded).toBe(true);

        // The frame is requested once the pending changes are sent: a tick later.
        const capture = consumer.capture();
        await vi.waitFor(() => expect(FakeCore.instance.captureFrame).toHaveBeenCalledTimes(1));
        expect(FakeCore.instance.captureFrame).toHaveBeenCalledWith({
            frame_capture: { image_format: "jpeg", composite_filter: "linear", keeps_alpha: false },
        });
        FakeCore.instance.deliverFrame({ bytes: [0xff, 0xd8] });

        const { image, image_format } = await capture;
        expect([...image]).toEqual([0xff, 0xd8]);
        expect(image_format).toBe("jpeg");

        await livelink.disconnect();
    });

    it("can stream video too, with a consumer of its own", async () => {
        const livelink = await Livelink.join({ session: makeSession(), is_headless: false });
        livelink.setFrameLayout({
            viewports: [{ camera_entity: makeCamera(livelink), rect: new Rect({ width: 1280, height: 720 }) }],
        });

        await livelink.configureRemoteServer({ codec: "h264" });

        expect(FakeCore.instance.configureClient.mock.calls[0][0].client_config).toMatchObject({
            remote_canvas_size: [1280, 736],
            encoder_config: { codec: "h264" },
        });
        await expect(
            livelink.setEncodedFrameConsumer({ encoded_frame_consumer: new ImageFrameConsumer({ livelink }) }),
        ).rejects.toThrow('needs the "image" codec');

        await livelink.disconnect();
    });
});
