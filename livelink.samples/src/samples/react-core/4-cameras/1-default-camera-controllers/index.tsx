//------------------------------------------------------------------------------
import {
    Livelink,
    Canvas,
    Viewport,
    CameraController,
    DefaultCameraController,
    useCameraEntity,
    useSceneSettings,
} from "@3dverse/livelink-react";
import { LoadingOverlay } from "@3dverse/livelink-react-ui";

//------------------------------------------------------------------------------
import { DisconnectedModal } from "@/components/SamplePlayer";
import { useCallback, useState } from "react";
import {
    CameraControllerPresets,
    CameraControllerPreset,
    default_speed_kmh,
} from "@3dverse/livelink";

//------------------------------------------------------------------------------
const scene_id = "8f3c24c1-720e-4d2c-b0e7-f623e4feb7be";
const token = import.meta.env.VITE_PROD_PUBLIC_TOKEN;

//------------------------------------------------------------------------------
export function App() {
    return (
        <Livelink
            sceneId={scene_id}
            token={token}
            LoadingPanel={LoadingOverlay}
            ConnectionErrorPanel={DisconnectedModal}
        >
            <AppLayout />
        </Livelink>
    );
}

//------------------------------------------------------------------------------
/**
 * Where the point of view meets the first world-origin plane it faces, tried as
 * XZ, then XY, then ZY. Gives the orbital presets a target the camera is looking
 * at, rather than the world origin, which it may be looking away from.
 */
function originPlaneTarget(
    position: readonly [number, number, number],
    orientation: readonly [number, number, number, number],
): [number, number, number] {
    const [x, y, z, w] = orientation;
    const forward = [
        -2 * (x * z + w * y),
        -2 * (y * z - w * x),
        -(1 - 2 * (x * x + y * y)),
    ];

    for (const axis of [1, 2, 0]) {
        const distance = -position[axis] / forward[axis];
        if (Number.isFinite(distance) && distance > 0) {
            return [
                position[0] + distance * forward[0],
                position[1] + distance * forward[1],
                position[2] + distance * forward[2],
            ];
        }
    }

    return [0, 0, 0];
}

//------------------------------------------------------------------------------
function AppLayout() {
    const { cameraEntity } = useCameraEntity();
    const [cameraController, setCameraController] =
        useState<DefaultCameraController | null>(null);
    const [cameraControllerPreset, setCameraControllerPreset] =
        useState<CameraControllerPreset>(CameraControllerPresets.orbital);
    const { sceneSettings } = useSceneSettings();

    const presetKeys = Object.keys(
        CameraControllerPresets,
    ) as (keyof typeof CameraControllerPresets)[];

    const initCameraController = useCallback(
        (controller: DefaultCameraController | null) => {
            if (controller) {
                controller.speed_kmh = default_speed_kmh * 50;
            }
            setCameraController(controller);
        },
        [],
    );

    const reset = useCallback(async () => {
        if (!cameraController) {
            return;
        }

        const { position, orientation } =
            sceneSettings?.default_camera_transform ?? {
                position: [5, 0, 0],
                orientation: [0, 0, 0, 1],
            };

        const orbits =
            cameraControllerPreset.id === "orbital" ||
            cameraControllerPreset.id === "pointer_locked_orbital";

        // Travel rather than setLookAt: it clears the focal offset an earlier
        // orbit-point pick left behind, and lets each preset's own
        // forward_target_distance place the target.
        await (orbits
            ? cameraController.travel({
                  position,
                  look_at: originPlaneTarget(position, orientation),
              })
            : cameraController.travelToPointOfView({ position, orientation }));
    }, [cameraController, cameraControllerPreset, sceneSettings]);

    return (
        <>
            <Canvas className="w-full h-full">
                <Viewport cameraEntity={cameraEntity} className="w-full h-full">
                    <CameraController
                        ref={initCameraController}
                        preset={cameraControllerPreset}
                    />
                </Viewport>
            </Canvas>
            <div className="absolute bottom-[5vh] flex flex-row flex-wrap justify-center not-visited:gap-3 w-full px-1">
                <button
                    className="button button-overlay shadow-none text-xs"
                    onClick={reset}
                >
                    Reset
                </button>
                <div className="flex flex-row flex-wrap justify-center divide-x divide-ground/10 *:first:rounded-l-sm *:last:rounded-r-sm">
                    {presetKeys.map((presetKey, index) => {
                        let preset = CameraControllerPresets[presetKey];
                        const name = presetKey.replaceAll("_", " ");
                        const isSelected =
                            preset.id === cameraControllerPreset.id;
                        const selectPreset = () => {
                            if (presetKey === "orbital") {
                                // clone to avoid mutating the original preset
                                preset = {
                                    ...preset,
                                    init_options: {
                                        ...preset.init_options,
                                    },
                                };
                                // Remove the initial target for the orbital preset to not "jump" back the orbit
                                // target to world origin.
                                delete preset.init_options?.target;
                            }
                            setCameraControllerPreset(preset);
                        };
                        return (
                            <button
                                key={index}
                                className={`button button-overlay rounded-none shadow-none text-xs capitalize ${isSelected ? "bg-accent" : ""}`}
                                onClick={selectPreset}
                            >
                                {name}
                            </button>
                        );
                    })}
                </div>
            </div>
        </>
    );
}
