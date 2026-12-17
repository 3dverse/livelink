import * as THREE from "three";

import type { TransformControls } from "../types/ThreeTransformControls";
import type { GizmoMode, GizmoStyle } from "./options";
import { RING_RADIUS } from "./space";

//------------------------------------------------------------------------------
type Vec3 = readonly [number, number, number];
type SingleAxis = "X" | "Y" | "Z";

/**
 * The internals of three's TransformControls the style relies on.
 */
type ControlsInternals = TransformControls & {
    _gizmo?: {
        gizmo: Record<GizmoMode, THREE.Object3D>;
        helper: Record<GizmoMode, THREE.Object3D>;
        materialLib?: Record<string, HandleMaterial>;
    };
    setColors?(
        x: THREE.ColorRepresentation,
        y: THREE.ColorRepresentation,
        z: THREE.ColorRepresentation,
        active: THREE.ColorRepresentation,
    ): void;
};

/**
 * A material as TransformControls uses it: it caches the base color and opacity on first render, then
 * restores them every frame after highlighting.
 */
type HandleMaterial = THREE.MeshBasicMaterial & { _color?: THREE.Color; _opacity?: number };

const MODES: ReadonlyArray<GizmoMode> = ["translate", "rotate", "scale"];
const AXIS_INDEX: Readonly<Record<SingleAxis, 0 | 1 | 2>> = { X: 0, Y: 1, Z: 2 };

/**
 * Where three puts its handles: arrow tips and dots at the end of each axis, plane squares off the
 * center.
 */
const HANDLE_DISTANCE = 0.5;
const PLANE_OFFSET = 0.15;

/**
 * three's scale cubes are larger than this on their depth; its picker boxes are flat.
 */
const MIN_DOT_DEPTH = 0.05;

/**
 * Segments of the round shapes.
 */
const SHAFT_SEGMENTS = 12;
const TIP_SEGMENTS = 24;
const SPHERE_SEGMENTS = { width: 24, height: 16 } as const;
const RING_SEGMENTS = { radial: 8, tubular: 160 } as const;
const CORNER_SEGMENTS = 6;

/**
 * Rotations turning the Y axis of a shape onto each axis, positive and negative.
 */
const AXIS_ROTATIONS: Readonly<Record<SingleAxis, { positive: Vec3 | null; negative: Vec3 }>> = {
    X: { positive: [0, 0, -Math.PI / 2], negative: [0, 0, Math.PI / 2] },
    Y: { positive: null, negative: [Math.PI, 0, 0] },
    Z: { positive: [Math.PI / 2, 0, 0], negative: [-Math.PI / 2, 0, 0] },
};

/**
 * Rotations of the rotation rings, as in three's TransformControls.
 */
const RING_ROTATIONS: Readonly<Record<string, Vec3>> = {
    Y: [0, 0, -Math.PI / 2],
    Z: [0, Math.PI / 2, 0],
    E: [0, Math.PI / 2, 0],
    XYZE: [0, Math.PI / 2, 0],
};

/**
 * Placement of the plane handles, as in three's TransformControls.
 */
const PLANES: Readonly<Record<"XY" | "YZ" | "XZ", { position: Vec3; rotation: Vec3 | null }>> = {
    XY: { position: [PLANE_OFFSET, PLANE_OFFSET, 0], rotation: null },
    YZ: { position: [0, PLANE_OFFSET, PLANE_OFFSET], rotation: [0, Math.PI / 2, 0] },
    XZ: { position: [PLANE_OFFSET, 0, PLANE_OFFSET], rotation: [-Math.PI / 2, 0, 0] },
};

//------------------------------------------------------------------------------
/**
 * Applies a style to three's TransformControls: colors, size, opacities and, unless disabled, our own
 * handle shapes. Only the visible handles change: three's invisible pickers, which handle hovering
 * and dragging, keep their layout, which the new shapes follow.
 *
 * Call it once per TransformControls: three bakes each handle's placement into its geometry, which
 * the shapes are built from.
 */
export function applyGizmoStyle({ controls, style }: { controls: TransformControls; style: GizmoStyle }): void {
    const internals = controls as ControlsInternals;
    setColors({ controls: internals, style });
    controls.setSize(style.size);

    const gizmo = internals._gizmo;
    if (!gizmo) {
        return;
    }

    for (const helper of Object.values(gizmo.helper)) {
        helper.traverse(object => {
            if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
                setLook({ material: object.material as HandleMaterial, opacity: style.opacities.guides });
            }
        });
    }

    const styled_materials = new WeakSet<THREE.Material>();
    for (const mode of MODES) {
        gizmo.gizmo[mode].traverse(object => {
            if (!(object instanceof THREE.Mesh)) {
                return;
            }
            const geometry = style.custom_shapes ? buildHandleGeometry({ mode, mesh: object, style }) : null;
            if (geometry) {
                object.geometry.dispose();
                object.geometry = geometry;
            }
            const material = object.material as HandleMaterial;
            if (!styled_materials.has(material)) {
                styled_materials.add(material);
                styleMaterial({ name: object.name, material, style });
            }
        });
    }
}

//------------------------------------------------------------------------------
/**
 * Older releases of three have no `setColors`: their material library is recolored directly.
 */
function setColors({ controls, style }: { controls: ControlsInternals; style: GizmoStyle }): void {
    const { x, y, z, active } = style.colors;
    if (controls.setColors) {
        controls.setColors(x, y, z, active);
        return;
    }
    const library = controls._gizmo?.materialLib;
    if (!library) {
        return;
    }
    const colors: Record<string, THREE.ColorRepresentation> = {
        xAxis: x,
        yAxis: y,
        zAxis: z,
        active,
        xAxisTransparent: x,
        yAxisTransparent: y,
        zAxisTransparent: z,
        activeTransparent: active,
    };
    for (const [name, color] of Object.entries(colors)) {
        library[name]?.color.set(color);
        library[name]?._color?.set(color);
    }
}

//------------------------------------------------------------------------------
/**
 * Builds the new shape of a handle, placed like three places the original one, or returns null to
 * keep the original.
 */
function buildHandleGeometry({
    mode,
    mesh,
    style,
}: {
    mode: GizmoMode;
    mesh: THREE.Mesh;
    style: GizmoStyle;
}): THREE.BufferGeometry | null {
    const original = mesh.geometry as THREE.BufferGeometry & { parameters?: Record<string, number> };
    const parameters = original.parameters ?? {};
    const name = mesh.name;

    if (mode === "rotate") {
        // Rings, as three builds them: a torus turned to lie in the YZ plane.
        if (original.type !== "TorusGeometry") {
            return null;
        }
        const ring = new THREE.TorusGeometry(
            parameters.radius ?? RING_RADIUS,
            style.ring_thickness,
            RING_SEGMENTS.radial,
            RING_SEGMENTS.tubular,
            parameters.arc ?? Math.PI * 2,
        );
        ring.rotateY(Math.PI / 2).rotateX(Math.PI / 2);
        return place({ geometry: ring, rotation: RING_ROTATIONS[name] ?? null });
    }

    const axis = name === "X" || name === "Y" || name === "Z" ? name : null;
    const is_cylinder = original.type === "CylinderGeometry";

    // Shafts: from the center to the handle, along Y before placement.
    if (axis && is_cylinder && parameters.radiusTop !== 0) {
        const shaft = new THREE.CylinderGeometry(
            style.shaft_radius,
            style.shaft_radius,
            HANDLE_DISTANCE,
            SHAFT_SEGMENTS,
        ).translate(0, HANDLE_DISTANCE / 2, 0);
        return place({ geometry: shaft, rotation: AXIS_ROTATIONS[axis].positive });
    }

    // Arrow tips (translate) and dots (scale), at either end of an axis.
    const is_tip = is_cylinder && parameters.radiusTop === 0;
    const is_dot = original.type === "BoxGeometry" && (parameters.depth ?? 0) > MIN_DOT_DEPTH;
    if (axis && (is_tip || is_dot)) {
        // One handle per axis, at its positive end. The negative end stays grabbable: three's
        // invisible picker is still there.
        const end = sideOf({ geometry: original, axis });
        if (end < 0) {
            return new THREE.BufferGeometry();
        }
        const shape = is_tip
            ? new THREE.CylinderGeometry(0, style.tip_radius, style.tip_length, TIP_SEGMENTS).translate(
                  0,
                  style.tip_length / 2,
                  0,
              )
            : new THREE.SphereGeometry(style.dot_radius, SPHERE_SEGMENTS.width, SPHERE_SEGMENTS.height).translate(
                  0,
                  style.dot_radius,
                  0,
              );
        const position: [number, number, number] = [0, 0, 0];
        position[AXIS_INDEX[axis]] = HANDLE_DISTANCE;
        return place({ geometry: shape, position, rotation: AXIS_ROTATIONS[axis].positive });
    }

    // Plane handles: rounded squares, where three puts its squares.
    if ((name === "XY" || name === "YZ" || name === "XZ") && original.type === "BoxGeometry") {
        const { position, rotation } = PLANES[name];
        const square = roundedSquare({ size: style.plane_size, radius: style.plane_corner_radius });
        return place({ geometry: square, position, rotation });
    }

    if (name === "XYZ") {
        return new THREE.SphereGeometry(style.center_radius, SPHERE_SEGMENTS.width, SPHERE_SEGMENTS.height);
    }

    return null;
}

//------------------------------------------------------------------------------
/**
 * Bakes a placement into a geometry, as three does for its handles.
 */
function place({
    geometry,
    position = null,
    rotation = null,
}: {
    geometry: THREE.BufferGeometry;
    position?: Vec3 | null;
    rotation?: Vec3 | null;
}): THREE.BufferGeometry {
    const object = new THREE.Object3D();
    if (position) {
        object.position.set(...position);
    }
    if (rotation) {
        object.rotation.set(...rotation);
    }
    object.updateMatrix();
    return geometry.applyMatrix4(object.matrix);
}

//------------------------------------------------------------------------------
/**
 * Which end of its axis a handle is on.
 */
function sideOf({ geometry, axis }: { geometry: THREE.BufferGeometry; axis: SingleAxis }): 1 | -1 {
    geometry.computeBoundingBox();
    const center = geometry.boundingBox!.getCenter(new THREE.Vector3());
    return center.getComponent(AXIS_INDEX[axis]) < 0 ? -1 : 1;
}

//------------------------------------------------------------------------------
/**
 * A flat square with rounded corners, centered, in the XY plane.
 */
function roundedSquare({ size, radius }: { size: number; radius: number }): THREE.BufferGeometry {
    const half = size / 2;
    const shape = new THREE.Shape();
    shape.moveTo(-half + radius, -half);
    shape.lineTo(half - radius, -half);
    shape.quadraticCurveTo(half, -half, half, -half + radius);
    shape.lineTo(half, half - radius);
    shape.quadraticCurveTo(half, half, half - radius, half);
    shape.lineTo(-half + radius, half);
    shape.quadraticCurveTo(-half, half, -half, half - radius);
    shape.lineTo(-half, -half + radius);
    shape.quadraticCurveTo(-half, -half, -half + radius, -half);
    return new THREE.ShapeGeometry(shape, CORNER_SEGMENTS);
}

//------------------------------------------------------------------------------
/**
 * Plane handles and the center are fainter than axes; the view and trackball rings are faint.
 */
function styleMaterial({ name, material, style }: { name: string; material: HandleMaterial; style: GizmoStyle }): void {
    const { opacities, colors } = style;
    switch (name) {
        case "XY":
        case "YZ":
        case "XZ":
            setLook({ material, opacity: opacities.planes });
            // The squares are flat: seen from behind too.
            material.side = THREE.DoubleSide;
            break;
        case "XYZ":
            setLook({ material, color: colors.active, opacity: opacities.center });
            break;
        case "E":
            setLook({ material, color: colors.active, opacity: opacities.view_ring });
            break;
        case "XYZE":
            setLook({ material, color: colors.active, opacity: opacities.trackball });
            break;
    }
}

//------------------------------------------------------------------------------
/**
 * Sets the base look of a handle material, dropping the values TransformControls cached from the
 * previous look.
 */
function setLook({
    material,
    color,
    opacity,
}: {
    material: HandleMaterial;
    color?: THREE.ColorRepresentation;
    opacity: number;
}): void {
    if (color !== undefined) {
        material.color.set(color);
    }
    material.opacity = opacity;
    delete material._color;
    delete material._opacity;
}
