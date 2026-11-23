//------------------------------------------------------------------------------
import type { UUID } from "@3dverse/livelink.core";

//------------------------------------------------------------------------------
import { TypedEventTarget } from "../TypedEventTarget";
import type { ScriptEventEmitted, ScriptEventReceived, ScriptEvents } from "./ScriptEvents";

/**
 * The callbacks listening to one script event of an entity.
 */
type ScriptEventListener = {
    event_map_id: UUID;
    event_name: string;
    onReceived?: (evt: ScriptEventReceived) => void;
    onEmitted?: (evt: ScriptEventEmitted) => void;
};

/**
 * The listeners of an entity's script events: the events a script sends it, and those it sends.
 * Each listens to one script event, by its `<event_map_id>/<event_name>` id.
 *
 * @internal
 */
export class EntityScriptEvents {
    /**
     * The listeners of the script events the entity receives.
     */
    readonly #received = new TypedEventTarget<ScriptEvents<ScriptEventReceived>>();

    /**
     * The listeners of the script events the entity emits.
     */
    readonly #emitted = new TypedEventTarget<ScriptEvents<ScriptEventEmitted>>();

    /**
     * Add the callbacks given for a script event.
     */
    addListener({ event_map_id, event_name, onReceived, onEmitted }: ScriptEventListener): void {
        if (onReceived) {
            this.#received.addEventListener(event_map_id + "/" + event_name, onReceived);
        }

        if (onEmitted) {
            this.#emitted.addEventListener(event_map_id + "/" + event_name, onEmitted);
        }
    }

    /**
     * Remove the callbacks given for a script event.
     */
    removeListener({ event_map_id, event_name, onReceived, onEmitted }: ScriptEventListener): void {
        if (onReceived) {
            this.#received.removeEventListener(event_map_id + "/" + event_name, onReceived);
        }

        if (onEmitted) {
            this.#emitted.removeEventListener(event_map_id + "/" + event_name, onEmitted);
        }
    }

    /**
     * Call the listeners of a script event the entity received.
     */
    dispatchReceived(event: ScriptEventReceived): void {
        this.#received._dispatchEvent(event);
    }

    /**
     * Call the listeners of a script event the entity emitted.
     */
    dispatchEmitted(event: ScriptEventEmitted): void {
        this.#emitted._dispatchEvent(event);
    }
}
