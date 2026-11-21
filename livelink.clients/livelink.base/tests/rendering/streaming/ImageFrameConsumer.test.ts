import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mat4 } from "@3dverse/livelink.core";
import { ImageFrameConsumer } from "../../../sources/rendering/streaming/ImageFrameConsumer";
import type { FrameMetaData } from "../../../sources/rendering/streaming/FrameMetaData";
import type { Client } from "../../../sources/session/Client";
import { createMockScene, makeEntity, type MockScene } from "../../helpers/mock-scene";

const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const EMPTY_META_DATA: FrameMetaData = {
    renderer_timestamp: 0,
    frame_counter: 1,
    current_client_cameras: [],
    other_clients_cameras: [],
};

let scene: MockScene;
let requests: number;
let consumer: ImageFrameConsumer;

beforeEach(async () => {
    ({ scene } = createMockScene());
    requests = 0;
    consumer = new ImageFrameConsumer({ livelink: { requestFrame: async (): Promise<void> => void requests++ } });
    await consumer.configure({ codec: "jpeg", frame_dimensions: [64, 64] });
});

afterEach(() => {
    vi.useRealTimers();
});

function deliver({ bytes, meta_data = EMPTY_META_DATA }: { bytes: Array<number>; meta_data?: FrameMetaData }): void {
    // The bytes sit in the middle of a larger message, as the core delivers them.
    const message = new Uint8Array([9, 9, ...bytes, 9]);
    consumer.consumeEncodedFrame({
        encoded_frame: { video_stream: new DataView(message.buffer, 2, bytes.length), meta_data },
    });
}

describe("ImageFrameConsumer", () => {
    it("refuses a video codec", async () => {
        await expect(
            new ImageFrameConsumer({ livelink: { requestFrame: async (): Promise<void> => {} } }).configure({
                codec: "h264",
                frame_dimensions: [64, 64],
            }),
        ).rejects.toThrow('needs an image codec, "jpeg" or "png", not h264');
    });

    it("refuses to capture before being configured", async () => {
        await expect(
            new ImageFrameConsumer({ livelink: { requestFrame: async (): Promise<void> => {} } }).capture(),
        ).rejects.toThrow("not configured");
    });

    it("requests a frame and resolves with a copy of its bytes", async () => {
        const capture = consumer.capture();
        expect(requests).toBe(1);

        deliver({ bytes: [0xff, 0xd8, 0xff] });

        const { image, codec, meta_data } = await capture;
        expect([...image]).toEqual([0xff, 0xd8, 0xff]);
        expect(image.buffer.byteLength).toBe(3);
        expect(codec).toBe("jpeg");
        expect(meta_data).toBe(EMPTY_META_DATA);
    });

    it("answers every capture waiting with the same frame", async () => {
        const first = consumer.capture();
        const second = consumer.capture();
        expect(requests).toBe(2);

        deliver({ bytes: [1] });

        expect(await first).toBe(await second);
    });

    it("ignores frames nobody waits for", async () => {
        deliver({ bytes: [1] });

        const capture = consumer.capture();
        deliver({ bytes: [2] });

        expect([...(await capture).image]).toEqual([2]);
    });

    it("moves the other clients' cameras to their pose in the captured frame", async () => {
        const camera = makeEntity(scene);
        const capture = consumer.capture();

        deliver({
            bytes: [1],
            meta_data: {
                ...EMPTY_META_DATA,
                other_clients_cameras: [
                    {
                        camera_entity: camera,
                        world_from_view_matrix: IDENTITY,
                        world_position: [1, 2, 3],
                        world_orientation: [0, 0, 0, 1],
                        client: null as Client | null,
                    },
                ],
            },
        });
        await capture;

        expect([...camera.global_transform.position]).toEqual([1, 2, 3]);
    });

    it("rejects a capture whose frame does not arrive in time, and forgets it", async () => {
        vi.useFakeTimers();
        const capture = consumer.capture({ timeout_ms: 1000 });
        const rejected = expect(capture).rejects.toThrow("No frame was captured within 1s.");

        await vi.advanceTimersByTimeAsync(1000);
        await rejected;

        // The late frame arrives before the next capture: nobody waits for it.
        deliver({ bytes: [3] });
        const next = consumer.capture();
        deliver({ bytes: [4] });
        expect([...(await next).image]).toEqual([4]);
    });

    it("after a timeout, answers the next capture with a frame requested after it", async () => {
        // Frames carry no request they answer, and the renderer merges the requests it has not
        // answered yet: the first frame after a timeout may be the late one, and is not trusted.
        vi.useFakeTimers();
        const timed_out = expect(consumer.capture({ timeout_ms: 1000 })).rejects.toThrow("within 1s");
        await vi.advanceTimersByTimeAsync(1000);
        await timed_out;

        const next = consumer.capture();
        expect(requests).toBe(2);

        deliver({ bytes: [3] });
        expect(requests).toBe(3);

        deliver({ bytes: [4] });
        expect([...(await next).image]).toEqual([4]);
    });

    it("rejects the captures waiting when released", async () => {
        const capture = consumer.capture();

        consumer.release();

        await expect(capture).rejects.toThrow("Released before the frame was captured.");
    });

    it("rejects a capture whose frame cannot be requested", async () => {
        const failing = new ImageFrameConsumer({
            livelink: {
                requestFrame: async (): Promise<void> => {
                    throw new Error("not connected");
                },
            },
        });
        await failing.configure({ codec: "png", frame_dimensions: [64, 64] });

        await expect(failing.capture()).rejects.toThrow("not connected");
    });
});
