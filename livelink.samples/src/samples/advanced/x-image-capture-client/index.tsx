//------------------------------------------------------------------------------
import { useCallback, useContext, useEffect, useState } from "react";

//------------------------------------------------------------------------------
import type { Entity, UUID } from "@3dverse/livelink";
import {
    ImageFrameConsumer,
    Livelink as CaptureLivelink,
    Rect,
    Session as CaptureSession,
} from "@3dverse/livelink-agent";
import type {
    ComponentsManifest,
    Entity as CaptureEntity,
} from "@3dverse/livelink-agent";
import {
    Livelink as LivelinkComponent,
    Canvas,
    Viewport,
    LivelinkContext,
    useCameraEntity,
    CameraController,
} from "@3dverse/livelink-react";
import { LoadingOverlay } from "@3dverse/livelink-react-ui";

//------------------------------------------------------------------------------
import { DisconnectedModal } from "@/components/SamplePlayer";

//------------------------------------------------------------------------------
const token = import.meta.env.VITE_PROD_PUBLIC_TOKEN;
const scene_id = "0bb2690b-7962-4c66-baa9-35f83e66e866";

// The size of the captured images.
const CAPTURE_WIDTH = 1920;
const CAPTURE_HEIGHT = 1080;

type SessionInfo = { session_id: UUID; token: string };

//------------------------------------------------------------------------------
export function App() {
    const [sessionInfo, setSessionInfo] = useState<SessionInfo | null>(null);
    const [viewerCamera, setViewerCamera] = useState<Entity | null>(null);

    return (
        <>
            <LivelinkComponent
                sceneId={scene_id}
                token={token}
                LoadingPanel={LoadingOverlay}
                ConnectionErrorPanel={DisconnectedModal}
                isTransient={true}
            >
                <SessionSniffer setSessionInfo={setSessionInfo} />
                <AppLayout setViewerCamera={setViewerCamera} />
            </LivelinkComponent>
            <CaptureClientPanel
                sessionInfo={sessionInfo}
                viewerCamera={viewerCamera}
            />
        </>
    );
}

//------------------------------------------------------------------------------
// The regular client: a viewer with a camera controller.
function AppLayout({
    setViewerCamera,
}: {
    setViewerCamera: (camera: Entity | null) => void;
}) {
    const { cameraEntity } = useCameraEntity();

    useEffect(() => {
        setViewerCamera(cameraEntity);
        return () => setViewerCamera(null);
    }, [cameraEntity, setViewerCamera]);

    return (
        <Canvas className="w-full h-full">
            <Viewport cameraEntity={cameraEntity} className="w-full h-full">
                <CameraController />
            </Viewport>
        </Canvas>
    );
}

//------------------------------------------------------------------------------
function SessionSniffer({
    setSessionInfo,
}: {
    setSessionInfo: (sessionInfo: SessionInfo | null) => void;
}) {
    const { instance } = useContext(LivelinkContext);
    useEffect(() => {
        setSessionInfo(
            instance
                ? {
                      session_id: instance.session.session_id,
                      token: instance.session.token,
                  }
                : null,
        );
        return () => setSessionInfo(null);
    }, [instance, setSessionInfo]);
    return null;
}

//------------------------------------------------------------------------------
/**
 * The image client: a second client of the same session, configured with the "image" codec, so the
 * renderer only renders the frames it asks for, each a complete image.
 */
type CaptureClient = {
    livelink: CaptureLivelink;
    consumer: ImageFrameConsumer;
    camera_entity: CaptureEntity;
};

//------------------------------------------------------------------------------
async function startCaptureClient({
    sessionInfo,
    viewerCamera,
}: {
    sessionInfo: SessionInfo;
    viewerCamera: Entity;
}): Promise<CaptureClient> {
    const session = await CaptureSession.findById(sessionInfo);
    if (!session) {
        throw new Error("Session not found");
    }

    // The agent's client takes its frame layout as given. The browser's builds it from its
    // canvases, and this client draws on none.
    const livelink = await CaptureLivelink.join({
        session,
        is_headless: false,
    });

    try {
        // The renderer serves a client nothing, entity creation included, until it is configured,
        // and configuring needs the frame's size: size the frame first, with no viewport yet.
        livelink.setFrameLayout({
            viewports: [],
            size: [CAPTURE_WIDTH, CAPTURE_HEIGHT],
        });
        await livelink.configureRemoteServer({ codec: "image" });

        const consumer = new ImageFrameConsumer({ livelink });
        await livelink.setEncodedFrameConsumer({
            encoded_frame_consumer: consumer,
        });
        livelink.startStreaming();

        // A camera of its own, rendering like the viewer's, drawn over the whole frame.
        const camera_entity = await livelink.scene.newEntity({
            name: "Capture camera",
            components: {
                ...cameraComponentsOf(viewerCamera),
                ...poseOf(viewerCamera),
            },
            options: { delete_on_client_disconnection: true },
        });
        livelink.setFrameLayout({
            viewports: [
                {
                    camera_entity,
                    rect: new Rect({
                        width: CAPTURE_WIDTH,
                        height: CAPTURE_HEIGHT,
                    }),
                },
            ],
        });

        return { livelink, consumer, camera_entity };
    } catch (error) {
        await livelink.disconnect();
        throw error;
    }
}

//------------------------------------------------------------------------------
/**
 * Render what the viewer sees, as a JPEG image.
 */
async function capture({
    client,
    viewerCamera,
}: {
    client: CaptureClient;
    viewerCamera: Entity;
}): Promise<Uint8Array> {
    // The capture camera takes the viewer camera's pose and lens. The changes reach the renderer
    // before the frame is requested, so the capture shows them.
    client.camera_entity.updateComponent(
        "local_transform",
        poseOf(viewerCamera).local_transform!,
    );
    const { perspective_lens, orthographic_lens } = lensOf(viewerCamera);
    if (perspective_lens) {
        client.camera_entity.updateComponent(
            "perspective_lens",
            perspective_lens,
        );
    } else if (orthographic_lens) {
        client.camera_entity.updateComponent(
            "orthographic_lens",
            orthographic_lens,
        );
    }

    // The renderer renders what it has: wait for the assets, or the image misses what is loading.
    await client.livelink.scene.waitForAssetsLoaded();

    const { image } = await client.consumer.capture();
    return image;
}

//------------------------------------------------------------------------------
function poseOf(camera: Entity): ComponentsManifest {
    const { position, orientation } = camera.global_transform;
    return {
        local_transform: {
            position: [...position],
            orientation: [...orientation],
        },
    };
}

//------------------------------------------------------------------------------
function lensOf(camera: Entity): ComponentsManifest {
    return camera.perspective_lens
        ? { perspective_lens: { ...camera.perspective_lens } }
        : { orthographic_lens: { ...camera.orthographic_lens } };
}

//------------------------------------------------------------------------------
function cameraComponentsOf(camera: Entity): ComponentsManifest {
    return {
        camera: {
            renderGraphRef: camera.camera!.renderGraphRef,
            dataJSON: { ...camera.camera!.dataJSON },
        },
        ...lensOf(camera),
    };
}

//------------------------------------------------------------------------------
function download({ image, name }: { image: Uint8Array; name: string }): void {
    const url = URL.createObjectURL(
        new Blob([image.slice().buffer], { type: "image/jpeg" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
}

//------------------------------------------------------------------------------
function CaptureClientPanel({
    sessionInfo,
    viewerCamera,
}: {
    sessionInfo: SessionInfo | null;
    viewerCamera: Entity | null;
}) {
    const [isStarted, setIsStarted] = useState(false);
    const [client, setClient] = useState<CaptureClient | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [isCapturing, setIsCapturing] = useState(false);
    const [captureCount, setCaptureCount] = useState(0);

    useEffect(() => {
        if (!isStarted || !sessionInfo || !viewerCamera) {
            return;
        }

        let started: CaptureClient | null = null;
        let isUnmounted = false;
        setError(null);

        startCaptureClient({ sessionInfo, viewerCamera }).then(
            newClient => {
                if (isUnmounted) {
                    newClient.livelink.disconnect();
                    return;
                }
                started = newClient;
                setClient(newClient);
            },
            (reason: unknown) => {
                if (!isUnmounted) {
                    setError(
                        `The capture client could not start: ${String(reason)}`,
                    );
                    setIsStarted(false);
                }
            },
        );

        return () => {
            isUnmounted = true;
            started?.livelink.disconnect();
            setClient(null);
        };
        // The viewer's camera is read once to start: it moves without being replaced.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isStarted, sessionInfo]);

    const onCapture = useCallback(async () => {
        if (!client || !viewerCamera) {
            return;
        }

        setIsCapturing(true);
        setError(null);
        try {
            const image = await capture({ client, viewerCamera });
            const count = captureCount + 1;
            download({ image, name: `capture-${count}.jpg` });
            setCaptureCount(count);
        } catch (reason) {
            setError(`The capture failed: ${String(reason)}`);
        } finally {
            setIsCapturing(false);
        }
    }, [client, viewerCamera, captureCount]);

    if (!sessionInfo) {
        return <p className="text-center">Start by creating a session</p>;
    }

    const status = isStarted
        ? client
            ? `Capture client ready, ${CAPTURE_WIDTH}x${CAPTURE_HEIGHT} JPEG. ${captureCount} captured.`
            : "Starting capture client..."
        : "Capture client stopped.";

    return (
        <div className="absolute bottom-[5vh] w-full flex flex-col items-center gap-3">
            <div className="px-3 py-2 bg-[black] text-[#addb67] text-xs tabular-nums rounded-sm shadow-lg min-w-xs h-full overflow-y-auto">
                <p>{status}</p>
                {error && <p className="text-[#ff6b6b]">{error}</p>}
            </div>
            <div className="flex gap-3">
                <button
                    className="button button-primary"
                    onClick={() => setIsStarted(prev => !prev)}
                >
                    {isStarted ? "Stop" : "Start"} capture client
                </button>
                <button
                    className="button button-primary"
                    disabled={!client || isCapturing}
                    onClick={onCapture}
                >
                    {isCapturing ? "Capturing..." : "Capture"}
                </button>
            </div>
        </div>
    );
}
