//------------------------------------------------------------------------------
import {
    ImageFrameConsumer,
    Rect,
    type CapturedFrame,
    type ComponentsManifest,
    type Entity,
    type ImageFormat,
    type Livelink,
    type Vec2,
    type Vec2u16,
} from "@3dverse/livelink-agent";

/**
 * The render graph a client's camera renders with unless it is given another: the default render
 * graph of the platform's library.
 */
const DEFAULT_RENDER_GRAPH = "398ee642-030a-45e7-95df-7147f6c43392";

/**
 * The formats an agent can look at: pictures.
 */
export type PictureFormat = Extract<ImageFormat, "jpeg" | "png">;

/**
 * The format of the images unless another is asked: JPEG, small.
 */
const DEFAULT_IMAGE_FORMAT: PictureFormat = "jpeg";

/**
 * What a client is given to render its frame: the frame's size, the format of its images, and its
 * camera's components.
 */
export type FrameRequest = {
    width: number;
    height: number;

    /**
     * The format the images are encoded in: JPEG, small, unless PNG, lossless, is asked.
     */
    image_format?: PictureFormat;

    /**
     * Components of the camera, each field over its default: the default render graph, a
     * perspective lens unless an orthographic one is given, and the scene's default camera
     * transform.
     */
    camera?: ComponentsManifest;
};

/**
 * The frame a client of the server renders: one camera of its own over the whole frame, rendered
 * as an image, JPEG or PNG, on each capture.
 *
 * A client is set up with its frame before anything else, and is not used without it.
 */
export class ClientFrame {
    /**
     * The client's camera, which the agent moves like any entity.
     */
    readonly camera_entity: Entity;

    /**
     * The frame's dimensions, rounded up to what the codec encodes.
     */
    readonly frame_dimensions: Vec2u16;

    /**
     * The consumer the captured images come from.
     */
    readonly #consumer: ImageFrameConsumer;

    /**
     * The format the images are captured in.
     */
    readonly #image_format: PictureFormat;

    /**
     * The tail of the captures, which run one at a time.
     */
    #queue: Promise<unknown> = Promise.resolve();

    /**
     *
     */
    private constructor({
        camera_entity,
        frame_dimensions,
        consumer,
        image_format,
    }: {
        camera_entity: Entity;
        frame_dimensions: Vec2u16;
        consumer: ImageFrameConsumer;
        image_format: PictureFormat;
    }) {
        this.camera_entity = camera_entity;
        this.frame_dimensions = frame_dimensions;
        this.#consumer = consumer;
        this.#image_format = image_format;
    }

    /**
     * Set up the frame of a client that just joined, and start streaming, which also starts the
     * loop sending the entities' changes.
     *
     * The order is forced: the renderer serves a client nothing, entity creation included, until it
     * is configured, and configuring needs the frame's size.
     */
    static async setUp({ livelink, request }: { livelink: Livelink; request: FrameRequest }): Promise<ClientFrame> {
        // The frame is the size asked rounded up to what the codec encodes, and the camera covers it
        // all, so that no padding shows in the images.
        const size: Vec2 = [request.width, request.height];
        const [width, height] = livelink.setFrameLayout({ viewports: [], size });
        await livelink.configureRemoteServer({ codec: "image" });
        const consumer = new ImageFrameConsumer({ livelink });
        await livelink.setEncodedFrameConsumer({ encoded_frame_consumer: consumer });
        livelink.startStreaming();

        const camera_entity = await livelink.scene.newEntity({
            name: "livelink-mcp camera",
            components: await ClientFrame.#cameraComponents({ livelink, camera: request.camera ?? {} }),
            options: { delete_on_client_disconnection: true },
        });
        const frame_dimensions = livelink.setFrameLayout({
            viewports: [{ camera_entity, rect: new Rect({ width, height }) }],
        });

        const image_format = request.image_format ?? DEFAULT_IMAGE_FORMAT;
        return new ClientFrame({ camera_entity, frame_dimensions, consumer, image_format });
    }

    /**
     * Render the frame and receive it as an image. Captures run one at a time.
     *
     * @param params
     * @param params.keeps_alpha Whether the image keeps the frame's alpha, which only a PNG holds.
     * @param params.timeout_ms How long to wait for the frame.
     *
     * @rejects If the image is to keep the alpha and the client captures JPEG images, or if the
     * frame does not arrive within `timeout_ms`.
     */
    async capture({ keeps_alpha, timeout_ms }: { keeps_alpha: boolean; timeout_ms: number }): Promise<CapturedFrame> {
        if (keeps_alpha && this.#image_format !== "png") {
            throw new Error(
                "A JPEG holds no alpha, and this session captures JPEG images. " +
                    'Leave it and join it again with image_format "png" to capture with alpha.',
            );
        }

        const frame = this.#queue.then(() =>
            this.#consumer.capture({ image_format: this.#image_format, keeps_alpha, timeout_ms }),
        );
        this.#queue = frame.catch(() => {});
        return frame;
    }

    /**
     * The components of the camera: each component given, field by field over its default.
     */
    static async #cameraComponents({
        livelink,
        camera,
    }: {
        livelink: Livelink;
        camera: ComponentsManifest;
    }): Promise<ComponentsManifest> {
        const defaults: Record<string, object> = {
            camera: { renderGraphRef: DEFAULT_RENDER_GRAPH, dataJSON: {} },
            ...(camera.orthographic_lens ? {} : { perspective_lens: {} }),
            local_transform: await ClientFrame.#defaultCameraTransform({ livelink }),
        };
        const given = camera as Record<string, object>;

        return Object.fromEntries(
            [...new Set([...Object.keys(defaults), ...Object.keys(given)])].map(name => [
                name,
                { ...defaults[name], ...given[name] },
            ]),
        ) as ComponentsManifest;
    }

    /**
     * The pose the scene's settings give a camera.
     */
    static async #defaultCameraTransform({
        livelink,
    }: {
        livelink: Livelink;
    }): Promise<NonNullable<ComponentsManifest["local_transform"]>> {
        const { position, orientation } = (await livelink.scene.getSettings()).default_camera_transform;
        return { position, orientation };
    }
}
