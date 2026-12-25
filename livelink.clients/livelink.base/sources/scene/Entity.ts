//------------------------------------------------------------------------------
import type {
    ComponentName,
    RTID,
    UUID,
    ComponentType,
    EntityCore,
    ComponentsManifest,
    ComponentsRecord,
    ScriptDataObject,
    Events,
    Components,
    Mat4,
    Quat,
    Vec3,
} from "@3dverse/livelink.core";

//------------------------------------------------------------------------------
import { EntityComponents, type DefaultValue } from "../../_prebuild/EntityComponents";

//------------------------------------------------------------------------------
import type { EntityCreationOptions, SceneEntityInterface } from "./Scene";
import { EntityUpdatedEvent, EntityVisibilityChangedEvent } from "./EntityEvents";
import type { Transform } from "./Transform";
import type { Aabb } from "./Aabb";
import { ScriptEventEmitted, type ScriptEventReceived } from "./ScriptEvents";
import { EntityScriptEvents } from "./EntityScriptEvents";
import { quaternionFromEuler, quaternionToEuler } from "../maths";
import type { Client } from "../session/Client";
import { aabbToWorld } from "./WorldTransformMath";
import { EntityTransform } from "./EntityTransform";

/**
 * @internal
 * What a component names when it names nothing: the parent of a root entity, no scene.
 */
export const NIL_UUID: UUID = "00000000-0000-0000-0000-000000000000";

/**
 * An entity in a scene.
 *
 * An entity is a collection of components.
 *
 * Components are accessed through explicit methods: getComponent() returns the current value of a component, while
 * updateComponent() and updateComponents() mark the component as dirty and send its current value to the server on the
 * next update. The deleteComponent() method marks the component as deleted and sends this information to the server.
 *
 * All relevant modifications to entities are batched and automatically sent to the server and
 * broadcasted to other clients if the `auto_broadcast` property is set to "on".
 *
 * On top of providing direct access to the components, this class provides helper methods to
 * retrieve the parent entity and the children entities.
 *
 * This class cannot be instantiated directly.
 * Use the {@link SceneBase.newEntity} or {@link SceneBase.newEntities} methods on an existing scene to
 * create an entity.
 *
 * @category Scene
 */
export class Entity extends EntityComponents {
    /**
     *
     */
    readonly #scene: SceneEntityInterface;

    /**
     *
     */
    #dirty_components: Set<ComponentName> | null = null;

    /**
     *
     */
    #deleted_components: Set<ComponentName> | null = null;

    /**
     * The listeners of the entity's script events, once it has some.
     */
    #script_events: EntityScriptEvents | null = null;

    /**
     * @deprecated
     */
    #auto_broadcast: boolean = true;

    /**
     *
     */
    #is_visible: boolean = true;

    /**
     *
     */
    #parent: Entity | null = null;

    /**
     * The children met so far, if any: all of them once {@link _are_children_read}.
     */
    #children: Set<Entity> | null = null;

    /**
     * @internal
     * Whether the children were read from the server, and are then kept current by the changes made
     * to the scene.
     */
    _are_children_read: boolean = false;

    /**
     * The scene whose entities are, or will be read, among the children.
     */
    #referenced_scene: UUID | null = null;

    /**
     * The entity's transforms: its world transform, and the sync of its `local_transform`'s two
     * rotation representations.
     */
    readonly #transform: EntityTransform = new EntityTransform({
        local_transform: () => this._unsafeGetComponentValue({ component_name: "local_transform" }),
        parent: (): EntityTransform | null => (this.#parent === null ? null : this.#parent.#transform),
    });

    /**
     * @internal
     */
    get rtid(): RTID {
        return this.euid.rtid;
    }

    /**
     * The UUID of the entity.
     *
     * Note that multiple entities can share the same UUID if they are different instances of the
     * same entity brought by multiple instances of the same scene.
     */
    get id(): UUID {
        return this.euid.value;
    }

    /**
     * The name of the entity.
     */
    get name(): string {
        return this.debug_name?.value ?? "<unnamed>";
    }

    /**
     * @deprecated
     * Whether the entity has its components updates broadcasted to other clients.
     */
    get auto_broadcast(): boolean {
        return this.#auto_broadcast;
    }

    /**
     * @deprecated
     * Set whether the entity has its components updates broadcasted to other clients.
     */
    set auto_broadcast(state: boolean) {
        this.#auto_broadcast = state;
        if (state === false) {
            this.#scene._entity_registry._removeEntityFromBroadcastList({ entity: this });
        }
    }

    /**
     * Whether the entity is visible.
     */
    get is_visible(): boolean {
        return this.#is_visible;
    }

    /**
     * Set whether the entity is visible, and all those under it with it.
     */
    set is_visible(is_visible: boolean) {
        this.#scene._setEntityVisibility({ entity_rtid: this.rtid, is_visible });
        this.#applyVisibility({ is_visible, change_source: "local" });
    }

    /**
     * The parent entity of this entity or null if it has no parent.
     */
    get parent(): Entity | null {
        return this.#parent;
    }

    /**
     * Re-parent the entity by setting a parent entity.
     */
    set parent(parent: Entity | null) {
        if (parent) {
            let current: Entity | null = parent;
            while (current) {
                if (current === this) {
                    throw new Error("Cannot reparent an entity to itself or one of its children");
                }
                current = current.parent;
            }
        }

        this._set_parent(parent);
        const lineage = this.lineage;
        this.updateComponent("lineage", {
            parentUUID: parent ? parent.id : NIL_UUID,
            value: lineage?.value ?? [],
        });
        this.#scene._onEntityReparented();
    }

    /**
     * @internal
     */
    get _dirty_components(): Array<ComponentName> {
        return this.#dirty_components === null ? [] : Array.from(this.#dirty_components);
    }

    /**
     * @internal
     */
    get _deleted_components(): Array<ComponentName> {
        return this.#deleted_components === null ? [] : Array.from(this.#deleted_components);
    }

    /**
     * The global transform of the entity, derived from its `local_transform` and those of its
     * ancestors, and recomputed on read when any of them changed.
     *
     * The returned object is frozen. Assign a (partial) global transform instead, which derives the
     * local transform from it and flags `local_transform`.
     *
     * @example
     * ```typescript
     * const { position } = entity.global_transform;
     * entity.global_transform = { position: [0, 1, 0] };
     * ```
     */
    get global_transform(): Readonly<Transform> {
        return this.#transform.world.transform;
    }

    /**
     * The global transform of the entity.
     */
    set global_transform(value: Partial<Transform>) {
        this.updateComponent("local_transform", this.#transform.localPatchFromGlobal(value));
    }

    /**
     * The global bounding box (aabb) of the entity.
     */
    get global_aabb(): Aabb {
        return aabbToWorld({ local_aabb: this.local_aabb, ls_to_ws: this.ls_to_ws });
    }

    /**
     * The local space to world space matrix of the entity.
     */
    get ls_to_ws(): Readonly<Mat4> {
        return this.#transform.world.ls_to_ws;
    }

    /**
     * The world space to local space matrix of the entity.
     */
    get ws_to_ls(): Readonly<Mat4> {
        return this.#transform.world.ws_to_ls;
    }

    /**
     * @internal
     */
    constructor({
        scene,
        parent = null,
        components,
        options,
        is_visible = true,
    }: {
        scene: SceneEntityInterface;
        parent: Entity | null;
        components: EntityCore;
        options?: EntityCreationOptions;
        is_visible?: boolean;
    }) {
        super({ euid: components.euid });

        this.#scene = scene;
        this.#is_visible = is_visible;
        // Call the private (non-virtual) applier so subclasses don't run overridden hooks before
        // their own fields are initialized.
        this.#applyComponents({ components });
        this.#referenced_scene = this._referenced_scene;
        this.#scene._entity_registry.add({ entity: this });
        this._set_parent(parent);

        if (!options) {
            return;
        }

        if (options.auto_broadcast !== undefined) {
            this.auto_broadcast = options.auto_broadcast;
        }
    }

    /**
     * Returns the children of this entity: read from the server the first time, then kept current
     * as entities are created, deleted and reparented. They are read again once its `scene_ref`
     * changes, for those of the scene it then references.
     */
    async getChildren(): Promise<Entity[]> {
        return await this.#scene._getChildren({ entity: this });
    }

    /**
     * Add an event listener for a script event.
     * Script events are triggered by the server when a script attached to an entity emits an event.
     *
     * @param params
     * @param params.event_map_id - The ID of the event map.
     * @param params.event_name - The name of the event.
     * @param params.onReceived - The callback to be called when the current entity is targetted by the script event.
     * @param params.onEmitted - The callback to be called when the current entity emits the script event.
     */
    addScriptEventListener({
        event_map_id,
        event_name,
        onReceived,
        onEmitted,
    }: {
        event_map_id: UUID;
        event_name: string;
        onReceived?: (evt: ScriptEventReceived) => void;
        onEmitted?: (evt: ScriptEventEmitted) => void;
    }): void {
        this.#script_events ??= new EntityScriptEvents();
        this.#script_events.addListener({ event_map_id, event_name, onReceived, onEmitted });
    }

    /**
     * Remove an event listener for a script event.
     *
     * @param params
     * @param params.event_map_id - The ID of the event map.
     * @param params.event_name - The name of the event.
     * @param params.onReceived - A previously registered callback.
     * @param params.onEmitted - A previously registered callback.
     */
    removeScriptEventListener({
        event_map_id,
        event_name,
        onReceived,
        onEmitted,
    }: {
        event_map_id: UUID;
        event_name: string;
        onReceived?: (evt: ScriptEventReceived) => void;
        onEmitted?: (evt: ScriptEventEmitted) => void;
    }): void {
        this.#script_events?.removeListener({ event_map_id, event_name, onReceived, onEmitted });
    }

    /**
     * @experimental
     */
    async assignClientToScripts({ client_uuid }: { client_uuid: UUID }): Promise<void> {
        if (!this.script_map || !this.script_map.elements) {
            throw new Error("Entity has no scripts");
        }
        const script_ids = Object.keys(this.script_map.elements);
        await Promise.all(
            script_ids.map(script_id =>
                this.#scene._assignClientToScripts({ client_uuid, entity_rtid: this.rtid, script_uuid: script_id }),
            ),
        );
    }

    /**
     * Get the live, mutable value of a component.
     * Returns undefined if the component doesn't exist on this entity.
     *
     * The returned object is the actual stored value: it may be mutated in place, but such mutations
     * are not auto-detected. Flag them explicitly with {@link Entity.updateComponent} /
     * {@link Entity.updateComponents}.
     *
     * @example
     * ```typescript
     * const transform = entity.getComponent('local_transform');
     * if (transform) {
     *     console.log(transform.position);
     * }
     * ```
     */
    public getComponent<_ComponentName extends ComponentName>(
        component_name: _ComponentName,
    ): ComponentType<_ComponentName> | undefined {
        return this._unsafeGetComponentValue({ component_name });
    }

    /**
     * Flag a component as dirty so its current value is sent to the server on the next update.
     *
     * If a `value` is provided, it is applied first (partial update, creating the component if
     * needed; `"default"` resets to default values). If `value` is omitted, the component's current
     * stored value is flagged as-is — the intended pattern is to mutate the object returned by a
     * getter, then call this to flag it.
     *
     * Flagging `local_transform` re-synchronizes its two rotation representations: the
     * representation the caller mutated (`orientation` or `eulerOrientation`) is detected and the
     * other one is recomputed from it. When both were mutated, they are trusted as-is, like on the
     * value-patch path.
     *
     * @example
     * ```typescript
     * // Mutate-then-flag
     * entity.local_transform!.position[1] = 1;
     * entity.updateComponent('local_transform');
     *
     * // Apply a partial update and flag in one call
     * entity.updateComponent('local_transform', { position: [0, 1, 0] });
     *
     * // Reset to defaults
     * entity.updateComponent('mesh_ref', 'default');
     * ```
     */
    public updateComponent<_ComponentName extends ComponentName>(
        component_name: _ComponentName,
        value?: Partial<ComponentType<_ComponentName>> | DefaultValue,
    ): void {
        if (component_name === "local_transform") {
            this.#transform.invalidate();
        }

        if (value === undefined) {
            // Mutate-then-flag: flag the current stored value, if any.
            if (this._unsafeGetComponentValue({ component_name }) === undefined) {
                return;
            }
            if (component_name === "local_transform") {
                this.#transform.resyncRotation();
            }
            this._markComponentAsDirty({ component_name, is_new: false });
            return;
        }

        let processed_value: Partial<ComponentType<_ComponentName>> =
            value === "default" ? this.#scene._sanitizeComponentValue({ component_name, value: undefined }) : value;

        if (component_name === "local_transform") {
            processed_value = normalizeLocalTransformPatch(processed_value as LocalTransformPatch) as Partial<
                ComponentType<_ComponentName>
            >;
        }

        const existing_component = this._unsafeGetComponentValue({ component_name });
        const isNewComponent = existing_component === undefined;

        if (existing_component !== undefined) {
            // Update existing component
            assignComponentPatchInPlace(existing_component, processed_value);
        } else {
            // Create new component
            const sanitized_value = this.#scene._sanitizeComponentValue({
                component_name,
                value: processed_value,
            });
            this._unsafeSetComponentValue({ component_name, value: sanitized_value });
        }

        // Mark as dirty and dispatch event
        this._markComponentAsDirty({ component_name, is_new: isNewComponent });
    }

    /**
     * Flag several components as dirty at once, using their current stored values.
     *
     * @param component_names - The components to flag.
     *
     * @example
     * ```typescript
     * entity.local_transform!.position[1] = 1;
     * entity.debug_name!.value = "renamed";
     * entity.updateComponents(["local_transform", "debug_name"]);
     *
     * ```
     */
    public updateComponents(component_names: Array<ComponentName>): void {
        for (const component_name of component_names) {
            this.updateComponent(component_name);
        }
    }

    /**
     * Delete a component from the entity.
     * If the component doesn't exist, this is a no-op.
     *
     * @example
     * ```typescript
     * entity.deleteComponent('mesh_renderer');
     * ```
     */
    public deleteComponent(component_name: ComponentName): void {
        const existing_component = this._unsafeGetComponentValue({ component_name });
        if (existing_component === undefined) {
            return;
        }

        this._unsafeSetComponentValue({ component_name, value: undefined });
        if (component_name === "local_transform") {
            this.#transform.refreshRotationShadow();
            this.#transform.invalidate();
        }
        this._markComponentAsDeleted({ component_name });
    }

    /**
     * @internal
     *
     * Returns the stored `local_transform`, first storing a default one if the entity has none. The
     * default is stored, not flagged: flagging is up to the caller.
     */
    _ensureLocalTransform(): Components.LocalTransform {
        const stored_local_transform = this._unsafeGetComponentValue({ component_name: "local_transform" });
        if (stored_local_transform !== undefined) {
            return stored_local_transform;
        }

        const local_transform = this.#scene._sanitizeComponentValue({
            component_name: "local_transform",
            value: undefined,
        });
        this._unsafeSetComponentValue({ component_name: "local_transform", value: local_transform });
        this.#transform.refreshRotationShadow();
        return local_transform;
    }

    /**
     * @internal
     *
     * Move the entity to a global transform received from elsewhere, another client's camera pose:
     * derives the local transform and dispatches the update, without flagging the entity, so the
     * pose is not sent back.
     */
    _setGlobalTransform({
        global_transform,
        emitter,
    }: {
        global_transform: Partial<Transform>;
        emitter: Client | null;
    }): void {
        assignComponentPatchInPlace(
            this._ensureLocalTransform(),
            this.#transform.localPatchFromGlobal(global_transform),
        );
        this.#transform.refreshRotationShadow();
        this.#transform.invalidate();

        if (this._is_listened) {
            this._dispatchEvent(
                new EntityUpdatedEvent({
                    emitter,
                    updated_components: ["local_transform"],
                    deleted_components: [],
                    new_components: [],
                }),
            );
        }
    }

    /**
     * @internal
     */
    protected _setComponentValue<_ComponentName extends ComponentName>({
        component_name,
        value,
    }: {
        component_name: _ComponentName;
        value?: Partial<ComponentType<_ComponentName>> | DefaultValue;
    }): void {
        if (value === undefined) {
            this.deleteComponent(component_name);
        } else {
            this.updateComponent(component_name, value);
        }
    }

    /**
     * @internal
     *
     * Drops the world transform here rather than in `set parent`, which the engine's reparent
     * bypasses: the local transform is kept, so a reparent moves the world pose.
     */
    _set_parent(parent: Entity | null): void {
        if (parent !== this.#parent) {
            this._leaveParent();
        }
        this.#parent = parent;
        if (parent !== null) {
            parent.#children ??= new Set();
            parent.#children.add(this);
        }
        this.#transform.invalidate();
    }

    /**
     * @internal
     *
     * Leaves the children of its parent, which it keeps: an entity deleted keeps its world transform.
     */
    _leaveParent(): void {
        if (this.#parent !== null) {
            this.#parent.#children?.delete(this);
        }
    }

    /**
     * @internal
     */
    get _children(): Array<Entity> {
        return this.#children === null ? [] : [...this.#children];
    }

    /**
     * @internal
     *
     * The children the server lists, in its order, then those who joined since.
     */
    _onChildrenRead({ children }: { children: Array<Entity> }): void {
        // One moved away while they were read still is in the answer.
        const still_there = children.filter(child => child.parent === this);
        this.#children = new Set([...still_there, ...(this.#children ?? [])]);
        this._are_children_read = true;
    }

    /**
     * @internal
     *
     * The entity, then all those met under it.
     */
    _collectBranch(): Array<Entity> {
        const branch: Array<Entity> = [this];
        for (const entity of branch) {
            if (entity.#children !== null) {
                for (const child of entity.#children) {
                    branch.push(child);
                }
            }
        }
        return branch;
    }

    /**
     * @internal
     * The scene its `scene_ref` names, if any.
     */
    get _referenced_scene(): UUID | null {
        const scene_uuid = this._unsafeGetComponentValue({ component_name: "scene_ref" })?.value;
        return scene_uuid && scene_uuid !== NIL_UUID ? scene_uuid : null;
    }

    /**
     * Another scene brings other children: those of the previous one are gone, its own remain.
     */
    #checkReferencedScene({ emitter }: { emitter: Events.Emitter | null }): void {
        if (this._referenced_scene === this.#referenced_scene) {
            return;
        }
        this.#referenced_scene = this._referenced_scene;
        this._are_children_read = false;
        this.#scene._onReferencedSceneChanged({ entity: this, emitter });
    }

    /**
     * @internal
     */
    _applyComponentsUpdate({
        components,
        deleted_components = [],
        dispatch_event,
        emitter,
    }: {
        components: EntityCore | ComponentsManifest | Partial<ComponentsRecord>;
        deleted_components?: Array<ComponentName>;
    } & (
        { dispatch_event: false; emitter?: undefined } | { dispatch_event: true; emitter: Events.Emitter | null }
    )): void {
        this.#applyComponents({ components, deleted_components });
        this.#checkReferencedScene({ emitter: emitter ?? null });

        if (dispatch_event && this._is_listened) {
            this._dispatchEvent(
                new EntityUpdatedEvent({
                    emitter: this.#scene._resolveEmitter(emitter),
                    updated_components: Object.keys(components) as Array<ComponentName>,
                    deleted_components,
                    new_components: [],
                }),
            );
        }
    }

    /**
     * Apply component values to the storage core without marking anything dirty or dispatching an
     * event. Private (non-virtual) so it is safe to call from the constructor.
     */
    #applyComponents({
        components,
        deleted_components = [],
    }: {
        components: EntityCore | ComponentsManifest | Partial<ComponentsRecord>;
        deleted_components?: Array<ComponentName>;
    }): void {
        for (const key in components) {
            const component_name = key as ComponentName | "euid";

            switch (component_name) {
                case "euid":
                    break;
                default: {
                    // Apply component value without marking as dirty
                    const existing = this._unsafeGetComponentValue({ component_name });
                    if (existing !== undefined && component_name === "local_transform") {
                        // In place, with both rotation representations: the arrays callers hold
                        // stay live, and the euler angles follow a new quaternion and vice versa.
                        assignComponentPatchInPlace(
                            existing,
                            normalizeLocalTransformPatch(components[component_name] as LocalTransformPatch),
                        );
                    } else if (existing !== undefined) {
                        Object.assign(existing, components[component_name]);
                    } else {
                        const sanitized = this.#scene._sanitizeComponentValue({
                            component_name,
                            value: components[component_name],
                        });
                        this._unsafeSetComponentValue({ component_name, value: sanitized });
                    }
                    break;
                }
            }
        }

        for (const component_name of deleted_components) {
            this.#unsafeDeleteComponent({ component_name });
        }

        if ("local_transform" in components || deleted_components.includes("local_transform")) {
            this.#transform.refreshRotationShadow();
            this.#transform.invalidate();
        }
    }

    /**
     * @internal
     */
    _markComponentAsDirty({ component_name, is_new }: { component_name: ComponentName; is_new?: boolean }): void {
        if (component_name === "local_transform") {
            // Keep the mutate-then-flag shadow fresh after every path that establishes a
            // synchronized rotation pair and flags dirty: the value-patch path and the browser
            // transform-proxy writes.
            this.#transform.refreshRotationShadow();
        }
        this.#dirty_components ??= new Set();
        this.#dirty_components.add(component_name);
        this.#scene._entity_registry._addDirtyEntity({ entity: this });
        this.#checkReferencedScene({ emitter: null });
        if (!this._is_listened) {
            return;
        }
        if (is_new === undefined) {
            is_new = this._unsafeGetComponentValue({ component_name }) === undefined;
        }
        this._dispatchEvent(
            new EntityUpdatedEvent({
                emitter: null,
                updated_components: !is_new ? [component_name] : [],
                deleted_components: [],
                new_components: is_new ? [component_name] : [],
            }),
        );
    }

    /**
     * @internal
     */
    _markComponentAsDeleted({ component_name }: { component_name: ComponentName }): void {
        this.#deleted_components ??= new Set();
        this.#deleted_components.add(component_name);
        this.#scene._entity_registry._addDirtyEntity({ entity: this });
        this.#checkReferencedScene({ emitter: null });
        if (!this._is_listened) {
            return;
        }
        this._dispatchEvent(
            new EntityUpdatedEvent({
                emitter: null,
                updated_components: [],
                deleted_components: [component_name],
                new_components: [],
            }),
        );
    }

    /**
     * @internal
     */
    _clearDirtyState(): void {
        this.#dirty_components?.clear();
        this.#deleted_components?.clear();
    }

    /**
     * @internal
     */
    _onVisibilityChanged({ is_visible }: { is_visible: boolean }): void {
        this.#applyVisibility({ is_visible, change_source: "external" });
    }

    /**
     * As the server does, which tells the entity shown or hidden only: those under it follow,
     * unless they override another.
     */
    #applyVisibility({
        is_visible,
        change_source,
    }: {
        is_visible: boolean;
        change_source: EntityVisibilityChangedEvent["change_source"];
    }): void {
        const changed = this._collectBranch().filter(
            entity => entity === this || (entity.#is_visible !== is_visible && !entity.overrider),
        );
        for (const entity of changed) {
            entity.#is_visible = is_visible;
        }
        for (const entity of changed) {
            if (entity._is_listened) {
                entity._dispatchEvent(new EntityVisibilityChangedEvent({ is_visible, change_source }));
            }
        }
    }

    /**
     * @internal
     */
    _onScriptEventEmitted({
        event_name,
        target_rtids,
        data_object,
    }: {
        event_name: string;
        target_rtids: Array<RTID>;
        data_object: ScriptDataObject;
    }): void {
        this.#script_events?.dispatchEmitted(
            new ScriptEventEmitted({
                scene: this.#scene,
                event_name,
                emitter_entity: this,
                target_rtids,
                data_object,
            }),
        );
    }

    /**
     * @internal
     */
    _onScriptEventReceived({
        script_event_received_event,
    }: {
        script_event_received_event: ScriptEventReceived;
    }): void {
        this.#script_events?.dispatchReceived(script_event_received_event);
    }

    /**
     *
     */
    #unsafeDeleteComponent<_ComponentName extends ComponentName>({
        component_name,
    }: {
        component_name: _ComponentName;
    }): void {
        this._unsafeSetComponentValue({ component_name, value: undefined });
    }
}

/**
 * The subset of a `local_transform` patch that carries a rotation, in either representation.
 */
type LocalTransformPatch = {
    orientation?: Quat;
    eulerOrientation?: Vec3;
};

/**
 * Keep the quaternion `orientation` and its `eulerOrientation` counterpart in sync in a
 * `local_transform` patch.
 *
 * When a patch sets only one of the two representations, the other is recomputed so the merged
 * component stays consistent. When it sets both, the caller's values are trusted as-is.
 */
function normalizeLocalTransformPatch<T extends LocalTransformPatch>(patch: T): T {
    const has_orientation = patch.orientation !== undefined;
    const has_euler = patch.eulerOrientation !== undefined;

    if (has_orientation && !has_euler) {
        return { ...patch, eulerOrientation: quaternionToEuler(patch.orientation as Quat) };
    }
    if (has_euler && !has_orientation) {
        return { ...patch, orientation: quaternionFromEuler(patch.eulerOrientation as Vec3) };
    }
    return patch;
}

/**
 * Merge a component patch into the stored component value, preserving object identity.
 *
 * Unlike `Object.assign`, array values are copied element-wise into the existing arrays instead of
 * replacing them. This is a contract of the explicit component model, not an optimization: a handle
 * obtained from {@link Entity.getComponent} (and any nested array pulled off it) must keep reading
 * and writing the live values across patch merges, or the documented mutate-then-flag pattern would
 * silently operate on stale objects. The browser SDK's component proxies are one consumer of this
 * contract — they wrap the stored value they were created for.
 */
function assignComponentPatchInPlace(existing: object, patch: object): void {
    const target = existing as Record<string, unknown>;
    for (const [key, value] of Object.entries(patch)) {
        const current = target[key];
        if (Array.isArray(current) && Array.isArray(value)) {
            current.length = value.length;
            for (let i = 0; i < value.length; i++) {
                current[i] = value[i];
            }
        } else {
            target[key] = value;
        }
    }
}
