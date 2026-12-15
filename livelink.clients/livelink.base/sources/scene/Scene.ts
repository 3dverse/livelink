//------------------------------------------------------------------------------
import type {
    LivelinkCore,
    RTID,
    UUID,
    ScriptDataObject,
    Components,
    ComponentName,
    EntityCore,
    EntityResponse,
    ComponentType,
    ComponentsManifest,
    ComponentsRecord,
    Events,
    SceneSettingsRecord,
} from "@3dverse/livelink.core";

//------------------------------------------------------------------------------
import type { LivelinkInstance } from "../LivelinkInstance";
import { Entity } from "./Entity";
import { compute_rpn } from "./Filters";
import { EntityRegistry } from "./EntityRegistry";
import { ScriptEventReceived } from "./ScriptEvents";
import { EntitiesCreatedEvent, EntitiesDeletedEvent, SceneEvents } from "./SceneEvents";
import { TypedEventTarget } from "../TypedEventTarget";
import type { Client } from "../session/Client";
import { PromiseWithResolver } from "./PromiseWithResolver";
import { SceneSettings } from "./SceneSettings";

/**
 * Options for creating a new entity.
 *
 * @inline
 * @category Scene
 */
export type EntityCreationOptions = {
    /**
     * Whether to delete the entity when the client disconnects.
     */
    delete_on_client_disconnection?: boolean;

    /**
     * @deprecated
     * Whether to broadcast the entity automatically.
     */
    auto_broadcast?: boolean;
};

/**
 * Information about the scene.
 *
 * @category Scene
 */
export type SceneInfo<EntityType extends Entity = Entity> = Omit<Events.SceneInfo, "root_entities"> & {
    root_entities: Array<EntityType>;
};

/**
 * @internal
 * The scene operations an {@link Entity} needs from its owning scene.
 */
export interface SceneEntityInterface<EntityType extends Entity = Entity> {
    /** @internal */
    _resolveEmitter(emitter: Events.Emitter | null): Client | null;

    /** @internal */
    readonly _entity_registry: EntityRegistry<EntityType>;

    /** @internal */
    _sanitizeComponentValue<_ComponentName extends ComponentName>(params: {
        component_name: _ComponentName;
        value: Partial<ComponentType<_ComponentName>> | undefined;
    }): ComponentType<_ComponentName>;

    /** @internal */
    _setEntityVisibility(params: { entity_rtid: RTID; is_visible: boolean }): Promise<void>;

    /** @internal */
    _getChildren(params: { entity: EntityType }): Promise<Array<EntityType>>;

    /** @internal */
    _assignClientToScripts(params: { client_uuid: UUID; entity_rtid: RTID; script_uuid: UUID }): void;

    /** @internal */
    _onEntityReparented(): void;

    /**
     * @internal
     * Not called by `Entity` itself — forwarded to {@link ScriptEventEmitted} (see
     * {@link Entity._onScriptEventEmitted}), which uses it to resolve `target_entities`.
     */
    _findEntity(params: { entity_rtid: RTID }): Promise<EntityType | null>;
}

/**
 * @internal
 * The scene operations {@link ScriptEventEmitted} needs from its owning scene.
 */
export interface SceneScriptEventInterface<EntityType extends Entity = Entity> {
    /** @internal */
    _findEntity(params: { entity_rtid: RTID }): Promise<EntityType | null>;
}

/**
 * The scene class.
 *
 * It is the main entry point to interact with the entities in the scene.
 * It is responsible for creating, finding, and deleting entities.
 *
 * It is generic over the concrete entity type `EntityType` so each SDK gets its own entity flavour back from
 * every scene method. The actual entity instantiation is delegated to the abstract
 * `_instantiateEntity` factory implemented by each concrete `Scene`.
 *
 * This class is not meant to be instantiated directly.
 * Instead, it is created by the livelink instance and can be accessed through the `scene` property.
 *
 * @category Scene
 */
export abstract class SceneBase<EntityType extends Entity = Entity>
    extends TypedEventTarget<SceneEvents<EntityType>>
    implements SceneEntityInterface<EntityType>, SceneScriptEventInterface<EntityType>
{
    /**
     * @internal
     * Registry of entities discovered until now.
     */
    public readonly _entity_registry = new EntityRegistry<EntityType>();

    /**
     * @internal
     * The scene settings.
     */
    public readonly _settings: SceneSettings = new SceneSettings(this);

    /**
     * The livelink instance.
     */
    readonly #instance: LivelinkInstance;

    /**
     * The core instance.
     */
    #core: LivelinkCore;

    /**
     * The pending entity requests.
     * Used to avoid duplicate requests for the same entity.
     */
    #pending_entity_requests = new Map<RTID, Promise<Array<EntityResponse>>>();

    /**
     * Promise that resolves when the scene graph has finished loading.
     */
    #scene_info_promise = new PromiseWithResolver<SceneInfo<EntityType>>();

    /**
     * Whether the server has finished loading every pending referenced scene, as reported by the
     * last asset loading status received.
     */
    #is_scene_loaded: boolean = false;

    /**
     * Resolves once the server reports it has finished loading every pending referenced scene.
     * Replaced with a fresh pending promise whenever the server starts loading scenes again.
     */
    #scene_loaded_promise = new PromiseWithResolver<void>();

    /**
     * Whether the server has finished loading every pending scene and payload, as reported by the
     * last asset loading status received.
     */
    #are_assets_loaded: boolean = false;

    /**
     * Resolves once the server reports it has finished loading every pending scene and payload.
     * Replaced with a fresh pending promise whenever the server starts loading again.
     */
    #assets_loaded_promise = new PromiseWithResolver<void>();

    /**
     * Resolves when the livelink instance is disconnected, so that a pending
     * {@link waitForSceneLoaded} or {@link waitForAssetsLoaded} can resolve immediately.
     */
    #disconnected_promise = new PromiseWithResolver<void>();

    /**
     * @internal
     */
    constructor(instance: LivelinkInstance, core: LivelinkCore) {
        super();
        this.#instance = instance;
        this.#core = core;
    }

    /**
     * @internal
     *
     * Instantiate the concrete entity type for this scene. Implemented by each SDK's `Scene` so that
     * the shared scene logic produces the right entity flavour (browser proxied entity vs. headless
     * entity) while staying entity-type agnostic.
     */
    protected abstract _instantiateEntity(params: {
        parent: EntityType | null;
        components: EntityCore;
        options?: EntityCreationOptions;
        is_visible?: boolean;
        children_rtid?: Array<RTID>;
    }): EntityType;

    /**
     * Create a new entity.
     *
     * @param params
     * @param params.name - The name of the entity.
     * @param params.components - The components to add to the entity with their initial values.
     * If no initial values are provided, the default values are used.
     * @param params.options - Additional options for the entity creation.
     *
     * @returns A promise that resolves to the created entity.
     *
     * @example
     * ```typescript
     * const entity = await scene.newEntity({
     *     name: "My Entity",
     *     components: {
     *         local_transform: {
     *             position: [0, 2, 0],
     *             // default values are used for scale and orientation
     *         }
     *     },
     * });
     * ```
     */
    async newEntity({
        name,
        components,
        options,
        parent = null,
    }: {
        name: string;
        components: ComponentsManifest;
        options?: EntityCreationOptions;
        parent?: EntityType | null;
    }): Promise<EntityType> {
        const lineage: Partial<Components.Lineage> | undefined = parent ? { parentUUID: parent.id } : undefined;
        const entity_cores = await this.#core.createEntities({
            components: [{ debug_name: { value: name }, ...components, lineage }],
            delete_on_client_disconnection: options?.delete_on_client_disconnection ?? false,
            is_transient: true,
        });
        const entity = this._instantiateEntity({ parent, components: entity_cores[0], options });
        this._dispatchEvent(new EntitiesCreatedEvent({ entities: [entity], emitter: null }));
        return entity;
    }

    /**
     * Create multiple entities at once.
     * This method is more efficient than calling `newEntity` multiple times.
     * It creates all entities in a single call to the core.
     *
     * @param params
     * @param params.components_array - An array of objects with the name and components of each entity.
     * @param params.options - Additional options for the entity creation.
     *
     * @returns A promise that resolves to an array of the created entities.
     */
    async newEntities({
        components_array,
        options,
    }: {
        components_array: Array<ComponentsManifest>;
        options?: EntityCreationOptions;
    }): Promise<Array<EntityType>> {
        const entity_cores = await this.#core.createEntities({
            components: components_array,
            delete_on_client_disconnection: options?.delete_on_client_disconnection ?? false,
            is_transient: true,
        });

        //TODO: compute each entity's parent
        const entities = entity_cores.map(components => this._instantiateEntity({ parent: null, components, options }));
        this._dispatchEvent(new EntitiesCreatedEvent({ entities, emitter: null }));
        return entities;
    }

    /**
     * Find an entity by its UUID and linkage.
     *
     * @param params
     * @param params.entity_uuid - The UUID of the entity to find.
     * @param params.linkage - The linkage of the entity to find.
     *
     * @returns A promise that resolves to the found entity or null if not found.
     */
    async findEntity({
        entity_uuid,
        linkage = [],
    }: {
        entity_uuid: UUID;
        linkage?: Array<UUID>;
    }): Promise<EntityType | null> {
        const foundEntity = this._entity_registry
            .find({ entity_euid: entity_uuid })
            .find(
                entity =>
                    (entity.lineage?.value?.length ?? 0) === linkage.length &&
                    (entity.lineage?.value ?? []).every((uuid, i) => uuid === linkage[i]),
            );

        if (foundEntity) {
            return foundEntity;
        }

        const entity_reponses = await this.#core.findEntities({
            query: { euid: entity_uuid, linkage },
            options: { include_ancestors: true },
        });

        if (entity_reponses.length === 0) {
            return null;
        }

        return this.#resolveEntityResponse(entity_reponses[0]);
    }

    /**
     * Find entities by their UUID.
     *
     * This can return multiple entities if the entity is a child of a {@link Components.SceneRef}
     * that is instanced multiple times.
     *
     * @param params
     * @param params.entity_uuid - The UUID of the entity to find.
     *
     * @returns A promise that resolves to an array of entities with the given UUID.
     */
    async findEntities({ entity_uuid }: { entity_uuid: UUID }): Promise<Array<EntityType>> {
        const foundEntities = this._entity_registry.find({ entity_euid: entity_uuid });
        if (foundEntities.length > 0) {
            return foundEntities;
        }

        const entity_responses = await this.#core.findEntities({
            query: { euid: entity_uuid },
            options: { include_ancestors: true },
        });
        return this.#resolveEntityResponses({ entity_responses });
    }

    /**
     * Delete a batch of entities.
     *
     * @param params
     * @param params.entities - The entities to delete.
     *
     * @returns A promise that resolves when the entities are deleted.
     */
    async deleteEntities({ entities }: { entities: Array<EntityType> }): Promise<void> {
        await this.#core.deleteEntities({ entity_uuids: entities.map(e => e.id) });

        for (const entity of entities) {
            this._entity_registry.remove({ entity });
        }

        this._dispatchEvent(
            new EntitiesDeletedEvent({ entity_ids: entities.map(entity => entity.rtid), emitter: null }),
        );
    }

    /**
     * Highlight a batch of entities.
     *
     * @param params
     * @param params.entities - The entities to highlight.
     * @param params.keep_old_selection - Whether to keep the old selection or not.
     *
     * @returns A promise that resolves when the message is sent.
     *
     * @throws If the client joined as a headless client: a highlight shows in the frames of the
     * client asking for it only.
     */
    async highlightEntities({
        entities,
        keep_old_selection = false,
    }: {
        entities: Array<EntityType>;
        keep_old_selection?: boolean;
    }): Promise<void> {
        if (this.#instance._isHeadless()) {
            throw new Error("A headless client renders nothing: join with is_headless: false to highlight.");
        }

        await this.#core.highlightEntities({
            highlightEntitiesMessage: {
                entities: entities.map(e => e.rtid),
                keep_old_selection,
            },
        });
    }

    /**
     * Fire a script event.
     *
     * @param params
     * @param params.event_map_id - The UUID of the event map.
     * @param params.event_name - The name of the event.
     * @param params.emitter_entity - The entity that emits the event.
     * @param params.target_entities - The entities that are the target of the event. Leave empty for global events.
     * @param params.data_object - The data object to pass with the event.
     *
     * @returns A promise that resolves when the message is sent.
     *
     * @experimental
     */
    fireEvent({
        event_map_id,
        event_name,
        emitter_entity,
        target_entities = [],
        data_object = {},
    }: {
        event_map_id: UUID;
        event_name: string;
        emitter_entity?: EntityType;
        target_entities?: Array<EntityType>;
        data_object?: ScriptDataObject;
    }): void {
        this.#core.fireEvent({
            event_map_id,
            event_name,
            emitter_entity: emitter_entity ? emitter_entity.rtid : 0n,
            target_entities: target_entities.map(e => e.rtid),
            data_object,
        });
    }

    /**
     * @experimental
     */
    setFilter({ name, value }: { name: string; value: string }): void {
        const rpn = compute_rpn(value);
        this.#core.setFilter({ name, rpn });
    }

    /**
     * @experimental
     */
    toggleFilter({ name, enabled }: { name: string; enabled: boolean }): void {
        this.#core.toggleFilter({ name, enabled });
    }

    /**
     * @experimental
     */
    removeFilter({ name }: { name: string }): void {
        this.#core.removeFilter({ name });
    }

    /**
     *  @deprecated
     */
    async findEntitiesByNames({ entity_names }: { entity_names: Array<string> }): Promise<Array<EntityType>> {
        const entity_responses = await this.#core.findEntities({
            query: { names: entity_names },
            options: { include_ancestors: true },
        });
        return this.#resolveEntityResponses({ entity_responses });
    }

    /**
     *  @deprecated
     */
    async findEntitiesWithComponents({
        mandatory_components,
        forbidden_components,
    }: {
        mandatory_components: Array<ComponentName>;
        forbidden_components?: Array<ComponentName>;
    }): Promise<Array<EntityType>> {
        const entity_responses = await this.#core.findEntities({
            query: { mandatory_components, forbidden_components },
            options: { include_ancestors: true },
        });
        return this.#resolveEntityResponses({ entity_responses });
    }

    /**
     * @internal
     *
     * Get an entity by its RTID.
     */
    async _findEntity({ entity_rtid }: { entity_rtid: RTID }): Promise<EntityType | null> {
        if (entity_rtid === 0n) {
            return null;
        }

        const entity = this._entity_registry.get({ entity_rtid });
        if (entity) {
            return entity;
        }

        let promise = this.#pending_entity_requests.get(entity_rtid);
        if (!promise) {
            promise = this.#core.findEntities({ query: { rtid: entity_rtid } });
            this.#pending_entity_requests.set(entity_rtid, promise);
        }

        const entity_responses = await promise;
        this.#pending_entity_requests.delete(entity_rtid);
        if (entity_responses.length === 0) {
            return null;
        }

        return this.#resolveEntityResponse(entity_responses[0]);
    }

    /**
     * @internal
     */
    async _getChildren({ entity }: { entity: EntityType }): Promise<Array<EntityType>> {
        const children_components = await this.#core.getChildren({ entity_rtid: entity.rtid });
        return children_components.map(
            components =>
                this._entity_registry.get({ entity_rtid: components.euid.rtid }) ??
                this._instantiateEntity({ parent: entity, components }),
        );
    }

    /**
     * @internal
     */
    _assignClientToScripts({
        client_uuid,
        entity_rtid,
        script_uuid,
    }: {
        client_uuid: UUID;
        entity_rtid: RTID;
        script_uuid: UUID;
    }): void {
        this.#core.assignClientToScript({ client_uuid, script_uuid, entity_rtid });
    }

    /**
     * @internal
     */
    async _setEntityVisibility({ entity_rtid, is_visible }: { entity_rtid: RTID; is_visible: boolean }): Promise<void> {
        await this.#core.setEntityVisibility({ entity_rtid, is_visible }).catch((error: unknown) => {
            console.warn("Could not show or hide the entity", error);
        });
    }

    /**
     * @internal
     */
    _onEntityVisibilityChanged = ({ entity_rtid, is_visible }: Events.EntityVisibilityChangedEvent): void => {
        const entity = this._entity_registry.get({ entity_rtid });
        if (entity) {
            entity._onVisibilityChanged({ is_visible });

            for (const child_rtid of entity.children_rtid) {
                this._setEntityVisibility({ entity_rtid: child_rtid, is_visible });
            }
        }
    };

    /**
     * @internal
     */
    _onEntitiesCreated = async ({ created_entities, emitter }: Events.EntitiesCreatedEvent): Promise<void> => {
        const entities: Array<EntityType> = [];

        for (const [parent_rtid, children] of created_entities.entries()) {
            const parent: EntityType | null =
                parent_rtid !== 0n ? await this._findEntity({ entity_rtid: parent_rtid }) : null;

            for (const entity of children) {
                entities.push(this._instantiateEntity({ parent, components: entity }));
            }
        }

        this._dispatchEvent(new EntitiesCreatedEvent({ entities, emitter: this._resolveEmitter(emitter) }));
    };

    /**
     * @internal
     */
    _onEntitiesDeleted = ({
        deleted_entity_euids,
        deleted_entity_rtids,
        emitter,
    }: Events.EntitiesDeletedEvent): void => {
        const entity_ids = Array<RTID>();
        for (const entity_euid of deleted_entity_euids) {
            const entities = this._entity_registry._removeAll({ entity_euid });
            for (const entity of entities) {
                entity_ids.push(entity.rtid);
            }
        }

        for (const entity_rtid of deleted_entity_rtids) {
            const entity = this._entity_registry.get({ entity_rtid });
            if (entity) {
                entity_ids.push(entity.rtid);
                this._entity_registry.remove({ entity });
            }
        }

        this._dispatchEvent(new EntitiesDeletedEvent({ entity_ids, emitter: this._resolveEmitter(emitter) }));
    };

    /**
     * @internal
     */
    _updateEntityFromEvent({
        entity_euid,
        updated_components,
        deleted_components,
        emitter,
    }: {
        entity_euid: UUID;
        updated_components: Partial<ComponentsRecord>;
        deleted_components?: Array<ComponentName>;
        emitter: Events.Emitter | null;
    }): void {
        const entities = this._entity_registry.find({ entity_euid });

        if (entities.length === 0) {
            console.log("Received an update for an undiscovered entity", entity_euid);
            return;
        }

        for (const entity of entities) {
            if (updated_components.lineage) {
                this.#onEntityReparentedByEuid({
                    entity,
                    new_parent_euid: updated_components.lineage.parentUUID ?? null,
                });
            }

            entity._applyComponentsUpdate({
                components: updated_components,
                deleted_components,
                dispatch_event: true,
                emitter,
            });
        }
    }

    /**
     * @internal
     */
    _onEntityReparented = (): void => {
        this.#instance._updateEntities();
    };

    /**
     *
     */
    #onEntityReparentedByEuid = async ({
        entity,
        new_parent_euid,
    }: {
        entity: EntityType;
        new_parent_euid: UUID | null;
    }): Promise<void> => {
        if (!new_parent_euid) {
            entity._set_parent(null);
            return;
        }

        const parent_entities = await this.findEntities({ entity_uuid: new_parent_euid });
        const entityLineage = entity.lineage;
        if (!entityLineage) {
            entity._set_parent(parent_entities[0] ?? null);
            return;
        }

        const parentEntity = parent_entities.find(parent => {
            if (!parent.lineage) {
                return false;
            }
            return parent.lineage.value.every((linkerEUID, i) => linkerEUID === entityLineage.value[i]);
        });

        entity._set_parent(parentEntity ?? null);
    };

    /**
     * @internal
     */
    _onScriptEventReceived = ({
        emitter_rtid,
        event_name,
        target_rtids,
        data_object,
    }: Events.ScriptEventTriggeredEvent): void => {
        const emitter_entity = this._entity_registry.get({ entity_rtid: emitter_rtid });
        if (emitter_entity) {
            emitter_entity._onScriptEventEmitted({ event_name, target_rtids, data_object });
        }

        const script_event_received_event = new ScriptEventReceived({ event_name, emitter_entity, data_object });

        // If no target RTIDs are specified, broadcast to all entities
        if (target_rtids.length === 0) {
            for (const entity of this._entity_registry.all()) {
                entity._onScriptEventReceived({ script_event_received_event });
            }
        } else {
            for (const entity_rtid of target_rtids) {
                const target_entity = this._entity_registry.get({ entity_rtid });
                if (target_entity) {
                    target_entity._onScriptEventReceived({ script_event_received_event });
                }
            }
        }
    };

    /**
     * @internal
     */
    _sanitizeComponentValue<_ComponentName extends ComponentName>({
        component_name,
        value,
    }: {
        component_name: _ComponentName;
        value: Partial<ComponentType<_ComponentName>> | undefined;
    }): ComponentType<_ComponentName> {
        return this.#core.sanitizeComponentValue({ component_name, value });
    }

    /**
     *
     */
    #resolveEntityResponses({ entity_responses }: { entity_responses: Array<EntityResponse> }): Array<EntityType> {
        return entity_responses.map(this.#resolveEntityResponse);
    }

    /**
     *
     */
    #resolveEntityResponse = (entity_response: EntityResponse): EntityType => {
        const entity = this._entity_registry.get({ entity_rtid: entity_response.components.euid.rtid });
        if (entity) {
            return entity;
        }

        const parent: EntityType | null = entity_response.ancestors
            ? this.#resolveEntityAncestors(entity_response.ancestors)
            : null;

        return this._instantiateEntity({
            parent,
            components: entity_response.components,
            is_visible: entity_response.is_visible,
            children_rtid: entity_response.children_rtid,
        });
    };

    /**
     *
     */
    #resolveEntityAncestors = (ancestors: EntityResponse[]): EntityType | null => {
        let current_parent: EntityType | null = null;

        for (const ancestor of ancestors) {
            const entity = this._entity_registry.get({ entity_rtid: ancestor.components.euid.rtid });
            if (entity) {
                current_parent = entity;
            } else {
                current_parent = this._instantiateEntity({
                    parent: current_parent,
                    components: ancestor.components,
                    is_visible: ancestor.is_visible,
                    children_rtid: ancestor.children_rtid,
                });
            }
        }

        return current_parent;
    };

    /**
     * @internal
     */
    _resolveEmitter(emitter: Events.Emitter | null): Client | null {
        if (emitter === null) {
            return null;
        }

        const session = this.#instance.session;

        if (emitter.session_id !== this.#instance.session.session_id) {
            return session._instantiateClient({
                core: this.#instance,
                client_info: emitter,
                session_id: emitter.session_id,
            });
        }

        return session.getClient(emitter);
    }

    /**
     * Get the current scene settings.
     * These values can be updated in real-time by other clients.
     * Altering these values locally will update the scene settings on the server
     * and broadcast the changes to other connected clients.
     *
     * @returns The current scene settings.
     */
    async getSettings(): Promise<Readonly<SceneSettingsRecord>> {
        return this._settings.values;
    }

    /**
     * Get scene information such as the entity count, triangle count,
     * and scene bounding box.
     *
     * @returns The scene info.
     */
    async getInfo(): Promise<SceneInfo<EntityType>> {
        return this.#scene_info_promise.promise;
    }

    /**
     * Wait until the server reports it has finished loading every pending scene, so that the
     * entities of the scenes referenced through `scene_ref` components are addressable. Resolves
     * immediately if the server already reported so.
     *
     * A scene referencing others is streamed in progressively: until the server is done, entities
     * living in those referenced scenes are not available yet. It starts loading again — and this
     * starts waiting again — whenever a new scene is referenced.
     *
     * **This has no timeout, so it may never resolve.** It waits on the server, and the server does
     * not always report: a scene whose reference the session's token cannot read never finishes
     * loading, and nothing marks that as an error. Disconnecting is then the only thing that ends
     * the wait, resolving it `false`. Never rejects — a caller that cannot afford to be parked
     * indefinitely should race it against a deadline of its own.
     *
     * @returns `true` once the server reports the scenes loaded, `false` if the session was
     * disconnected before it did.
     */
    async waitForSceneLoaded(): Promise<boolean> {
        if (this.#is_scene_loaded) {
            return true;
        }

        return await Promise.race([
            this.#scene_loaded_promise.promise.then(() => true),
            this.#disconnected_promise.promise.then(() => false),
        ]);
    }

    /**
     * Wait until the server reports it has finished loading every pending scene and payload (mesh
     * and texture data, shaders), so that a frame rendered next shows them. Resolves immediately if
     * the server already reported so.
     *
     * Like {@link waitForSceneLoaded}, **this has no timeout and never rejects**: race it against a
     * deadline of your own.
     *
     * @returns `true` once the server reports everything loaded, `false` if the session was
     * disconnected before it did.
     */
    async waitForAssetsLoaded(): Promise<boolean> {
        if (this.#are_assets_loaded) {
            return true;
        }

        return await Promise.race([
            this.#assets_loaded_promise.promise.then(() => true),
            this.#disconnected_promise.promise.then(() => false),
        ]);
    }

    /**
     * @internal
     * Track whether the server is done loading scenes, applying the same test the core applies to
     * decide a scene is loaded. `loading_payloads` is deliberately not part of it: payloads are mesh
     * and texture data, whose streaming says nothing about whether an entity exists yet. It is part
     * of whether the assets are loaded.
     */
    _onAssetLoadingStatusReceived = ({
        loading_payloads,
        pending_scenes,
        pending_requests,
    }: Events.AssetLoadingStatusEvent): void => {
        const loaded = pending_scenes === 0 && pending_requests === 0;

        if (loaded) {
            if (!this.#is_scene_loaded) {
                this.#is_scene_loaded = true;
                this.#scene_loaded_promise.resolve();
            }
        } else if (this.#is_scene_loaded) {
            // Loading started again after having completed: the current promise is settled, so arm a
            // fresh one for the new batch. Only done on that transition — swapping a still-pending
            // promise would orphan whoever is already awaiting it.
            this.#is_scene_loaded = false;
            this.#scene_loaded_promise = new PromiseWithResolver<void>();
        }

        const assets_loaded = loaded && !loading_payloads;

        if (assets_loaded) {
            if (!this.#are_assets_loaded) {
                this.#are_assets_loaded = true;
                this.#assets_loaded_promise.resolve();
            }
        } else if (this.#are_assets_loaded) {
            // Same transition as above, for the assets.
            this.#are_assets_loaded = false;
            this.#assets_loaded_promise = new PromiseWithResolver<void>();
        }
    };

    /**
     * @internal
     * Release whoever is waiting on the scene to load.
     */
    _onDisconnected = (): void => {
        this.#disconnected_promise.resolve();
    };

    /**
     * @internal
     */
    _onSceneInfoLoaded = (event: Events.SceneInfoLoadedEvent): void => {
        const root_entities = this.#resolveEntityResponses({ entity_responses: event.scene_info.root_entities });

        this.#scene_info_promise.resolve({
            aabb: event.scene_info.aabb,
            entity_count: event.scene_info.entity_count,
            triangle_count: event.scene_info.triangle_count,
            root_entities: root_entities,
        });
    };
}

/**
 * The headless core {@link Scene}, producing the headless {@link Entity}.
 *
 * @category Scene
 */
export class Scene extends SceneBase<Entity> {
    /**
     * @internal
     */
    protected _instantiateEntity({
        parent,
        components,
        options,
        is_visible = true,
        children_rtid = [],
    }: {
        parent: Entity | null;
        components: EntityCore;
        options?: EntityCreationOptions;
        is_visible?: boolean;
        children_rtid?: Array<RTID>;
    }): Entity {
        return new Entity({ scene: this, parent, components, options, is_visible, children_rtid });
    }
}
