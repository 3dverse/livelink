//------------------------------------------------------------------------------
import type {
    ActivityWatcher,
    Commands,
    Enums,
    Events,
    LivelinkCore,
    UUID,
    Vec2,
    Vec2u16,
    Vec3,
} from "@3dverse/livelink.core";
import { DynamicLoader } from "@3dverse/livelink.core";

//------------------------------------------------------------------------------
import type { LivelinkInstance } from "./LivelinkInstance";
import { getApiUrl, setApiUrl } from "./config/api";
import { computeIntervalInMs } from "./rates";
import type { AudioConsumer } from "./audio/AudioConsumer";
import type { FrameProfileConsumer } from "./rendering/profiling/FrameProfileConsumer";
import type { EncodedFrameConsumer } from "./rendering/streaming/EncodedFrameConsumer";
import type { FrameViewport } from "./rendering/streaming/FrameViewport";
import type { FrameCapture } from "./rendering/streaming/ImageFormat";
import { RemoteStream } from "./rendering/streaming/RemoteStream";
import type { SceneBase } from "./scene/Scene";
import type { Entity } from "./scene/Entity";
import type { Session, SessionSelector } from "./session/Session";
import type { SessionInfo } from "./session/SessionInfo";

/**
 * How early, as a fraction of the update interval, a frame may come and still send the updates. Frame times
 * jitter around the display period, so without slack a rate equal to the refresh rate would skip every frame
 * that lands a fraction of a millisecond early.
 */
const FRAME_PACING_TOLERANCE = 0.25;

/**
 * How long without a frame before the timer sends the updates instead: frames stop altogether in a hidden tab,
 * and they only ever lag by a few display periods otherwise.
 */
const FRAME_FALLBACK_DELAY_IN_MS = 100;

/**
 * The frame callbacks of a browser. Node has none, so they are looked up on the global object rather than
 * declared.
 */
type FrameCallbacks = {
    requestAnimationFrame(callback: (time: number) => void): number;
    cancelAnimationFrame(handle: number): void;
};

/**
 *
 */
function getFrameCallbacks(): FrameCallbacks | null {
    const host = globalThis as unknown as Partial<FrameCallbacks>;
    if (typeof host.requestAnimationFrame !== "function" || typeof host.cancelAnimationFrame !== "function") {
        return null;
    }
    return {
        requestAnimationFrame: host.requestAnimationFrame.bind(globalThis),
        cancelAnimationFrame: host.cancelAnimationFrame.bind(globalThis),
    };
}

/**
 * Represents the various stages of the Livelink connection process.
 *
 * Each stage represents a different phase of establishing a connection to the Livelink service:
 *
 * - `"initializing"` - Loading dynamic dependencies and preparing the connection infrastructure
 * - `"finding-session"` - Looking for existing sessions on the server (used with join and join_or_start methods)
 * - `"creating-session"` - Creating a new session on the server (used with start method or join_or_start fallback)
 * - `"registering-client"` - Registering the client with the session and obtaining session credentials
 * - `"connecting"` - Establishing the WebSocket connection to the gateway server
 * - `"configuring"` - Setting up the client configuration and preparing for streaming
 * - `"ready"` - Connection is complete and streaming can begin
 *
 * This is the vocabulary of the whole connection process, not the set a given facade emits: the
 * headless agent never reports `"configuring"` since it has no renderer to configure, and the
 * browser SDK reports `"configuring"` and `"ready"` from its React layer rather than from
 * `Livelink` itself.
 *
 * @category Main
 */
export type LivelinkConnectionStage =
    | "initializing"
    | "finding-session"
    | "creating-session"
    | "registering-client"
    | "connecting"
    | "configuring"
    | "ready";

/**
 * Callback function type for receiving connection progress updates.
 *
 * @param stage - The current stage of the connection process.
 *
 * @category Main
 */
export type LivelinkProgressCallback = (stage: LivelinkConnectionStage) => void;

/**
 * The rates at which a client flushes its pending changes to the server.
 *
 * Both must be a finite number in the `(0, 125]` range so that the resulting interval is at least 8 milliseconds.
 *
 * @category Main
 */
export type UpdateLoopRates = {
    /**
     * How many times per second the entity and scene setting changes are sent to the server.
     * This is the rate at which own edits become visible to everyone, so it bounds
     * the sample rate of anything animated. In a browser the changes are sent on the frames
     * closest to that rate, so a rate above the display's refresh rate is capped at one per frame.
     *
     * @defaultValue 30
     */
    updates_per_second?: number;

    /**
     * @deprecated
     *
     * How many times per second the transient, non-persisted state of this client — broadcast
     * entities, broadcast scene settings — is sent to the server.
     *
     * @defaultValue 1
     */
    broadcasts_per_second?: number;
};

/**
 * What the shared factories ({@link LivelinkBase.start}, {@link LivelinkBase.join_or_start}) need of
 * an SDK's Livelink class: the session class it joins with, and its own `join`.
 *
 * Not internal: the factories' declarations type their `this` with it, and infer the Livelink type
 * they return from it. Stripped, they would return `unknown` to the SDKs' consumers.
 */
type LivelinkClass<SessionType extends Session, LivelinkType> = {
    readonly _session_class: {
        create(params: {
            scene_id: UUID;
            token: string;
            is_transient?: boolean;
            options?: Record<string, boolean>;
        }): Promise<SessionType>;
        find(params: { scene_id: UUID; token: string; session_selector: SessionSelector }): Promise<SessionType | null>;
    };
    join(params: {
        session: SessionType;
        is_headless?: boolean;
        onProgress?: LivelinkProgressCallback;
    }): Promise<LivelinkType>;
};

/**
 * Shared implementation of a livelink client facade.
 *
 * Owns the connection to the core, the wiring of the core event listeners to the session and the
 * scene, the update/broadcast loop that flushes dirty entities and scene settings to the server,
 * and the stream with the renderer, whatever the codec (see {@link setFrameLayout},
 * {@link configureRemoteServer}, {@link setEncodedFrameConsumer}, {@link startStreaming} and,
 * for frames rendered on request as the image codecs do, {@link requestFrame}).
 *
 * Each SDK derives its own facade from this class:
 * - the browser SDK adds what it does with the stream (decoding, drawing on canvases laid out in
 *   the frame, audio) and the input devices,
 * - the headless agent SDK exposes it almost as-is.
 *
 * @category Main
 */
export abstract class LivelinkBase<
    // The entity type is threaded explicitly because SceneBase is invariant in it: constraining on
    // SceneBase<EntityType> lets each SDK's Scene match the constraint with its own entity flavour.
    EntityType extends Entity,
    SceneType extends SceneBase<EntityType>,
    SessionType extends Session,
> implements LivelinkInstance {
    /**
     * @internal
     * Base URL of the 3dverse application API.
     *
     * Reassign it to target another environment. Must be set before any session is created or
     * joined.
     */
    static get _api_url(): string {
        return getApiUrl();
    }

    static set _api_url(url: string) {
        setApiUrl(url);
    }

    /**
     * Start a new session on the specified scene, and join it.
     *
     * @param params
     * @param params.scene_id The id of the scene to start
     * @param params.token The public access token or the user token which must have at least read
     * access to the scene
     * @param params.is_transient Whether the session should be transient or not.
     * @param params.is_headless Whether the client joins without rendering. The default depends on
     * the SDK: a browser renders, an agent does not.
     * @param params.session_options The options of the session.
     * @param params.onProgress Optional callback to receive progress updates during connection.
     *
     * @returns A promise to a Livelink instance holding a session with the specified scene
     *
     * @throws If the session could not be started
     */
    static async start<SessionType extends Session, LivelinkType>(
        this: LivelinkClass<SessionType, LivelinkType>,
        {
            scene_id,
            token,
            is_transient = false,
            is_headless,
            session_options,
            onProgress,
        }: {
            scene_id: UUID;
            token: string;
            is_transient?: boolean;
            is_headless?: boolean;
            session_options?: Record<string, boolean>;
            onProgress?: LivelinkProgressCallback;
        },
    ): Promise<LivelinkType> {
        console.debug(`Starting new session on scene '${scene_id}'`);
        onProgress?.("creating-session");
        const session = await this._session_class.create({ scene_id, token, is_transient, options: session_options });
        return await this.join({ session, is_headless, onProgress });
    }

    /**
     * Try to join an existing session on the specified scene; if none is found, start a new one.
     *
     * @param params
     * @param params.scene_id The id of the scene to join
     * @param params.token The public access token or the user token which must have at least read
     * access to the scene
     * @param params.session_selector A function to select the session to join among the list of
     * available sessions. If no session is found, the function should return null to fall back to
     * starting a new session.
     * @param params.is_transient Whether the session should be transient or not.
     * @param params.is_headless Whether the client joins without rendering. The default depends on
     * the SDK: a browser renders, an agent does not.
     * @param params.session_options The options of a session started.
     * @param params.onProgress Optional callback to receive progress updates during connection.
     *
     * @returns A promise to a Livelink instance holding a session with the specified scene
     *
     * @throws If the session could not be joined or started
     */
    static async join_or_start<SessionType extends Session, LivelinkType>(
        this: LivelinkClass<SessionType, LivelinkType>,
        {
            scene_id,
            token,
            session_selector = ({ sessions }: { sessions: Array<SessionInfo> }): SessionInfo | null =>
                sessions.find(s => s.is_transient_session === is_transient) ?? null,
            is_transient = false,
            is_headless,
            session_options,
            onProgress,
        }: {
            scene_id: UUID;
            token: string;
            session_selector?: SessionSelector;
            is_transient?: boolean;
            is_headless?: boolean;
            session_options?: Record<string, boolean>;
            onProgress?: LivelinkProgressCallback;
        },
    ): Promise<LivelinkType> {
        console.debug(`Looking for sessions on scene '${scene_id}'`);
        onProgress?.("finding-session");
        const session = await this._session_class.find({ scene_id, token, session_selector });

        if (session === null) {
            console.debug(
                `There's no session currently running on scene '${scene_id}' and satisfiying the provided selector criteria`,
            );
            return await (LivelinkBase.start<SessionType, LivelinkType>).call(this, {
                scene_id,
                token,
                is_transient,
                is_headless,
                session_options,
                onProgress,
            });
        }

        try {
            console.debug("Found session, joining...", session);
            return await this.join({ session, is_headless, onProgress });
        } catch {
            console.error(`Failed to join session '${session.session_id}', trying again with another session.`);

            return await (LivelinkBase.join_or_start<SessionType, LivelinkType>).call(this, {
                scene_id,
                token,
                // Do not try to connect to the faulty session again.
                session_selector: ({ sessions }: { sessions: Array<SessionInfo> }) => {
                    const filtered = sessions.filter(s => s.session_id !== session.session_id);
                    return filtered.length === 0 ? null : session_selector({ sessions: filtered });
                },
                is_transient,
                is_headless,
                session_options,
                onProgress,
            });
        }
    }

    /**
     * The session this instance is connected to.
     */
    public readonly session: SessionType;

    /**
     * The scene the current session is running.
     */
    public readonly scene: SceneType;

    /**
     * The core object managing the connection to the server.
     */
    readonly #core: LivelinkCore;

    /**
     * Interval between updates sent to the renderer. In a browser, only the fallback for when no frame runs.
     */
    #update_interval: ReturnType<typeof setInterval> | null = null;

    /**
     * Frame callback sending the updates to the renderer, in a browser, with the callbacks it was requested from.
     */
    #update_frame: { handle: number; callbacks: FrameCallbacks } | null = null;

    /**
     * Interval between broadcasts sent to the editor.
     */
    #broadcast_interval: ReturnType<typeof setInterval> | null = null;

    /**
     * Whether the instance has been disconnected.
     */
    #disconnected: boolean = false;

    /**
     * The stream with the renderer.
     */
    readonly #stream: RemoteStream;

    /**
     * Whether the client joined as a headless client, which renders nothing. Null until it joins.
     */
    #is_headless: boolean | null = null;

    /**
     * The consumer of the frame profile, which the renderer sends while there is one.
     */
    #frame_profile_consumer: FrameProfileConsumer | null = null;

    /**
     * Whether the client is registered with the renderer, which takes no other request of the
     * client before.
     */
    #is_configured: boolean = false;

    /**
     * The activity watcher disconnects the session if no activity is detected for a certain amount
     * of time.
     */
    get activity_watcher(): ActivityWatcher {
        return this.#core.activity_watcher;
    }

    /**
     * The latency of the connection in milliseconds.
     */
    get latency(): number {
        return this.#core.latency;
    }

    /**
     * The delta time in milliseconds between the two latest received frames, from their renderer
     * timestamps.
     */
    get frame_dt(): number {
        return this.#stream.frame_dt;
    }

    /**
     * The dimensions of the frame the renderer streams, padded for the codec.
     */
    get frame_dimensions(): Vec2u16 {
        return this.#stream.frame_dimensions;
    }

    /**
     * @internal
     * The input devices this client can send the state of.
     */
    protected get _supported_devices(): Commands.SupportedDevices {
        return { keyboard: false, mouse: false, gamepad: false, hololens: false, touchscreen: false };
    }

    /**
     * @internal
     * The core object managing the connection to the server.
     */
    protected get _core(): LivelinkCore {
        return this.#core;
    }

    /**
     * @internal
     * Whether the instance has been disconnected.
     */
    protected get _is_disconnected(): boolean {
        return this.#disconnected;
    }

    /**
     * @internal
     */
    protected constructor({ session }: { session: SessionType }) {
        this.session = session;
        this.#core = new DynamicLoader.Core();
        this.scene = this._createScene({ core: this.#core });
        this.#stream = new RemoteStream({
            core: this.#core,
            session: this.session,
            entity_registry: this.scene._entity_registry,
        });
    }

    /**
     * @internal
     *
     * Instantiate the concrete scene type for this facade.
     *
     * Called from the base constructor: implementations must not touch any subclass state, only
     * construct the scene from the given core (same rule as `SceneBase._instantiateEntity`).
     */
    protected abstract _createScene({ core }: { core: LivelinkCore }): SceneType;

    /**
     * @internal
     * Register the client on the session, connect the core to the gateway and install the core
     * event listeners.
     */
    protected async _connect({
        is_headless,
        onProgress,
    }: {
        is_headless: boolean;
        onProgress?: LivelinkProgressCallback;
    }): Promise<void> {
        onProgress?.("registering-client");
        this.#is_headless = is_headless;
        await this.session.registerClient({ is_headless });

        onProgress?.("connecting");
        // Before connecting: under Node, messages batched with the auth response (e.g. the client list)
        // are dispatched before `connect` resolves, and a listener installed afterwards misses them.
        this._installCoreEventListeners();
        try {
            await this.#core.connect({ session: this.session });
        } catch (error) {
            this._uninstallCoreEventListeners();
            throw error;
        }
    }

    /**
     * Disconnect from the server and release the core resources.
     *
     * Note that the session is not closed, it can be reconnected later.
     * Safe to call multiple times.
     */
    async disconnect(): Promise<void> {
        if (this.#disconnected) {
            return;
        }
        this.#disconnected = true;
        // Told rather than listened for: the core's own `on-disconnected` never reaches the scene on
        // a disconnect we initiate, since the listeners come off just below.
        this.scene._onDisconnected();

        this._uninstallCoreEventListeners();
        this._stopUpdateLoop();

        this.#core.removeEventListener("on-frame-received", this.#onFrameReceived);
        this.#core.removeEventListener("on-audio-received", this.#onAudioReceived);
        this.#stream.release();

        await this.#core.disconnect();
    }

    /**
     * Set the viewports of the frame the renderer streams.
     *
     * Once streaming, the renderer is resized when the frame dimensions change, and given the new
     * viewports.
     *
     * @param params
     * @param params.viewports The viewports, back to front. Their rects are in pixels, in the frame.
     * @param params.size The size of the frame's content in pixels. Defaults to the viewports'
     * extent, from the frame's origin to their furthest right and bottom edges.
     *
     * @returns The frame dimensions: the size rounded up to what the codec encodes.
     */
    setFrameLayout({ viewports, size }: { viewports: ReadonlyArray<FrameViewport>; size?: Vec2 }): Vec2u16 {
        return this.#stream.setFrameLayout({ viewports, size });
    }

    /**
     * Configure the remote server with the desired codec, for the current frame layout.
     *
     * A video codec streams frames continuously. The `"image"` codec renders only the frames
     * requested (see {@link requestFrame}), each a complete image in the format its request names:
     * the frame is then padded to multiples of 8 only, so a layout of such a size is captured as is.
     *
     * @param params
     * @param params.codec The codec to use for encoding the frames.
     * @param params.supported_devices The input devices this client sends the state of (see
     * {@link sendInputState}). By default, those of the SDK: none for an agent; the keyboard, the
     * mouse and the gamepads for a browser.
     *
     * @returns A promise to the client configuration response.
     *
     * @throws If the client joined as a headless client, which renders nothing.
     */
    async configureRemoteServer({
        codec = "h264",
        supported_devices = this._supported_devices,
    }: {
        codec?: Enums.CodecType;
        supported_devices?: Commands.SupportedDevices;
    }): Promise<Commands.ClientConfigResponse> {
        if (this.#is_headless) {
            throw new Error("A headless client renders nothing: join with is_headless: false to stream.");
        }

        const response = await this.#stream.configure({ codec, supported_devices });
        this.#is_configured = true;
        if (this.#frame_profile_consumer !== null) {
            this.#core.profileFrames({ enabled: true });
        }
        return response;
    }

    /**
     * Send the state of an input device to the renderer: a key, a mouse button or move, a gamepad
     * button or axis. The device must be declared when configuring the remote server.
     */
    sendInputState({ input_state }: { input_state: Commands.InputStateData }): void {
        this.#core.sendInputState({ input_state });
    }

    /**
     * Casts a screen space ray through a camera and returns the **first** entity, world space position
     * and normal it intersects, or null if it intersects nothing. An unknown entity is returned as
     * null, with a valid world space position and normal.
     *
     * Note that transparent objects will be picked if they are in front of opaque objects even if
     * their opacity is set to 0.
     *
     * @param params
     * @param params.camera_entity - The camera the ray is cast through.
     * @param params.screen_position - The position in the camera's viewport, from (0, 0) at its
     * top-left corner to (1, 1) at its bottom-right corner.
     * @param params.mode - The highlight mode to use.
     */
    async castScreenSpaceRay({
        camera_entity,
        screen_position,
        mode = "None",
    }: {
        camera_entity: Entity;
        screen_position: Vec2;
        mode?: Enums.HighlightMode;
    }): Promise<{ entity: EntityType | null; world_position: Vec3; world_normal: Vec3 } | null> {
        const res = await this.#core.castScreenSpaceRay({
            screenSpaceRayQuery: { camera_rtid: camera_entity.rtid, pos: screen_position, mode },
        });

        if (res.entity_rtid === 0n) {
            return null;
        }

        const entity = await this.scene._findEntity({ entity_rtid: res.entity_rtid });
        return { entity, world_position: res.position, world_normal: res.normal };
    }

    /**
     * Check if the client is configured.
     */
    isConfigured(): boolean {
        return this.#stream.isConfigured();
    }

    /**
     * @internal
     */
    _isHeadless(): boolean {
        return this.#is_headless === true;
    }

    /**
     * Set the encoded frame consumer.
     *
     * @throws If the client is not configured.
     */
    async setEncodedFrameConsumer({
        encoded_frame_consumer,
    }: {
        encoded_frame_consumer: EncodedFrameConsumer;
    }): Promise<void> {
        await this.#stream.setEncodedFrameConsumer({ encoded_frame_consumer });
    }

    /**
     * Start streaming the frames, and the loops flushing the changes to the server.
     *
     * @param rates The rates at which the changes are flushed to the server.
     *
     * @throws If the client is not configured.
     * @throws RangeError if a rate falls outside the `(0, 125]` range.
     */
    startStreaming(rates: UpdateLoopRates = {}): void {
        if (!this.isConfigured()) {
            throw new Error("The Livelink instance is not configured yet");
        }

        this.#core.addEventListener("on-frame-received", this.#onFrameReceived);
        this.#core.addEventListener("on-audio-received", this.#onAudioReceived);
        this.#stream.start();

        this._startUpdateLoop(rates);
    }

    /**
     * Set the consumer of the audio the renderer streams, or none. It receives the packets once
     * streaming, and is released when the instance disconnects. A consumer replaced is not
     * released: its owner does that.
     */
    setAudioConsumer({ audio_consumer }: { audio_consumer: AudioConsumer | null }): void {
        this.#stream.setAudioConsumer({ audio_consumer });
    }

    /**
     * Ask the renderer to render a frame and send it as an image. With the `"image"` codec, the
     * renderer only renders the frames requested. It merges the requests it has not answered yet
     * into one frame, as the last one asked.
     *
     * The changes to the entities and the scene settings not sent yet are sent first: the frame is
     * requested once they are, so the renderer receives them before the request. A change that
     * loads assets may still show in a later frame only.
     *
     * @param params
     * @param params.image_format The format of the image. `"jpeg"` by default.
     * @param params.composite_filter How the viewports' render targets are resampled into the
     * image when their sizes differ. `"linear"` by default; `"nearest"` keeps their values exact.
     * @param params.keeps_alpha Whether the image keeps the frame's alpha. `false` by default.
     *
     * @returns A promise resolved once the frame is requested.
     */
    async requestFrame({
        image_format = "jpeg",
        composite_filter = "linear",
        keeps_alpha = false,
    }: Partial<FrameCapture> = {}): Promise<void> {
        await Promise.all([this.#sendEntityUpdates(), this.#sendSceneSettingsUpdates()]);
        this.#stream.requestFrame({ frame_capture: { image_format, composite_filter, keeps_alpha } });
    }

    /**
     * Set the consumer of the profile of the frames, or none. The renderer sends this client the
     * profile of every frame it renders while there is a consumer: first a layout, then a sample
     * per frame, those of the other clients' frames included. One more sample may arrive after
     * the consumer is removed, and is dropped.
     *
     * A consumer set before the client is configured (see {@link configureRemoteServer}) starts
     * receiving once it is.
     *
     * @param params
     * @param params.frame_profile_consumer The consumer, or null to stop receiving the profile.
     *
     * @throws If the client joined as a headless client, which the renderer profiles nothing for.
     */
    setFrameProfileConsumer({ frame_profile_consumer }: { frame_profile_consumer: FrameProfileConsumer | null }): void {
        if (this.#is_headless) {
            throw new Error("A headless client renders nothing: join with is_headless: false to profile frames.");
        }

        const was_enabled = this.#frame_profile_consumer !== null;
        const enabled = frame_profile_consumer !== null;
        this.#frame_profile_consumer = frame_profile_consumer;
        if (this.#is_configured && enabled !== was_enabled) {
            this.#core.profileFrames({ enabled });
        }
    }

    /**
     * Ask the renderer to stop sending frames, e.g. while they cannot be shown.
     */
    suspendStreaming(): void {
        this.#stream.suspend();
    }

    /**
     * Ask the renderer to send frames again.
     */
    resumeStreaming(): void {
        this.#stream.resume();
    }

    /**
     * Send a script event to the server to start the simulation.
     */
    startSimulation(): void {
        this.#core.setSimulationState({ state: "start_simulation" });
    }

    /**
     * Send a script event to the server to pause the simulation.
     */
    pauseSimulation(): void {
        this.#core.setSimulationState({ state: "pause_simulation" });
    }

    /**
     * Send a script event to the server to stop the simulation.
     */
    stopSimulation(): void {
        this.#core.setSimulationState({ state: "stop_simulation" });
    }

    /**
     * Send a partial skeleton pose targeting a specific animation controller.
     *
     * @param params
     * @param params.controller The entity having the animation controller component.
     * @param params.partial_pose The partial pose to send.
     */
    sendSkeletonPose({
        controller,
        partial_pose,
    }: {
        controller: EntityType;
        partial_pose: Commands.SkeletonPartialPose;
    }): void {
        this._core.sendSkeletonPose({
            controller_rtid: controller.rtid,
            partial_pose,
        });
    }

    /**
     * Create assets in the renderer of the session from the descriptions and payloads given, e.g. a
     * mesh generated by the application. Such an asset is transient: nothing is stored, it has no
     * existence outside the session, and it is gone with it. Entities of the session that are not
     * saved either may reference it, by the id the renderer answers.
     *
     * An asset refused does not stop the others.
     *
     * @param params
     * @param params.assets The assets to create, each with its type, its description as an asset of
     * that type holds it, and its payload. The size of the payload replaces the description's
     * `payloadSize`. Together they must fit in a single message of 16 MB.
     *
     * @returns One result per asset, in the order given: its id, or why the renderer refused it.
     *
     * @experimental
     */
    createTransientAssets({
        assets,
    }: {
        assets: Array<Commands.TransientAsset>;
    }): Promise<Array<Commands.TransientAssetResult>> {
        return this._core.createTransientAssets({ assets });
    }

    /**
     * Give new content to assets of the renderer of the session, stored or transient, e.g. a
     * shader the application has just compiled. Nothing is stored: the change holds for the
     * session only, and the other sessions still load a stored asset as the platform holds it.
     *
     * The results come once the renderer has reloaded the assets it had loaded. An asset that
     * fails to reload gets its previous content back. An asset still reloading is refused: wait
     * for the results before sending the same asset again.
     *
     * An asset refused does not stop the others.
     *
     * @param params
     * @param params.assets The assets to update, each with its type, its id, its whole description
     * as an asset of that type holds it, and its whole payload, not compressed. The size of the
     * payload replaces the description's `payloadSize`. Together they must fit in a single message
     * of 16 MB.
     *
     * @returns One result per asset, in the order given: why the renderer did not update it, if
     * so.
     *
     * @experimental
     */
    updateAssets({ assets }: { assets: Array<Commands.AssetUpdate> }): Promise<Array<Commands.AssetUpdateResult>> {
        return this._core.updateAssets({ assets });
    }

    /**
     * Start the loops flushing entity and scene settings changes to the server, or restart them at
     * new rates. Starting to stream starts them too.
     *
     * @param rates The rates at which the changes are flushed to the server.
     *
     * @throws RangeError if a rate falls outside the `(0, 125]` range.
     */
    startUpdateLoop(rates: UpdateLoopRates = {}): void {
        this._startUpdateLoop(rates);
    }

    /**
     * @internal
     * Start the loops flushing entity and scene settings changes to the server.
     *
     * Each rate must be a finite number in the `(0, 125]` range so that the resulting interval is
     * at least 8 milliseconds.
     *
     * Safe to call again: any loop already running is stopped first, so a second start never orphans
     * the previous intervals.
     *
     * Does nothing once the instance is disconnected: `disconnect()` early-returns on every later
     * call, so intervals installed after it would never be cleared again.
     *
     * In a browser the updates go out on frames, with the timer only covering the frames that do not run.
     *
     * @throws RangeError if a rate falls outside the accepted range.
     */
    protected _startUpdateLoop({ updates_per_second = 30, broadcasts_per_second = 1 }: UpdateLoopRates = {}): void {
        if (this.#disconnected) {
            return;
        }

        const update_interval_in_ms = computeIntervalInMs({ name: "updates_per_second", rate: updates_per_second });
        const broadcast_interval_in_ms = computeIntervalInMs({
            name: "broadcasts_per_second",
            rate: broadcasts_per_second,
        });

        // Clear any loop already running before installing the new intervals — an orphaned interval
        // keeps flushing entities forever and survives `disconnect()`, which only clears the last
        // handles. Done after the rate validation above so an invalid rate never tears down a
        // healthy running loop.
        this._stopUpdateLoop();

        const frame_callbacks = getFrameCallbacks();
        if (frame_callbacks) {
            this.#startFrameUpdateLoop(frame_callbacks, update_interval_in_ms);
        } else {
            this.#update_interval = setInterval(() => this.#sendUpdates(), update_interval_in_ms);
        }

        this.#broadcast_interval = setInterval(() => {
            this.#broadcastEntities();
            this.#broadcastSceneSettings();
        }, broadcast_interval_in_ms);
    }

    /**
     * @internal
     * Stop the update and broadcast loops.
     */
    protected _stopUpdateLoop(): void {
        if (this.#update_interval !== null) {
            clearInterval(this.#update_interval);
            this.#update_interval = null;
        }

        if (this.#update_frame !== null) {
            this.#update_frame.callbacks.cancelAnimationFrame(this.#update_frame.handle);
            this.#update_frame = null;
        }

        if (this.#broadcast_interval !== null) {
            clearInterval(this.#broadcast_interval);
            this.#broadcast_interval = null;
        }
    }

    /**
     * Sends the updates from the frame callback, on the frames closest to the requested rate, with the
     * timer only covering the frames that do not run.
     */
    #startFrameUpdateLoop(callbacks: FrameCallbacks, update_interval_in_ms: number): void {
        let next_due = -Infinity;
        let last_frame_time = performance.now();
        const frame = (time: number): void => {
            this.#update_frame = { handle: callbacks.requestAnimationFrame(frame), callbacks };
            last_frame_time = performance.now();
            if (time < next_due - update_interval_in_ms * FRAME_PACING_TOLERANCE) {
                return;
            }
            // Behind by more than an interval, after a stall: resume from now rather than send a burst.
            next_due =
                time > next_due + update_interval_in_ms
                    ? time + update_interval_in_ms
                    : next_due + update_interval_in_ms;
            this.#sendUpdates();
        };
        this.#update_frame = { handle: callbacks.requestAnimationFrame(frame), callbacks };

        this.#update_interval = setInterval(() => {
            if (performance.now() - last_frame_time >= FRAME_FALLBACK_DELAY_IN_MS) {
                this.#sendUpdates();
            }
        }, update_interval_in_ms);
    }

    /**
     *
     */
    #sendUpdates(): void {
        this._updateEntities();
        this.#updateSceneSettings();
    }

    /**
     * @internal
     */
    _updateEntities(): void {
        this.#sendEntityUpdates().catch(this.#warnOfUnsentUpdates);
    }

    /**
     * The update loop has no caller to tell that its updates could not be sent.
     */
    #warnOfUnsentUpdates = (error: unknown): void => {
        console.warn("Could not send the updates", error);
    };

    /**
     * Send the entities' changes not sent yet. The core sends them once its editor connection is
     * awaited, a tick later at the earliest: the promise resolves once they are sent.
     */
    #sendEntityUpdates(): Promise<void> {
        const update_commands = this.scene._entity_registry._flushDirtyEntities();
        return update_commands.length > 0
            ? this.#core.updateEntities({ update_commands, persist: false })
            : Promise.resolve();
    }

    /**
     *
     */
    #broadcastEntities = (): void => {
        this.#sendPersistentEntityUpdates().catch(this.#warnOfUnsentUpdates);
    };

    #sendPersistentEntityUpdates(): Promise<void> {
        const update_commands = this.scene._entity_registry._flushPersistentEntities();
        return update_commands.length > 0
            ? this.#core.updateEntities({ update_commands, persist: true })
            : Promise.resolve();
    }

    /**
     * @internal
     */
    async _sendChanges(): Promise<void> {
        await Promise.all([this.#sendEntityUpdates(), this.#sendPersistentEntityUpdates()]).catch(
            this.#warnOfUnsentUpdates,
        );
    }

    /**
     *
     */
    #updateSceneSettings = (): void => {
        this.#sendSceneSettingsUpdates().catch(this.#warnOfUnsentUpdates);
    };

    /**
     * Send the scene settings' changes not sent yet. The promise resolves once they are sent.
     */
    #sendSceneSettingsUpdates(): Promise<void> {
        const updated_settings = this.scene._settings._getAndClearSettingsToUpdate();
        return Object.keys(updated_settings).length > 0
            ? this.#core.updateSceneSettings({ updated_settings, persist: false })
            : Promise.resolve();
    }

    /**
     *
     */
    #broadcastSceneSettings = (): void => {
        const updated_settings = this.scene._settings._getAndClearSettingsToBroadcast();
        if (Object.keys(updated_settings).length > 0) {
            this.#core.updateSceneSettings({ updated_settings, persist: true }).catch(this.#warnOfUnsentUpdates);
        }
    };

    #onFrameReceived = (event: Events.FrameReceivedEvent): void => {
        this.#stream.onFrameReceived(event);
    };

    /**
     *
     */
    #onAudioReceived = (event: Events.AudioReceivedEvent): void => {
        this.#stream.onAudioReceived(event);
    };

    /**
     * @internal
     * Install the core event listeners shared by all facades.
     */
    protected _installCoreEventListeners(): void {
        this.#core.addEventListener("on-disconnected", this.session._onDisconnected);
        this.#core.addEventListener("on-disconnected", this.scene._onDisconnected);
        this.#core.addEventListener("on-inactivity-warning", this.session._onInactivityWarning);
        this.#core.addEventListener("on-scene-info-loaded", this.scene._onSceneInfoLoaded);
        this.#core.addEventListener("on-activity-detected", this.session._onActivityDetected);
        this.#core.addEventListener("on-entities-created", this.#onEntitiesCreated);
        this.#core.addEventListener("on-entities-updated", this.#onEntitiesUpdated);
        this.#core.addEventListener("on-entities-deleted", this.scene._onEntitiesDeleted);
        this.#core.addEventListener("on-entity-visibility-changed", this.scene._onEntityVisibilityChanged);
        this.#core.addEventListener("on-scene-settings-updated", this.scene._settings._onSceneSettingsUpdated);
        this.#core.addEventListener("on-script-event-received", this.scene._onScriptEventReceived);
        this.#core.addEventListener("on-client-connected", this.#onClientConnectedEvent);
        this.#core.addEventListener("on-clients-disconnected", this.#onClientsDisconnectedEvent);
        this.#core.addEventListener("on-asset-loading-status-received", this.scene._onAssetLoadingStatusReceived);
        this.#core.addEventListener("on-frame-profile-layout-received", this.#onFrameProfileLayoutReceived);
        this.#core.addEventListener("on-frame-profile-sample-received", this.#onFrameProfileSampleReceived);
    }

    /**
     * @internal
     * Uninstall the core event listeners shared by all facades.
     */
    protected _uninstallCoreEventListeners(): void {
        this.#core.removeEventListener("on-disconnected", this.session._onDisconnected);
        this.#core.removeEventListener("on-disconnected", this.scene._onDisconnected);
        this.#core.removeEventListener("on-inactivity-warning", this.session._onInactivityWarning);
        this.#core.removeEventListener("on-scene-info-loaded", this.scene._onSceneInfoLoaded);
        this.#core.removeEventListener("on-activity-detected", this.session._onActivityDetected);
        this.#core.removeEventListener("on-entities-created", this.#onEntitiesCreated);
        this.#core.removeEventListener("on-entities-updated", this.#onEntitiesUpdated);
        this.#core.removeEventListener("on-entities-deleted", this.scene._onEntitiesDeleted);
        this.#core.removeEventListener("on-entity-visibility-changed", this.scene._onEntityVisibilityChanged);
        this.#core.removeEventListener("on-scene-settings-updated", this.scene._settings._onSceneSettingsUpdated);
        this.#core.removeEventListener("on-script-event-received", this.scene._onScriptEventReceived);
        this.#core.removeEventListener("on-client-connected", this.#onClientConnectedEvent);
        this.#core.removeEventListener("on-clients-disconnected", this.#onClientsDisconnectedEvent);
        this.#core.removeEventListener("on-asset-loading-status-received", this.scene._onAssetLoadingStatusReceived);
        this.#core.removeEventListener("on-frame-profile-layout-received", this.#onFrameProfileLayoutReceived);
        this.#core.removeEventListener("on-frame-profile-sample-received", this.#onFrameProfileSampleReceived);
    }

    /**
     *
     */
    #onFrameProfileLayoutReceived = ({ layout }: Events.FrameProfileLayoutEvent): void => {
        this.#frame_profile_consumer?.consumeFrameProfileLayout({ layout });
    };

    /**
     *
     */
    #onFrameProfileSampleReceived = ({ sample }: Events.FrameProfileSampleEvent): void => {
        this.#frame_profile_consumer?.consumeFrameProfileSample({ sample });
    };

    /**
     *
     */
    #onEntitiesCreated = (event: Events.EntitiesCreatedEvent): void => {
        this.scene._onEntitiesCreated(event).catch((error: unknown) => {
            console.warn("Could not add the entities created", error);
        });
    };

    /**
     *
     */
    #onEntitiesUpdated = ({ updated_entities, emitter }: Events.EntitiesUpdatedEvent): void => {
        for (const { entity_euid, updated_components, deleted_components } of updated_entities) {
            this.scene._updateEntityFromEvent({ entity_euid, updated_components, deleted_components, emitter });
        }
    };

    /**
     *
     */
    #onClientConnectedEvent = ({ client_info }: Events.ClientConnectedEvent): void => {
        this.session._onClientJoined({ core: this, client_info });
    };

    /**
     *
     */
    #onClientsDisconnectedEvent = ({ client_ids }: Events.ClientsDisconnectedEvent): void => {
        for (const client_id of client_ids) {
            this.session._onClientLeft({ client_id });
        }
    };
}
