import { forwardRef, type Ref, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { ViewportContext } from "@3dverse/livelink-react";

import type { CameraController, Entity, EntityUpdatedEvent } from "@3dverse/livelink";
import { getDraggedPoses, getPivotPose, getTopmost, type GizmoPivot, type GizmoTarget } from "../gizmo/pivot";
import { ignoreForeignPresses } from "../gizmo/presses";
import { watchDragCancel } from "../gizmo/cancel";
import type {
    TransformControls as TransformController,
    TransformControlsEventMap,
} from "../types/ThreeTransformControls";

import { ThreeOverlayContext } from "./ThreeOverlayProvider";

//------------------------------------------------------------------------------
/**
 * three's TransformControls on entities: on one, or on several, which turn and scale around the pivot
 * chosen, `active` by default: the origin of the entity controlled, or of the last one of several.
 */
export function TransformControlsComponent(
    {
        controlledEntity = null,
        controlledEntities,
        pivot = "active",
        cameraController,
        setDragging,
        onDragCancel,
    }: {
        /**
         * The entity controlled, when `controlledEntities` is not given.
         */
        controlledEntity?: Entity | null;
        /**
         * The entities controlled, the last one the active one.
         */
        controlledEntities?: readonly Entity[];
        pivot?: GizmoPivot;
        cameraController: CameraController | null;
        setDragging?: (isDragging: boolean) => void;
        /**
         * A drag is cancelled, by Escape or the secondary button: the entities are back where it
         * started. Called before the drag ends.
         */
        onDragCancel?: () => void;
    },
    ref: Ref<TransformController | undefined>,
) {
    const entities = useControlledEntities({ controlledEntity, controlledEntities });
    const { overlay } = useContext(ThreeOverlayContext);
    const { viewport } = useContext(ViewportContext);
    const transformControlsModule = useTransformControlsModule();

    const anchorObject = useMemo(() => new THREE.Object3D(), []);
    const [controls, setControls] = useState<TransformController | undefined>(undefined);
    const on_drag_cancel = useRef(onDragCancel);
    on_drag_cancel.current = onDragCancel;

    useImperativeHandle(ref, () => controls, [controls]);

    //--------------------------------------------------------------------------
    useEffect(() => {
        if (!viewport || !overlay || !cameraController || !transformControlsModule) {
            return;
        }

        const controls = new transformControlsModule.TransformControls(overlay.camera, viewport.dom_element);

        const redrawHandler = function () {
            viewport.rendering_surface.redrawLastFrame();
        };

        viewport.dom_element.addEventListener("pointermove", redrawHandler);

        const stopIgnoringPresses = ignoreForeignPresses({
            element: viewport.dom_element,
            ownsPress: target =>
                target === viewport.dom_element ||
                viewport.overlay_dom_elements.some(element => element.contains(target as Node)),
            controls,
        });

        setControls(controls);
        overlay.scene.add(controls.getHelper());

        return () => {
            viewport.dom_element.removeEventListener("pointermove", redrawHandler);
            stopIgnoringPresses();
            overlay.scene.remove(controls.getHelper());
            controls.dispose();
        };
    }, [viewport, overlay, cameraController, transformControlsModule]);

    //--------------------------------------------------------------------------
    useEffect(() => {
        if (!controls || !cameraController) {
            return;
        }

        const handler = function (event: TransformControlsEventMap["dragging-changed"]) {
            const value = Boolean(event.value);
            cameraController.enabled = !value;
            if (setDragging) {
                setTimeout(() => setDragging(value), 0);
            }
        };

        controls.addEventListener("dragging-changed", handler);
        return () => {
            controls.removeEventListener("dragging-changed", handler);
        };
    }, [controls, cameraController, setDragging]);

    //--------------------------------------------------------------------------
    useEffect(() => {
        if (entities.length === 0 || !controls || !overlay) {
            return;
        }

        overlay.scene.add(anchorObject);
        controls.attach(anchorObject);

        let drag: {
            starts: GizmoTarget[];
            gizmo_start: ReturnType<typeof getPivotPose>;
            local_starts: LocalTransform[];
            stopWatchingCancel: () => void;
        } | null = null;

        const cancel = function () {
            const cancelled = drag;
            if (!cancelled || !controls) {
                return;
            }
            drag = null;
            cancelled.stopWatchingCancel();
            setLocalTransforms(entities, cancelled.local_starts);
            applyEntityTransform();
            on_drag_cancel.current?.();
            controls.pointerUp(null);
        };

        const controlsListener = function () {
            if (!drag) {
                return;
            }
            const poses = getDraggedPoses({
                starts: drag.starts,
                gizmo_start: drag.gizmo_start,
                gizmo: {
                    position: anchorObject.position.toArray(),
                    orientation: anchorObject.quaternion.toArray() as [number, number, number, number],
                    scale: anchorObject.scale.toArray(),
                },
                pivot,
            });
            entities.forEach((entity, index) => {
                const { position, orientation, scale } = poses[index]!;
                entity.global_transform = { position: [...position], orientation: [...orientation], scale: [...scale] };
            });
        };

        const draggingChangedHandler = function (event: TransformControlsEventMap["dragging-changed"]) {
            if (!event.value) {
                drag?.stopWatchingCancel();
                drag = null;
                return;
            }
            const starts = entities.map(getTarget);
            drag = {
                starts,
                gizmo_start: getPivotPose({ targets: starts, pivot }),
                local_starts: entities.map(getLocalTransform),
                stopWatchingCancel: watchDragCancel({ target: window, onCancel: cancel }),
            };
        };

        controls.addEventListener("dragging-changed", draggingChangedHandler);

        const entityUpdateHandler = function (event: EntityUpdatedEvent) {
            if (event.includes("local_transform", "lineage") && !drag) {
                applyEntityTransform();
            }
        };

        const applyEntityTransform = function () {
            const { position, orientation, scale } = getPivotPose({ targets: entities.map(getTarget), pivot });
            anchorObject.position.fromArray(position);
            anchorObject.quaternion.fromArray(orientation);
            anchorObject.scale.fromArray(scale);
            anchorObject.updateMatrixWorld();
        };

        controls.addEventListener("objectChange", controlsListener);

        // Listen for changes on the controlled entities and their parents
        const abortController = new AbortController();
        const listened = new Set<Entity>();
        for (const controlled of entities) {
            for (let entity: Entity | null = controlled; entity && !listened.has(entity); entity = entity.parent) {
                listened.add(entity);
                entity.addEventListener("on-entity-updated", entityUpdateHandler, { signal: abortController.signal });
            }
        }

        applyEntityTransform();

        return () => {
            overlay.scene.remove(anchorObject);
            controls.removeEventListener("objectChange", controlsListener);
            controls.removeEventListener("dragging-changed", draggingChangedHandler);
            drag?.stopWatchingCancel();
            abortController.abort();
            controls.detach();
        };
    }, [overlay, entities, pivot, controls, anchorObject]);

    return null;
}

//------------------------------------------------------------------------------
/**
 * The entities controlled, those under none of the others, kept the same while they are.
 */
export function useControlledEntities({
    controlledEntity,
    controlledEntities,
}: {
    controlledEntity: Entity | null;
    controlledEntities: readonly Entity[] | undefined;
}): Entity[] {
    const given = controlledEntities ?? (controlledEntity ? [controlledEntity] : []);
    const kept = useRef<readonly Entity[]>(given);
    if (kept.current.length !== given.length || kept.current.some((entity, index) => entity !== given[index])) {
        kept.current = given;
    }
    const list = kept.current;
    return useMemo(() => getTopmost(list), [list]);
}

//------------------------------------------------------------------------------
/**
 * An entity's transform relative to its parent, copied.
 */
export type LocalTransform = Pick<Entity["local_transform"], "position" | "orientation" | "scale">;

export function getLocalTransform(entity: Entity): LocalTransform {
    // A view of the component, whose fields are getters: copied one by one.
    const { position, orientation, scale } = entity.local_transform;
    return { position: [...position], orientation: [...orientation], scale: [...scale] };
}

/**
 * Puts entities back to transforms taken with {@link getLocalTransform}, exactly.
 */
export function setLocalTransforms(entities: readonly Entity[], transforms: readonly LocalTransform[]): void {
    entities.forEach((entity, index) => {
        const transform = transforms[index];
        if (transform) {
            entity.local_transform = transform;
        }
    });
}

//------------------------------------------------------------------------------
/**
 * Where an entity is in the world, and its bounding box when it draws something.
 */
function getTarget(entity: Entity): GizmoTarget {
    const { position, orientation, scale } = entity.global_transform;
    return {
        position: [...position],
        orientation: [...orientation],
        scale: [...scale],
        box: hasBox(entity) ? entity.global_aabb : null,
    };
}

//------------------------------------------------------------------------------
function hasBox(entity: Entity): boolean {
    const box = entity.local_aabb;
    return box !== undefined && box.min.every((value, axis) => value <= box.max[axis]!);
}

//------------------------------------------------------------------------------
type TransformControlsModule = {
    TransformControls: new (camera: THREE.Camera, domElement: HTMLElement) => TransformController;
};

//------------------------------------------------------------------------------
/**
 * Since the Three.js TransformControls module is only exported as an es module,
 * we need to use dynamic imports to load it.
 */
const useTransformControlsModule = () => {
    const [transformControlsModule, setTransformControlsModule] = useState<TransformControlsModule | undefined>(
        undefined,
    );

    useEffect(() => {
        import("three/addons/controls/TransformControls.js").then(setTransformControlsModule);
    }, []);

    return transformControlsModule;
};

//------------------------------------------------------------------------------
const TransformControlsComponentWithRef = forwardRef(TransformControlsComponent);
export { TransformControlsComponentWithRef as TransformControls };
export type { TransformController };
