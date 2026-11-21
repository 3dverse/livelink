//------------------------------------------------------------------------------
import type { Client } from "../../session/Client";
import type { FrameCameraTransform } from "./FrameCameraTransform";

/**
 * @category Streaming
 */
export type FrameMetaData = {
    /**
     * Timestamp of the frame
     */
    renderer_timestamp: number;

    /**
     * Number of the frame, incremented for each frame
     */
    frame_counter: number;

    /**
     * @internal
     * Camera transforms of the current client's cameras rendered in the frame
     */
    current_client_cameras: Array<FrameCameraTransform>;

    /**
     * @internal
     * Camera transforms of the other clients' cameras, except those the current client controls
     */
    other_clients_cameras: Array<FrameCameraTransform & { client: Client | null }>;
};
