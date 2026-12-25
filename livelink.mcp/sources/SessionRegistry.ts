//------------------------------------------------------------------------------
import type { CapturedFrame, Entity, Livelink, UUID, Vec2u16, Vec3 } from "@3dverse/livelink-agent";

//------------------------------------------------------------------------------
import { ClientFrame, type FrameRequest } from "./ClientFrame";
import type { Connector } from "./connector";
import { DeadlineError, withDeadline } from "./deadline";
import { ClientFrameProfiler, type ProfileStatistics } from "./FrameProfiler";

/**
 * The captures a profile makes at most for each frame it is to measure: the renderer measures a
 * frame without its GPU's work when it reads none in time.
 */
const MAX_CAPTURES_PER_PROFILED_FRAME = 2;

/**
 * The captures after which a renderer that sent no profile is taken as sending none.
 */
const CAPTURES_WITHOUT_PROFILE = 3;

/**
 * A session the server is connected to.
 */
type SessionRecord = {
    livelink: Livelink;

    /**
     * The frame the client renders.
     */
    frame: ClientFrame;

    /**
     * The tail of the operations that must not overlap in this session (see {@link SessionRegistry.exclusive}).
     */
    queue: Promise<unknown>;

    /**
     * Whether the frames are being profiled, which they are one profile at a time.
     */
    is_profiling: boolean;

    detachListeners: () => void;
};

/**
 * What the agent is told about a session once connected.
 */
export type ConnectedSession = {
    session_id: UUID;
    scene_id: UUID;
    scene_name: string | null;
    is_transient: boolean;
    has_been_created: boolean;
    scene_loaded: boolean;

    /**
     * The client's camera, which renders the frame.
     */
    camera_entity_id: UUID;

    /**
     * The frame's dimensions in pixels.
     */
    frame_dimensions: Vec2u16;
};

/**
 * A frame captured, and whether the scene's assets had finished loading.
 */
export type Capture = { frame: CapturedFrame; camera_entity: Entity; assets_loaded: boolean };

/**
 * What the renderer spent on the frames of the client, and whether the scene's assets had finished
 * loading.
 */
export type ProfiledFrames = ProfileStatistics & { assets_loaded: boolean };

/**
 * What a pixel of the images shows: the entity hit, null for one this client does not know, and
 * the point hit and the surface's normal there, in world space.
 */
export type Picked = { entity: Entity | null; world_position: Vec3; world_normal: Vec3 };

/**
 * The sessions the server is connected to, keyed by session id.
 *
 * Every call into a session runs against a deadline, because the core never settles a connection
 * that fails nor a request left open by a disconnection.
 */
export class SessionRegistry {
    readonly #connector: Connector;
    readonly #timeout_ms: number;
    readonly #join_timeout_ms: number;
    readonly #broadcast_wait_ms: number;
    readonly #profile_wait_ms: number;
    readonly #records = new Map<UUID, SessionRecord>();

    /**
     * The joins in flight, so that joining a session being joined waits for that join rather than
     * connecting a second time.
     */
    readonly #joining = new Map<UUID, Promise<ConnectedSession>>();

    /**
     * @param params.broadcast_wait_ms - How long leaving waits for pending changes to be broadcast:
     * a little more than the update loop's default broadcast period of one second.
     * @param params.profile_wait_ms - How long a profile waits for what the renderer measured of a
     * frame, which arrives apart from the frame's image.
     */
    constructor({
        connector,
        timeout_ms,
        join_timeout_ms,
        broadcast_wait_ms = 1100,
        profile_wait_ms = 500,
    }: {
        connector: Connector;
        timeout_ms: number;
        join_timeout_ms: number;
        broadcast_wait_ms?: number;
        profile_wait_ms?: number;
    }) {
        this.#connector = connector;
        this.#timeout_ms = timeout_ms;
        this.#join_timeout_ms = join_timeout_ms;
        this.#broadcast_wait_ms = broadcast_wait_ms;
        this.#profile_wait_ms = profile_wait_ms;
    }

    /**
     * The ids of the sessions the server is connected to.
     */
    get session_ids(): Array<UUID> {
        return Array.from(this.#records.keys());
    }

    /**
     * List the running sessions of a scene.
     */
    listSessions({ scene_id }: { scene_id: UUID }): ReturnType<Connector["listSessions"]> {
        return withDeadline({
            promise: this.#connector.listSessions({ scene_id }),
            ms: this.#timeout_ms,
            what: `Listing the sessions of scene ${scene_id}`,
        });
    }

    /**
     * Join a running session, with the frame its client renders. Joining one already joined
     * answers it as it is, its frame included, and joining one being joined answers that join.
     */
    async join({ session_id, frame }: { session_id: UUID; frame: FrameRequest }): Promise<ConnectedSession> {
        const existing = this.#records.get(session_id);
        if (existing) {
            return { ...this.#describe(existing), scene_loaded: await this.#waitForScene(existing) };
        }

        const joining = this.#joining.get(session_id);
        if (joining) {
            return await joining;
        }

        const join = this.#connect({ session_id, frame }).finally(() => this.#joining.delete(session_id));
        this.#joining.set(session_id, join);
        return await join;
    }

    /**
     * Connect to a running session, and register it.
     */
    async #connect({ session_id, frame }: { session_id: UUID; frame: FrameRequest }): Promise<ConnectedSession> {
        const livelink = await withDeadline({
            promise: this.#connector.join({ session_id }),
            ms: this.#join_timeout_ms,
            what: `Joining session ${session_id}`,
            onLate: late => void late.disconnect(),
        });
        return this.#attach({ livelink, frame });
    }

    /**
     * Start a new session of a scene and join it, with the frame its client renders.
     */
    async start({
        scene_id,
        is_transient,
        frame,
    }: {
        scene_id: UUID;
        is_transient: boolean;
        frame: FrameRequest;
    }): Promise<ConnectedSession> {
        const livelink = await withDeadline({
            promise: this.#connector.start({ scene_id, is_transient }),
            ms: this.#join_timeout_ms,
            what: `Starting a session of scene ${scene_id}`,
            onLate: late => void late.disconnect(),
        });
        return this.#attach({ livelink, frame });
    }

    /**
     * Capture the frame of a joined session, once the scene's assets are loaded or the deadline
     * passed. Captures of a session run one at a time.
     */
    async capture({ session_id, keeps_alpha }: { session_id: UUID; keeps_alpha: boolean }): Promise<Capture> {
        const record = this.#records.get(session_id);
        if (!record) {
            throw notJoined({ session_id });
        }

        const assets_loaded = await withDeadline({
            promise: record.livelink.scene.waitForAssetsLoaded(),
            ms: this.#timeout_ms,
            what: "Loading the assets",
        }).catch(() => false);
        const frame = await record.frame.capture({ keeps_alpha, timeout_ms: this.#timeout_ms });
        return { frame, camera_entity: record.frame.camera_entity, assets_loaded };
    }

    /**
     * Measure what the renderer spends on the frames of a joined session's client: capture frames
     * with the renderer's profile on, until enough are measured, the first ones left out.
     *
     * @throws If the session is already being profiled, or if the renderer does not measure the
     * frames asked.
     */
    async profile({
        session_id,
        frame_count,
        skip_frame_count,
    }: {
        session_id: UUID;
        frame_count: number;
        skip_frame_count: number;
    }): Promise<ProfiledFrames> {
        const record = this.#records.get(session_id);
        if (!record) {
            throw notJoined({ session_id });
        }
        if (record.is_profiling) {
            throw new Error(`Session ${session_id} is already being profiled: wait for that profile.`);
        }
        const { client_id } = record.livelink.session;
        if (client_id === null) {
            throw notJoined({ session_id });
        }

        record.is_profiling = true;
        const profiler = new ClientFrameProfiler({ client_id });
        const wanted_frame_count = skip_frame_count + frame_count;
        let capture_count = 0;
        try {
            const assets_loaded = await withDeadline({
                promise: record.livelink.scene.waitForAssetsLoaded(),
                ms: this.#timeout_ms,
                what: "Loading the assets",
            }).catch(() => false);

            record.livelink.setFrameProfileConsumer({ frame_profile_consumer: profiler });
            const max_capture_count = wanted_frame_count * MAX_CAPTURES_PER_PROFILED_FRAME;
            while (profiler.frame_count < wanted_frame_count && capture_count < max_capture_count) {
                if (capture_count >= CAPTURES_WITHOUT_PROFILE && !profiler.has_received_frame) {
                    throw new Error(
                        "The renderer sent no frame profile: the renderer, or the gateway it is reached " +
                            "through, may be too old to profile frames.",
                    );
                }
                const frameProfiled = profiler.expectFrame({ timeout_ms: this.#profile_wait_ms });
                await record.frame.capture({ keeps_alpha: false, timeout_ms: this.#timeout_ms });
                capture_count++;
                await frameProfiled();
            }

            if (profiler.frame_count < wanted_frame_count) {
                throw new Error(
                    `The renderer measured ${profiler.frame_count} of the ${wanted_frame_count} frames to ` +
                        `measure in ${capture_count} captures.`,
                );
            }
            return { ...profiler.statistics({ skip_frame_count }), assets_loaded };
        } finally {
            record.is_profiling = false;
            if (this.#records.get(session_id) === record) {
                record.livelink.setFrameProfileConsumer({ frame_profile_consumer: null });
            }
        }
    }

    /**
     * Leave a session. Leaving one not joined does nothing.
     *
     * Changes are saved by a broadcast running once per second, and disconnecting drops what was
     * not broadcast yet: the session is left after the next broadcast.
     */
    async leave({ session_id }: { session_id: UUID }): Promise<void> {
        const record = this.#records.get(session_id);
        if (!record) {
            return;
        }

        this.#records.delete(session_id);
        record.detachListeners();
        await new Promise(resolve => setTimeout(resolve, this.#broadcast_wait_ms));
        await withDeadline({
            promise: record.livelink.disconnect(),
            ms: this.#timeout_ms,
            what: `Leaving session ${session_id}`,
        });
    }

    /**
     * Leave every session, reporting failures without stopping at them.
     */
    async leaveAll(): Promise<void> {
        const results = await Promise.allSettled(this.session_ids.map(session_id => this.leave({ session_id })));
        for (const result of results) {
            if (result.status === "rejected") {
                console.error("[livelink-mcp] Failed to leave a session:", result.reason);
            }
        }
    }

    /**
     * The livelink of a joined session.
     *
     * @throws If the session is not joined.
     */
    get({ session_id }: { session_id: UUID }): Livelink {
        const record = this.#records.get(session_id);
        if (!record) {
            throw notJoined({ session_id });
        }
        return record.livelink;
    }

    /**
     * What the client's camera shows at a pixel of its images, the renderer casting a ray through
     * the pixel's center from the camera's current pose. Null when the ray hits nothing.
     *
     * @throws If the pixel is outside the images.
     */
    pick({ session_id, x, y }: { session_id: UUID; x: number; y: number }): Promise<Picked | null> {
        const record = this.#records.get(session_id);
        if (!record) {
            throw notJoined({ session_id });
        }

        const [width, height] = record.frame.frame_dimensions;
        if (x >= width || y >= height) {
            throw new Error(`Pixel (${x}, ${y}) is outside the images, which are ${width}x${height}.`);
        }

        const { camera_entity } = record.frame;
        return this.run({
            session_id,
            what: `Picking the pixel (${x}, ${y})`,
            operation: livelink =>
                livelink.castScreenSpaceRay({
                    camera_entity,
                    screen_position: [(x + 0.5) / width, (y + 0.5) / height],
                }),
        });
    }

    /**
     * The camera of a joined session's client, which renders its frame.
     *
     * @throws If the session is not joined.
     */
    clientCamera({ session_id }: { session_id: UUID }): Entity {
        const record = this.#records.get(session_id);
        if (!record) {
            throw notJoined({ session_id });
        }
        return record.frame.camera_entity;
    }

    /**
     * Run an operation on a joined session against the deadline.
     */
    run<T>({
        session_id,
        what,
        operation,
    }: {
        session_id: UUID;
        what: string;
        operation: (livelink: Livelink) => Promise<T>;
    }): Promise<T> {
        const livelink = this.get({ session_id });
        return withDeadline({ promise: operation(livelink), ms: this.#timeout_ms, what });
    }

    /**
     * Run an operation that must not overlap with another of the same session: entity creations and
     * deletions.
     *
     * The core answers creations in order, and an answer that never comes leaves every later
     * creation receiving its predecessor's entity. A creation or deletion that misses its deadline
     * therefore drops the session: the agent has to join it again to start from a clean state.
     */
    exclusive<T>({
        session_id,
        what,
        operation,
    }: {
        session_id: UUID;
        what: string;
        operation: (livelink: Livelink) => Promise<T>;
    }): Promise<T> {
        const record = this.#records.get(session_id);
        if (!record) {
            throw notJoined({ session_id });
        }

        const result = record.queue.then(() =>
            this.run({ session_id, what, operation }).catch(async (error: unknown) => {
                if (error instanceof DeadlineError) {
                    await this.leave({ session_id }).catch(() => {});
                    throw new Error(
                        `${error.message} The session was left, because the answers of later requests could be ` +
                            `mismatched: join it again before continuing.`,
                    );
                }
                throw error;
            }),
        );
        record.queue = result.catch(() => {});
        return result;
    }

    /**
     * Find an entity of a joined session by its id.
     *
     * @throws If the entity is not found.
     */
    async findEntity({
        session_id,
        entity_id,
        linkage,
    }: {
        session_id: UUID;
        entity_id: UUID;
        linkage?: Array<UUID>;
    }): Promise<Entity> {
        const entity = await this.run({
            session_id,
            what: `Finding entity ${entity_id}`,
            operation: livelink => livelink.scene.findEntity({ entity_uuid: entity_id, linkage }),
        });
        if (!entity) {
            throw new Error(`No entity ${entity_id} in session ${session_id}.`);
        }
        return entity;
    }

    /**
     * Set up the frame of a connected livelink, which also starts the loop sending entity changes,
     * register it, and wait for the scene to load, within the deadline. A livelink whose frame cannot
     * be set up is disconnected: a client is never used without its frame.
     */
    async #attach({
        livelink,
        frame: request,
    }: {
        livelink: Livelink;
        frame: FrameRequest;
    }): Promise<ConnectedSession> {
        const { session } = livelink;
        const { session_id } = session;

        // Listened to first: a disconnection while the frame is set up fails the join.
        let disconnected = false;
        const onDisconnected = (): void => {
            disconnected = true;
            if (this.#records.get(session_id)?.livelink === livelink) {
                this.#records.delete(session_id);
                console.error(`[livelink-mcp] Session ${session_id} was disconnected.`);
            }
        };
        session.addEventListener("on-disconnected", onDisconnected);

        let frame: ClientFrame;
        try {
            frame = await withDeadline({
                promise: ClientFrame.setUp({ livelink, request }),
                ms: this.#timeout_ms,
                what: `Setting up the frame of session ${session_id}`,
            });
            if (disconnected) {
                throw new Error(`Session ${session_id} was disconnected while joining.`);
            }
        } catch (error) {
            session.removeEventListener("on-disconnected", onDisconnected);
            await livelink.disconnect().catch(() => {});
            throw error;
        }

        const record: SessionRecord = {
            livelink,
            frame,
            queue: Promise.resolve(),
            is_profiling: false,
            detachListeners: () => session.removeEventListener("on-disconnected", onDisconnected),
        };
        this.#records.set(session_id, record);

        return { ...this.#describe(record), scene_loaded: await this.#waitForScene(record) };
    }

    /**
     * Whether the scene finished loading within the deadline. Entities of referenced scenes can only
     * be found once loaded. A scene whose references the token cannot read never reports loaded:
     * the session stays usable, so this is reported rather than failed.
     */
    #waitForScene({ livelink }: { livelink: Livelink }): Promise<boolean> {
        return withDeadline({
            promise: livelink.scene.waitForSceneLoaded(),
            ms: this.#timeout_ms,
            what: "Loading the scene",
        }).catch(() => false);
    }

    /**
     *
     */
    #describe({ livelink, frame }: SessionRecord): Omit<ConnectedSession, "scene_loaded"> {
        const { session } = livelink;
        return {
            session_id: session.session_id,
            scene_id: session.scene_id,
            scene_name: session.info.scene_name ?? null,
            is_transient: session.info.is_transient_session,
            has_been_created: session.has_been_created,
            camera_entity_id: frame.camera_entity.id,
            frame_dimensions: frame.frame_dimensions,
        };
    }
}

/**
 *
 */
function notJoined({ session_id }: { session_id: UUID }): Error {
    return new Error(`Session ${session_id} is not joined: join it first with join_session or start_session.`);
}
