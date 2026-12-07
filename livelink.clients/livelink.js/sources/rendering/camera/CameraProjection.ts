//------------------------------------------------------------------------------
import { CameraProjection as CameraProjectionBase } from "@livelink.base/rendering/camera/CameraProjection";

//------------------------------------------------------------------------------
import type { Entity } from "../../scene/Entity";
import type { Viewport } from "./Viewport";

/**
 * The projection of a camera entity rendered in a viewport: see the base class. Updated from each
 * frame the viewport draws.
 *
 * @category Camera
 */
export class CameraProjection extends CameraProjectionBase<Entity, Viewport> {}
