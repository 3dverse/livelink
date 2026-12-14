import { describe, expect, it } from "vitest";

import { DEFAULT_GIZMO_OPTIONS } from "../sources/gizmo/options";
import { formatGizmoDrag, formatGizmoStep, type GizmoDrag } from "../sources/gizmo/readout";

//------------------------------------------------------------------------------
const IDENTITY = [0, 0, 0, 1] as const;
const format = DEFAULT_GIZMO_OPTIONS.readout;

//------------------------------------------------------------------------------
function text(overrides: Partial<GizmoDrag>): string {
    const drag: GizmoDrag = {
        mode: "translate",
        space: "world",
        axis: "X",
        start: { position: [0, 0, 0], orientation: IDENTITY, scale: [1, 1, 1] },
        current: { position: [0, 0, 0], scale: [1, 1, 1] },
        rotation_angle: 0,
        ...overrides,
    };
    return formatGizmoDrag({ drag, format });
}

//------------------------------------------------------------------------------
describe("formatGizmoDrag", () => {
    it("shows the signed distance along a dragged axis", () => {
        expect(text({ axis: "X", current: { position: [1.25, 0, 0], scale: [1, 1, 1] } })).toBe("X +1.250 m");
        expect(text({ axis: "Y", current: { position: [0, -0.5, 0], scale: [1, 1, 1] } })).toBe("Y -0.500 m");
    });

    it("measures along the entity's axis in local space", () => {
        // Rotated 90° around Z: local X points along world Y.
        const quarter_turn = [0, 0, Math.SQRT1_2, Math.SQRT1_2] as const;
        const drag = {
            space: "local",
            axis: "X",
            start: { position: [0, 0, 0], orientation: quarter_turn, scale: [1, 1, 1] },
            current: { position: [0, 2, 0], scale: [1, 1, 1] },
        } as const;
        expect(text(drag)).toBe("X +2.000 m");
    });

    it("shows the distance for plane and free moves", () => {
        expect(text({ axis: "XY", current: { position: [3, 4, 0], scale: [1, 1, 1] } })).toBe("5.000 m");
    });

    it("shows the rotation in degrees", () => {
        expect(text({ mode: "rotate", axis: "Y", rotation_angle: Math.PI / 4 })).toBe("Y +45.0°");
        expect(text({ mode: "rotate", axis: "E", rotation_angle: -Math.PI / 2 })).toBe("-90.0°");
    });

    it("shows the scale factor", () => {
        const drag = {
            mode: "scale",
            axis: "XYZ",
            start: { position: [0, 0, 0], orientation: IDENTITY, scale: [2, 2, 2] },
            current: { position: [0, 0, 0], scale: [3, 3, 3] },
        } as const;
        expect(text(drag)).toBe("×1.50");
    });

    it("follows the configured digits and unit", () => {
        const drag: GizmoDrag = {
            mode: "translate",
            space: "world",
            axis: "Z",
            start: { position: [0, 0, 0], orientation: IDENTITY, scale: [1, 1, 1] },
            current: { position: [0, 0, 0.123456], scale: [1, 1, 1] },
            rotation_angle: 0,
        };
        const custom = { unit: "u", digits: { distance: 1, angle: 0, scale: 0 } };
        expect(formatGizmoDrag({ drag, format: custom })).toBe("Z +0.1 u");
    });
});

//------------------------------------------------------------------------------
describe("formatGizmoStep", () => {
    it("formats steps with their unit", () => {
        expect(formatGizmoStep({ mode: "translate", step: 0.25, unit: "m" })).toBe("0.25 m");
        expect(formatGizmoStep({ mode: "rotate", step: 15, unit: "m" })).toBe("15°");
        expect(formatGizmoStep({ mode: "scale", step: 0.25, unit: "m" })).toBe("×0.25");
    });
});
