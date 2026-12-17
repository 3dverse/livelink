import React, {
    forwardRef,
    useCallback,
    useContext,
    useEffect,
    useImperativeHandle,
    useMemo,
    useRef,
    useState,
    type CSSProperties,
    type ReactNode,
    type Ref,
    type RefObject,
} from "react";
import * as THREE from "three";
import { ViewportContext } from "@3dverse/livelink-react";

import type { CameraController, Entity } from "@3dverse/livelink";
import type { TransformControls as TransformController } from "../types/ThreeTransformControls";

import type { GizmoControls } from "../gizmo/controls";
import { Graduations } from "../gizmo/Graduations";
import {
    resolveGizmoOptions,
    type GizmoModifier,
    type GizmoMode,
    type GizmoOptions,
    type GizmoSpace,
    type PartialGizmoOptions,
} from "../gizmo/options";
import type { GizmoPivot } from "../gizmo/pivot";
import { formatGizmoDrag, type GizmoDrag } from "../gizmo/readout";
import { applyGizmoStyle } from "../gizmo/style";
import { SweptArc } from "../gizmo/SweptArc";
import { ThreeOverlayContext } from "./ThreeOverlayProvider";
import { TransformControls, useControlledEntities } from "./TransformControls";
import { useSurfaceSnapping } from "./useSurfaceSnapping";

//------------------------------------------------------------------------------
/**
 * The change being made, and where the pointer is in the viewport, in pixels.
 */
export type GizmoReadout = {
    readonly drag: GizmoDrag;
    readonly text: string;
    readonly x: number;
    readonly y: number;
};

//------------------------------------------------------------------------------
export type GizmoProps = {
    /**
     * The entity controlled, when `controlledEntities` is not given.
     */
    controlledEntity?: Entity | null;
    /**
     * The entities controlled, the last one the active one: in local space, the gizmo's axes are its.
     */
    controlledEntities?: readonly Entity[];
    /**
     * The point the entities turn and scale around, `center` by default.
     */
    pivot?: GizmoPivot;
    cameraController: CameraController | null;
    mode?: GizmoMode;
    space?: GizmoSpace;
    /**
     * Any part left out takes its value from `DEFAULT_GIZMO_OPTIONS`.
     */
    options?: PartialGizmoOptions;
    /**
     * Replaces the text of the readout.
     */
    formatReadout?: (drag: GizmoDrag) => string;
    /**
     * Replaces the readout drawn next to the pointer.
     */
    renderReadout?: (readout: GizmoReadout) => ReactNode;
    setDragging?: (isDragging: boolean) => void;
    /**
     * A drag of a handle, or onto a surface, starts changing the entities.
     */
    onTransformStart?: () => void;
    /**
     * The drag ends, the entities changed.
     */
    onTransformEnd?: () => void;
    /**
     * The drag is cancelled, by Escape or the secondary button: it ends, the entities back where it
     * started. `onTransformEnd` is not called.
     */
    onTransformCancel?: () => void;
};

/**
 * What a drag tells as it starts and ends.
 */
export type GizmoTransformEvents = Pick<GizmoProps, "onTransformStart" | "onTransformEnd" | "onTransformCancel">;

//------------------------------------------------------------------------------
const READOUT_STYLE: CSSProperties = {
    position: "absolute",
    zIndex: 10,
    pointerEvents: "none",
    padding: "2px 6px",
    borderRadius: 4,
    background: "rgba(20, 20, 24, 0.85)",
    color: "#ffffff",
    font: "12px ui-monospace, monospace",
    whiteSpace: "nowrap",
};

//------------------------------------------------------------------------------
/**
 * Transform gizmo for entities, one or several around a pivot: three's TransformControls with handles of our own style, snapping
 * to steps, graduations and a grid while dragging, the swept angle while rotating, the change being
 * made next to the pointer, and dragging onto surfaces. Everything is set through `options`.
 */
function GizmoComponent(
    {
        controlledEntity = null,
        controlledEntities,
        pivot = "center",
        cameraController,
        mode = "translate",
        space = "world",
        options: partial_options,
        formatReadout,
        renderReadout,
        setDragging,
        onTransformStart,
        onTransformEnd,
        onTransformCancel,
    }: GizmoProps,
    ref: Ref<TransformController | undefined>,
) {
    const options = useResolvedOptions(partial_options);
    const entities = useControlledEntities({ controlledEntity, controlledEntities });
    const [controls, setControls] = useState<TransformController | undefined>(undefined);
    useImperativeHandle(ref, () => controls, [controls]);
    const onControls = useCallback((controller: TransformController | undefined | null) => {
        setControls(controller ?? undefined);
    }, []);

    // The style changes the handles' geometry, which three builds once: a new style needs new controls,
    // styled once.
    const style_key = useMemo(() => JSON.stringify(options.style), [options.style]);
    const style = useRef(options.style);
    style.current = options.style;
    useEffect(() => {
        if (controls) {
            applyGizmoStyle({ controls, style: style.current });
        }
    }, [controls]);

    const is_snap_inverted = useIsModifierHeld(options.snapping.invert_key);
    useEffect(() => {
        if (!controls) {
            return;
        }
        const { enabled, steps } = options.snapping;
        const is_snapping = enabled !== is_snap_inverted;
        controls.setMode(mode);
        controls.setSpace(space);
        controls.setTranslationSnap(is_snapping ? steps.translate : null);
        controls.setRotationSnap(is_snapping ? THREE.MathUtils.degToRad(steps.rotate) : null);
        controls.setScaleSnap(is_snapping ? steps.scale : null);
    }, [controls, mode, space, options.snapping, is_snap_inverted]);

    const gizmo_controls = controls as GizmoControls | undefined;
    const readout = useDragFeedback({ controls: gizmo_controls, options, formatReadout });
    const transform_events = useRef<GizmoTransformEvents>({});
    transform_events.current = { onTransformStart, onTransformEnd, onTransformCancel };
    const is_cancelling = useRef(false);
    const onDragCancel = useCallback(() => {
        is_cancelling.current = true;
    }, []);
    useTransformEvents({ controls, events: transform_events, is_cancelling });
    useSurfaceSnapping({
        entities,
        pivot,
        controls: gizmo_controls,
        options: options.surface_snapping,
        events: transform_events,
    });

    return (
        <>
            <TransformControls
                key={style_key}
                ref={onControls}
                controlledEntities={entities}
                pivot={pivot}
                cameraController={cameraController}
                setDragging={setDragging}
                onDragCancel={onDragCancel}
            />
            {readout &&
                (renderReadout ? (
                    renderReadout(readout)
                ) : (
                    <div
                        style={{
                            ...READOUT_STYLE,
                            left: readout.x + options.readout.offset[0],
                            top: readout.y + options.readout.offset[1],
                        }}
                    >
                        {readout.text}
                    </div>
                ))}
        </>
    );
}

//------------------------------------------------------------------------------
/**
 * The options with defaults, kept the same while their content is.
 */
function useResolvedOptions(partial: PartialGizmoOptions | undefined): GizmoOptions {
    const key = JSON.stringify(partial ?? {});
    return useMemo(() => resolveGizmoOptions(JSON.parse(key) as PartialGizmoOptions), [key]);
}

//------------------------------------------------------------------------------
/**
 * While a handle is dragged: the readout next to the pointer, the swept angle while rotating, and
 * graduations around the ring, along the axis or across the plane.
 */
function useDragFeedback({
    controls,
    options,
    formatReadout,
}: {
    controls: GizmoControls | undefined;
    options: GizmoOptions;
    formatReadout: ((drag: GizmoDrag) => string) | undefined;
}): GizmoReadout | null {
    const { viewport } = useContext(ViewportContext);
    const { overlay, scene } = useContext(ThreeOverlayContext);
    const [readout, setReadout] = useState<GizmoReadout | null>(null);

    useEffect(() => {
        if (!controls || !viewport || !scene || !overlay) {
            return;
        }

        const element = viewport.dom_element;
        const arc = new SweptArc();
        const graduations = new Graduations();
        scene.add(arc.mesh, graduations.group);

        const colors = options.style.colors;
        let start: GizmoDrag["start"] | null = null;
        let pointer = { x: 0, y: 0 };

        const showGraduations = (): void => {
            graduations.show({ controls, camera: overlay.camera, options: options.graduations, colors });
        };

        const onPointerMove = (event: PointerEvent): void => {
            const rect = element.getBoundingClientRect();
            pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        };

        const onMouseDown = (): void => {
            const object = controls.object;
            if (!object) {
                return;
            }
            start = {
                position: object.position.toArray(),
                orientation: object.quaternion.toArray() as [number, number, number, number],
                scale: object.scale.toArray(),
            };
            showGraduations();
        };

        // Snapping can be inverted in the middle of a drag: graduations follow the new step.
        const onSnapChange = (): void => {
            if (start) {
                showGraduations();
            }
        };

        const onObjectChange = (): void => {
            const object = controls.object;
            if (!start || !object || !controls.axis) {
                return;
            }

            if (options.readout.enabled) {
                const drag: GizmoDrag = {
                    mode: controls.mode,
                    space: controls.space,
                    axis: controls.axis,
                    start,
                    current: { position: object.position.toArray(), scale: object.scale.toArray() },
                    rotation_angle: controls.rotationAngle,
                };
                const text = formatReadout ? formatReadout(drag) : formatGizmoDrag({ drag, format: options.readout });
                setReadout({ drag, text, ...pointer });
            }

            graduations.update({ position: object.position });

            if (options.swept_arc.enabled && controls.mode === "rotate" && controls.axis !== "XYZE") {
                arc.update({ controls, camera: overlay.camera, colors, opacity: options.swept_arc.opacity });
            }
        };

        const onMouseUp = (): void => {
            start = null;
            arc.hide();
            graduations.hide();
            setReadout(null);
            viewport.rendering_surface.redrawLastFrame();
        };

        element.addEventListener("pointermove", onPointerMove);
        controls.addEventListener("mouseDown", onMouseDown);
        controls.addEventListener("objectChange", onObjectChange);
        controls.addEventListener("mouseUp", onMouseUp);
        controls.addEventListener("translationSnap-changed", onSnapChange);
        controls.addEventListener("rotationSnap-changed", onSnapChange);
        return () => {
            element.removeEventListener("pointermove", onPointerMove);
            controls.removeEventListener("mouseDown", onMouseDown);
            controls.removeEventListener("objectChange", onObjectChange);
            controls.removeEventListener("mouseUp", onMouseUp);
            controls.removeEventListener("translationSnap-changed", onSnapChange);
            controls.removeEventListener("rotationSnap-changed", onSnapChange);
            scene.remove(arc.mesh, graduations.group);
            arc.dispose();
            graduations.dispose();
            setReadout(null);
        };
    }, [controls, viewport, overlay, scene, options, formatReadout]);

    return readout;
}

//------------------------------------------------------------------------------
/**
 * Tells when a drag of a handle starts and ends, or is cancelled.
 */
function useTransformEvents({
    controls,
    events,
    is_cancelling,
}: {
    controls: TransformController | undefined;
    events: RefObject<GizmoTransformEvents>;
    is_cancelling: RefObject<boolean>;
}): void {
    useEffect(() => {
        if (!controls) {
            return;
        }
        const onStart = (): void => events.current.onTransformStart?.();
        const onEnd = (): void => {
            if (is_cancelling.current) {
                is_cancelling.current = false;
                events.current.onTransformCancel?.();
            } else {
                events.current.onTransformEnd?.();
            }
        };
        controls.addEventListener("mouseDown", onStart);
        controls.addEventListener("mouseUp", onEnd);
        return () => {
            controls.removeEventListener("mouseDown", onStart);
            controls.removeEventListener("mouseUp", onEnd);
        };
    }, [controls, events, is_cancelling]);
}

//------------------------------------------------------------------------------
/**
 * Whether a modifier key is held; always false for no key.
 */
function useIsModifierHeld(key: GizmoModifier | null): boolean {
    const [is_held, setIsHeld] = useState(false);

    useEffect(() => {
        if (!key) {
            setIsHeld(false);
            return;
        }
        const onKey = (event: KeyboardEvent): void => setIsHeld(event.getModifierState(key));
        const onBlur = (): void => setIsHeld(false);
        window.addEventListener("keydown", onKey);
        window.addEventListener("keyup", onKey);
        window.addEventListener("blur", onBlur);
        return () => {
            window.removeEventListener("keydown", onKey);
            window.removeEventListener("keyup", onKey);
            window.removeEventListener("blur", onBlur);
        };
    }, [key]);

    return is_held;
}

//------------------------------------------------------------------------------
const GizmoWithRef = forwardRef(GizmoComponent);
export { GizmoWithRef as Gizmo };
