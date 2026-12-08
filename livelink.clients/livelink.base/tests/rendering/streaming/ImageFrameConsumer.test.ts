import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mat4 } from "@3dverse/livelink.core";
import { ImageFrameConsumer } from "../../../sources/rendering/streaming/ImageFrameConsumer";
import type { FrameCapture } from "../../../sources/rendering/streaming/ImageFormat";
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
let requested: Array<FrameCapture>;
let consumer: ImageFrameConsumer;

beforeEach(async () => {
    ({ scene } = createMockScene());
    requested = [];
    consumer = new ImageFrameConsumer({
        livelink: {
            requestFrame: async (frame_capture: FrameCapture): Promise<void> => {
                requested.push(frame_capture);
            },
        },
    });
    await consumer.configure({ codec: "image", frame_dimensions: [64, 64] });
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

async function imageOf(capture: Promise<{ image: Uint8Array }>): Promise<Array<number>> {
    return [...(await capture).image];
}

describe("ImageFrameConsumer", () => {
    it("refuses a video codec", async () => {
        await expect(
            new ImageFrameConsumer({ livelink: { requestFrame: async (): Promise<void> => {} } }).configure({
                codec: "h264",
                frame_dimensions: [64, 64],
            }),
        ).rejects.toThrow('needs the "image" codec, not h264');
    });

    it("refuses to capture before being configured", async () => {
        await expect(
            new ImageFrameConsumer({ livelink: { requestFrame: async (): Promise<void> => {} } }).capture(),
        ).rejects.toThrow("not configured");
    });

    it("requests a frame and resolves with a copy of its bytes, in the format requested", async () => {
        const capture = consumer.capture({ image_format: "png" });
        expect(requested).toEqual([{ image_format: "png", composite_filter: "linear", keeps_alpha: false }]);

        deliver({ bytes: [1, 2, 3] });

        const { image, image_format, meta_data } = await capture;
        expect([...image]).toEqual([1, 2, 3]);
        expect(image.buffer.byteLength).toBe(3);
        expect(image_format).toBe("png");
        expect(meta_data).toBe(EMPTY_META_DATA);
    });

    it("rejects the captures of a frame the renderer refused, with its reason, then sends the next request", async () => {
        const refused = consumer.capture({ image_format: "png" });
        const next = consumer.capture({ image_format: "exr" });

        const reason = [..."A target of depth."].map(character => character.charCodeAt(0));
        deliver({ bytes: [0xde, 0xad, 0xbe, 0xef, ...reason] });

        await expect(refused).rejects.toThrow("The renderer refused the capture. A target of depth.");
        expect(requested).toEqual([
            { image_format: "png", composite_filter: "linear", keeps_alpha: false },
            { image_format: "exr", composite_filter: "linear", keeps_alpha: false },
        ]);

        deliver({ bytes: [1, 2, 3] });
        expect(await imageOf(next)).toEqual([1, 2, 3]);
    });

    it("requests jpeg images composed linearly by default", async () => {
        void consumer.capture();

        expect(requested).toEqual([{ image_format: "jpeg", composite_filter: "linear", keeps_alpha: false }]);
    });

    it("sends a request only once the previous one is answered", async () => {
        const first = consumer.capture();
        const second = consumer.capture();
        expect(requested).toHaveLength(1);

        deliver({ bytes: [1] });

        expect(await imageOf(first)).toEqual([1]);
        expect(requested).toHaveLength(2);

        deliver({ bytes: [2] });

        expect(await imageOf(second)).toEqual([2]);
    });

    it("answers the captures queued with the same format and filter with one request", async () => {
        const first = consumer.capture({ image_format: "exr" });
        const jpeg = consumer.capture({ image_format: "jpeg" });
        const png = consumer.capture({ image_format: "png" });
        const jpeg_again = consumer.capture({ image_format: "jpeg" });

        deliver({ bytes: [1] });
        await first;
        expect(requested.slice(1)).toEqual([{ image_format: "jpeg", composite_filter: "linear", keeps_alpha: false }]);

        deliver({ bytes: [2] });
        expect(await jpeg).toBe(await jpeg_again);
        expect(requested.slice(2)).toEqual([{ image_format: "png", composite_filter: "linear", keeps_alpha: false }]);

        deliver({ bytes: [3] });
        expect(await imageOf(png)).toEqual([3]);
        expect(requested).toHaveLength(3);
    });

    it("does not answer a capture with a frame composed with another filter", async () => {
        const nearest = consumer.capture({ composite_filter: "nearest" });
        const linear = consumer.capture({ composite_filter: "linear" });

        deliver({ bytes: [1] });

        expect(await imageOf(nearest)).toEqual([1]);
        expect(requested[1]).toEqual({ image_format: "jpeg", composite_filter: "linear", keeps_alpha: false });

        deliver({ bytes: [2] });

        expect(await imageOf(linear)).toEqual([2]);
    });

    it("does not answer a capture keeping the alpha with a frame which does not", async () => {
        const opaque = consumer.capture({ image_format: "png" });
        const see_through = consumer.capture({ image_format: "png", keeps_alpha: true });

        deliver({ bytes: [1] });

        expect(await imageOf(opaque)).toEqual([1]);
        expect(requested[1]).toEqual({ image_format: "png", composite_filter: "linear", keeps_alpha: true });

        deliver({ bytes: [2] });

        expect(await imageOf(see_through)).toEqual([2]);
    });

    it("ignores frames nobody waits for", async () => {
        deliver({ bytes: [1] });

        const capture = consumer.capture();
        deliver({ bytes: [2] });

        expect(await imageOf(capture)).toEqual([2]);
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
        expect(await imageOf(next)).toEqual([4]);
    });

    it("after a timeout, answers the next capture with a frame requested after it", async () => {
        // The first frame after a timeout may be the late one, and is not trusted.
        vi.useFakeTimers();
        const timed_out = expect(consumer.capture({ timeout_ms: 1000 })).rejects.toThrow("within 1s");
        await vi.advanceTimersByTimeAsync(1000);
        await timed_out;

        const next = consumer.capture();
        expect(requested).toHaveLength(2);

        deliver({ bytes: [3] });
        expect(requested).toHaveLength(3);

        deliver({ bytes: [4] });
        expect(await imageOf(next)).toEqual([4]);
    });

    it("sends the next request once every capture of the one sent timed out", async () => {
        vi.useFakeTimers();
        const timed_out = expect(consumer.capture({ timeout_ms: 1000 })).rejects.toThrow("within 1s");
        const next = consumer.capture({ image_format: "png", timeout_ms: 5000 });
        expect(requested).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(1000);
        await timed_out;

        expect(requested[1]).toEqual({ image_format: "png", composite_filter: "linear", keeps_alpha: false });
        deliver({ bytes: [3] });
        deliver({ bytes: [4] });
        expect(await imageOf(next)).toEqual([4]);
    });

    it("forgets a queued capture that timed out", async () => {
        vi.useFakeTimers();
        const first = consumer.capture({ timeout_ms: 5000 });
        const timed_out = expect(consumer.capture({ image_format: "png", timeout_ms: 1000 })).rejects.toThrow(
            "within 1s",
        );
        await vi.advanceTimersByTimeAsync(1000);
        await timed_out;

        deliver({ bytes: [1] });

        expect(await imageOf(first)).toEqual([1]);
        expect(requested).toHaveLength(1);
    });

    it("rejects the captures waiting when released", async () => {
        const sent = consumer.capture();
        const queued = consumer.capture({ image_format: "png" });

        consumer.release();

        await expect(sent).rejects.toThrow("Released before the frame was captured.");
        await expect(queued).rejects.toThrow("Released before the frame was captured.");
    });

    it("rejects the captures of a request that cannot be sent, then sends the next one", async () => {
        let failures = 1;
        const failing = new ImageFrameConsumer({
            livelink: {
                requestFrame: async (): Promise<void> => {
                    if (failures-- > 0) {
                        throw new Error("not connected");
                    }
                },
            },
        });
        await failing.configure({ codec: "image", frame_dimensions: [64, 64] });

        const rejected = failing.capture();
        const next = failing.capture({ image_format: "png" });

        await expect(rejected).rejects.toThrow("not connected");
        const message = new Uint8Array([5]);
        failing.consumeEncodedFrame({
            encoded_frame: { video_stream: new DataView(message.buffer), meta_data: EMPTY_META_DATA },
        });
        expect((await next).image_format).toBe("png");
    });
});
