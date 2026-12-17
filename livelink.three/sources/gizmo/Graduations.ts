import * as THREE from "three";

import type { GizmoControls } from "./controls";
import type { GizmoColors, GizmoGraduations, TickKind } from "./options";
import {
    getAxisColor,
    getGizmoUnit,
    getSingleAxisColor,
    getWorldPlane,
    getWorldRotationAxis,
    getWorldTranslationAxis,
    RING_RADIUS,
    VIEW_RING_RADIUS,
} from "./space";
import { getLatticeStep, getRotationTicks, getTranslationTicks } from "./ticks";

//------------------------------------------------------------------------------
const TICK_KINDS: ReadonlyArray<TickKind> = ["minor", "medium", "major"];
const WHITE = new THREE.Color("#ffffff");
const EPSILON_SQUARED = 1e-12;
const RGBA = 4;

/**
 * Drawn over the gizmo's own handles.
 */
export const GRADUATIONS_RENDER_ORDER = 1001;

type Lines = THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
type Segments = Record<TickKind, Array<number>>;

//------------------------------------------------------------------------------
/**
 * Graduations shown while dragging a gizmo handle: around the ring being rotated, along the axis being
 * moved, or a grid fading out across the plane being moved in. They start where the drag started, so
 * snapped values fall on graduations.
 */
export class Graduations {
    readonly group = new THREE.Group();
    readonly #ticks: Readonly<Record<TickKind, Lines>>;
    readonly #grid: Lines;
    #lattice: PlaneLattice | null = null;

    constructor() {
        const createLines = (material: THREE.LineBasicMaterial): Lines => {
            const lines = new THREE.LineSegments(new THREE.BufferGeometry(), material);
            lines.renderOrder = GRADUATIONS_RENDER_ORDER;
            lines.frustumCulled = false;
            this.group.add(lines);
            return lines;
        };
        const createTicks = (): Lines =>
            createLines(new THREE.LineBasicMaterial({ transparent: true, depthTest: false, depthWrite: false }));

        this.#ticks = { minor: createTicks(), medium: createTicks(), major: createTicks() };
        // The grid fades out through per-vertex alpha.
        this.#grid = createLines(
            new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthTest: false, depthWrite: false }),
        );
        this.group.visible = false;
    }

    /**
     * The material of the plane grid, the graduation most likely to cross the scene.
     */
    get grid_material(): THREE.LineBasicMaterial {
        return this.#grid.material;
    }

    /**
     * Shows the graduations for the drag that just started, or hides them for handles without any.
     */
    show({
        controls,
        camera,
        options,
        colors,
    }: {
        controls: GizmoControls;
        camera: Readonly<THREE.Camera>;
        options: GizmoGraduations;
        colors: GizmoColors;
    }): void {
        const center = controls.worldPositionStart.clone();
        const unit = getGizmoUnit({ center, camera, size: controls.size });

        this.#clear();
        let is_shown = false;

        this.#lattice =
            controls.mode === "translate" && options.grid.enabled
                ? getPlaneLattice({ controls, center, unit, options, colors })
                : null;
        if (this.#lattice) {
            this.#drawGrid({ focus: center });
            is_shown = true;
        }

        const ticks =
            controls.mode === "rotate" && options.rotation.enabled
                ? getRotationSegments({ controls, camera, center, unit, options })
                : controls.mode === "translate" && options.translation.enabled
                  ? getTranslationSegments({ controls, camera, center, unit, options })
                  : null;
        if (ticks) {
            const color = getAxisColor({ axis: controls.axis, colors }).lerp(WHITE, options.tick_whiteness);
            for (const kind of TICK_KINDS) {
                setGeometry({ lines: this.#ticks[kind], positions: ticks[kind] });
                this.#ticks[kind].material.color.copy(color);
                this.#ticks[kind].material.opacity = options.tick_opacities[kind];
            }
            is_shown = true;
        }

        this.group.visible = is_shown;
    }

    /**
     * Follows the dragged entity: the plane grid is drawn around it, on the lattice of the drag.
     */
    update({ position }: { position: THREE.Vector3 }): void {
        if (this.#lattice && this.group.visible) {
            this.#drawGrid({ focus: position });
        }
    }

    hide(): void {
        this.group.visible = false;
        this.#lattice = null;
    }

    dispose(): void {
        for (const lines of [...Object.values(this.#ticks), this.#grid]) {
            lines.geometry.dispose();
            lines.material.dispose();
        }
    }

    #drawGrid({ focus }: { focus: THREE.Vector3 }): void {
        if (this.#lattice) {
            const grid = buildPlaneGrid({ lattice: this.#lattice, focus });
            setGeometry({ lines: this.#grid, positions: grid.positions, colors: grid.colors });
        }
    }

    /**
     * Empties every line set, so that nothing from a previous drag remains.
     */
    #clear(): void {
        for (const lines of [...Object.values(this.#ticks), this.#grid]) {
            setGeometry({ lines, positions: [] });
        }
    }
}

//------------------------------------------------------------------------------
function setGeometry({
    lines,
    positions,
    colors,
}: {
    lines: Lines;
    positions: Array<number>;
    colors?: Array<number>;
}): void {
    lines.geometry.dispose();
    const geometry = new THREE.BufferGeometry().setAttribute(
        "position",
        new THREE.Float32BufferAttribute(positions, 3),
    );
    if (colors) {
        geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, RGBA));
    }
    lines.geometry = geometry;
}

//------------------------------------------------------------------------------
/**
 * Ticks pointing outward from the ring being rotated, from the direction the drag started.
 */
function getRotationSegments({
    controls,
    camera,
    center,
    unit,
    options,
}: {
    controls: GizmoControls;
    camera: Readonly<THREE.Camera>;
    center: THREE.Vector3;
    unit: number;
    options: GizmoGraduations;
}): Segments | null {
    const axis = getWorldRotationAxis({ controls, camera });
    if (!axis) {
        return null;
    }
    const from = controls.pointStart.clone().projectOnPlane(axis);
    if (from.lengthSq() < EPSILON_SQUARED) {
        return null;
    }
    from.normalize();
    const toward = new THREE.Vector3().crossVectors(axis, from);

    const radius = (controls.axis === "E" ? VIEW_RING_RADIUS : RING_RADIUS) * unit;
    const snap_degrees = controls.rotationSnap ? THREE.MathUtils.radToDeg(controls.rotationSnap) : null;

    const segments: Segments = { minor: [], medium: [], major: [] };
    for (const { degrees, kind } of getRotationTicks({ snap_degrees, ...options.rotation })) {
        const angle = THREE.MathUtils.degToRad(degrees);
        const direction = from.clone().multiplyScalar(Math.cos(angle)).addScaledVector(toward, Math.sin(angle));
        const inner = center.clone().addScaledVector(direction, radius);
        const outer = center.clone().addScaledVector(direction, radius + options.tick_lengths[kind] * unit);
        segments[kind].push(...inner.toArray(), ...outer.toArray());
    }
    return segments;
}

//------------------------------------------------------------------------------
/**
 * Ticks across the axis being moved, facing the camera, from where the drag started.
 */
function getTranslationSegments({
    controls,
    camera,
    center,
    unit,
    options,
}: {
    controls: GizmoControls;
    camera: Readonly<THREE.Camera>;
    center: THREE.Vector3;
    unit: number;
    options: GizmoGraduations;
}): Segments | null {
    const axis = getWorldTranslationAxis(controls);
    if (!axis) {
        return null;
    }

    const to_camera = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld).sub(center);
    const across = new THREE.Vector3().crossVectors(axis, to_camera);
    if (across.lengthSq() < EPSILON_SQUARED) {
        return null;
    }
    across.normalize();

    const segments: Segments = { minor: [], medium: [], major: [] };
    const ticks = getTranslationTicks({ snap_step: controls.translationSnap, unit, ...options.translation });
    for (const { offset, kind } of ticks) {
        const point = center.clone().addScaledVector(axis, offset);
        const half_length = (options.tick_lengths[kind] * unit) / 2;
        segments[kind].push(
            ...point.clone().addScaledVector(across, -half_length).toArray(),
            ...point.clone().addScaledVector(across, half_length).toArray(),
        );
    }
    return segments;
}

//------------------------------------------------------------------------------
/**
 * The lattice of the plane grid: fixed for the whole drag, anchored where it started, so that snapped
 * positions stay on its lines.
 */
type PlaneLattice = {
    readonly origin: THREE.Vector3;
    readonly u: THREE.Vector3;
    readonly v: THREE.Vector3;
    readonly step: number;
    readonly major: number;
    readonly half_cells: number;
    readonly opacities: { readonly minor: number; readonly major: number };
    readonly color: THREE.Color;
};

//------------------------------------------------------------------------------
function getPlaneLattice({
    controls,
    center,
    unit,
    options,
    colors,
}: {
    controls: GizmoControls;
    center: THREE.Vector3;
    unit: number;
    options: GizmoGraduations;
    colors: GizmoColors;
}): PlaneLattice | null {
    const plane = getWorldPlane(controls);
    if (!plane) {
        return null;
    }
    const { grid } = options;
    const { step, major } = getLatticeStep({
        snap_step: controls.translationSnap,
        unit,
        per_unit: grid.cells_per_unit,
        major_every: grid.major_every,
    });

    // Tinted with the color of the axis normal to the plane, as the plane handles are.
    const color = new THREE.Color(getSingleAxisColor({ axis: plane.normal, colors })).lerp(WHITE, grid.whiteness);

    return {
        origin: center.clone(),
        u: plane.u,
        v: plane.v,
        step,
        major,
        half_cells: grid.half_cells,
        opacities: grid.opacities,
        color,
    };
}

//------------------------------------------------------------------------------
/**
 * The grid around a point of the plane, fading out with the distance to it.
 */
function buildPlaneGrid({ lattice, focus }: { lattice: PlaneLattice; focus: THREE.Vector3 }): {
    positions: Array<number>;
    colors: Array<number>;
} {
    const { origin, u, v, step, major, half_cells, opacities, color } = lattice;
    const extent = half_cells * step;

    // Where the focus is, in lattice coordinates, and the cell it is in.
    const relative = focus.clone().sub(origin);
    const focus_a = relative.dot(u);
    const focus_b = relative.dot(v);
    const cell_a = Math.round(focus_a / step);
    const cell_b = Math.round(focus_b / step);

    const positions: Array<number> = [];
    const colors: Array<number> = [];
    const point = new THREE.Vector3();
    const pushVertex = (a: number, b: number, opacity: number): void => {
        point.copy(origin).addScaledVector(u, a).addScaledVector(v, b);
        const fade = Math.max(0, 1 - Math.hypot(a - focus_a, b - focus_b) / extent) ** 2;
        positions.push(point.x, point.y, point.z);
        colors.push(color.r, color.g, color.b, opacity * fade);
    };
    const opacityOf = (line: number): number => (line % major === 0 ? opacities.major : opacities.minor);

    // Lines along each axis, split into one segment per cell so that the fade follows the distance.
    for (let offset = -half_cells; offset <= half_cells; offset++) {
        const line_a = cell_a + offset;
        const line_b = cell_b + offset;
        for (let cell = -half_cells; cell < half_cells; cell++) {
            pushVertex((cell_a + cell) * step, line_b * step, opacityOf(line_b));
            pushVertex((cell_a + cell + 1) * step, line_b * step, opacityOf(line_b));
            pushVertex(line_a * step, (cell_b + cell) * step, opacityOf(line_a));
            pushVertex(line_a * step, (cell_b + cell + 1) * step, opacityOf(line_a));
        }
    }
    return { positions, colors };
}
