//------------------------------------------------------------------------------
import type {
    Commands,
    Enums,
    Events,
    LivelinkCore,
    Mat4,
    Quat,
    Vec2,
    Vec2i,
    Vec2u16,
    Vec3,
} from "@3dverse/livelink.core";

//------------------------------------------------------------------------------
import type { AudioConsumer } from "../../audio/AudioConsumer";
import type { AudioPacket } from "../../audio/AudioPacket";
import type { Entity } from "../../scene/Entity";
import type { EntityRegistry } from "../../scene/EntityRegistry";
import type { Session } from "../../session/Session";
import type { EncodedFrameConsumer } from "./EncodedFrameConsumer";
import type { FrameMetaData } from "./FrameMetaData";
import type { FrameViewport } from "./FrameViewport";
import { isImageCodec } from "./ImageCodec";
import { logger } from "../../logger";

/**
 * @internal
 *
 * The stream between a client and the renderer, whatever the codec: the frame layout given to the
 * renderer, its configuration, the frames it sends, handed with their meta data to the frame
 * consumer, and its audio, handed to the audio consumer.
 *
 * The Livelink instance owning it wires the core's events to it and exposes it.
 */
export class RemoteStream {
    /**
     * The core sending the commands.
     */
    readonly #core: LivelinkCore;

    /**
     * The session: the current client, and the clients the cameras of the frames belong to.
     */
    readonly #session: Session;

    /**
     * Where the cameras the frames name are looked up.
     */
    readonly #entity_registry: EntityRegistry<Entity>;

    /**
     * The codec the renderer encodes the frames with, once configured.
     */
    #codec: Enums.CodecType | null = null;

    /**
     * The multiple the frame dimensions are rounded up to, for the codec requested.
     */
    #frame_size_multiple: Vec2u16 = RemoteStream.#frameSizeMultiple({ codec: null });

    /**
     * The viewports of the frame, back to front.
     */
    #viewports: ReadonlyArray<FrameViewport> = [];

    /**
     * The size of the frame's content, before rounding.
     */
    #content_size: Vec2 = [0, 0];

    /**
     * The frame dimensions as the renderer has them.
     */
    #remote_frame_dimensions: Vec2u16 = [0, 0];

    /**
     * Whether the frames are streamed.
     */
    #is_streaming: boolean = false;

    /**
     * The consumer of the encoded frames.
     */
    #encoded_frame_consumer: EncodedFrameConsumer | null = null;

    /**
     * The consumer of the audio.
     */
    #audio_consumer: AudioConsumer | null = null;

    /**
     * The renderer timestamp in milliseconds of the latest received frame.
     */
    #frame_timestamp_in_ms: number = 0;

    /**
     * The delta time in milliseconds between the two latest received frames.
     */
    #frame_dt_in_ms: number = 0;

    /**
     * The dimensions of the frame, padded for the codec.
     */
    get frame_dimensions(): Vec2u16 {
        const [width, height] = this.#content_size;
        const [multiple_x, multiple_y] = this.#frame_size_multiple;
        return [RemoteStream.#roundUp(width, multiple_x), RemoteStream.#roundUp(height, multiple_y)];
    }

    /**
     * The delta time in milliseconds between the two latest received frames, from their renderer
     * timestamps.
     */
    get frame_dt(): number {
        return this.#frame_dt_in_ms;
    }

    /**
     * @param params
     * @param params.core - The core sending the commands.
     * @param params.session - The session: the current client, and the other clients.
     * @param params.entity_registry - Where the cameras the frames name are looked up.
     */
    constructor({
        core,
        session,
        entity_registry,
    }: {
        core: LivelinkCore;
        session: Session;
        entity_registry: EntityRegistry<Entity>;
    }) {
        this.#core = core;
        this.#session = session;
        this.#entity_registry = entity_registry;
    }

    /**
     * Whether the renderer is configured.
     */
    isConfigured(): boolean {
        return this.#codec !== null;
    }

    /**
     * Set the viewports of the frame. Once streaming, the renderer is resized when the frame
     * dimensions change, and given the new viewports.
     *
     * @returns The frame dimensions.
     */
    setFrameLayout({ viewports, size }: { viewports: ReadonlyArray<FrameViewport>; size?: Vec2 }): Vec2u16 {
        this.#viewports = viewports;
        this.#content_size = size ?? RemoteStream.#viewportsExtent({ viewports });

        if (this.#is_streaming) {
            this.#sendFrameLayout();
        }

        return this.frame_dimensions;
    }

    /**
     * Configure the renderer with a codec, for the current frame layout. An image codec renders
     * only the frames requested, each a complete image.
     */
    async configure({
        codec,
        supported_devices,
    }: {
        codec: Enums.CodecType;
        supported_devices: Commands.SupportedDevices;
    }): Promise<Commands.ClientConfigResponse> {
        this.#frame_size_multiple = RemoteStream.#frameSizeMultiple({ codec });
        this.#remote_frame_dimensions = this.frame_dimensions;

        const client_config: Commands.ClientConfig = {
            remote_canvas_size: this.#remote_frame_dimensions,
            // The encoder of still images reads none of the three settings after the codec.
            encoder_config: isImageCodec(codec)
                ? { codec, profile: "base", frame_rate: 30, lossy: true }
                : { codec, profile: "main", frame_rate: 60, lossy: true },
            supported_devices,
        };

        logger.debug("Initial frame size", this.#remote_frame_dimensions);
        const res = await this.#core.configureClient({ client_config });

        this.#codec = res.codec;
        return res;
    }

    /**
     * Set the consumer of the encoded frames, configured for the codec and the frame dimensions.
     *
     * @throws If the renderer is not configured.
     */
    async setEncodedFrameConsumer({
        encoded_frame_consumer,
    }: {
        encoded_frame_consumer: EncodedFrameConsumer;
    }): Promise<void> {
        if (this.#codec === null) {
            throw new Error("Client not configured.");
        }

        this.#encoded_frame_consumer = await encoded_frame_consumer.configure({
            codec: this.#codec,
            frame_dimensions: this.#remote_frame_dimensions,
        });
    }

    /**
     * Set the consumer of the audio, or none. A consumer replaced is not released.
     */
    setAudioConsumer({ audio_consumer }: { audio_consumer: AudioConsumer | null }): void {
        this.#audio_consumer = audio_consumer;
    }

    /**
     * Give the renderer the frame layout, and resume it.
     */
    start(): void {
        this.#is_streaming = true;
        this.#sendFrameLayout();
        this.resume();
    }

    /**
     * Ask the renderer to render a frame and send it, as an image in a format.
     */
    requestFrame({ frame_capture }: { frame_capture: Commands.FrameCapture }): void {
        this.#core.captureFrame({ frame_capture });
    }

    /**
     * Ask the renderer to stop sending frames.
     */
    suspend(): void {
        this.#core.suspend();
    }

    /**
     * Ask the renderer to send frames again.
     */
    resume(): void {
        this.#core.resume();
    }

    /**
     * Stop streaming and release the consumers.
     */
    release(): void {
        this.#is_streaming = false;
        this.#encoded_frame_consumer?.release();
        this.#audio_consumer?.release();
    }

    /**
     * Update the clients from the meta data a received frame carries, then hand the frame, with
     * its meta data, to the consumer.
     */
    onFrameReceived({ encoded_frame, meta_data: raw_frame_meta_data }: Events.FrameReceivedEvent): void {
        this.#session._updateClients({ client_data: raw_frame_meta_data.clients });
        const meta_data = this.#convertRawFrameMetaData({ raw_frame_meta_data });

        this.#frame_dt_in_ms = raw_frame_meta_data.renderer_timestamp - this.#frame_timestamp_in_ms;
        this.#frame_timestamp_in_ms = raw_frame_meta_data.renderer_timestamp;

        this.#encoded_frame_consumer?.consumeEncodedFrame({
            encoded_frame: { video_stream: encoded_frame, meta_data },
        });
    }

    /**
     * Hand a received audio packet to the consumer.
     */
    onAudioReceived({ packet }: Events.AudioReceivedEvent): void {
        this.#audio_consumer?.consumeAudioPacket({ audio_packet: RemoteStream.#readAudioPacket({ data: packet }) });
    }

    /**
     * Give the renderer the frame layout: resize it if the frame dimensions changed, then set its
     * viewports. A layout without viewports is not sent.
     */
    #sendFrameLayout(): void {
        if (this.#viewports.length === 0) {
            return;
        }

        const dimensions = this.frame_dimensions;
        if (dimensions[0] !== this.#remote_frame_dimensions[0] || dimensions[1] !== this.#remote_frame_dimensions[1]) {
            this.#remote_frame_dimensions = dimensions;
            this.#resize({ size: dimensions }).catch((error: unknown) => {
                logger.debug("Remote resize not answered", error);
            });
        }

        const [width, height] = dimensions;
        const viewport_configs = this.#viewports.map(({ camera_entity, rect, render_target_index = -1 }) => ({
            camera_rtid: camera_entity.rtid,
            left: rect.left / width,
            top: rect.top / height,
            width: rect.width / width,
            height: rect.height / height,
            render_target_index,
        }));
        logger.debug("Viewports reconfigured", viewport_configs);
        this.#core.setViewports({ viewport_configs });
    }

    /**
     * Resize the renderer's frame, then the consumer to the size the renderer answers. Rejected
     * when the session ends before the renderer answers.
     */
    async #resize({ size }: { size: Vec2i }): Promise<void> {
        logger.debug("Requesting remote resize", size);
        const { size: remote_size } = await this.#core.resize({ size });

        if (remote_size[0] === size[0] && remote_size[1] === size[1]) {
            logger.debug("Remote resize acknowledged", remote_size);
        } else {
            logger.debug("Remote unchanged", remote_size);
        }

        this.#encoded_frame_consumer?.resize({ frame_dimensions: remote_size });
    }

    /**
     * The meta data of a frame, from the raw meta data the renderer sends with it. Cameras the
     * scene does not know are skipped, and so are the other clients' views of the cameras this
     * client's viewports show and control: their pose is known here first.
     */
    #convertRawFrameMetaData({ raw_frame_meta_data }: { raw_frame_meta_data: Events.RawFrameMetaData }): FrameMetaData {
        const meta_data: FrameMetaData = {
            renderer_timestamp: raw_frame_meta_data.renderer_timestamp,
            frame_counter: raw_frame_meta_data.frame_counter,
            current_client_cameras: [],
            other_clients_cameras: [],
        };

        const client_id = this.#session.client_id;
        for (const client_meta_data of raw_frame_meta_data.clients) {
            const is_current_client = client_meta_data.client_id === client_id;

            for (const { camera_rtid, ws_from_ls } of client_meta_data.viewports) {
                const camera_entity = this.#entity_registry.get({ entity_rtid: camera_rtid });
                if (!camera_entity) {
                    continue;
                }

                const frame_camera_transform = {
                    camera_entity,
                    world_from_view_matrix: ws_from_ls,
                    world_position: RemoteStream.#worldPosition(ws_from_ls),
                    world_orientation: RemoteStream.#worldQuaternion(ws_from_ls),
                };

                if (is_current_client) {
                    meta_data.current_client_cameras.push(frame_camera_transform);
                    continue;
                }

                const viewport = this.#viewports.find(v => v.camera_entity.rtid === camera_rtid);
                if (viewport?.is_camera_controlled_by_current_client) {
                    continue;
                }

                meta_data.other_clients_cameras.push({
                    ...frame_camera_transform,
                    client: this.#session.getClient(client_meta_data),
                });
            }
        }

        return meta_data;
    }

    /**
     * The multiple a frame's dimensions are rounded up to. Video encoders work on blocks of
     * pixels: a frame that is not a whole number of blocks shows artifacts. Images only need
     * multiples of 8, so a capture keeps the size asked when it is one.
     */
    static #frameSizeMultiple({ codec }: { codec: Enums.CodecType | null }): Vec2u16 {
        if (codec !== null && isImageCodec(codec)) {
            return [8, 8];
        }

        return codec === "h265" ? [64, 64] : [32, 32];
    }

    /**
     * The extent of the viewports: from the frame's origin to their furthest right and bottom
     * edges.
     */
    static #viewportsExtent({ viewports }: { viewports: ReadonlyArray<FrameViewport> }): Vec2 {
        let width = 0;
        let height = 0;
        for (const { rect } of viewports) {
            width = Math.max(width, rect.right);
            height = Math.max(height, rect.bottom);
        }
        return [width, height];
    }

    /**
     * The value rounded up to the multiple, fractions of pixels dropped first.
     */
    static #roundUp(value: number, multiple: number): number {
        const floored = Math.floor(value);
        return floored % multiple === 0 ? floored : floored + multiple - (floored % multiple);
    }

    /**
     * The packet of the raw bytes the renderer sends: 32-bit float PCM samples, stereo, 44.1 kHz,
     * one channel after the other. The samples are copied: the bytes are a view into the message,
     * possibly not aligned on 4 bytes.
     */
    static #readAudioPacket({ data }: { data: DataView }): AudioPacket {
        const channel_count = 2;
        const sample_count = Math.floor(data.byteLength / Float32Array.BYTES_PER_ELEMENT);
        const bytes = data.buffer.slice(
            data.byteOffset,
            data.byteOffset + sample_count * Float32Array.BYTES_PER_ELEMENT,
        );

        return {
            samples: new Float32Array(bytes),
            channel_count,
            sample_rate: 44100,
            sample_frame_count: Math.floor(sample_count / channel_count),
        };
    }

    /**
     * The camera's world position, from its world matrix.
     */
    static #worldPosition(world_matrix: Mat4): Vec3 {
        return [world_matrix[12], world_matrix[13], world_matrix[14]];
    }

    /**
     * The camera's world orientation, from its world matrix.
     */
    static #worldQuaternion(world_matrix: Mat4): Quat {
        const quaternion = [0, 0, 0, 0];
        const m11 = world_matrix[0];
        const m12 = world_matrix[1];
        const m13 = world_matrix[2];

        const m21 = world_matrix[4];
        const m22 = world_matrix[5];
        const m23 = world_matrix[6];

        const m31 = world_matrix[8];
        const m32 = world_matrix[9];
        const m33 = world_matrix[10];

        const trace = m11 + m22 + m33;

        if (trace > 0) {
            const s = 0.5 / Math.sqrt(trace + 1.0);
            quaternion[3] = 0.25 / s;
            quaternion[0] = (m23 - m32) * s;
            quaternion[1] = (m31 - m13) * s;
            quaternion[2] = (m12 - m21) * s;
        } else if (m11 > m22 && m11 > m33) {
            const s = 2.0 * Math.sqrt(1.0 + m11 - m22 - m33);
            quaternion[3] = (m23 - m32) / s;
            quaternion[0] = 0.25 * s;
            quaternion[1] = (m12 + m21) / s;
            quaternion[2] = (m13 + m31) / s;
        } else if (m22 > m33) {
            const s = 2.0 * Math.sqrt(1.0 + m22 - m11 - m33);
            quaternion[3] = (m31 - m13) / s;
            quaternion[0] = (m12 + m21) / s;
            quaternion[1] = 0.25 * s;
            quaternion[2] = (m23 + m32) / s;
        } else {
            const s = 2.0 * Math.sqrt(1.0 + m33 - m11 - m22);
            quaternion[3] = (m12 - m21) / s;
            quaternion[0] = (m13 + m31) / s;
            quaternion[1] = (m23 + m32) / s;
            quaternion[2] = 0.25 * s;
        }

        return quaternion as Quat;
    }
}
