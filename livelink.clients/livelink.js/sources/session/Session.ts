//------------------------------------------------------------------------------
import { Session as SessionBase } from "@livelink.base/session/Session";
import type { SessionEvents } from "./SessionEvents";
import { LivelinkInstance } from "@livelink.base/LivelinkInstance";
import { ClientInfo } from "@livelink.base/session/ClientInfo";
import { UUID } from "@3dverse/livelink.core";
import { Client } from "./Client";

/**
 * The browser SDK ships its own Session subclass, overriding the shared headless session:
 * clients are resolved as the browser {@link Client}, whose entities are the browser ones, and the
 * event map is extended with the (deprecated) viewport event.
 *
 * ### Events {@link SessionEvents}
 *
 * @category Session
 */
export class Session extends SessionBase<Client> {
    /**
     * Register a listener for a session event. The browser session adds the (deprecated) viewport
     * event on top of the shared {@link SessionEvents} map.
     */
    override addEventListener<_EventName extends keyof SessionEvents & string>(
        event_name: _EventName,
        listener: (event: SessionEvents[_EventName]) => void,
        options?: AddEventListenerOptions | boolean,
    ): void {
        super.addEventListener(event_name as never, listener as never, options);
    }

    /**
     * Remove a previously registered session event listener.
     */
    override removeEventListener<_EventName extends keyof SessionEvents & string>(
        event_name: _EventName,
        listener: (event: SessionEvents[_EventName]) => void,
        options?: EventListenerOptions | boolean,
    ): void {
        super.removeEventListener(event_name as never, listener as never, options);
    }

    /**
     * @internal
     */
    override _dispatchEvent<_EventName extends keyof SessionEvents>(event: SessionEvents[_EventName]): boolean {
        return super._dispatchEvent(event as never);
    }

    /**
     * @internal
     */
    override _instantiateClient({
        core,
        client_info,
        session_id,
    }: {
        core: LivelinkInstance;
        client_info: ClientInfo;
        session_id: UUID;
    }): Client {
        return new Client({
            core,
            client_info,
            session_id,
        });
    }
}
