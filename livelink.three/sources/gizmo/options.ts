/**
 * A CSS color string or a hexadecimal number, e.g. `"#f0566a"` or `0xf0566a`.
 */
export type GizmoColor = string | number;

//------------------------------------------------------------------------------
/**
 * What the gizmo does to the entity.
 */
export type GizmoMode = "translate" | "rotate" | "scale";

/**
 * Whether the gizmo axes follow the world or the entity.
 */
export type GizmoSpace = "world" | "local";

/**
 * A modifier key, as named by `KeyboardEvent.getModifierState`.
 */
export type GizmoModifier = "Shift" | "Control" | "Alt" | "Meta";

/**
 * How prominent a graduation is.
 */
export type TickKind = "minor" | "medium" | "major";

//------------------------------------------------------------------------------
/**
 * Colors of the handles, and of the hovered or dragged one.
 */
export type GizmoColors = {
    readonly x: GizmoColor;
    readonly y: GizmoColor;
    readonly z: GizmoColor;
    readonly active: GizmoColor;
};

/**
 * Look of the handles. Lengths are in gizmo units: the rotation rings have a radius of 0.5.
 */
export type GizmoStyle = {
    /**
     * Whether the handles are redrawn with the shapes below. When off, three's own shapes are kept,
     * with the colors and size below.
     */
    readonly custom_shapes: boolean;
    readonly colors: GizmoColors;
    /**
     * Size on screen, relative to three's default.
     */
    readonly size: number;
    readonly shaft_radius: number;
    readonly tip_radius: number;
    readonly tip_length: number;
    readonly dot_radius: number;
    readonly ring_thickness: number;
    readonly plane_size: number;
    readonly plane_corner_radius: number;
    readonly center_radius: number;
    readonly opacities: {
        /** Lines drawn along the hovered or dragged axis. */
        readonly guides: number;
        readonly planes: number;
        readonly center: number;
        /** The ring rotating around the view direction. */
        readonly view_ring: number;
        /** The disc rotating freely. */
        readonly trackball: number;
    };
};

/**
 * Snapping to steps while dragging.
 */
export type GizmoSnapping = {
    readonly enabled: boolean;
    /**
     * Steps per mode: meters, degrees, and scale increments.
     */
    readonly steps: Readonly<Record<GizmoMode, number>>;
    /**
     * Key inverting snapping while held, or null.
     */
    readonly invert_key: GizmoModifier | null;
};

/**
 * Dragging the center handle of the move gizmo places the entity on the surface under the pointer,
 * its bounding box resting on it.
 */
export type GizmoSurfaceSnapping = {
    readonly enabled: boolean;
    /**
     * Key inverting surface snapping while held, or null.
     */
    readonly invert_key: GizmoModifier | null;
    readonly outline_color: GizmoColor;
};

/**
 * Graduations shown while dragging: around the rotated ring, along the moved axis, and a grid across
 * the plane moved in. They start where the drag started, so snapped values fall on them.
 */
export type GizmoGraduations = {
    readonly rotation: {
        readonly enabled: boolean;
        /** Degrees between ticks when not snapping; with snapping, one tick per step. */
        readonly step: number;
        readonly medium_every: number;
        readonly major_every: number;
    };
    readonly translation: {
        readonly enabled: boolean;
        /** Ticks on each side of the drag start. */
        readonly count: number;
        /** Ticks per gizmo unit when not snapping, rounded to 1, 2 or 5 times a power of ten. */
        readonly ticks_per_unit: number;
        readonly major_every: number;
    };
    readonly grid: {
        readonly enabled: boolean;
        /** Cells from the center to the edge, where the grid has faded out. */
        readonly half_cells: number;
        /** Cells per gizmo unit when not snapping, rounded to 1, 2 or 5 times a power of ten. */
        readonly cells_per_unit: number;
        readonly major_every: number;
        readonly opacities: { readonly minor: number; readonly major: number };
        /** How much the color of the plane's normal axis is mixed with white. */
        readonly whiteness: number;
    };
    /** Lengths in gizmo units. */
    readonly tick_lengths: Readonly<Record<TickKind, number>>;
    readonly tick_opacities: Readonly<Record<TickKind, number>>;
    /** How much the color of the axis is mixed with white. */
    readonly tick_whiteness: number;
};

/**
 * The angle swept while rotating, drawn as a filled arc.
 */
export type GizmoSweptArc = {
    readonly enabled: boolean;
    readonly opacity: number;
};

/**
 * The change being made, shown next to the pointer while dragging.
 */
export type GizmoReadoutOptions = {
    readonly enabled: boolean;
    /** Offset from the pointer, in pixels. */
    readonly offset: readonly [number, number];
    readonly digits: { readonly distance: number; readonly angle: number; readonly scale: number };
    readonly unit: string;
};

/**
 * Everything about the gizmo except what it does (mode and space).
 */
export type GizmoOptions = {
    readonly style: GizmoStyle;
    readonly snapping: GizmoSnapping;
    readonly surface_snapping: GizmoSurfaceSnapping;
    readonly graduations: GizmoGraduations;
    readonly swept_arc: GizmoSweptArc;
    readonly readout: GizmoReadoutOptions;
};

/**
 * Options where any part can be left out, taking its default.
 */
export type PartialGizmoOptions = DeepPartial<GizmoOptions>;

type DeepPartial<T> = T extends readonly unknown[]
    ? T
    : T extends object
      ? { readonly [K in keyof T]?: DeepPartial<T[K]> }
      : T;

//------------------------------------------------------------------------------
/**
 * Unreal Engine's snapping increments, converted from centimeters to meters.
 */
export const GIZMO_SNAP_STEP_CHOICES: Readonly<Record<GizmoMode, ReadonlyArray<number>>> = {
    translate: [0.01, 0.05, 0.1, 0.5, 1, 5, 10],
    rotate: [5, 10, 15, 30, 45, 60, 90, 120],
    scale: [0.0625, 0.125, 0.25, 0.5, 1],
};

/**
 *
 */
export const DEFAULT_GIZMO_OPTIONS: GizmoOptions = {
    style: {
        custom_shapes: true,
        colors: { x: "#f0566a", y: "#6cc551", z: "#4a8cf0", active: "#ffffff" },
        size: 0.85,
        shaft_radius: 0.006,
        tip_radius: 0.032,
        tip_length: 0.085,
        dot_radius: 0.032,
        ring_thickness: 0.0045,
        plane_size: 0.1,
        plane_corner_radius: 0.025,
        center_radius: 0.045,
        opacities: { guides: 0.2, planes: 0.35, center: 0.5, view_ring: 0.25, trackball: 0.1 },
    },
    snapping: {
        enabled: false,
        // Unreal's defaults: 10 cm, 10°, 0.25.
        steps: { translate: 0.1, rotate: 10, scale: 0.25 },
        invert_key: "Shift",
    },
    surface_snapping: {
        enabled: false,
        invert_key: "Control",
        outline_color: "#ffffff",
    },
    graduations: {
        rotation: { enabled: true, step: 5, medium_every: 15, major_every: 90 },
        translation: { enabled: true, count: 25, ticks_per_unit: 10, major_every: 5 },
        grid: {
            enabled: true,
            half_cells: 20,
            cells_per_unit: 10,
            major_every: 5,
            opacities: { minor: 0.25, major: 0.55 },
            whiteness: 0.5,
        },
        tick_lengths: { minor: 0.03, medium: 0.055, major: 0.09 },
        tick_opacities: { minor: 0.45, medium: 0.7, major: 0.95 },
        tick_whiteness: 0.35,
    },
    swept_arc: { enabled: true, opacity: 0.3 },
    readout: {
        enabled: true,
        offset: [16, 16],
        digits: { distance: 3, angle: 1, scale: 2 },
        unit: "m",
    },
};

//------------------------------------------------------------------------------
/**
 * The options with every part left out taking its default.
 */
export function resolveGizmoOptions(options: PartialGizmoOptions | undefined): GizmoOptions {
    return merge(DEFAULT_GIZMO_OPTIONS, options) as GizmoOptions;
}

//------------------------------------------------------------------------------
function merge(defaults: unknown, overrides: unknown): unknown {
    if (overrides === undefined) {
        return defaults;
    }
    if (!isRecord(defaults) || !isRecord(overrides)) {
        return overrides;
    }
    const result: Record<string, unknown> = { ...defaults };
    for (const [key, value] of Object.entries(overrides)) {
        if (value !== undefined) {
            result[key] = merge(defaults[key], value);
        }
    }
    return result;
}

//------------------------------------------------------------------------------
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
