import * as THREE from "three";

//------------------------------------------------------------------------------
type Vec3 = readonly [number, number, number];
type Quat = readonly [number, number, number, number];

/**
 * The point several entities turn and scale around:
 * - `center`: the center of their bounding box, as one block;
 * - `active`: the origin of the active entity, the last one;
 * - `individual`: each its own origin; the gizmo stands at their center, and they move alike.
 */
export type GizmoPivot = "center" | "active" | "individual";

/**
 * Where an entity is in the world.
 */
export type GizmoPose = { readonly position: Vec3; readonly orientation: Quat; readonly scale: Vec3 };

/**
 * An entity the gizmo moves: where it is, and its bounding box in the world, null when it draws
 * nothing of its own.
 */
export type GizmoTarget = GizmoPose & { readonly box: { readonly min: Vec3; readonly max: Vec3 } | null };

//------------------------------------------------------------------------------
/**
 * Where the gizmo stands: at the pivot, with the active entity's orientation, whose axes it shows in
 * local space, and scale, which scale snapping steps.
 */
export function getPivotPose({ targets, pivot }: { targets: readonly GizmoTarget[]; pivot: GizmoPivot }): GizmoPose {
    const active = targets[targets.length - 1];
    if (!active) {
        throw new Error("The gizmo needs an entity at least.");
    }
    return {
        position: pivot === "active" ? active.position : getCenter(targets),
        orientation: active.orientation,
        scale: active.scale,
    };
}

//------------------------------------------------------------------------------
/**
 * Where the entities go when the gizmo moves from where it stood at the start of the drag to where it
 * is now: carried along with it, or, around their own origins, each moved, turned and scaled as it is.
 */
export function getDraggedPoses({
    starts,
    gizmo_start,
    gizmo,
    pivot,
}: {
    starts: readonly GizmoPose[];
    gizmo_start: GizmoPose;
    gizmo: GizmoPose;
    pivot: GizmoPivot;
}): GizmoPose[] {
    if (pivot === "individual") {
        const moved = new THREE.Vector3(...gizmo.position).sub(new THREE.Vector3(...gizmo_start.position));
        const turned = new THREE.Quaternion(...gizmo.orientation).multiply(
            new THREE.Quaternion(...gizmo_start.orientation).invert(),
        );
        const scaled = new THREE.Vector3(...gizmo.scale).divide(new THREE.Vector3(...gizmo_start.scale));
        return starts.map(start => ({
            position: toVec3(new THREE.Vector3(...start.position).add(moved)),
            orientation: toQuat(
                turned
                    .clone()
                    .multiply(new THREE.Quaternion(...start.orientation))
                    .normalize(),
            ),
            scale: toVec3(new THREE.Vector3(...start.scale).multiply(scaled)),
        }));
    }
    const change = toMatrix(gizmo).multiply(toMatrix(gizmo_start).invert());
    return starts.map(start => fromMatrix(change.clone().multiply(toMatrix(start))));
}

//------------------------------------------------------------------------------
/**
 * Those not under another of them, which carry the others along.
 */
export function getTopmost<E extends { readonly parent: E | null }>(entities: readonly E[]): E[] {
    const all = new Set(entities);
    return entities.filter(entity => {
        for (let held = entity.parent; held; held = held.parent) {
            if (all.has(held)) {
                return false;
            }
        }
        return true;
    });
}

//------------------------------------------------------------------------------
function getCenter(targets: readonly GizmoTarget[]): Vec3 {
    const box = new THREE.Box3();
    for (const { position, box: own } of targets) {
        if (own) {
            box.expandByPoint(new THREE.Vector3(...own.min)).expandByPoint(new THREE.Vector3(...own.max));
        } else {
            box.expandByPoint(new THREE.Vector3(...position));
        }
    }
    return toVec3(box.getCenter(new THREE.Vector3()));
}

function toMatrix({ position, orientation, scale }: GizmoPose): THREE.Matrix4 {
    return new THREE.Matrix4().compose(
        new THREE.Vector3(...position),
        new THREE.Quaternion(...orientation),
        new THREE.Vector3(...scale),
    );
}

function fromMatrix(matrix: THREE.Matrix4): GizmoPose {
    const position = new THREE.Vector3();
    const orientation = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    matrix.decompose(position, orientation, scale);
    return { position: toVec3(position), orientation: toQuat(orientation), scale: toVec3(scale) };
}

function toVec3(vector: THREE.Vector3): Vec3 {
    return [vector.x, vector.y, vector.z];
}

function toQuat(quaternion: THREE.Quaternion): Quat {
    return [quaternion.x, quaternion.y, quaternion.z, quaternion.w];
}
