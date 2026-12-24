/**
 * @category Utils
 */
export class TypedEventTarget<EventMap extends Record<string, Event>> {
    /**
     * Created with the first listener: most targets, the entities of a scene, never get one.
     */
    #event_target: EventTarget | null = null;

    /**
     * @internal
     * Whether a listener was ever added: when none was, an event need not be built.
     */
    get _is_listened(): boolean {
        return this.#event_target !== null;
    }

    /**
     *
     */
    addEventListener<_EventName extends keyof EventMap & string>(
        event_name: _EventName,
        listener: (event: EventMap[_EventName]) => void,
        options?: AddEventListenerOptions | boolean,
    ): void {
        this.#event_target ??= new EventTarget();
        this.#event_target.addEventListener(event_name, listener as EventListener, options);
    }

    /**
     *
     */
    removeEventListener<_EventName extends keyof EventMap & string>(
        event_name: _EventName,
        listener: (event: EventMap[_EventName]) => void,
        options?: EventListenerOptions | boolean,
    ): void {
        this.#event_target?.removeEventListener(event_name, listener as EventListener, options);
    }

    /**
     * @internal
     */
    _dispatchEvent<T extends keyof EventMap>(event: EventMap[T]): boolean {
        return this.#event_target?.dispatchEvent(event as Event) ?? true;
    }
}
