//------------------------------------------------------------------------------
import { EncodedFrameConsumer } from "./EncodedFrameConsumer";
import type { DecodedFrame } from "./DecodedFrame";
import type { DecodedFrameConsumer } from "./DecodedFrameConsumer";

/**
 * A base class for encoded frame consumers that decode the frames and hand them to a
 * {@link DecodedFrameConsumer}.
 *
 * ```mermaid
 * flowchart LR
 *   A(Renderer) -->|Network Packet| B(Core)
 *   B -->|Encoded Frame| C(FrameDecoder)
 *   C -->|Decoded Frame| D(DecodedFrameConsumer)
 *   style C fill:#191,stroke:#333,stroke-width:4px
 * ```
 *
 * @typeParam Pixels - What the decoded pixels are held in, as the decoder gives them.
 *
 * @category Streaming
 */
export abstract class FrameDecoder<Pixels> extends EncodedFrameConsumer {
    /**
     * The consumer the decoded frames go to.
     */
    readonly #decoded_frame_consumer: DecodedFrameConsumer<Pixels>;

    /**
     * Create a new frame decoder.
     *
     * @param params
     * @param params.decoded_frame_consumer - The decoded frame consumer that will receive the decoded frames
     */
    constructor({ decoded_frame_consumer }: { decoded_frame_consumer: DecodedFrameConsumer<Pixels> }) {
        super();
        this.#decoded_frame_consumer = decoded_frame_consumer;
    }

    /**
     * Must be called by the implementation as soon as a frame is decoded: moves the other clients'
     * cameras to their pose in that frame, then hands the frame to the decoded frame consumer.
     *
     * @param params
     * @param params.decoded_frame - The decoded frame
     */
    protected _onFrameDecoded({ decoded_frame }: { decoded_frame: DecodedFrame<Pixels> }): void {
        this._onFramePresented({ meta_data: decoded_frame.meta_data });
        this.#decoded_frame_consumer.consumeDecodedFrame({ decoded_frame });
    }
}
