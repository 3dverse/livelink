//------------------------------------------------------------------------------
import type { ComponentName, Entity, UUID } from "@3dverse/livelink-agent";

/**
 * An entity as the agent reads it, with its components' values.
 */
export type EntityDescription = {
    id: UUID;
    name: string;
    parent_id: UUID | null;
    is_visible: boolean;
    components: Record<string, unknown>;
};

/**
 * An entity in a tree, with the names of its components only.
 */
export type EntityNode = {
    id: UUID;
    name: string;
    components: Array<string>;
    children?: Array<EntityNode>;
};

/**
 * Describe an entity with its components' values.
 */
export function describeEntity({ entity }: { entity: Entity }): EntityDescription {
    const { euid: _euid, ...components } = entity.toJSON() as Record<string, unknown>;
    return {
        id: entity.id,
        name: entity.name,
        parent_id: entity.parent?.id ?? null,
        is_visible: entity.is_visible,
        components,
    };
}

/**
 * Describe the trees under the given entities, down to `depth` levels below them and at most
 * `max_entities` entities in all. Each level's children are fetched together.
 */
export async function describeTrees({
    entities,
    depth,
    max_entities,
}: {
    entities: Array<Entity>;
    depth: number;
    max_entities: number;
}): Promise<{ nodes: Array<EntityNode>; truncated: boolean }> {
    let count = 0;
    let truncated = false;

    const toNodes = (level: Array<Entity>): Array<{ entity: Entity; node: EntityNode }> => {
        const kept = level.slice(0, Math.max(0, max_entities - count));
        truncated ||= kept.length < level.length;
        count += kept.length;
        return kept.map(entity => ({ entity, node: toNode({ entity }) }));
    };

    const roots = toNodes(entities);
    let frontier = roots;
    for (let level = 0; level < depth && frontier.length > 0 && count < max_entities; ++level) {
        const children = await Promise.all(frontier.map(({ entity }) => entity.getChildren()));
        const next: typeof frontier = [];
        frontier.forEach(({ node }, i) => {
            const child_nodes = toNodes(children[i]);
            node.children = child_nodes.map(({ node }) => node);
            next.push(...child_nodes);
        });
        frontier = next;
    }
    truncated ||= frontier.length > 0 && count >= max_entities;

    return { nodes: roots.map(({ node }) => node), truncated };
}

/**
 *
 */
function toNode({ entity }: { entity: Entity }): EntityNode {
    const { euid: _euid, ...components } = entity.toJSON() as Record<string, unknown>;
    return { id: entity.id, name: entity.name, components: Object.keys(components) };
}

/**
 * The components identifying an entity, which the agent neither writes nor searches by: its id,
 * and the scene_ref entities leading to it, which tell apart the entities of a scene referenced
 * several times.
 */
const IDENTITY_COMPONENTS: ReadonlySet<string> = new Set(["euid", "lineage"]);

/**
 * Check that every name is a component the core knows, so a misspelt one is refused rather than
 * sent to the server, and that none identifies the entity.
 *
 * @throws If a name is not a component, or identifies the entity.
 */
export function assertComponentNames(names: Array<string>): asserts names is Array<ComponentName> {
    const identity = names.filter(name => IDENTITY_COMPONENTS.has(name));
    if (identity.length > 0) {
        throw new Error(`${identity.join(", ")} identify an entity: they cannot be written nor searched by.`);
    }

    const known = new Set<string>(COMPONENT_NAMES);
    const unknown = names.filter(name => !known.has(name));
    if (unknown.length > 0) {
        throw new Error(
            `Unknown component${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}. ` +
                `Read the livelink://component-types resource for the components and their fields.`,
        );
    }
}

/**
 * Serialize a tool's result. Runtime ids are bigints, which JSON cannot hold.
 */
export function toJson(value: unknown): string {
    return JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? v.toString() : v), 2);
}
