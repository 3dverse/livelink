/**
 * Send every console output to standard error. Over the stdio transport, standard output carries
 * the protocol's messages, and the SDK and the core log there by default: a single line would
 * corrupt the stream.
 *
 * @param params.debug - Keep `console.debug`, which the core uses for every message it receives.
 * Dropped otherwise.
 */
export function routeConsoleToStderr({ debug }: { debug: boolean }): void {
    const toStderr = (...args: Array<unknown>): void => console.error(...args);
    console.log = toStderr;
    console.info = toStderr;
    console.warn = toStderr;
    console.debug = debug ? toStderr : (): void => {};
}
