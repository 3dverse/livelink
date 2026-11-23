import { describe, it, expect, vi } from "vitest";

import { DeadlineError, timeoutFromEnv, withDeadline } from "../sources/deadline";

//------------------------------------------------------------------------------
describe("timeoutFromEnv", () => {
    const read = (value?: string): number =>
        timeoutFromEnv({ env: { TIMEOUT: value }, name: "TIMEOUT", default_ms: 30_000 });

    it("reads a positive number of milliseconds, or the default when unset", () => {
        expect(read("1500")).toBe(1500);
        expect(read()).toBe(30_000);
        expect(read("")).toBe(30_000);
    });

    it("refuses anything else, naming the variable", () => {
        for (const value of ["abc", "0", "-5", "Infinity"]) {
            expect(() => read(value)).toThrow(`TIMEOUT must be a positive number of milliseconds, not "${value}".`);
        }
    });
});

//------------------------------------------------------------------------------
describe("withDeadline", () => {
    it("settles with the promise when it settles in time", async () => {
        await expect(withDeadline({ promise: Promise.resolve(1), ms: 50, what: "Work" })).resolves.toBe(1);
        await expect(
            withDeadline({ promise: Promise.reject(new Error("refused")), ms: 50, what: "Work" }),
        ).rejects.toThrow("refused");
    });

    it("rejects at the deadline, and hands a late value to onLate", async () => {
        let resolve!: (value: number) => void;
        const onLate = vi.fn();

        const result = withDeadline({ promise: new Promise<number>(r => (resolve = r)), ms: 10, what: "Work", onLate });

        await expect(result).rejects.toThrow(new DeadlineError({ what: "Work", ms: 10 }));
        resolve(7);
        await vi.waitFor(() => expect(onLate).toHaveBeenCalledWith(7));
    });
});
