//------------------------------------------------------------------------------
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

//------------------------------------------------------------------------------
import { ImageFrameConsumer, Livelink, Rect } from "@3dverse/livelink-agent";
import type { Quat, Vec3 } from "@3dverse/livelink-agent";

const TOKEN = process.env.VITE_PROD_PUBLIC_TOKEN;
const SCENE_ID = process.env.SCENE_ID ?? "8a340516-4eaa-4910-9b0c-8f6948bdf704";

// The render graph the camera renders with: the default one of the platform's library.
const DEFAULT_RENDER_GRAPH = "398ee642-030a-45e7-95df-7147f6c43392";

const WIDTH = 1280;
const HEIGHT = 720;

// How many images, taken around the scene's vertical axis.
const VIEWS = 4;

// How long to wait for the scene's assets before capturing anyway.
const ASSETS_TIMEOUT_MS = 60_000;

// An image client is a rendering client configured with the "image" codec: the renderer then
// renders only the frames it asks for, each a complete image, a JPEG unless the capture names
// another format. It costs nothing between captures.
const livelink = await Livelink.start({
    scene_id: SCENE_ID,
    token: TOKEN!,
    is_transient: true,
    is_headless: false,
});
console.log(`Started session ${livelink.session.session_id}`);

try {
    // The renderer serves a client nothing, entity creation included, until it is configured, and
    // configuring needs the frame's size: size the frame first, with no viewport yet.
    livelink.setFrameLayout({ viewports: [], size: [WIDTH, HEIGHT] });
    await livelink.configureRemoteServer({ codec: "image" });

    const consumer = new ImageFrameConsumer({ livelink });
    await livelink.setEncodedFrameConsumer({ encoded_frame_consumer: consumer });
    livelink.startStreaming();

    // A camera of the client's own, drawn over the whole frame. It goes with the client.
    const { default_camera_transform } = await livelink.scene.getSettings();
    const camera_entity = await livelink.scene.newEntity({
        name: "image-capture camera",
        components: {
            local_transform: {
                position: default_camera_transform.position,
                orientation: default_camera_transform.orientation,
            },
            camera: { renderGraphRef: DEFAULT_RENDER_GRAPH, dataJSON: {} },
            perspective_lens: {},
        },
        options: { delete_on_client_disconnection: true },
    });
    livelink.setFrameLayout({ viewports: [{ camera_entity, rect: new Rect({ width: WIDTH, height: HEIGHT }) }] });

    // The renderer renders what it has: wait for the assets, or the images miss what is loading.
    const assets_loaded = await Promise.race([
        livelink.scene.waitForAssetsLoaded(),
        new Promise<false>(resolve => setTimeout(() => resolve(false), ASSETS_TIMEOUT_MS)),
    ]);
    if (!assets_loaded) {
        console.warn(`The assets did not finish loading within ${ASSETS_TIMEOUT_MS / 1000}s: capturing anyway.`);
    }

    // Orbit around the vertical axis through the origin, at the default camera's distance and height,
    // looking level at the axis: each view keeps the default view's framing.
    const [x, y, z] = default_camera_transform.position;
    const radius = Math.hypot(x, z) || 5;
    const start = Math.atan2(x, z);

    const out_dir = await mkdtemp(join(tmpdir(), "livelink-captures-"));
    for (let view = 0; view < VIEWS; ++view) {
        const angle = start + (view * 2 * Math.PI) / VIEWS;
        const position: Vec3 = [radius * Math.sin(angle), y, radius * Math.cos(angle)];
        camera_entity.updateComponent("local_transform", { position, orientation: facingTheAxis(angle) });

        // The camera's move reaches the renderer before the frame is requested, so the capture shows it.
        const { image, meta_data } = await consumer.capture();

        const path = join(out_dir, `view-${view}.jpg`);
        await writeFile(path, image);
        console.log(`Frame ${meta_data.frame_counter}: ${image.byteLength} bytes, saved to ${path}`);
    }
} finally {
    await livelink.disconnect();
}

/**
 * The orientation of a camera at `angle` around the vertical axis, facing it. A camera looks down
 * its -Z axis, so it is turned by that angle around Y.
 */
function facingTheAxis(angle: number): Quat {
    return [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];
}
