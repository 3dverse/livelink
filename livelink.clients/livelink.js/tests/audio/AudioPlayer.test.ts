import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AudioPlayer } from "../../sources/audio/AudioPlayer";
import type { AudioPacket } from "@livelink.base/audio/AudioPacket";

const SAMPLE_FRAME_COUNT = 4;

const audio_packet: AudioPacket = {
    samples: new Float32Array(SAMPLE_FRAME_COUNT),
    channel_count: 1,
    sample_frame_count: SAMPLE_FRAME_COUNT,
    sample_rate: 44100,
} as AudioPacket;

class FakeAudioContext {
    static opened: FakeAudioContext[] = [];

    readonly currentTime = 0;
    readonly destination = {};
    readonly close = vi.fn();

    constructor() {
        FakeAudioContext.opened.push(this);
    }

    createBufferSource(): object {
        return { buffer: null, connect: vi.fn(), start: vi.fn() };
    }

    createBuffer(_channel_count: number, sample_frame_count: number): object {
        return { getChannelData: (): Float32Array => new Float32Array(sample_frame_count) };
    }
}

describe("AudioPlayer", () => {
    beforeEach(() => {
        FakeAudioContext.opened = [];
        vi.stubGlobal("AudioContext", FakeAudioContext);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("opens no audio output before the first packet", () => {
        new AudioPlayer();

        expect(FakeAudioContext.opened).toHaveLength(0);
    });

    it("opens a single audio output for the packets it plays", () => {
        const player = new AudioPlayer();

        player.consumeAudioPacket({ audio_packet });
        player.consumeAudioPacket({ audio_packet });

        expect(FakeAudioContext.opened).toHaveLength(1);
    });

    it("releases without having opened an audio output", () => {
        const player = new AudioPlayer();

        expect(() => player.release()).not.toThrow();
        expect(FakeAudioContext.opened).toHaveLength(0);
    });

    it("closes the audio output it opened when released", () => {
        const player = new AudioPlayer();
        player.consumeAudioPacket({ audio_packet });

        player.release();

        expect(FakeAudioContext.opened[0].close).toHaveBeenCalledTimes(1);
    });
});
