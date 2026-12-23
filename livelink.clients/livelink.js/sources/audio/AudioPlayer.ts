//------------------------------------------------------------------------------
import type { AudioConsumer } from "@livelink.base/audio/AudioConsumer";
import type { AudioPacket } from "@livelink.base/audio/AudioPacket";

/**
 * Plays the audio the renderer streams, through Web Audio. Set it with
 * {@link Livelink.setAudioConsumer} to hear the scene: no audio is played otherwise.
 *
 * The audio output is opened at the first packet received.
 *
 * @category Streaming
 */
export class AudioPlayer implements AudioConsumer {
    /**
     * The sample rate the renderer streams at, which the audio context runs at.
     */
    readonly #sample_rate = 44100 as const;

    /**
     *
     */
    readonly #global_volume = 1.0 as const;

    /**
     *
     */
    #audio_context: AudioContext | null = null;

    /**
     *
     */
    #next_start_time = 0;

    /**
     * Close the audio output, if one was opened.
     */
    release(): void {
        this.#audio_context?.close();
        this.#audio_context = null;
    }

    /**
     * Schedules the packet right after the previous one.
     */
    consumeAudioPacket({ audio_packet }: { audio_packet: AudioPacket }): void {
        const { sample_frame_count, sample_rate } = audio_packet;
        const audio_context = this.#openAudioContext();
        const source = audio_context.createBufferSource();
        source.buffer = this.#getBuffer({ audio_context, audio_packet });
        source.connect(audio_context.destination);

        if (this.#next_start_time <= audio_context.currentTime) {
            // The first time the source will play, it will play a buffer later to allow for
            // that maximum unexpected latency.
            this.#next_start_time = 0.1 + audio_context.currentTime + sample_frame_count / sample_rate;
        }

        source.start(this.#next_start_time);
        this.#next_start_time += sample_frame_count / sample_rate;
    }

    /**
     *
     */
    #openAudioContext(): AudioContext {
        this.#audio_context ??= new AudioContext({ sampleRate: this.#sample_rate, latencyHint: "interactive" });
        return this.#audio_context;
    }

    /**
     *
     */
    #getBuffer({
        audio_context,
        audio_packet,
    }: {
        audio_context: AudioContext;
        audio_packet: AudioPacket;
    }): AudioBuffer {
        const { samples, channel_count, sample_frame_count, sample_rate } = audio_packet;
        const buffer = audio_context.createBuffer(channel_count, sample_frame_count, sample_rate);
        for (let channel = 0; channel < channel_count; channel++) {
            const channelData = buffer.getChannelData(channel);
            for (let j = 0; j < sample_frame_count; j++) {
                channelData[j] = samples[channel * sample_frame_count + j] * this.#global_volume;
            }
        }
        return buffer;
    }
}
