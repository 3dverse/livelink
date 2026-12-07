//------------------------------------------------------------------------------
import type { Enums, Vec2i } from "@3dverse/livelink.core";

//------------------------------------------------------------------------------
import type { EncodedFrame } from "./EncodedFrame";
import type { FrameMetaData } from "./FrameMetaData";

/**
 * A base class for consuming encoded frames.
 *
 * ```mermaid
 * flowchart LR
 *   A(Renderer) -->|Network Packet| B(Core)
 *   B -->|Encoded Frame| C(EncodedFrameConsumer)
 *   style C fill:#191,stroke:#333,stroke-width:4px
 * ```
 *
 * This class can be extended to create custom encoded frame consumers: a decoder drawing the
 * frames, or a consumer embedding them in a video container format like MP4.
 *
 * @category Streaming
 */
export abstract class EncodedFrameConsumer {
    /**
     * Configure the consumer with the codec and frame dimensions.
     *
     * This method replaces the constructor to allow for async initialization.
     *
     * This method should be called before any frames are consumed.
     *
     * The consumer should be ready to consume frames after this method is called.
     *
     * @param params
     * @param params.codec - The codec used to encode the frames
     * @param params.frame_dimensions - The dimensions of the frame
     *
     * @returns Must return a promise to `this` so that the method can be chained to the constructor:
     * ```typescript
     * const consumer = new MyConsumer().configure({ codec, frame_dimensions });
     * ```
     */
    abstract configure({
        codec,
        frame_dimensions,
    }: {
        codec: Enums.CodecType;
        frame_dimensions: Vec2i;
    }): Promise<EncodedFrameConsumer>;

    /**
     * Resize the consumer with the new frame dimensions.
     *
     * @param params
     * @param params.frame_dimensions - The new frame dimensions
     */
    abstract resize({ frame_dimensions }: { frame_dimensions: Vec2i }): void;

    /**
     * Release any resources used by the consumer.
     */
    abstract release(): void;

    /**
     * Consume an encoded frame. Called as soon as a frame is received.
     *
     * @param params
     * @param params.encoded_frame - The encoded frame data
     */
    abstract consumeEncodedFrame({ encoded_frame }: { encoded_frame: EncodedFrame }): void;

    /**
     * Must be called by the implementation when the frame is presented (decoded and shown,
     * captured…), to move the other clients' cameras to their pose in that frame.
     *
     * @param params
     * @param params.meta_data - The meta data of the presented frame
     */
    protected _onFramePresented({ meta_data }: { meta_data: FrameMetaData }): void {
        for (const { camera_entity, world_position, world_orientation, client } of meta_data.other_clients_cameras) {
            camera_entity._setGlobalTransform({
                global_transform: { position: world_position, orientation: world_orientation },
                emitter: client,
            });
        }
    }
}
