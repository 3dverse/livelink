/**
 * The host APIs livelink.base may use: those both browsers and Node (22 and later) provide.
 *
 * Base compiles against ES2022 and this file only, so neither a browser API (the DOM, canvases,
 * video frames, window) nor a Node one (process, Buffer, node: modules) compiles here. The SDKs
 * compiling these sources bring their own platform's full declarations instead of this file.
 *
 * Declare a name here only when both platforms provide it, with the shape they give it.
 */

//------------------------------------------------------------------------------
interface Console {
    assert(condition?: boolean, ...data: unknown[]): void;
    debug(...data: unknown[]): void;
    error(...data: unknown[]): void;
    info(...data: unknown[]): void;
    log(...data: unknown[]): void;
    warn(...data: unknown[]): void;
}

declare const console: Console;

//------------------------------------------------------------------------------
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- as the platforms declare it
type TimerHandler = (...args: any[]) => void;

declare function setTimeout(handler: TimerHandler, timeout?: number): number;
declare function clearTimeout(id: number | undefined): void;
declare function setInterval(handler: TimerHandler, timeout?: number): number;
declare function clearInterval(id: number | undefined): void;

interface Performance {
    now(): number;
}

declare const performance: Performance;

//------------------------------------------------------------------------------
interface EventInit {
    bubbles?: boolean;
    cancelable?: boolean;
    composed?: boolean;
}

interface Event {
    readonly type: string;
    readonly cancelable: boolean;
    readonly defaultPrevented: boolean;
    readonly timeStamp: number;
    preventDefault(): void;
    stopPropagation(): void;
    stopImmediatePropagation(): void;
}

declare const Event: {
    prototype: Event;
    new (type: string, eventInitDict?: EventInit): Event;
};

interface MessageEventInit<T = unknown> extends EventInit {
    data?: T;
}

interface MessageEvent<T = unknown> extends Event {
    readonly data: T;
}

declare const MessageEvent: {
    prototype: MessageEvent;
    new <T>(type: string, eventInitDict?: MessageEventInit<T>): MessageEvent<T>;
};

interface EventListener {
    (evt: Event): void;
}

interface EventListenerObject {
    handleEvent(object: Event): void;
}

type EventListenerOrEventListenerObject = EventListener | EventListenerObject;

interface EventListenerOptions {
    capture?: boolean;
}

interface AddEventListenerOptions extends EventListenerOptions {
    once?: boolean;
    passive?: boolean;
}

interface EventTarget {
    addEventListener(
        type: string,
        callback: EventListenerOrEventListenerObject | null,
        options?: AddEventListenerOptions | boolean,
    ): void;
    dispatchEvent(event: Event): boolean;
    removeEventListener(
        type: string,
        callback: EventListenerOrEventListenerObject | null,
        options?: EventListenerOptions | boolean,
    ): void;
}

declare const EventTarget: {
    prototype: EventTarget;
    new (): EventTarget;
};

//------------------------------------------------------------------------------
interface RequestInit {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
}

interface Response {
    readonly ok: boolean;
    readonly status: number;
    readonly statusText: string;
    json(): Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- as the platforms declare it
    text(): Promise<string>;
}

declare function fetch(input: string, init?: RequestInit): Promise<Response>;

//------------------------------------------------------------------------------
interface Crypto {
    randomUUID(): `${string}-${string}-${string}-${string}-${string}`;
}

declare const crypto: Crypto;

//------------------------------------------------------------------------------
interface TextDecoder {
    decode(input?: Uint8Array): string;
}

declare const TextDecoder: {
    prototype: TextDecoder;
    new (): TextDecoder;
};
