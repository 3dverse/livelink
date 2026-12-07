//------------------------------------------------------------------------------
import type { RTID, Vec3 } from "@3dverse/livelink.core";

/**
 * @internal
 */
export type CursorData = {
    /**
     * The entity currently hovered by the client's mouse pointer.
     * If no entity is under the mouse pointer, this is set to null.
     */
    hovered_entity_rtid: RTID;

    /**
     * The position in world space of the pixel under the client's mouse pointer.
     */
    hovered_ws_position: Vec3;

    /**
     * The normal in world space of the pixel under the client's mouse pointer.
     */
    hovered_ws_normal: Vec3;
};
