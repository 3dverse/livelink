import { vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import type {
    FrameProfileConsumer,
    FrameProfileLayout,
    FrameProfileSample,
    FrameViewport,
    ImageFrameConsumer,
    Livelink,
    SessionInfo,
    UUID,
    Vec2,
} from "@3dverse/livelink-agent";
import type { Connector } from "../sources/connector";
import { createServer } from "../sources/server";
import { SessionRegistry } from "../sources/SessionRegistry";

//------------------------------------------------------------------------------
export const SCENE_ID = "00000000-0000-4000-8000-00000000cafe";
export const SESSION_ID = "00000000-0000-4000-8000-0000000005e5";
export const CLIENT_ID = "00000000-0000-4000-8000-00000000c11e";

//------------------------------------------------------------------------------
export function uuid(n: number): UUID {
    return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

//------------------------------------------------------------------------------
// An entity holding its components as plain values, with the methods the server calls.
export class FakeEntity {
    readonly id: UUID;
    readonly name: string;
    parent: FakeEntity | null = null;
    is_visible = true;
    readonly children: Array<FakeEntity> = [];
    readonly components: Record<string, unknown>;

    constructor({ id, name, components = {} }: { id: UUID; name: string; components?: Record<string, unknown> }) {
        this.id = id;
        this.name = name;
        this.components = components;
    }

    get lineage(): { value: Array<UUID> } | undefined {
        return this.components.lineage as { value: Array<UUID> } | undefined;
    }

    adopt(child: FakeEntity): FakeEntity {
        child.parent = this;
        this.children.push(child);
        return child;
    }

    // The world pose of a root entity: its local transform.
    get global_transform(): { position: Array<number>; orientation: Array<number> } {
        const local = this.components.local_transform as { position?: Array<number>; orientation?: Array<number> };
        return { position: local?.position ?? [0, 0, 0], orientation: local?.orientation ?? [0, 0, 0, 1] };
    }

    toJSON(): object {
        return { euid: { value: this.id }, ...this.components };
    }

    getChildren = vi.fn(async (): Promise<Array<FakeEntity>> => this.children);

    updateComponent = vi.fn((name: string, value: Record<string, unknown> | "default"): void => {
        this.components[name] =
            value === "default" ? { default: true } : { ...(this.components[name] as object), ...value };
    });

    deleteComponent = vi.fn((name: string): void => {
        delete this.components[name];
    });
}

//------------------------------------------------------------------------------
export class FakeScene {
    readonly entities = new Map<UUID, FakeEntity>();
    roots: Array<FakeEntity> = [];
    loaded: Promise<boolean> = Promise.resolve(true);

    add(entity: FakeEntity, parent?: FakeEntity): FakeEntity {
        this.entities.set(entity.id, entity);
        if (parent) {
            parent.adopt(entity);
        } else {
            this.roots.push(entity);
        }
        return entity;
    }

    findEntity = vi.fn(async ({ entity_uuid }: { entity_uuid: UUID }) => this.entities.get(entity_uuid) ?? null);

    findEntitiesByNames = vi.fn(async ({ entity_names }: { entity_names: Array<string> }) =>
        Array.from(this.entities.values()).filter(entity => entity_names.includes(entity.name)),
    );

    findEntitiesWithComponents = vi.fn(async ({ mandatory_components }: { mandatory_components: Array<string> }) =>
        Array.from(this.entities.values()).filter(entity =>
            mandatory_components.every(name => name in entity.components),
        ),
    );

    newEntity = vi.fn(
        async ({
            name,
            components,
            parent,
        }: {
            name: string;
            components: Record<string, unknown>;
            parent: FakeEntity | null;
        }): Promise<FakeEntity> => {
            const entity = new FakeEntity({ id: uuid(1000 + this.entities.size), name, components });
            return this.add(entity, parent ?? undefined);
        },
    );

    deleteEntities = vi.fn(async ({ entities }: { entities: Array<FakeEntity> }): Promise<void> => {
        for (const entity of entities) {
            this.entities.delete(entity.id);
        }
    });

    fireEvent = vi.fn();

    getInfo = vi.fn(async () => ({ entity_count: this.entities.size, root_entities: this.roots }));

    getSettings = vi.fn(async () => ({
        environment: { gravity: [0, -9.8, 0] },
        default_camera_transform: { position: [0, 2, 10], orientation: [0, 0, 0, 1], scale: [1, 1, 1] },
    }));

    assets_loaded: Promise<boolean> = Promise.resolve(true);

    waitForAssetsLoaded = vi.fn(() => this.assets_loaded);

    waitForSceneLoaded = vi.fn(() => this.loaded);
}

//------------------------------------------------------------------------------
export class FakeLivelink {
    readonly session: EventTarget & {
        session_id: UUID;
        scene_id: UUID;
        client_id: UUID | null;
        info: SessionInfo;
        has_been_created: boolean;
    };

    constructor(
        readonly scene: FakeScene,
        { session_id = SESSION_ID, is_transient = false }: { session_id?: UUID; is_transient?: boolean } = {},
    ) {
        this.session = Object.assign(new EventTarget(), {
            session_id,
            scene_id: SCENE_ID,
            client_id: CLIENT_ID,
            info: { session_id, scene_id: SCENE_ID, is_transient_session: is_transient, scene_name: "Test scene" },
            has_been_created: false,
        });
    }

    // The streaming calls in the order made, and the frame layouts given.
    readonly calls: Array<string> = [];
    readonly layouts: Array<{ viewports: ReadonlyArray<FrameViewport>; size?: Vec2 }> = [];
    consumer: ImageFrameConsumer | null = null;

    // Whether a frame request is answered, and the frames answered so far.
    answers_frames = true;
    frame_counter = 0;

    setFrameLayout = vi.fn((layout: { viewports: ReadonlyArray<FrameViewport>; size?: Vec2 }): [number, number] => {
        this.calls.push("setFrameLayout");
        this.layouts.push(layout);
        const [width, height] = layout.size ?? [layout.viewports[0].rect.width, layout.viewports[0].rect.height];
        return [Math.ceil(width / 8) * 8, Math.ceil(height / 8) * 8];
    });

    codec = "image" as const;

    configureRemoteServer = vi.fn(async ({ codec }: { codec: "image" }) => {
        this.calls.push(`configureRemoteServer:${codec}`);
        this.codec = codec;
        return { codec };
    });

    setEncodedFrameConsumer = vi.fn(
        async ({ encoded_frame_consumer }: { encoded_frame_consumer: ImageFrameConsumer }): Promise<void> => {
            this.calls.push("setEncodedFrameConsumer");
            this.consumer = await encoded_frame_consumer.configure({ codec: this.codec, frame_dimensions: [64, 64] });
        },
    );

    startStreaming = vi.fn((): void => {
        this.calls.push("startStreaming");
    });

    // The frame starts with the first bytes of its format.
    requestFrame = vi.fn(async ({ image_format }: { image_format: string }): Promise<void> => {
        if (!this.answers_frames) {
            return;
        }
        const frame_counter = ++this.frame_counter;
        this.#sendProfile({ frame_counter });
        const signature = image_format === "png" ? [0x89, 0x50, 0x4e, 0x47] : [0xff, 0xd8];
        queueMicrotask(() =>
            this.consumer!.consumeEncodedFrame({
                encoded_frame: {
                    video_stream: new DataView(new Uint8Array([...signature, frame_counter]).buffer),
                    meta_data: {
                        renderer_timestamp: 0,
                        frame_counter,
                        current_client_cameras: [],
                        other_clients_cameras: [],
                    },
                },
            }),
        );
    });

    // The renderer's profile: the layouts it sends, each from a frame on, and the sample of a frame.
    // It sends them while there is a consumer, a layout first.
    profile: {
        layouts: Array<{ from_frame: number; layout: FrameProfileLayout }>;
        sampleOf: (frame_counter: number) => FrameProfileSample | null;
    } | null = null;
    profile_consumer: FrameProfileConsumer | null = null;
    readonly profile_consumers: Array<FrameProfileConsumer | null> = [];
    #layout_sent: FrameProfileLayout | null = null;

    setFrameProfileConsumer = vi.fn(
        ({ frame_profile_consumer }: { frame_profile_consumer: FrameProfileConsumer | null }): void => {
            this.profile_consumers.push(frame_profile_consumer);
            this.profile_consumer = frame_profile_consumer;
            this.#layout_sent = null;
        },
    );

    #sendProfile({ frame_counter }: { frame_counter: number }): void {
        if (!this.profile || !this.profile_consumer) {
            return;
        }
        const layout = this.profile.layouts.filter(({ from_frame }) => from_frame <= frame_counter).at(-1)?.layout;
        if (layout && layout !== this.#layout_sent) {
            this.#layout_sent = layout;
            this.profile_consumer.consumeFrameProfileLayout({ layout });
        }
        const sample = this.profile.sampleOf(frame_counter);
        if (sample) {
            this.profile_consumer.consumeFrameProfileSample({ sample });
        }
    }

    // What the renderer finds through a camera: nothing, unless a test says otherwise.
    castScreenSpaceRay = vi.fn(
        async (_query: {
            camera_entity: unknown;
            screen_position: Vec2;
        }): Promise<{ entity: FakeEntity | null; world_position: Array<number>; world_normal: Array<number> } | null> =>
            null,
    );

    disconnect = vi.fn(async (): Promise<void> => {});

    // A disconnection initiated by the server.
    dropConnection(): void {
        this.session.dispatchEvent(new Event("on-disconnected"));
    }
}

//------------------------------------------------------------------------------
export function asLivelink(livelink: FakeLivelink): Livelink {
    return livelink as unknown as Livelink;
}

//------------------------------------------------------------------------------
export type Harness = {
    client: Client;
    sessions: SessionRegistry;
    connector: { [K in keyof Connector]: ReturnType<typeof vi.fn> };
    call: (name: string, args: Record<string, unknown>) => Promise<CallToolResult>;
    callJson: (name: string, args: Record<string, unknown>) => Promise<unknown>;
};

// A server over a fake connector joining `livelink`, and an MCP client connected to it.
export async function makeHarness({
    livelink,
    timeout_ms = 1000,
}: {
    livelink: FakeLivelink;
    timeout_ms?: number;
}): Promise<Harness> {
    const connector = {
        listSessions: vi.fn(async (): Promise<Array<SessionInfo>> => [livelink.session.info]),
        join: vi.fn(async () => asLivelink(livelink)),
        start: vi.fn(async () => asLivelink(livelink)),
    };
    const sessions = new SessionRegistry({
        connector: connector as unknown as Connector,
        timeout_ms,
        join_timeout_ms: timeout_ms,
        broadcast_wait_ms: 0,
        profile_wait_ms: 20,
    });
    const server = createServer({ sessions, version: "0.0.0-test" });

    const [client_transport, server_transport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "0.0.0" });
    await Promise.all([server.connect(server_transport), client.connect(client_transport)]);

    const call = async (name: string, args: Record<string, unknown>): Promise<CallToolResult> =>
        (await client.callTool({ name, arguments: args })) as CallToolResult;

    const callJson = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
        const result = await call(name, args);
        if (result.isError) {
            throw new Error(`${name} failed: ${textOf(result)}`);
        }
        return JSON.parse(textOf(result));
    };

    return { client, sessions, connector, call, callJson };
}

//------------------------------------------------------------------------------
export function textOf(result: CallToolResult): string {
    return result.content.map(item => (item.type === "text" ? item.text : "")).join("");
}
