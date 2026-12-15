//------------------------------------------------------------------------------
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { folder, useControls } from "leva";

//------------------------------------------------------------------------------
import {
    Livelink,
    Canvas,
    Viewport,
    CameraController,
    useCameraEntity,
    DefaultCameraController,
} from "@3dverse/livelink-react";
import { LoadingOverlay } from "@3dverse/livelink-react-ui";
import {
    DEFAULT_GIZMO_OPTIONS,
    GIZMO_SNAP_STEP_CHOICES,
    Gizmo,
    ThreeOverlay,
    type GizmoMode,
    type GizmoPivot,
    type GizmoSpace,
    type PartialGizmoOptions,
    type TransformController,
} from "@3dverse/livelink-three/react";

//------------------------------------------------------------------------------
import { DisconnectedModal } from "@/components/SamplePlayer";
import { Entity } from "@3dverse/livelink";

//------------------------------------------------------------------------------
const scene_id = "b49a55db-41ec-48ba-bddc-4f86a7f48602";
const token = import.meta.env.VITE_PROD_PUBLIC_TOKEN;

const MODE_KEYS: Record<string, GizmoMode> = {
    w: "translate",
    e: "rotate",
    r: "scale",
};

//------------------------------------------------------------------------------
export function App() {
    return (
        <Livelink
            sceneId={scene_id}
            token={token}
            isTransient={true}
            LoadingPanel={LoadingOverlay}
            ConnectionErrorPanel={DisconnectedModal}
        >
            <AppLayout />
        </Livelink>
    );
}

//------------------------------------------------------------------------------
function AppLayout() {
    const { cameraEntity } = useCameraEntity();
    const [pickedEntity, setPickedEntity] = useState<{
        entity: Entity;
    } | null>();
    const [isDragging, setDragging] = useState(false);
    const [selectedEntities, setSelectedEntities] = useState<Entity[]>([]);
    const selectedEntity =
        selectedEntities[selectedEntities.length - 1] ?? null;
    const isAdding = useRef(false);
    const [reparentingEntity, setReparentingEntity] = useState<Entity | null>(
        null,
    );
    const [mode, setMode] = useState<GizmoMode>("translate");
    const [space, setSpace] = useState<GizmoSpace>("world");
    const options = useGizmoOptions();
    const { pivot } = useControls({
        pivot: {
            label: "Pivot",
            value: "center" as GizmoPivot,
            options: ["center", "active", "individual"] as GizmoPivot[],
        },
    });

    //--------------------------------------------------------------------------
    const cameraControllerRef = useRef<DefaultCameraController>(null);
    const transformControllerRef = useRef<TransformController>(null);

    //--------------------------------------------------------------------------
    const scene = useMemo(() => {
        const scene = new THREE.Scene();
        return scene;
    }, []);

    //--------------------------------------------------------------------------
    useEffect(() => {
        const onPointerDown = (event: PointerEvent) => {
            isAdding.current = event.shiftKey;
        };
        window.addEventListener("pointerdown", onPointerDown, {
            capture: true,
        });
        return () => {
            window.removeEventListener("pointerdown", onPointerDown, {
                capture: true,
            });
        };
    }, []);

    //--------------------------------------------------------------------------
    useEffect(() => {
        if (!pickedEntity) {
            return;
        }

        const entity = pickedEntity.entity;
        setSelectedEntities(selected =>
            !isAdding.current
                ? [entity]
                : selected.includes(entity)
                  ? selected.filter(kept => kept !== entity)
                  : [...selected, entity],
        );
    }, [pickedEntity]);

    //--------------------------------------------------------------------------
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const key = event.key.toLowerCase();
            const control = transformControllerRef.current;

            if (MODE_KEYS[key]) {
                setMode(MODE_KEYS[key]);
                return;
            }

            switch (key) {
                case "q":
                    setSpace(space => (space === "local" ? "world" : "local"));
                    break;

                case "x":
                    if (control) control.showX = !control.showX;
                    break;

                case "y":
                    if (control) control.showY = !control.showY;
                    break;

                case "z":
                    if (control) control.showZ = !control.showZ;
                    break;

                case "t":
                    if (reparentingEntity && selectedEntity) {
                        console.log(
                            `Reparenting ${reparentingEntity.name} inside ${selectedEntity.name}`,
                        );
                        reparentingEntity.parent = selectedEntity;
                        setReparentingEntity(null);
                    } else {
                        setReparentingEntity(selectedEntity);
                    }
                    break;

                case "escape":
                    setSelectedEntities([]);
                    break;
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => {
            window.removeEventListener("keydown", onKeyDown);
        };
    }, [selectedEntity, reparentingEntity]);

    return (
        <Canvas className="w-full h-full">
            <Viewport
                cameraEntity={cameraEntity}
                className="w-full h-full"
                setPickedEntity={!isDragging ? setPickedEntity : undefined}
            >
                <div>
                    <div className="absolute top-0 left-0 p-2 bg-ground">
                        "W" translate | "E" rotate | "R" scale
                        <br />
                        "Q" toggle world/local space | "Shift" invert snapping
                        <br />
                        "Shift" + click to add to the selection or take away
                        <br />
                        "Ctrl" + drag the center to place on surfaces
                        <br />
                        "X" toggle X | "Y" toggle Y | "Z" toggle Z
                        <br />
                        "T" select entity for reparenting
                        <br />
                        "Esc" clear selection
                    </div>

                    {reparentingEntity && (
                        <div className="absolute bottom-0 left-0 p-2 bg-ground">
                            {reparentingEntity.name} selected for reparenting.
                            Pick an entity and press "T" to reparent.
                        </div>
                    )}
                </div>
                <CameraController ref={cameraControllerRef} />
                <ThreeOverlay scene={scene}>
                    <Gizmo
                        ref={transformControllerRef}
                        controlledEntities={selectedEntities}
                        pivot={pivot}
                        cameraController={cameraControllerRef.current}
                        mode={mode}
                        space={space}
                        options={options}
                        setDragging={setDragging}
                    />
                </ThreeOverlay>
            </Viewport>
        </Canvas>
    );
}

//------------------------------------------------------------------------------
/**
 * The gizmo options most worth trying, from the sample controls. Every other
 * option keeps its default.
 */
function useGizmoOptions(): PartialGizmoOptions {
    const defaults = DEFAULT_GIZMO_OPTIONS;
    const { style, snapping, surface_snapping, graduations } = defaults;

    const controls = useControls({
        Style: folder({
            customShapes: {
                label: "Custom shapes",
                value: style.custom_shapes,
            },
            size: { label: "Size", value: style.size, min: 0.3, max: 2 },
            x: { label: "X color", value: String(style.colors.x) },
            y: { label: "Y color", value: String(style.colors.y) },
            z: { label: "Z color", value: String(style.colors.z) },
        }),
        Snapping: folder({
            snap: { label: "Snap", value: snapping.enabled },
            translate: {
                label: "Move step (m)",
                value: snapping.steps.translate,
                options: [...GIZMO_SNAP_STEP_CHOICES.translate],
            },
            rotate: {
                label: "Rotate step (°)",
                value: snapping.steps.rotate,
                options: [...GIZMO_SNAP_STEP_CHOICES.rotate],
            },
            scale: {
                label: "Scale step",
                value: snapping.steps.scale,
                options: [...GIZMO_SNAP_STEP_CHOICES.scale],
            },
            surface: {
                label: "Surface",
                value: surface_snapping.enabled,
            },
        }),
        Feedback: folder({
            rotationTicks: {
                label: "Rotation ticks",
                value: graduations.rotation.enabled,
            },
            translationTicks: {
                label: "Move ticks",
                value: graduations.translation.enabled,
            },
            grid: { label: "Plane grid", value: graduations.grid.enabled },
            gridCells: {
                label: "Grid cells",
                value: graduations.grid.half_cells,
                min: 2,
                max: 50,
                step: 1,
            },
            arc: { label: "Swept arc", value: defaults.swept_arc.enabled },
            readout: { label: "Readout", value: defaults.readout.enabled },
        }),
    });

    return useMemo(
        () => ({
            style: {
                custom_shapes: controls.customShapes,
                size: controls.size,
                colors: { x: controls.x, y: controls.y, z: controls.z },
            },
            snapping: {
                enabled: controls.snap,
                steps: {
                    translate: controls.translate,
                    rotate: controls.rotate,
                    scale: controls.scale,
                },
            },
            surface_snapping: { enabled: controls.surface },
            graduations: {
                rotation: { enabled: controls.rotationTicks },
                translation: { enabled: controls.translationTicks },
                grid: {
                    enabled: controls.grid,
                    half_cells: controls.gridCells,
                },
            },
            swept_arc: { enabled: controls.arc },
            readout: { enabled: controls.readout },
        }),
        [controls],
    );
}
