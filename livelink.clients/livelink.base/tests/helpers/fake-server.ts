import type {
    ComponentsManifest,
    EntityCore,
    EntityResponse,
    FindEntityQuery,
    RTID,
    UpdateEntityCommand,
    UUID,
} from "@3dverse/livelink.core";

const NO_PARENT = "00000000-0000-0000-0000-000000000000" as UUID;

type Lineage = { parentUUID: UUID; value: UUID[]; ordinal: number };
type Node = { core: EntityCore; parent: Node | null; children: Node[] };

/**
 * An entity of a scene, its children under it.
 */
export type EntityTemplate = { name: string; scene_ref?: UUID; children?: EntityTemplate[] };

export const uuid_of = (name: string): UUID => `${name}-uuid` as UUID;

/**
 * The components as a message would carry them, apart from those of the server.
 */
export const copy_of = (core: EntityCore): EntityCore =>
    Object.fromEntries(Object.entries(core).map(([name, value]) => [name, { ...value }])) as EntityCore;

/**
 * A core over a server that applies the changes in the order it receives them, and answers the
 * scene as it is then. It loads the scenes referenced from `scenes`.
 */
export class FakeServer {
    readonly scenes = new Map<UUID, EntityTemplate[]>();
    readonly requests: string[] = [];
    /** The names of the entities it refuses to create. */
    readonly refused = new Set<string>();
    /** What the next read of children waits for. */
    reading: Promise<void> = Promise.resolve();

    readonly #roots: Node[] = [];
    readonly #rtids = new Map<string, RTID>();

    load(roots: EntityTemplate[]): EntityResponse[] {
        for (const root of roots) {
            this.#add({ template: root, parent: null, linkage: [] });
        }
        return this.#roots.map(root => this.#responseOf(root));
    }

    node(name: string): Node {
        const node = this.#nodes().find(({ core }) => core.debug_name?.value === name);
        if (!node) {
            throw new Error(`No entity ${name}`);
        }
        return node;
    }

    //--------------------------------------------------------------------------
    create(components: ComponentsManifest): Node {
        const { lineage, scene_ref, ...others } = components;
        const parent_uuid = lineage?.parentUUID ?? NO_PARENT;
        const parent = parent_uuid === NO_PARENT ? null : this.#nodes().find(n => n.core.euid.value === parent_uuid)!;
        const name = others.debug_name!.value!;
        const node = this.#add({ template: { name, scene_ref: scene_ref?.value }, parent, linkage: [] });
        Object.assign(node.core, others);
        return node;
    }

    move(name: string, new_parent: string | null): void {
        const node = this.node(name);
        this.#leaveParent(node);
        node.parent = new_parent === null ? null : this.node(new_parent);
        (node.parent?.children ?? this.#roots).push(node);
        Object.assign(node.core.lineage!, { parentUUID: node.parent?.core.euid.value ?? NO_PARENT });
    }

    remove(name: string): UUID[] {
        const node = this.node(name);
        this.#leaveParent(node);
        return this.#branchOf(node)
            .filter(({ core }) => !core.lineage?.value?.length)
            .map(({ core }) => core.euid.value);
    }

    setScene(name: string, scene_ref: UUID | undefined): void {
        const node = this.node(name);
        if (node.core.scene_ref?.value === scene_ref) {
            return;
        }
        node.children = node.children.filter(child => child.core.lineage?.value?.at(-1) !== node.core.euid.value);
        node.core.scene_ref = scene_ref && { value: scene_ref, maxRecursionCount: 0 };
        this.#loadSceneOf(node);
    }

    //--------------------------------------------------------------------------
    async getChildren({ entity_rtid }: { entity_rtid: RTID }): Promise<EntityCore[]> {
        const node = this.#nodes().find(({ core }) => core.euid.rtid === entity_rtid)!;
        this.requests.push(`getChildren ${node.core.debug_name!.value}`);
        const children = node.children.map(child => copy_of(child.core));
        await this.reading;
        return children;
    }

    async createEntities({ components }: { components: ComponentsManifest[] }): Promise<EntityCore[]> {
        return components
            .filter(({ debug_name }) => !this.refused.has(debug_name!.value!))
            .map(entity => copy_of(this.create(entity).core));
    }

    async deleteEntities({ entity_uuids }: { entity_uuids: UUID[] }): Promise<void> {
        for (const uuid of entity_uuids) {
            this.remove(this.#nodes().find(({ core }) => core.euid.value === uuid)!.core.debug_name!.value!);
        }
    }

    /** As the editor backend: a move is sent with the updates, a scene_ref with those to persist. */
    async updateEntities({
        update_commands,
        persist,
    }: {
        update_commands: UpdateEntityCommand[];
        persist: boolean;
    }): Promise<void> {
        for (const { entity_components, dirty_components, deleted_components } of update_commands) {
            const node = this.#nodes().find(({ core }) => core.euid.rtid === entity_components.euid.rtid)!;
            const name = node.core.debug_name!.value!;
            if (!persist && dirty_components.includes("lineage")) {
                const parent_uuid = entity_components.lineage!.parentUUID;
                const parent = this.#nodes().find(({ core }) => core.euid.value === parent_uuid);
                this.move(name, parent?.core.debug_name!.value ?? null);
            }
            if (persist && dirty_components.includes("scene_ref")) {
                this.setScene(name, entity_components.scene_ref!.value);
            }
            if (persist && deleted_components.includes("scene_ref")) {
                this.setScene(name, undefined);
            }
        }
    }

    async findEntities({ query }: { query: FindEntityQuery }): Promise<EntityResponse[]> {
        const linkage = "linkage" in query ? query.linkage.join() : null;
        return this.#nodes()
            .filter(({ core }) =>
                "rtid" in query
                    ? core.euid.rtid === query.rtid
                    : "euid" in query &&
                      core.euid.value === query.euid &&
                      (linkage === null || (core.lineage?.value ?? []).join() === linkage),
            )
            .map(node => {
                const ancestors: EntityResponse[] = [];
                for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
                    ancestors.unshift(this.#responseOf(ancestor));
                }
                return { ...this.#responseOf(node), ancestors };
            });
    }

    async setEntityVisibility({ entity_rtid, is_visible }: { entity_rtid: RTID; is_visible: boolean }): Promise<void> {
        const node = this.#nodes().find(({ core }) => core.euid.rtid === entity_rtid)!;
        this.requests.push(`${is_visible ? "show" : "hide"} ${node.core.debug_name!.value}`);
    }

    sanitizeComponentValue({ value }: { value: unknown }): unknown {
        return value;
    }

    async disconnect(): Promise<void> {}

    //--------------------------------------------------------------------------
    #add({ template, parent, linkage }: { template: EntityTemplate; parent: Node | null; linkage: UUID[] }): Node {
        const { name, scene_ref, children = [] } = template;
        const is_external_root = parent?.core.euid.value === linkage.at(-1);
        const lineage: Lineage = {
            parentUUID: parent && !is_external_root ? parent.core.euid.value : NO_PARENT,
            value: linkage,
            ordinal: 0,
        };
        const node: Node = {
            core: {
                euid: { value: uuid_of(name), rtid: this.#rtidOf([uuid_of(name), ...linkage]) },
                debug_name: { value: name },
                ...(scene_ref && { scene_ref: { value: scene_ref } }),
                lineage,
            } as EntityCore,
            parent,
            children: [],
        };
        (parent?.children ?? this.#roots).push(node);
        for (const child of children) {
            this.#add({ template: child, parent: node, linkage });
        }
        this.#loadSceneOf(node);
        return node;
    }

    /** The same for an entity deleted then restored. */
    #rtidOf(path: UUID[]): RTID {
        const key = path.join();
        const rtid = this.#rtids.get(key) ?? (BigInt(this.#rtids.size + 1) as RTID);
        this.#rtids.set(key, rtid);
        return rtid;
    }

    #loadSceneOf(node: Node): void {
        const scene_ref = node.core.scene_ref?.value;
        const linkage = [...(node.core.lineage?.value ?? []), node.core.euid.value];
        for (const template of (scene_ref && this.scenes.get(scene_ref)) || []) {
            this.#add({ template, parent: node, linkage });
        }
    }

    #leaveParent(node: Node): void {
        const siblings = node.parent?.children ?? this.#roots;
        siblings.splice(siblings.indexOf(node), 1);
    }

    #branchOf(node: Node): Node[] {
        return [node, ...node.children.flatMap(child => this.#branchOf(child))];
    }

    #nodes(): Node[] {
        return this.#roots.flatMap(root => this.#branchOf(root));
    }

    #responseOf(node: Node): EntityResponse {
        return {
            components: copy_of(node.core),
            is_visible: true,
            children_rtid: node.children.map(({ core }) => core.euid.rtid),
        };
    }
}
