//------------------------------------------------------------------------------
import type { Components, Mat4, Quat, Vec3 } from "@3dverse/livelink.core";

//------------------------------------------------------------------------------
import type { Transform } from "./Transform";
import { quaternionFromEuler, quaternionToEuler } from "../maths";
import {
    computeWorldTransform,
    IDENTITY_LOCAL_TRANSFORM,
    localTransformFromGlobal,
    type WorldTransform,
} from "./WorldTransformMath";

/**
 * The transform state of an entity: its world transform, cached while neither its `local_transform`
 * nor its parent's world transform changes, and the rotation pair of its `local_transform` as last
 * synchronized, which tells which representation a caller mutated.
 *
 * The entity owns it and tells it when its `local_transform` or its parent changes.
 *
 * @internal
 */
export class EntityTransform {
    /**
     * The entity's stored `local_transform`, if it has one.
     */
    readonly #local_transform: () => Components.LocalTransform | undefined;

    /**
     * The transform of the entity's parent, or null for a root entity.
     */
    readonly #parent: () => EntityTransform | null;

    /**
     * Last-known-synchronized rotation pair of the `local_transform` component, stored as value
     * copies (never references into the live component). Used by the mutate-then-flag path to
     * detect which rotation representation the caller mutated, so the other one can be recomputed
     * (see {@link EntityTransform.resyncRotation}).
     */
    #rotation_shadow: { orientation: Quat; eulerOrientation: Vec3 } | null = null;

    /**
     * The world transform last computed, with the parent's world transform it was computed from.
     * Dropped whenever the entity's `local_transform` or parent changes; stale too once the
     * parent's world transform is another object, which is how a moved ancestor shows.
     */
    #world_transform_cache: { parent: WorldTransform | null; world: WorldTransform } | null = null;

    /**
     * The last world-to-local matrix computed, kept across the cache's invalidations: the inverse
     * of a transform that has none (see {@link computeWorldTransform}).
     */
    #last_ws_to_ls: Readonly<Mat4> | null = null;

    /**
     * @param params
     * @param params.local_transform - Reads the entity's stored `local_transform`.
     * @param params.parent - Reads the transform of the entity's parent.
     */
    constructor({
        local_transform,
        parent,
    }: {
        local_transform: () => Components.LocalTransform | undefined;
        parent: () => EntityTransform | null;
    }) {
        this.#local_transform = local_transform;
        this.#parent = parent;
    }

    /**
     * The world transform of the entity, from the cache while neither its local transform nor its
     * parent's world transform changed.
     */
    get world(): WorldTransform {
        const parent = this.#parent()?.world ?? null;
        const cache = this.#world_transform_cache;
        if (cache !== null && cache.parent === parent) {
            return cache.world;
        }

        const world = computeWorldTransform({
            local: this.#local_transform() ?? IDENTITY_LOCAL_TRANSFORM,
            parent,
            previous_ws_to_ls: this.#last_ws_to_ls,
        });
        this.#world_transform_cache = { parent, world };
        this.#last_ws_to_ls = world.ws_to_ls;
        return world;
    }

    /**
     * The local transform patch moving the entity to the global values set, under its parent's
     * world transform.
     */
    localPatchFromGlobal(global: Partial<Transform>): Partial<Components.LocalTransform> {
        return localTransformFromGlobal({ global, parent: this.#parent()?.world ?? null });
    }

    /**
     * Drop the cached world transform: the entity's `local_transform` or its parent changed.
     */
    invalidate(): void {
        this.#world_transform_cache = null;
    }

    /**
     * Re-copy the stored `local_transform` rotation pair into the shadow used by the
     * mutate-then-flag direction detection (see {@link EntityTransform.resyncRotation}). Called
     * after every code path that establishes a synchronized quaternion/euler pair, and after the
     * `local_transform` is deleted.
     */
    refreshRotationShadow(): void {
        const local_transform = this.#local_transform();
        if (local_transform === undefined) {
            this.#rotation_shadow = null;
            return;
        }

        this.#rotation_shadow = {
            orientation: [...local_transform.orientation] as Quat,
            eulerOrientation: [...local_transform.eulerOrientation] as Vec3,
        };
    }

    /**
     * Re-synchronize the quaternion / euler representations of the stored `local_transform` after
     * caller-side mutations (the mutate-then-flag path). The shadow tells which representation the
     * caller mutated: that one is authoritative and the other is recomputed from it. When both (or
     * neither) changed, the stored values are trusted as-is, the same policy as the value-patch
     * path. Recomputed values are written element-wise in place so the arrays a caller holds from
     * `Entity.getComponent` stay live.
     */
    resyncRotation(): void {
        const local_transform = this.#local_transform();
        if (local_transform === undefined) {
            this.#rotation_shadow = null;
            return;
        }

        const shadow = this.#rotation_shadow;
        if (shadow !== null) {
            const orientation_changed = !areArraysEqual(local_transform.orientation, shadow.orientation);
            const euler_changed = !areArraysEqual(local_transform.eulerOrientation, shadow.eulerOrientation);

            if (orientation_changed && !euler_changed) {
                copyArrayInPlace(local_transform.eulerOrientation, quaternionToEuler(local_transform.orientation));
            } else if (euler_changed && !orientation_changed) {
                copyArrayInPlace(local_transform.orientation, quaternionFromEuler(local_transform.eulerOrientation));
            }
        }

        this.refreshRotationShadow();
    }
}

/**
 * Exact element-wise equality. Used by the mutate-then-flag rotation shadow: the shadow holds exact
 * copies of the last-synchronized values, so any caller mutation differs exactly — no epsilon
 * needed.
 */
function areArraysEqual(a: ReadonlyArray<number>, b: ReadonlyArray<number>): boolean {
    return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * Copy values into an existing array without replacing it, so references held elsewhere (handles
 * from `Entity.getComponent`, the browser SDK's component proxies) keep reading and writing the
 * live values.
 */
function copyArrayInPlace(target: Array<number>, values: ReadonlyArray<number>): void {
    target.length = values.length;
    for (let i = 0; i < values.length; i++) {
        target[i] = values[i];
    }
}
