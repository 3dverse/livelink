import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EncodedFrame } from "@livelink.base/rendering/streaming/EncodedFrame";
import type { DecodedFrame } from "@livelink.base/rendering/streaming/DecodedFrame";
import type { DecodedFrameConsumer } from "@livelink.base/rendering/streaming/DecodedFrameConsumer";
import type { FrameMetaData } from "@livelink.base/rendering/streaming/FrameMetaData";

import { WebCodecsDecoder } from "../../../sources/rendering/streaming/WebCodecsDecoder";

/**
 * The most pixels a frame may hold for a browser to decode an H.264 codec string: its level's.
 */
const LARGEST_FRAME: Record<string, number> = {
    "avc1.42001E": 720 * 576,
    "avc1.42E01E": 720 * 576,
    "avc1.64001f": 1280 * 720,
    "avc1.42002A": 2048 * 1088,
};

function isSupported(config: VideoDecoderConfig): boolean {
    const pixels = (config.codedWidth ?? 0) * (config.codedHeight ?? 0);
    return config.codedWidth !== 0 && config.codedHeight !== 0 && pixels <= (LARGEST_FRAME[config.codec] ?? 0);
}

/**
 * A browser's VideoDecoder, as far as its configuration goes: one it does not support closes it.
 */
class FakeVideoDecoder {
    static instances: FakeVideoDecoder[] = [];

    static async isConfigSupported(config: VideoDecoderConfig): Promise<VideoDecoderSupport> {
        return { supported: isSupported(config), config };
    }

    state: CodecState = "unconfigured";
    config: VideoDecoderConfig | null = null;
    readonly output: (frame: VideoFrame) => void;

    constructor({ output }: { output: (frame: VideoFrame) => void }) {
        this.output = output;
        FakeVideoDecoder.instances.push(this);
    }

    configure(config: VideoDecoderConfig): void {
        if (!isSupported(config)) {
            this.state = "closed";
            return;
        }
        this.state = "configured";
        this.config = { ...config };
    }

    close(): void {
        this.state = "closed";
    }

    decoded: number[] = [];

    decode(chunk: { timestamp: number }): void {
        if (this.state !== "configured") {
            throw new Error(`Cannot call 'decode' on a ${this.state} codec.`);
        }
        this.decoded.push(chunk.timestamp);
    }
}

class FakeEncodedVideoChunk {
    readonly timestamp: number;

    constructor({ timestamp }: { timestamp: number }) {
        this.timestamp = timestamp;
    }
}

const frame = (frame_counter: number): EncodedFrame =>
    ({ meta_data: { frame_counter }, video_stream: new Uint8Array(4) }) as unknown as EncodedFrame;

describe("WebCodecsDecoder", () => {
    beforeEach(() => {
        FakeVideoDecoder.instances = [];
        vi.stubGlobal("VideoDecoder", FakeVideoDecoder);
        vi.stubGlobal("EncodedVideoChunk", FakeEncodedVideoChunk);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    // The decoder in use: the last one made which is not closed.
    const decoderInUse = (): FakeVideoDecoder | undefined =>
        FakeVideoDecoder.instances.filter(decoder => decoder.state !== "closed").at(-1);

    // The codec string chosen for the first size may not decode the new one, and configuring a decoder with what it
    // does not support closes it: every frame after would throw.
    it("still decodes after a resize to a size the first codec string does not support", async () => {
        const decoder = new WebCodecsDecoder({ decoded_frame_consumer: {} as DecodedFrameConsumer<VideoFrame> });
        await decoder.configure({ codec: "h264", frame_dimensions: [304, 152] });

        await decoder.resize({ frame_dimensions: [1920, 1080] });

        expect(decoderInUse()?.state).toBe("configured");
        expect(decoderInUse()?.config).toMatchObject({ codedWidth: 1920, codedHeight: 1080 });
    });

    // A frame of no size, as a surface has before it is laid out, would close the decoder the same way.
    it("keeps its decoder when resized to no size", async () => {
        const decoder = new WebCodecsDecoder({ decoded_frame_consumer: {} as DecodedFrameConsumer<VideoFrame> });
        await decoder.configure({ codec: "h264", frame_dimensions: [1280, 720] });

        await decoder.resize({ frame_dimensions: [0, 0] });

        expect(decoderInUse()?.state).toBe("configured");
        expect(decoderInUse()?.config).toMatchObject({ codedWidth: 1280, codedHeight: 720 });
    });

    it("decodes the frames received during a resize once it is done, in their order", async () => {
        const decoder = new WebCodecsDecoder({ decoded_frame_consumer: {} as DecodedFrameConsumer<VideoFrame> });
        await decoder.configure({ codec: "h264", frame_dimensions: [304, 152] });
        decoder.consumeEncodedFrame({ encoded_frame: frame(1) });

        const resized = decoder.resize({ frame_dimensions: [1920, 1080] });
        decoder.consumeEncodedFrame({ encoded_frame: frame(2) });
        decoder.consumeEncodedFrame({ encoded_frame: frame(3) });
        await resized;
        decoder.consumeEncodedFrame({ encoded_frame: frame(4) });

        expect(decoderInUse()?.decoded).toEqual([1, 2, 3, 4]);
    });

    it("configures for the last of several resizes", async () => {
        const decoder = new WebCodecsDecoder({ decoded_frame_consumer: {} as DecodedFrameConsumer<VideoFrame> });
        await decoder.configure({ codec: "h264", frame_dimensions: [304, 152] });

        await Promise.all([
            decoder.resize({ frame_dimensions: [1920, 1080] }),
            decoder.resize({ frame_dimensions: [1280, 720] }),
        ]);

        expect(decoderInUse()?.config).toMatchObject({ codedWidth: 1280, codedHeight: 720 });
    });

    it("moves the other clients' cameras to their pose in a decoded frame, then hands the frame on", async () => {
        const order: Array<string> = [];
        const camera_entity = { _setGlobalTransform: vi.fn(() => order.push("camera")) };
        const meta_data = {
            frame_counter: 7,
            renderer_timestamp: 0,
            current_client_cameras: [],
            other_clients_cameras: [
                { camera_entity, world_position: [1, 2, 3], world_orientation: [0, 0, 0, 1], client: null },
            ],
        } as unknown as FrameMetaData;
        const consumed: Array<DecodedFrame<VideoFrame>> = [];
        const decoder = new WebCodecsDecoder({
            decoded_frame_consumer: {
                consumeDecodedFrame: ({ decoded_frame }): void => {
                    order.push("frame");
                    consumed.push(decoded_frame);
                },
            },
        });
        await decoder.configure({ codec: "h264", frame_dimensions: [1280, 720] });
        decoder.consumeEncodedFrame({
            encoded_frame: { meta_data, video_stream: new DataView(new ArrayBuffer(4)) } as EncodedFrame,
        });

        const video_frame = { timestamp: 7, displayWidth: 1280, displayHeight: 720, close: vi.fn() };
        decoderInUse()!.output(video_frame as unknown as VideoFrame);

        expect(order).toEqual(["camera", "frame"]);
        expect(camera_entity._setGlobalTransform).toHaveBeenCalledWith({
            global_transform: { position: [1, 2, 3], orientation: [0, 0, 0, 1] },
            emitter: null,
        });
        expect(consumed).toEqual([{ pixels: video_frame, dimensions_in_pixels: [1280, 720], meta_data }]);
    });
});
