//------------------------------------------------------------------------------
import type { EntityCore, Quat, RTID, Vec3 } from "@3dverse/livelink.core";
import type { EntityCreationOptions, SceneEntityInterface } from "@livelink.base/scene/Scene";
import type { Transform } from "@livelink.base/scene/Transform";

//------------------------------------------------------------------------------
import { EntityComponentsProxy } from "../../_prebuild/EntityComponentsProxy";
import { TransformView } from "./TransformView";

/**
 * An entity in a scene.
 *
 * The browser entity is the shared core {@link Entity} with proxied component accessors and
 * transform views. It specializes the parent and children types to the browser flavour; all
 * component storage, dirty tracking, scripts, visibility and the transform maths come from the
 * shared base.
 *
 * Components are read through the proxied getters of {@link EntityComponentsProxy}: mutating a
 * nested property flags the component for you. So do the `local_transform` / `global_transform`
 * views: they read the current values, and writing a field or one of its elements
 * (`entity.local_transform.position[0] = 5`) writes it back and flags `local_transform`.
 *
 * This class cannot be instantiated directly.
 * Use the {@link Scene.newEntity} or {@link Scene.newEntities} methods on an existing scene to
 * create an entity.
 *
 * @category Scene
 */
export class Entity extends EntityComponentsProxy {
    /**
     * What the local view reads while the entity has no `local_transform`.
     */
    static readonly #IDENTITY_TRANSFORM: Readonly<Transform> = Object.freeze({
        position: Object.freeze([0, 0, 0]) as Vec3,
        orientation: Object.freeze([0, 0, 0, 1]) as Quat,
        scale: Object.freeze([1, 1, 1]) as Vec3,
        eulerOrientation: Object.freeze([0, 0, 0]) as Vec3,
    });

    /**
     * Live view of the local transform.
     */
    readonly #local_transform_view: TransformView;

    /**
     * Live view of the global transform.
     */
    readonly #global_transform_view: TransformView;

    /**
     * @internal
     */
    constructor({
        scene,
        parent = null,
        components,
        options,
        is_visible = true,
        children_rtid = [],
    }: {
        scene: SceneEntityInterface;
        parent: Entity | null;
        components: EntityCore;
        options?: EntityCreationOptions;
        is_visible?: boolean;
        children_rtid?: Array<RTID>;
    }) {
        super({
            scene,
            parent,
            components,
            options,
            is_visible,
            children_rtid,
        });

        // Browser entities always have a local transform, stored without being flagged.
        this._ensureLocalTransform();

        this.#local_transform_view = new TransformView({
            read: (field): ReadonlyArray<number> =>
                this.getComponent("local_transform")?.[field] ?? Entity.#IDENTITY_TRANSFORM[field],
            write: (field, values): void => this.updateComponent("local_transform", { [field]: values }),
        });
        this.#global_transform_view = new TransformView({
            read: (field): ReadonlyArray<number> => this.#readGlobalTransform()[field],
            write: (field, values): void => {
                super.global_transform = { [field]: values };
            },
        });
    }

    /**
     * The global transform of the entity.
     */
    override get global_transform(): Transform {
        return this.#global_transform_view;
    }

    /**
     * The global transform of the entity.
     */
    override set global_transform(value: Partial<Transform>) {
        super.global_transform = value;
    }

    /**
     * The local transform of the entity.
     */
    get local_transform(): Transform {
        return this.#local_transform_view;
    }

    /**
     * The local transform of the entity.
     */
    set local_transform(value: Partial<Transform>) {
        this.updateComponent("local_transform", value);
    }

    /**
     * The parent entity of this entity or null if it has no parent.
     */
    override get parent(): Entity | null {
        return super.parent as Entity | null;
    }

    /**
     * Re-parent the entity by setting a parent entity.
     */
    override set parent(parent: Entity | null) {
        super.parent = parent;
    }

    /**
     * Returns the children of this entity.
     */
    override async getChildren(): Promise<Entity[]> {
        // The base returns a generic EntityBase; we specialize it to the browser flavour.
        return (await super.getChildren()) as Entity[];
    }

    /**
     * The global transform as the base entity computes it.
     */
    #readGlobalTransform(): Readonly<Transform> {
        return super.global_transform;
    }
}
