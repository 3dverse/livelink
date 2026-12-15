import { useContext, useEffect, useRef, type RefObject } from "react";
import * as THREE from "three";
import { ViewportContext } from "@3dverse/livelink-react";

import type { Entity } from "@3dverse/livelink";
import type { TransformControls as TransformController } from "../types/ThreeTransformControls";
import type { GizmoSurfaceSnapping } from "../gizmo/options";
import { getPivotPose, type GizmoPivot, type GizmoTarget } from "../gizmo/pivot";
import type { GizmoTransformEvents } from "./Gizmo";
import { getLocalTransform, setLocalTransforms, type LocalTransform } from "./TransformControls";
import { watchDragCancel } from "../gizmo/cancel";

//------------------------------------------------------------------------------
import { ThreeOverlayContext } from "./ThreeOverlayProvider";

//------------------------------------------------------------------------------
/**
 * Drawn over the gizmo's own handles and graduations.
 */
const OUTLINE_RENDER_ORDER = 1002;
const MAIN_BUTTON = 0;

//------------------------------------------------------------------------------
/**
 * Surface snapping: dragging the center handle of the move gizmo places the entities on the surface
 * under the pointer, their bounding box resting on it, the pivot over the point hit. Active when
 * enabled, or while the invert key is held when it is not.
 *
 * The drag replaces the gizmo's own: the entities are hidden so that rays go through them, and their
 * bounding box is outlined instead. One ray is cast at a time, the latest pointer position winning.
 */
export function useSurfaceSnapping({
    entities,
    pivot,
    controls,
    options,
    events,
}: {
    entities: readonly Entity[];
    pivot: GizmoPivot;
    controls: TransformController | undefined;
    options: GizmoSurfaceSnapping;
    events: RefObject<GizmoTransformEvents>;
}): void {
    const { viewport } = useContext(ViewportContext);
    const { scene } = useContext(ThreeOverlayContext);
    const current_options = useRef(options);
    current_options.current = options;

    useEffect(() => {
        if (!viewport || !scene || entities.length === 0 || !controls) {
            return;
        }

        const element = viewport.dom_element;
        const outline = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(options.outline_color));
        (outline.material as THREE.LineBasicMaterial).depthTest = false;
        outline.renderOrder = OUTLINE_RENDER_ORDER;
        outline.visible = false;
        scene.add(outline);

        let drag: {
            were_visible: boolean[];
            height_above_bottom: number;
            pivot: THREE.Vector3;
            local_starts: LocalTransform[];
            stopWatchingCancel: () => void;
        } | null = null;
        let pending_position: [number, number] | null = null;
        let is_casting = false;

        const getScreenPosition = (event: PointerEvent): [number, number] => {
            const rect = element.getBoundingClientRect();
            return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height];
        };

        const updateOutline = (): void => {
            const bounds = getBounds(entities);
            if (bounds) {
                outline.box.copy(bounds);
                outline.visible = true;
                viewport.rendering_surface.redrawLastFrame();
            }
        };

        const cast = (): void => {
            if (!drag || !pending_position || is_casting) {
                return;
            }
            const screen_position = pending_position;
            pending_position = null;
            is_casting = true;

            viewport
                .castScreenSpaceRay({ screen_position, mode: "None" })
                .then(hit => {
                    // Ignore the entities themselves, in case they are not hidden yet.
                    if (!drag || !hit || (hit.entity && isUnderAny({ entity: hit.entity, roots: entities }))) {
                        return;
                    }
                    const [x, y, z] = hit.world_position;
                    const target = new THREE.Vector3(x, y + drag.height_above_bottom, z);
                    const moved = target.clone().sub(drag.pivot);
                    drag.pivot = target;
                    for (const entity of entities) {
                        const [px, py, pz] = entity.global_transform.position;
                        entity.global_transform = { position: [px + moved.x, py + moved.y, pz + moved.z] };
                    }
                    updateOutline();
                })
                .finally(() => {
                    is_casting = false;
                    cast();
                });
        };

        // Capture phase: runs before the gizmo, which would otherwise start its own drag.
        const onPointerDown = (event: PointerEvent): void => {
            const { enabled, invert_key } = current_options.current;
            const is_active = enabled !== (invert_key !== null && event.getModifierState(invert_key));
            if (
                event.button !== MAIN_BUTTON ||
                !is_active ||
                controls.mode !== "translate" ||
                controls.axis !== "XYZ"
            ) {
                return;
            }
            event.stopImmediatePropagation();
            event.preventDefault();

            // Entities with geometry rest their bounding box on the surface; others (lights, empty
            // entities), whose bounds mean nothing, put their pivot on it.
            const bounds = getBounds(entities);
            const at = new THREE.Vector3(...getPivotPose({ targets: entities.map(getPlace), pivot }).position);
            drag = {
                were_visible: entities.map(entity => entity.is_visible),
                height_above_bottom: bounds ? at.y - bounds.min.y : 0,
                pivot: at,
                local_starts: entities.map(getLocalTransform),
                stopWatchingCancel: watchDragCancel({ target: window, onCancel: () => endDrag({ cancel: true }) }),
            };
            events.current.onTransformStart?.();
            entities.forEach(entity => (entity.is_visible = false));
            element.setPointerCapture(event.pointerId);
            updateOutline();
            pending_position = getScreenPosition(event);
            cast();
        };

        const onPointerMove = (event: PointerEvent): void => {
            if (drag) {
                pending_position = getScreenPosition(event);
                cast();
            }
        };

        const endDrag = ({ cancel }: { cancel: boolean }): void => {
            if (!drag) {
                return;
            }
            const { were_visible, local_starts, stopWatchingCancel } = drag;
            drag = null;
            pending_position = null;
            stopWatchingCancel();
            if (cancel) {
                setLocalTransforms(entities, local_starts);
            }
            entities.forEach((entity, index) => (entity.is_visible = were_visible[index]!));
            outline.visible = false;
            viewport.rendering_surface.redrawLastFrame();
            if (cancel) {
                events.current.onTransformCancel?.();
            } else {
                events.current.onTransformEnd?.();
            }
        };
        const onPointerUp = (): void => endDrag({ cancel: false });

        element.addEventListener("pointerdown", onPointerDown, { capture: true });
        element.addEventListener("pointermove", onPointerMove);
        element.addEventListener("pointerup", onPointerUp);
        element.addEventListener("pointercancel", onPointerUp);
        return () => {
            element.removeEventListener("pointerdown", onPointerDown, { capture: true });
            element.removeEventListener("pointermove", onPointerMove);
            element.removeEventListener("pointerup", onPointerUp);
            element.removeEventListener("pointercancel", onPointerUp);
            onPointerUp();
            scene.remove(outline);
            outline.dispose();
        };
    }, [viewport, scene, entities, pivot, controls, options.outline_color, events]);
}

//------------------------------------------------------------------------------
/**
 * The world bounds of the entities drawn from geometry of their own (a mesh, or an instanced scene),
 * or null when none does, whose bounds mean nothing.
 */
function getBounds(entities: readonly Entity[]): THREE.Box3 | null {
    const bounds = new THREE.Box3();
    for (const entity of entities) {
        if (entity.mesh_ref === undefined && entity.scene_ref === undefined) {
            continue;
        }
        const { min, max } = entity.global_aabb;
        bounds.union(new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max)));
    }
    return bounds.isEmpty() ? null : bounds;
}

//------------------------------------------------------------------------------
function getPlace(entity: Entity): GizmoTarget {
    const { position, orientation, scale } = entity.global_transform;
    const bounds = getBounds([entity]);
    return {
        position: [...position],
        orientation: [...orientation],
        scale: [...scale],
        box: bounds && {
            min: [bounds.min.x, bounds.min.y, bounds.min.z],
            max: [bounds.max.x, bounds.max.y, bounds.max.z],
        },
    };
}

//------------------------------------------------------------------------------
function isUnderAny({ entity, roots }: { entity: Entity; roots: readonly Entity[] }): boolean {
    for (let current: Entity | null = entity; current; current = current.parent) {
        const held = current;
        if (roots.some(root => root.id === held.id)) {
            return true;
        }
    }
    return false;
}
