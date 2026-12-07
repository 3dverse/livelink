import { afterEach, describe, it, expect, vi } from "vitest";

import { routeConsoleToStderr } from "../sources/stdio";

//------------------------------------------------------------------------------
// The test runner replaces the console's streams, so these tests watch `console.error`, which
// writes to standard error, rather than the process's streams.
describe("routeConsoleToStderr", () => {
    const original = { ...console };

    afterEach(() => {
        Object.assign(console, original);
        vi.restoreAllMocks();
    });

    it("sends every console output to standard error", () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});

        routeConsoleToStderr({ debug: true });
        console.log("log");
        console.info("info");
        console.warn("warn");
        console.debug("debug");

        expect(error.mock.calls).toEqual([["log"], ["info"], ["warn"], ["debug"]]);
    });

    it("drops debug output unless asked", () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});

        routeConsoleToStderr({ debug: false });
        console.debug("debug");

        expect(error).not.toHaveBeenCalled();
    });
});
