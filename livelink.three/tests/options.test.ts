import { describe, expect, it } from "vitest";

import { DEFAULT_GIZMO_OPTIONS, resolveGizmoOptions } from "../sources/gizmo/options";

//------------------------------------------------------------------------------
describe("resolveGizmoOptions", () => {
    it("gives the defaults when nothing is set", () => {
        expect(resolveGizmoOptions(undefined)).toEqual(DEFAULT_GIZMO_OPTIONS);
        expect(resolveGizmoOptions({})).toEqual(DEFAULT_GIZMO_OPTIONS);
    });

    it("keeps the defaults of the parts left out", () => {
        const options = resolveGizmoOptions({
            style: { colors: { x: "#ff0000" } },
            snapping: { steps: { rotate: 15 } },
            graduations: { grid: { enabled: false } },
        });
        expect(options.style.colors).toEqual({ ...DEFAULT_GIZMO_OPTIONS.style.colors, x: "#ff0000" });
        expect(options.snapping.steps).toEqual({ ...DEFAULT_GIZMO_OPTIONS.snapping.steps, rotate: 15 });
        expect(options.graduations.grid).toEqual({ ...DEFAULT_GIZMO_OPTIONS.graduations.grid, enabled: false });
        expect(options.readout).toBe(DEFAULT_GIZMO_OPTIONS.readout);
    });

    it("replaces arrays and null values whole", () => {
        const options = resolveGizmoOptions({ readout: { offset: [0, -24] }, snapping: { invert_key: null } });
        expect(options.readout.offset).toEqual([0, -24]);
        expect(options.snapping.invert_key).toBeNull();
    });
});
