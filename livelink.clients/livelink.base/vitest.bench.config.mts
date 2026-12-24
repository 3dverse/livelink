import { defineConfig } from "vitest/config";
import base from "./vitest.config.mjs";

// `npm run bench` times the benchmarks; `npm run bench:memory` reports the heap entities take.
export default defineConfig({
    ...base,
    test: {
        ...base.test,
        include: ["benchmarks/**/*.report.ts"],
        benchmark: { include: ["benchmarks/**/*.bench.ts"] },
        pool: "forks",
        execArgv: ["--expose-gc"],
    },
});
