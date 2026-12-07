/**
 * A timeout in milliseconds read from an environment variable, or its default when unset.
 *
 * @throws If the variable is set to anything but a positive number.
 */
export function timeoutFromEnv({
    env,
    name,
    default_ms,
}: {
    env: Record<string, string | undefined>;
    name: string;
    default_ms: number;
}): number {
    const value = env[name];
    if (value === undefined || value === "") {
        return default_ms;
    }

    const ms = Number(value);
    if (!Number.isFinite(ms) || ms <= 0) {
        throw new Error(`${name} must be a positive number of milliseconds, not "${value}".`);
    }
    return ms;
}

/**
 * Raised when an operation on a session did not settle within its deadline.
 */
export class DeadlineError extends Error {
    constructor({ what, ms }: { what: string; ms: number }) {
        super(`${what} did not complete within ${ms / 1000}s.`);
        this.name = "DeadlineError";
    }
}

/**
 * Settle with the promise, or reject with a {@link DeadlineError} once `ms` have passed.
 *
 * The core never rejects a connection that fails nor a request left open by a disconnection, so
 * without a deadline a tool call would hang forever. A promise that resolves after its deadline is
 * handed to `onLate`, so that what it produced (a connection) can be released rather than leaked.
 */
export function withDeadline<T>({
    promise,
    ms,
    what,
    onLate,
}: {
    promise: Promise<T>;
    ms: number;
    what: string;
    onLate?: (value: T) => void;
}): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        let expired = false;
        const timer = setTimeout(() => {
            expired = true;
            reject(new DeadlineError({ what, ms }));
        }, ms);

        promise.then(
            value => {
                if (expired) {
                    onLate?.(value);
                    return;
                }
                clearTimeout(timer);
                resolve(value);
            },
            (error: unknown) => {
                if (expired) {
                    return;
                }
                clearTimeout(timer);
                reject(error);
            },
        );
    });
}
