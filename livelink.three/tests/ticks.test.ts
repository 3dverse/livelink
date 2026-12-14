import { describe, expect, it } from "vitest";

import { DEFAULT_GIZMO_OPTIONS } from "../sources/gizmo/options";
import { getRotationTicks, getRoundStep, getTranslationTicks } from "../sources/gizmo/ticks";

//------------------------------------------------------------------------------
const { rotation, translation } = DEFAULT_GIZMO_OPTIONS.graduations;

//------------------------------------------------------------------------------
describe("getRotationTicks", () => {
    it("ticks every 5° without snapping, medium every 15° and major every 90°", () => {
        const ticks = getRotationTicks({ snap_degrees: null, ...rotation });
        expect(ticks).toHaveLength(72);
        expect(ticks.slice(0, 4)).toEqual([
            { degrees: 0, kind: "major" },
            { degrees: 5, kind: "minor" },
            { degrees: 10, kind: "minor" },
            { degrees: 15, kind: "medium" },
        ]);
        expect(ticks.find(tick => tick.degrees === 90)?.kind).toBe("major");
    });

    it("ticks every snapping step", () => {
        const ticks = getRotationTicks({ snap_degrees: 45, ...rotation });
        expect(ticks.map(tick => tick.degrees)).toEqual([0, 45, 90, 135, 180, 225, 270, 315]);
    });

    it("follows the configured step and emphasis", () => {
        const ticks = getRotationTicks({ snap_degrees: null, step: 30, medium_every: 60, major_every: 180 });
        expect(ticks.map(tick => tick.kind)).toEqual([
            "major",
            "minor",
            "medium",
            "minor",
            "medium",
            "minor",
            "major",
            "minor",
            "medium",
            "minor",
            "medium",
            "minor",
        ]);
    });
});

//------------------------------------------------------------------------------
describe("getTranslationTicks", () => {
    it("ticks every snapping step, major every whole meter", () => {
        const ticks = getTranslationTicks({ ...translation, snap_step: 0.25, unit: 1, count: 4 });
        expect(ticks).toEqual([
            { offset: -1, kind: "major" },
            { offset: -0.75, kind: "minor" },
            { offset: -0.5, kind: "minor" },
            { offset: -0.25, kind: "minor" },
            { offset: 0.25, kind: "minor" },
            { offset: 0.5, kind: "minor" },
            { offset: 0.75, kind: "minor" },
            { offset: 1, kind: "major" },
        ]);
    });

    it("picks a round step for the gizmo size without snapping", () => {
        const ticks = getTranslationTicks({ ...translation, snap_step: null, unit: 4.6, count: 5 });
        expect(ticks.map(tick => tick.offset)).toEqual([-2.5, -2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2, 2.5]);
        expect(ticks.filter(tick => tick.kind === "major").map(tick => tick.offset)).toEqual([-2.5, 2.5]);
    });
});

//------------------------------------------------------------------------------
describe("getRoundStep", () => {
    it("rounds to 1, 2 or 5 times a power of ten", () => {
        expect(getRoundStep(0.37)).toBe(0.5);
        expect(getRoundStep(0.13)).toBe(0.1);
        expect(getRoundStep(2.6)).toBe(2);
        expect(getRoundStep(8)).toBe(10);
    });
});
