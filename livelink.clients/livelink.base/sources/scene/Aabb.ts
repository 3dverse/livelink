//------------------------------------------------------------------------------
import type { Vec3 } from "@3dverse/livelink.core";

/**
 * Axis-Aligned Bounding Box data
 *
 * @category Engine Schemas
 */
export type Aabb = {
    /**
     * Minimum X,Y,Z distances
     * @defaultValue -1,-1,-1
     */
    min: Vec3;

    /**
     * Maximum X,Y,Z distances
     * @defaultValue 1,1,1
     */
    max: Vec3;

    /**
     * Center of the bounding box
     * @defaultValue 0,0,0
     */
    center: Vec3;

    /**
     * longest edge length of the bounding box
     * @defaultValue 2
     */
    longest_edge_length: number;
};
