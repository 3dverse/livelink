//------------------------------------------------------------------------------
import { Livelink, Session, type SessionInfo, type UUID } from "@3dverse/livelink-agent";

/**
 * How the server reaches the platform: listing, joining and starting sessions. The registry only
 * knows this interface, so that tests can stand in for the platform.
 *
 * Sessions are joined as rendering clients, which the registry sets up with their frame.
 */
export type Connector = {
    listSessions(params: { scene_id: UUID }): Promise<Array<SessionInfo>>;
    join(params: { session_id: UUID }): Promise<Livelink>;
    start(params: { scene_id: UUID; is_transient: boolean }): Promise<Livelink>;
};

/**
 * The connector acting with the given token.
 */
export function makeConnector({ token }: { token: string }): Connector {
    return {
        listSessions: ({ scene_id }) => Session.list({ scene_id, token }),

        join: async ({ session_id }): Promise<Livelink> => {
            const session = await Session.findById({ session_id, token });
            if (!session) {
                throw new Error(`No running session ${session_id} is visible to this token.`);
            }
            return Livelink.join({ session, is_headless: false });
        },

        start: ({ scene_id, is_transient }) => Livelink.start({ scene_id, token, is_transient, is_headless: false }),
    };
}
