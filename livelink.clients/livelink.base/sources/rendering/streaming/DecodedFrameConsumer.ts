//------------------------------------------------------------------------------
import type { DecodedFrame } from "./DecodedFrame";

/**
 * The interface for consuming decoded frames.
 *
 * ```mermaid
 * flowchart LR
 *   A(Renderer) -->|Network Packet| B(Core)
 *   B -->|Encoded Frame| C(Decoder)
 *   C -->|Decoded Frame| D(DecodedFrameConsumer)
 *   style D fill:#191,stroke:#333,stroke-width:4px
 * ```
 *
 * A {@link FrameDecoder} hands each frame it decodes to a decoded frame consumer, through
 * `consumeDecodedFrame`.
 *
 * @typeParam Pixels - What the decoded pixels are held in, as the decoder gives them.
 *
 * @category Streaming
 */
export interface DecodedFrameConsumer<Pixels> {
    /**
     * Consume a decoded frame.
     *
     * This method is called as soon as a frame is decoded.
     *
     * @param params
     * @param params.decoded_frame - The decoded frame data
     */
    consumeDecodedFrame({ decoded_frame }: { decoded_frame: DecodedFrame<Pixels> }): void;
}
