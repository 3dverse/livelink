import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "../sources/logger";

const LEVELS = ["debug", "info", "warn", "error"] as const;

/**
 * What the console received, by level, for one call at each level.
 */
function logAtEachLevel(): Array<string> {
    const received: Array<string> = [];
    const spies = LEVELS.map(level =>
        // loglevel writes its debug messages with `console.log`.
        vi.spyOn(console, level === "debug" ? "log" : level).mockImplementation(() => received.push(level)),
    );
    // A logger takes the console's methods when its level is set: set again, the spies in place.
    logger.setLevel(logger.getLevel(), false);

    for (const level of LEVELS) {
        logger[level]("message");
    }

    spies.forEach(spy => spy.mockRestore());
    return received;
}

describe("logger", () => {
    afterEach(() => {
        logger.methodFactory = originalFactory;
        logger.resetLevel();
    });
    const originalFactory = logger.methodFactory;

    it("shows warnings and errors by default", () => {
        expect(logAtEachLevel()).toEqual(["warn", "error"]);
    });

    it("shows everything at the debug level", () => {
        logger.setLevel("debug", false);

        expect(logAtEachLevel()).toEqual(["debug", "info", "warn", "error"]);
    });

    it("shows nothing when silent", () => {
        logger.setLevel("silent", false);

        expect(logAtEachLevel()).toEqual([]);
    });

    it("writes where its method factory says", () => {
        const received: Array<[string, ...Array<unknown>]> = [];
        logger.methodFactory =
            level =>
            (...message): void => {
                received.push([level, ...message]);
            };
        logger.rebuild();

        logger.warn("message", 1);

        expect(received).toEqual([["warn", "message", 1]]);
    });
});
