//------------------------------------------------------------------------------
import type { Enums, Vec2i } from "@3dverse/livelink.core";

//------------------------------------------------------------------------------
import type { CapturedFrame } from "./CapturedFrame";
import type { EncodedFrame } from "./EncodedFrame";
import { EncodedFrameConsumer } from "./EncodedFrameConsumer";
import { isImageCodec, type ImageCodec } from "./ImageCodec";

/**
 * A capture waiting for its frame.
 */
type PendingCapture = {
    resolve: (frame: CapturedFrame) => void;
    reject: (error: Error) => void;
    timeout: ReturnType<typeof setTimeout>;
};

/**
 * The encoded frame consumer of a client configured with an image codec, `"jpeg"` or `"png"`.
 *
 * ```typescript
 * // The renderer serves a client nothing, entity creation included, until it is configured.
 * livelink.setFrameLayout({ viewports: [], size: [1280, 720] });
 * await livelink.configureRemoteServer({ codec: "jpeg" });
 * const consumer = new ImageFrameConsumer({ livelink });
 * await livelink.setEncodedFrameConsumer({ encoded_frame_consumer: consumer });
 * livelink.startStreaming();
 * const camera_entity = await livelink.scene.newEntity({ ... }); // camera and lens components
 * livelink.setFrameLayout({ viewports: [{ camera_entity, rect: new Rect({ width: 1280, height: 720 }) }] });
 * await livelink.scene.waitForAssetsLoaded();
 * const { image } = await consumer.capture();
 * ```
 *
 * The renderer renders what it has: wait for the assets to load first (see
 * {@link SceneBase.waitForAssetsLoaded}), or the frame misses the shaders, meshes or textures
 * still loading. A frame answers every capture waiting for it, so captures requested close
 * together may resolve with the same image. After a capture timed out, the next frame may be its
 * late one: a capture waiting then requests another frame, rendered after its own request.
 *
 * @category Streaming
 */
export class ImageFrameConsumer extends EncodedFrameConsumer {
    /**
     * The Livelink instance the frames are requested from.
     */
    readonly #livelink: { requestFrame(): Promise<void> };

    /**
     * The codec of the images, null until configured.
     */
    #codec: ImageCodec | null = null;

    /**
     * The captures waiting for their frame.
     */
    readonly #pending = new Set<PendingCapture>();

    /**
     * Whether the next frame may answer a capture that timed out. Frames do not tell which request
     * they answer, and the renderer merges the requests it has not answered yet.
     */
    #may_be_late = false;

    /**
     * @param params
     * @param params.livelink - The Livelink instance to request the frames from.
     */
    constructor({ livelink }: { livelink: { requestFrame(): Promise<void> } }) {
        super();
        this.#livelink = livelink;
    }

    /**
     * @throws If the codec does not encode images.
     */
    async configure({ codec }: { codec: Enums.CodecType; frame_dimensions: Vec2i }): Promise<ImageFrameConsumer> {
        if (!isImageCodec(codec)) {
            throw new Error(`An image frame consumer needs an image codec, "jpeg" or "png", not ${codec}.`);
        }

        this.#codec = codec;
        return this;
    }

    /**
     * Nothing to do: each image carries its own dimensions.
     */
    resize(): void {}

    /**
     * Rejects the captures waiting for their frame.
     */
    release(): void {
        for (const pending of this.#pending) {
            clearTimeout(pending.timeout);
            pending.reject(new Error("Released before the frame was captured."));
        }
        this.#pending.clear();
    }

    /**
     * Resolves every capture waiting with the frame. A frame nobody waits for is ignored.
     */
    consumeEncodedFrame({ encoded_frame }: { encoded_frame: EncodedFrame }): void {
        const may_be_late = this.#may_be_late;
        this.#may_be_late = false;

        if (this.#pending.size === 0) {
            return;
        }

        if (may_be_late) {
            this.#requestFrame();
            return;
        }

        const { video_stream, meta_data } = encoded_frame;
        this._onFramePresented({ meta_data });

        // The frame is a view into the message: copied, so the image outlives it.
        const image = new Uint8Array(video_stream.buffer, video_stream.byteOffset, video_stream.byteLength).slice();
        const frame: CapturedFrame = { image, codec: this.#codec!, meta_data };

        for (const pending of this.#pending) {
            clearTimeout(pending.timeout);
            pending.resolve(frame);
        }
        this.#pending.clear();
    }

    /**
     * Render a frame and receive it as an image.
     *
     * @param params
     * @param params.timeout_ms How long to wait for the frame. 30 seconds by default.
     *
     * @rejects If the consumer is not configured, if the frame cannot be requested, if it does not
     * arrive in time, or if the consumer is released first (as on disconnecting).
     */
    async capture({ timeout_ms = 30_000 }: { timeout_ms?: number } = {}): Promise<CapturedFrame> {
        if (this.#codec === null) {
            throw new Error("The consumer is not configured: set it with setEncodedFrameConsumer first.");
        }

        let pending!: PendingCapture;
        const frame = new Promise<CapturedFrame>((resolve, reject) => {
            pending = {
                resolve,
                reject,
                timeout: setTimeout(() => {
                    this.#pending.delete(pending);
                    this.#may_be_late = true;
                    reject(new Error(`No frame was captured within ${timeout_ms / 1000}s.`));
                }, timeout_ms),
            };
        });

        this.#pending.add(pending);
        try {
            await this.#livelink.requestFrame();
        } catch (error) {
            clearTimeout(pending.timeout);
            this.#pending.delete(pending);
            throw error;
        }

        return await frame;
    }

    /**
     * Request a frame for the captures waiting, rejecting them if it cannot be requested.
     */
    #requestFrame(): void {
        this.#livelink.requestFrame().catch((error: unknown) => {
            for (const pending of this.#pending) {
                clearTimeout(pending.timeout);
                pending.reject(error as Error);
            }
            this.#pending.clear();
        });
    }
}
