/**
 * A packet of the audio the renderer streams: 32-bit float PCM samples.
 *
 * @category Audio
 */
export type AudioPacket = {
    /**
     * The samples, one channel after the other: `sample_frame_count` samples of the first channel,
     * then of the second... A copy, which the consumer may keep.
     */
    samples: Float32Array;

    /**
     * The number of channels.
     */
    channel_count: number;

    /**
     * The number of samples per second, per channel.
     */
    sample_rate: number;

    /**
     * The number of samples per channel.
     */
    sample_frame_count: number;
};
