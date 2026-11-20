//------------------------------------------------------------------------------
import type { Components, Quat, Vec3 } from "@3dverse/livelink.core";

/**
 * The position, orientation and scale of an entity, in its parent's space (local) or in world
 * space (global).
 *
 * @category Engine Schemas
 */
export type Transform = {
    /**
     * x, y, z position of the entity.
     * @defaultValue 0,0,0
     */
    position: Vec3;

    /**
     * Orientation of the entity expressed as a quaternion.
     * @defaultValue 0,0,0,1
     */
    orientation: Quat;

    /**
     * x, y, z scale of the entity.
     * @defaultValue 1,1,1
     */
    scale: Vec3;

    /**
     * Orientation of the entity expressed as euler angles.
     * @defaultValue 0,0,0
     */
    eulerOrientation: Vec3;
};

// A transform is the `local_transform` component without its global euler angles: fails to compile
// if the component's fields drift.
type AssertTrue<T extends true> = T;
type LocalTransformFields = Omit<Components.LocalTransform, "globalEulerOrientation">;
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- a compile-time check only
type TransformMatchesLocalTransform = AssertTrue<
    [LocalTransformFields, Transform] extends [Transform, LocalTransformFields] ? true : false
>;
