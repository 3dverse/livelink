import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Commands, UUID, Vec2i } from "@3dverse/livelink.core";
import type { AudioConsumer } from "@livelink.base/audio/AudioConsumer";
import type { AudioPacket } from "@livelink.base/audio/AudioPacket";
import { AudioPlayer } from "../../sources/audio/AudioPlayer";
import { Livelink } from "../../sources/Livelink";
import { Session } from "../../sources/session/Session";

const FRAME_SIZE: Vec2i = [128, 64];
const BYTES_PER_SAMPLE = 4;

class FakeCore extends EventTarget {
    static instance: FakeCore;

    constructor() {
        super();
        FakeCore.instance = this;
    }

    async configureClient({ client_config }: { client_config: Commands.ClientConfig }): Promise<unknown> {
        return { codec: client_config.encoder_config.codec };
    }
    async resize({ size }: { size: Vec2i }): Promise<{ size: Vec2i }> {
        return { size };
    }
    setViewports(): void {}
    resume(): void {}
    suspend(): void {}
    async updateEntities(): Promise<void> {}
    async updateSceneSettings(): Promise<void> {}
    sendInputState(): void {}
    async disconnect(): Promise<void> {}
}

vi.mock("@3dverse/livelink.core", async importOriginal => ({
    ...(await importOriginal<typeof import("@3dverse/livelink.core")>()),
    DynamicLoader: {
        get Core(): unknown {
            return FakeCore;
        },
    },
}));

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

class RecordingAudioConsumer implements AudioConsumer {
    packets: Array<AudioPacket> = [];

    consumeAudioPacket({ audio_packet }: { audio_packet: AudioPacket }): void {
        this.packets.push(audio_packet);
    }
    release(): void {}
}

const LivelinkClass = Livelink as unknown as new (params: { session: Session }) => Livelink;

let livelink: Livelink;

function receiveAudio(samples: Array<number>): void {
    const packet = new DataView(new ArrayBuffer(samples.length * BYTES_PER_SAMPLE));
    samples.forEach((sample, index) => packet.setFloat32(index * BYTES_PER_SAMPLE, sample, true));
    FakeCore.instance.dispatchEvent(Object.assign(new Event("on-audio-received"), { packet }));
}

async function configure(): Promise<void> {
    livelink.setFrameLayout({ viewports: [], size: FRAME_SIZE });
    await livelink.configureRemoteServer({ codec: "image" });
}

beforeEach(() => {
    FakeAudioContext.opened = [];
    vi.stubGlobal("AudioContext", FakeAudioContext);

    const session = Session.createFromInfo({
        session_info: { session_id: "s1" as UUID, scene_id: "scene" as UUID, is_transient_session: false },
        token: "token",
    });
    session.client_id = "00000000-0000-4000-8000-000000000001" as UUID;
    livelink = new LivelinkClass({ session });
});

afterEach(async () => {
    await livelink.disconnect();
    vi.unstubAllGlobals();
});

describe("the audio of a streaming client", () => {
    it("is not played unless the application asks for it", async () => {
        await configure();

        livelink.startStreaming();
        receiveAudio([0.5, -0.5]);

        expect(FakeAudioContext.opened).toHaveLength(0);
    });

    it("goes to the consumer the application set before streaming", async () => {
        const consumer = new RecordingAudioConsumer();
        await configure();
        livelink.setAudioConsumer({ audio_consumer: consumer });

        livelink.startStreaming();
        receiveAudio([0.5, -0.5]);

        expect(consumer.packets).toHaveLength(1);
        expect(FakeAudioContext.opened).toHaveLength(0);
    });

    it("is played by the player the application sets", async () => {
        await configure();
        livelink.setAudioConsumer({ audio_consumer: new AudioPlayer() });

        livelink.startStreaming();
        expect(FakeAudioContext.opened).toHaveLength(0);
        receiveAudio([0.5, -0.5]);

        expect(FakeAudioContext.opened).toHaveLength(1);
    });
});
