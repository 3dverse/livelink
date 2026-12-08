//------------------------------------------------------------------------------
import type { Enums, Vec2i } from "@3dverse/livelink.core";

//------------------------------------------------------------------------------
import type { CapturedFrame } from "./CapturedFrame";
import type { EncodedFrame } from "./EncodedFrame";
import { EncodedFrameConsumer } from "./EncodedFrameConsumer";
import { isImageCodec } from "./ImageCodec";
import type { FrameCapture } from "./ImageFormat";

/**
 * What a consumer requests its frames from: {@link LivelinkBase.requestFrame}.
 */
type FrameRequester = { requestFrame(frame_capture: FrameCapture): Promise<void> };

/**
 * A capture waiting for its frame.
 */
type PendingCapture = {
    frame_capture: FrameCapture;
    resolve: (frame: CapturedFrame) => void;
    reject: (error: Error) => void;
    timeout: ReturnType<typeof setTimeout>;
};

/**
 * The request sent, and the captures its frame answers.
 */
type FrameRequest = {
    frame_capture: FrameCapture;
    captures: Set<PendingCapture>;
};

/**
 * What the renderer sends in place of the image of a capture it refuses, followed by why as UTF-8
 * text. No image starts with these bytes.
 */
const REFUSED_CAPTURE_MARKER = [0xde, 0xad, 0xbe, 0xef] as const;

/**
 * Why the renderer refused a capture, null for an image.
 */
function refusalOf(image: Uint8Array): string | null {
    if (!REFUSED_CAPTURE_MARKER.every((byte, index) => image[index] === byte)) {
        return null;
    }
    return new TextDecoder().decode(image.subarray(REFUSED_CAPTURE_MARKER.length));
}

/**
 * The encoded frame consumer of a client configured with the `"image"` codec.
 *
 * ```typescript
 * // The renderer serves a client nothing, entity creation included, until it is configured.
 * livelink.setFrameLayout({ viewports: [], size: [1280, 720] });
 * await livelink.configureRemoteServer({ codec: "image" });
 * const consumer = new ImageFrameConsumer({ livelink });
 * await livelink.setEncodedFrameConsumer({ encoded_frame_consumer: consumer });
 * livelink.startStreaming();
 * const camera_entity = await livelink.scene.newEntity({ ... }); // camera and lens components
 * livelink.setFrameLayout({ viewports: [{ camera_entity, rect: new Rect({ width: 1280, height: 720 }) }] });
 * await livelink.scene.waitForAssetsLoaded();
 * const { image } = await consumer.capture({ image_format: "png" });
 * ```
 *
 * The renderer renders what it has: wait for the assets to load first (see
 * {@link SceneBase.waitForAssetsLoaded}), or the frame misses the shaders, meshes or textures
 * still loading.
 *
 * Frames do not tell which request they answer, and the renderer merges the requests it has not
 * answered yet: the consumer sends a request only once the previous one is answered. A request
 * answers every capture waiting which asks the same of its frame when it is sent; the others wait
 * for the next ones. After a capture timed out, the next frame may be its late one: it is dropped,
 * and the request waiting sent again.
 *
 * @category Streaming
 */
export class ImageFrameConsumer extends EncodedFrameConsumer {
    /**
     * The Livelink instance the frames are requested from.
     */
    readonly #livelink: FrameRequester;

    /**
     * Whether the consumer is configured.
     */
    #is_configured = false;

    /**
     * The captures waiting for their request to be sent, oldest first.
     */
    readonly #queued = new Set<PendingCapture>();

    /**
     * The request sent, waiting for its frame.
     */
    #sent: FrameRequest | null = null;

    /**
     * Whether the next frame may answer a request whose captures all timed out.
     */
    #may_be_late = false;

    /**
     * @param params
     * @param params.livelink - The Livelink instance to request the frames from.
     */
    constructor({ livelink }: { livelink: FrameRequester }) {
        super();
        this.#livelink = livelink;
    }

    /**
     * @throws If the codec does not encode images.
     */
    async configure({ codec }: { codec: Enums.CodecType; frame_dimensions: Vec2i }): Promise<ImageFrameConsumer> {
        if (!isImageCodec(codec)) {
            throw new Error(`An image frame consumer needs the "image" codec, not ${codec}.`);
        }

        this.#is_configured = true;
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
        const captures = [...this.#queued, ...(this.#sent ? this.#sent.captures : [])];
        this.#queued.clear();
        this.#sent = null;
        for (const pending of captures) {
            clearTimeout(pending.timeout);
            pending.reject(new Error("Released before the frame was captured."));
        }
    }

    /**
     * Resolves the captures of the request sent with the frame, then sends the next request. A
     * frame nobody waits for is ignored.
     */
    consumeEncodedFrame({ encoded_frame }: { encoded_frame: EncodedFrame }): void {
        const may_be_late = this.#may_be_late;
        this.#may_be_late = false;

        const sent = this.#sent;
        if (sent === null) {
            return;
        }

        if (may_be_late) {
            this.#send(sent);
            return;
        }

        const { video_stream, meta_data } = encoded_frame;
        this._onFramePresented({ meta_data });

        // The frame is a view into the message: copied, so the image outlives it.
        const image = new Uint8Array(video_stream.buffer, video_stream.byteOffset, video_stream.byteLength).slice();
        const frame: CapturedFrame = { image, image_format: sent.frame_capture.image_format, meta_data };
        const refusal = refusalOf(image);

        this.#sent = null;
        for (const pending of sent.captures) {
            clearTimeout(pending.timeout);
            if (refusal === null) {
                pending.resolve(frame);
            } else {
                pending.reject(new Error(`The renderer refused the capture. ${refusal}`));
            }
        }

        this.#sendNext();
    }

    /**
     * Render a frame and receive it as an image.
     *
     * @param params
     * @param params.image_format The format of the image. `"jpeg"` by default.
     * @param params.composite_filter How the viewports' render targets are resampled into the
     * image when their sizes differ. `"linear"` by default; `"nearest"` keeps their values exact.
     * @param params.keeps_alpha Whether the image keeps the frame's alpha, for a `"png"`
     * see-through where a camera draws no background. `false` by default.
     * @param params.timeout_ms How long to wait for the frame. 30 seconds by default.
     *
     * @rejects If the consumer is not configured, if the frame cannot be requested, if it does not
     * arrive in time, if the renderer refuses it (see {@link ImageFormat}), or if the consumer is
     * released first (as on disconnecting).
     */
    async capture({
        image_format = "jpeg",
        composite_filter = "linear",
        keeps_alpha = false,
        timeout_ms = 30_000,
    }: Partial<FrameCapture> & { timeout_ms?: number } = {}): Promise<CapturedFrame> {
        if (!this.#is_configured) {
            throw new Error("The consumer is not configured: set it with setEncodedFrameConsumer first.");
        }

        return new Promise<CapturedFrame>((resolve, reject) => {
            const pending: PendingCapture = {
                frame_capture: { image_format, composite_filter, keeps_alpha },
                resolve,
                reject,
                timeout: setTimeout(() => {
                    this.#forget(pending);
                    reject(new Error(`No frame was captured within ${timeout_ms / 1000}s.`));
                }, timeout_ms),
            };

            this.#queued.add(pending);
            this.#sendNext();
        });
    }

    /**
     * Send the request of the oldest capture queued, for every capture queued asking the same of
     * its frame, unless a request waits for its frame.
     */
    #sendNext(): void {
        const [oldest] = this.#queued;
        if (this.#sent !== null || oldest === undefined) {
            return;
        }

        const { frame_capture } = oldest;
        const captures = new Set<PendingCapture>();
        for (const pending of this.#queued) {
            if (
                pending.frame_capture.image_format === frame_capture.image_format &&
                pending.frame_capture.composite_filter === frame_capture.composite_filter &&
                pending.frame_capture.keeps_alpha === frame_capture.keeps_alpha
            ) {
                this.#queued.delete(pending);
                captures.add(pending);
            }
        }

        this.#sent = { frame_capture, captures };
        this.#send(this.#sent);
    }

    /**
     * Send a request, rejecting its captures if it cannot be sent.
     */
    #send(request: FrameRequest): void {
        this.#livelink.requestFrame(request.frame_capture).catch((error: unknown) => {
            if (this.#sent !== request) {
                return;
            }

            this.#sent = null;
            for (const pending of request.captures) {
                clearTimeout(pending.timeout);
                pending.reject(error as Error);
            }
            this.#sendNext();
        });
    }

    /**
     * Forget a capture that timed out. A request whose captures all timed out no longer waits for
     * its frame, which may still arrive: the next request is sent, and the next frame dropped.
     */
    #forget(pending: PendingCapture): void {
        this.#queued.delete(pending);

        const sent = this.#sent;
        if (sent === null || !sent.captures.delete(pending) || sent.captures.size > 0) {
            return;
        }

        this.#sent = null;
        this.#may_be_late = true;
        this.#sendNext();
    }
}
