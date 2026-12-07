//------------------------------------------------------------------------------
import { Client as ClientBase } from "@livelink.base/session/Client";

//------------------------------------------------------------------------------
import type { Entity } from "../scene/Entity";

/**
 * A client in a session, whose entities are the proxied browser {@link Entity}.
 *
 * @category Session
 */
export class Client extends ClientBase {
    /**
     * Returns the camera entities that the client is using.
     */
    override async getCameraEntities(): Promise<Array<Entity>> {
        // The browser scene only holds browser entities.
        return (await super.getCameraEntities()) as Array<Entity>;
    }

    /**
     * Returns the entity that the client's mouse pointer is currently hovering over.
     */
    override async getHoveredEntity(): Promise<Entity | null> {
        // The browser scene only holds browser entities.
        return (await super.getHoveredEntity()) as Entity | null;
    }
}
