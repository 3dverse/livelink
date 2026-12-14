import { useContext, useEffect, useRef, type RefObject } from "react";
import * as THREE from "three";
import { ViewportContext } from "@3dverse/livelink-react";

import type { Entity } from "@3dverse/livelink";
import type { TransformControls as TransformController } from "../types/ThreeTransformControls";
import type { GizmoSurfaceSnapping } from "../gizmo/options";
import type { GizmoTransformEvents } from "./Gizmo";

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
 * Surface snapping: dragging the center handle of the move gizmo places the entity on the surface
 * under the pointer, its bounding box resting on it. Active when enabled, or while the invert key is
 * held when it is not.
 *
 * The drag replaces the gizmo's own: the entity is hidden so that rays go through it, and its
 * bounding box is outlined instead. One ray is cast at a time, the latest pointer position winning.
 */
export function useSurfaceSnapping({
    entity,
    controls,
    options,
    events,
}: {
    entity: Entity | null;
    controls: TransformController | undefined;
    options: GizmoSurfaceSnapping;
    events: RefObject<GizmoTransformEvents>;
}): void {
    const { viewport } = useContext(ViewportContext);
    const { scene } = useContext(ThreeOverlayContext);
    const current_options = useRef(options);
    current_options.current = options;

    useEffect(() => {
        if (!viewport || !scene || !entity || !controls) {
            return;
        }

        const element = viewport.dom_element;
        const outline = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(options.outline_color));
        (outline.material as THREE.LineBasicMaterial).depthTest = false;
        outline.renderOrder = OUTLINE_RENDER_ORDER;
        outline.visible = false;
        scene.add(outline);

        let drag: { was_visible: boolean; height_above_bottom: number } | null = null;
        let pending_position: [number, number] | null = null;
        let is_casting = false;

        const getScreenPosition = (event: PointerEvent): [number, number] => {
            const rect = element.getBoundingClientRect();
            return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height];
        };

        const updateOutline = (): void => {
            const bounds = getBounds(entity);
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
                    // Ignore the entity itself, in case it is not hidden yet.
                    if (!drag || !hit || (hit.entity && isSelfOrDescendant({ entity: hit.entity, root: entity }))) {
                        return;
                    }
                    const [x, y, z] = hit.world_position;
                    entity.global_transform = { position: [x, y + drag.height_above_bottom, z] };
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
            const bounds = getBounds(entity);
            drag = {
                was_visible: entity.is_visible,
                height_above_bottom: bounds ? entity.global_transform.position[1] - bounds.min.y : 0,
            };
            events.current.onTransformStart?.();
            entity.is_visible = false;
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

        const onPointerUp = (): void => {
            if (!drag) {
                return;
            }
            entity.is_visible = drag.was_visible;
            drag = null;
            pending_position = null;
            outline.visible = false;
            viewport.rendering_surface.redrawLastFrame();
            events.current.onTransformEnd?.();
        };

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
    }, [viewport, scene, entity, controls, options.outline_color, events]);
}

//------------------------------------------------------------------------------
/**
 * The world bounds of an entity drawn from geometry of its own (a mesh, or an instanced scene), or
 * null for others, whose bounds mean nothing.
 */
function getBounds(entity: Entity): THREE.Box3 | null {
    if (entity.mesh_ref === undefined && entity.scene_ref === undefined) {
        return null;
    }
    const { min, max } = entity.global_aabb;
    const bounds = new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max));
    return bounds.isEmpty() ? null : bounds;
}

//------------------------------------------------------------------------------
function isSelfOrDescendant({ entity, root }: { entity: Entity; root: Entity }): boolean {
    for (let current: Entity | null = entity; current; current = current.parent) {
        if (current.id === root.id) {
            return true;
        }
    }
    return false;
}
