//------------------------------------------------------------------------------
import { useContext } from "react";

//------------------------------------------------------------------------------
import {
    Livelink,
    Canvas,
    Viewport,
    CameraController,
    useCameraEntity,
    LivelinkContext,
    ViewportContext,
} from "@3dverse/livelink-react";
import {
    FrameProfiler,
    LoadingOverlay,
    RenderGraphSettings,
} from "@3dverse/livelink-react-ui";

//------------------------------------------------------------------------------
import { DisconnectedModal } from "@/components/SamplePlayer";

//------------------------------------------------------------------------------
const scene_id = "6391ff06-c881-441d-8ada-4184b2050751";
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
function AppLayout() {
    const { cameraEntity } = useCameraEntity();

    return (
        <Canvas className="max-h-screen">
            <Viewport cameraEntity={cameraEntity} className="w-full h-full">
                <CameraController />
                <RenderGraphWidget />
            </Viewport>
            <FrameProfiler
                floating
                className="bottom-4 inset-x-4 max-h-[60%]"
            />
        </Canvas>
    );
}

//------------------------------------------------------------------------------
// Change the settings of the render graph, and see what they cost in the profiler.
function RenderGraphWidget() {
    const { instance } = useContext(LivelinkContext);
    const { camera } = useContext(ViewportContext);

    if (!instance || !camera) {
        return null;
    }

    return (
        <aside className="absolute top-4 left-4 w-[400px] max-h-[calc(40%-2rem)] flex flex-col rounded-xl border border-white/10 bg-black/60 backdrop-blur-xl">
            <header className="pl-3 pr-8 py-1">
                <h1 className="font-primary text-2xs tracking-wide">
                    Render graph settings
                </h1>
            </header>
            <div className="overflow-y-auto">
                <RenderGraphSettings
                    userToken={instance.session.token}
                    cameraEntity={camera.camera_entity}
                />
            </div>
        </aside>
    );
}
