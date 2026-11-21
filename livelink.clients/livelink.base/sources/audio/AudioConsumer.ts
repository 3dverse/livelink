//------------------------------------------------------------------------------
import type { AudioPacket } from "./AudioPacket";

/**
 * Whatever consumes the audio the renderer streams: a player, a recorder...
 *
 * Set it with {@link LivelinkBase.setAudioConsumer}.
 *
 * @category Audio
 */
export interface AudioConsumer {
    /**
     * Consume a packet. Called as soon as it is received.
     *
     * @param params
     * @param params.audio_packet - The packet
     */
    consumeAudioPacket({ audio_packet }: { audio_packet: AudioPacket }): void;

    /**
     * Release any resources used by the consumer. Called when the Livelink instance disconnects.
     */
    release(): void;
}
