//------------------------------------------------------------------------------
import type { LivelinkCore } from "@3dverse/livelink.core";
import { DynamicLoader } from "@3dverse/livelink.core";

//------------------------------------------------------------------------------
import { LivelinkBase, type LivelinkProgressCallback } from "@livelink.base/LivelinkBase";
import type { Entity } from "@livelink.base/scene/Entity";
import { Scene } from "@livelink.base/scene/Scene";
import { Session } from "@livelink.base/session/Session";
import type { SessionInfo } from "@livelink.base/session/SessionInfo";
import { disableInactivityTimeout } from "@livelink.base/inactivity";

//------------------------------------------------------------------------------
import { installGatewaySocketGuard } from "./nodeSocketGuard";

/**
 * The main class for connecting a headless agent to a 3dverse session.
 *
 * Usage:
 * - `Livelink.start()` to create a new session
 * - `Livelink.join()` to join an existing session
 * - `Livelink.join_or_start()` to join or create a session
 *
 * An agent joins as a headless client by default: it renders nothing. Joined with
 * `is_headless: false`, it streams like any client, with any codec. With an image codec it captures
 * images:
 *
 * ```typescript
 * const livelink = await Livelink.join({ session, is_headless: false });
 * // The renderer serves a client nothing, entity creation included, until it is configured.
 * livelink.setFrameLayout({ viewports: [], size: [1280, 720] });
 * await livelink.configureRemoteServer({ codec: "image" });
 * const consumer = new ImageFrameConsumer({ livelink });
 * await livelink.setEncodedFrameConsumer({ encoded_frame_consumer: consumer });
 * livelink.startStreaming();
 * const camera_entity = await livelink.scene.newEntity({ ... }); // camera and lens components
 * livelink.setFrameLayout({ viewports: [{ camera_entity, rect: new Rect({ width: 1280, height: 720 }) }] });
 * await livelink.scene.waitForAssetsLoaded();
 * const { image } = await consumer.capture();
 * ```
 *
 * @category Main
 */
export class Livelink extends LivelinkBase<Entity, Scene, Session> {
    /**
     * The session class the agent joins with, for the shared factories. Declared for their types,
     * not meant to be used.
     */
    static readonly _session_class = Session;

    /**
     * Connects to an existing session.
     *
     * The session can be provided either as a fully-constructed {@link Session} instance, or as a
     * {@link SessionInfo} along with the authentication token to use against it.
     *
     * @param params.is_headless Whether the agent joins without rendering, true by default. Join
     * with false to stream.
     */
    static async join({
        session,
        is_headless = true,
        onProgress,
    }: {
        session: Session | { session_info: SessionInfo; token: string };
        is_headless?: boolean;
        onProgress?: LivelinkProgressCallback;
    }): Promise<Livelink> {
        onProgress?.("initializing");
        installGatewaySocketGuard();
        await DynamicLoader.load();

        const session_instance = session instanceof Session ? session : Session.createFromInfo(session);

        const livelink = new Livelink({ session: session_instance });
        await livelink._connect({ is_headless, onProgress });

        // An agent is never "idle" the way a user is; without this the core drops a connection
        // that has sent nothing but heartbeats for six minutes. See `disableInactivityTimeout`.
        disableInactivityTimeout(livelink.activity_watcher);

        onProgress?.("ready");
        return livelink;
    }

    /**
     * @internal
     */
    protected _createScene({ core }: { core: LivelinkCore }): Scene {
        return new Scene(this, core);
    }
}
