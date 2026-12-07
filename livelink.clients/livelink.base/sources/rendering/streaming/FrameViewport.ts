//------------------------------------------------------------------------------
import type { Entity } from "../../scene/Entity";
import type { Rect } from "../surfaces/Rect";

/**
 * A camera drawn into a rectangle of the frame the renderer streams.
 *
 * @category Streaming
 */
export type FrameViewport = {
    /**
     * The entity holding the camera and lens components.
     */
    camera_entity: Entity;

    /**
     * Where the camera is drawn in the frame, in pixels.
     */
    rect: Rect;

    /**
     * The index of the render target drawn, -1 for the default one of the camera's render graph.
     *
     * @defaultValue -1
     */
    render_target_index?: number;

    /**
     * Whether this client controls the camera, e.g. through a camera controller: its pose is
     * then known here first, and the poses other clients' frames report for it are not applied.
     *
     * @defaultValue false
     */
    is_camera_controlled_by_current_client?: boolean;
};
