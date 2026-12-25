//------------------------------------------------------------------------------
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

//------------------------------------------------------------------------------
import type { ComponentsManifest, Entity, ScriptDataObject } from "@3dverse/livelink-agent";

//------------------------------------------------------------------------------
import { assertComponentNames, describeEntity, describeTrees, toJson } from "./entities";
import type { FrameRequest, PictureFormat } from "./ClientFrame";
import type { SessionRegistry } from "./SessionRegistry";

//------------------------------------------------------------------------------
const INSTRUCTIONS = `\
3dverse renders scenes in rendering sessions. A scene is a tree of entities, each a set of components \
(local_transform, mesh_ref, material, ...). This server joins sessions and reads and edits their entities live: \
every client of the session sees the changes at once.

Start with list_sessions to find a running session of a scene and join_session to join it, or start_session to \
start one. Then get_scene shows the entity tree, find_entities finds entities by name or component, get_entity \
reads one entity's components, and update_entity, create_entity, delete_entities change the scene.

Joining gives this server's client a camera of its own, whose entity id the join answers: capture_image shows what \
it sees. Move it or change its lens with update_entity, like any entity, then capture again. pick_entity tells which \
entity shows at a pixel of an image, while the camera has not moved since. profile_frames measures what the \
renderer spends on the camera's frames, node by node of its render graph.

Changes to existing entities (updates and deletions) are saved to the scene when the session is not transient and \
the token has write access to the scene. Start a transient session to experiment without saving. Entities created \
here are transient: they are never saved to the scene, and disappear with the session.

Read the livelink://component-types resource before writing a component: it gives each component's fields and \
their types. A component written partially keeps its other fields.

An entity id names an entity of the scene. An entity brought by a scene referenced several times (through a \
scene_ref component) exists once per reference, all with the same id: its linkage, the ids of the scene_ref \
entities leading to it, tells them apart.`;

//------------------------------------------------------------------------------
const uuid = z.string().uuid();
const session_id = uuid.describe("The id of a joined session.");
const entity_id = uuid.describe("The id of the entity.");
const linkage = z
    .array(uuid)
    .optional()
    .describe(
        "For an entity brought by a referenced scene: the ids of the scene_ref entities leading to it, outermost first.",
    );
const entity_reference = z.object({ entity_id, linkage });
const frame = {
    width: z.number().int().min(64).max(1920).default(1280).describe("The width of the captured images, in pixels."),
    height: z.number().int().min(64).max(1920).default(720).describe("The height of the captured images, in pixels."),
    image_format: z
        .enum(["jpeg", "png"])
        .default("jpeg")
        .describe(
            "The format of the captured images: jpeg, small, or png, lossless, to inspect fine detail such as " +
                "texels, thin lines or colour fringes.",
        ),
    camera: z
        .record(z.string(), z.union([z.record(z.string(), z.unknown()), z.literal("default")]))
        .optional()
        .describe(
            'Components of the client\'s camera, over the defaults: a partial component, or "default" for its ' +
                "default values. By default, the camera renders with the default render graph through a " +
                "perspective lens, from the scene's default camera transform.",
        ),
};
const components = z
    .record(z.string(), z.union([z.record(z.string(), z.unknown()), z.literal("default"), z.null()]))
    .describe(
        'Components by name. A value is a partial component (the fields given are set, the others kept), "default" ' +
            "to reset it to its default values, or null to remove the component.",
    );

/**
 * Create the MCP server over the given sessions.
 */
export function createServer({ sessions, version }: { sessions: SessionRegistry; version: string }): McpServer {
    const server = new McpServer({ name: "livelink", version }, { instructions: INSTRUCTIONS });

    server.registerResource(
        "component-types",
        "livelink://component-types",
        {
            title: "Component types",
            description: "The TypeScript types of every component and their fields, with their default values.",
            mimeType: "text/plain",
        },
        async uri => ({ contents: [{ uri: uri.href, mimeType: "text/plain", text: COMPONENT_TYPES }] }),
    );

    server.registerTool(
        "list_sessions",
        {
            title: "List sessions",
            description: "List the running sessions of a scene, with the clients connected to each.",
            inputSchema: { scene_id: uuid.describe("The id of the scene.") },
            annotations: { readOnlyHint: true, openWorldHint: true },
        },
        async ({ scene_id }) => result(await sessions.listSessions({ scene_id })),
    );

    server.registerTool(
        "join_session",
        {
            title: "Join a session",
            description:
                "Join a running session, to read and edit its scene and capture images of it. Answers whether the " +
                "session is transient (changes are then not saved), whether the scene finished loading, and the " +
                "client's camera and frame. Joining a session already joined answers it as it is, with its frame.",
            inputSchema: { session_id: uuid.describe("The id of the session to join."), ...frame },
            annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
        },
        async ({ session_id, width, height, image_format, camera }) =>
            result(await sessions.join({ session_id, frame: frameRequest({ width, height, image_format, camera }) })),
    );

    server.registerTool(
        "start_session",
        {
            title: "Start a session",
            description:
                "Start a new session of a scene and join it, as join_session does. A transient session never saves " +
                "its changes to the scene; a session that is not transient saves them when the token has write " +
                "access.",
            inputSchema: {
                scene_id: uuid.describe("The id of the scene."),
                is_transient: z.boolean().default(true).describe("Whether changes are discarded with the session."),
                ...frame,
            },
            annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
        },
        async ({ scene_id, is_transient, width, height, image_format, camera }) =>
            result(
                await sessions.start({
                    scene_id,
                    is_transient,
                    frame: frameRequest({ width, height, image_format, camera }),
                }),
            ),
    );

    server.registerTool(
        "leave_session",
        {
            title: "Leave a session",
            description: "Leave a joined session. The session keeps running for its other clients.",
            inputSchema: { session_id },
            annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
        },
        async ({ session_id }) => {
            await sessions.leave({ session_id });
            return result({ left: session_id });
        },
    );

    server.registerTool(
        "get_scene",
        {
            title: "Get the scene",
            description:
                "Show the entity tree of a joined session: from the scene's root entities, or from the children of " +
                "an entity. Each entity comes with its id, name and the names of its components. An entity without " +
                "a children field was not expanded: ask again from it to see below.",
            inputSchema: {
                session_id,
                entity_id: uuid.optional().describe("Start from this entity's children instead of the root entities."),
                linkage,
                depth: z.number().int().min(0).max(8).default(2).describe("How many levels below to expand."),
                max_entities: z.number().int().min(1).max(1000).default(200).describe("At most this many entities."),
            },
            annotations: { readOnlyHint: true, openWorldHint: true },
        },
        async ({ session_id, entity_id, linkage, depth, max_entities }) => {
            if (entity_id) {
                const entity = await sessions.findEntity({ session_id, entity_id, linkage });
                const children = await sessions.run({
                    session_id,
                    what: `Reading the children of entity ${entity_id}`,
                    operation: () => entity.getChildren(),
                });
                const tree = await sessions.run({
                    session_id,
                    what: "Reading the entity tree",
                    operation: () => describeTrees({ entities: children, depth: Math.max(0, depth - 1), max_entities }),
                });
                return result({
                    entity: { id: entity.id, name: entity.name },
                    children: tree.nodes,
                    truncated: tree.truncated,
                });
            }

            const { root_entities, ...info } = await sessions.run({
                session_id,
                what: "Reading the scene",
                operation: livelink => livelink.scene.getInfo(),
            });
            const tree = await sessions.run({
                session_id,
                what: "Reading the entity tree",
                operation: () => describeTrees({ entities: root_entities, depth, max_entities }),
            });
            return result({ ...info, root_entities: tree.nodes, truncated: tree.truncated });
        },
    );

    server.registerTool(
        "find_entities",
        {
            title: "Find entities",
            description:
                "Find the entities of a joined session by name, or by the components they have and have not. " +
                "Give either names or with_components.",
            inputSchema: {
                session_id,
                names: z.array(z.string()).min(1).optional().describe("Entity names, matched exactly."),
                with_components: z.array(z.string()).min(1).optional().describe("Components the entities all have."),
                without_components: z.array(z.string()).optional().describe("Components the entities have none of."),
            },
            annotations: { readOnlyHint: true, openWorldHint: true },
        },
        async ({ session_id, names, with_components, without_components }) => {
            if ((names === undefined) === (with_components === undefined)) {
                throw new Error("Give either names or with_components.");
            }
            const mandatory_components = with_components ?? [];
            const forbidden_components = without_components ?? [];
            assertComponentNames(mandatory_components);
            assertComponentNames(forbidden_components);

            const entities = await sessions.run({
                session_id,
                what: "Finding entities",
                operation: ({ scene }) =>
                    names
                        ? scene.findEntitiesByNames({ entity_names: names })
                        : scene.findEntitiesWithComponents({ mandatory_components, forbidden_components }),
            });
            return result(
                entities.map(entity => ({
                    id: entity.id,
                    name: entity.name,
                    parent_id: entity.parent?.id ?? null,
                    linkage: entity.lineage?.value ?? [],
                })),
            );
        },
    );

    server.registerTool(
        "get_entity",
        {
            title: "Get an entity",
            description:
                "Read an entity of a joined session: its name, parent, visibility and every component's values.",
            inputSchema: { session_id, entity_id, linkage },
            annotations: { readOnlyHint: true, openWorldHint: true },
        },
        async ({ session_id, entity_id, linkage }) =>
            result(describeEntity({ entity: await sessions.findEntity({ session_id, entity_id, linkage }) })),
    );

    server.registerTool(
        "update_entity",
        {
            title: "Update an entity",
            description:
                "Set, reset or remove components of an entity, or show or hide it. Every client of the session sees " +
                "the change; it is saved to the scene when the session is not transient and the token has write " +
                "access. Answers the entity as updated.",
            inputSchema: {
                session_id,
                entity_id,
                linkage,
                components: components.optional(),
                is_visible: z.boolean().optional().describe("Show or hide the entity."),
            },
            annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
        },
        async ({ session_id, entity_id, linkage, components, is_visible }) => {
            if (components === undefined && is_visible === undefined) {
                throw new Error("Give components or is_visible.");
            }
            const names = Object.keys(components ?? {});
            assertComponentNames(names);

            const entity = await sessions.findEntity({ session_id, entity_id, linkage });
            if (entity === sessions.clientCamera({ session_id })) {
                assertStillACamera({ entity, components: components ?? {} });
            }
            for (const name of names) {
                const value = components![name];
                if (value === null) {
                    entity.deleteComponent(name);
                } else {
                    entity.updateComponent(name, value as Parameters<typeof entity.updateComponent>[1]);
                }
            }
            if (is_visible !== undefined) {
                entity.is_visible = is_visible;
            }
            return result(describeEntity({ entity }));
        },
    );

    server.registerTool(
        "create_entity",
        {
            title: "Create an entity",
            description:
                "Create an entity in a joined session, under a parent entity or at the root of the scene. " +
                "The entity is transient: every client of the session sees it, but it is never saved to the " +
                "scene. Components not given are absent; a component given partially takes default values for " +
                "the rest. Answers the entity as created.",
            inputSchema: {
                session_id,
                name: z.string().min(1).describe("The name of the entity."),
                components: z
                    .record(z.string(), z.union([z.record(z.string(), z.unknown()), z.literal("default")]))
                    .default({})
                    .describe('Components by name: a partial component, or "default" for its default values.'),
                parent_id: uuid.optional().describe("The id of the parent entity. The scene's root when absent."),
                parent_linkage: linkage,
            },
            annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
        },
        async ({ session_id, name, components, parent_id, parent_linkage }) => {
            assertComponentNames(Object.keys(components));
            const parent = parent_id
                ? await sessions.findEntity({ session_id, entity_id: parent_id, linkage: parent_linkage })
                : null;

            const entity = await sessions.exclusive({
                session_id,
                what: `Creating entity ${name}`,
                operation: ({ scene }) => scene.newEntity({ name, components: withDefaults(components), parent }),
            });
            return result(describeEntity({ entity }));
        },
    );

    server.registerTool(
        "delete_entities",
        {
            title: "Delete entities",
            description:
                "Delete entities of a joined session, with everything under them. Saved to the scene when the " +
                "session is not transient and the token has write access.",
            inputSchema: {
                session_id,
                entities: z.array(entity_reference).min(1).describe("The entities to delete."),
            },
            annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
        },
        async ({ session_id, entities: references }) => {
            const entities = await Promise.all(
                references.map(({ entity_id, linkage }) => sessions.findEntity({ session_id, entity_id, linkage })),
            );
            const camera = sessions.clientCamera({ session_id });
            if (entities.includes(camera)) {
                throw new Error(
                    `Entity ${camera.id} is this client's camera, which renders its images: it cannot be deleted.`,
                );
            }
            await sessions.exclusive({
                session_id,
                what: `Deleting ${entities.length} entities`,
                operation: ({ scene }) => scene.deleteEntities({ entities }),
            });
            return result({ deleted: references });
        },
    );

    server.registerTool(
        "fire_event",
        {
            title: "Fire a script event",
            description:
                "Fire an event of an event map, which the scene's scripts listening to it receive. With no target, " +
                "the event is global.",
            inputSchema: {
                session_id,
                event_map_id: uuid.describe("The id of the event map declaring the event."),
                event_name: z.string().min(1).describe("The name of the event."),
                emitter: entity_reference.optional().describe("The entity emitting the event."),
                targets: z.array(entity_reference).default([]).describe("The entities the event targets."),
                data_object: z.record(z.string(), z.unknown()).default({}).describe("The event's data."),
            },
            annotations: { readOnlyHint: false, openWorldHint: true },
        },
        async ({ session_id, event_map_id, event_name, emitter, targets, data_object }) => {
            const [emitter_entity, target_entities] = await Promise.all([
                emitter ? sessions.findEntity({ session_id, ...emitter }) : Promise.resolve(undefined),
                Promise.all(targets.map(target => sessions.findEntity({ session_id, ...target }))),
            ]);
            sessions.get({ session_id }).scene.fireEvent({
                event_map_id,
                event_name,
                emitter_entity,
                target_entities,
                data_object: data_object as ScriptDataObject,
            });
            return result({ fired: event_name });
        },
    );

    server.registerTool(
        "get_scene_settings",
        {
            title: "Get the scene settings",
            description: "Read the settings of the scene of a joined session (environment, physics, rendering...).",
            inputSchema: { session_id },
            annotations: { readOnlyHint: true, openWorldHint: true },
        },
        async ({ session_id }) =>
            result(
                await sessions.run({
                    session_id,
                    what: "Reading the scene settings",
                    operation: livelink => livelink.scene.getSettings(),
                }),
            ),
    );

    server.registerTool(
        "capture_image",
        {
            title: "Capture an image",
            description:
                "Capture what the client's camera of a joined session sees, as an image in the format the join " +
                "asked, JPEG by default. Waits for the scene's " +
                "assets to load first, within the deadline, and says whether they had. Answers the image, then the " +
                "frame's number and the camera's pose.",
            inputSchema: {
                session_id,
                alpha: z
                    .boolean()
                    .default(false)
                    .describe(
                        "Whether the image keeps the frame's alpha, to get the scene on a see-through background: " +
                            "set displayBackground to false in the dataJSON of the camera first, or every pixel is " +
                            "opaque. The camera then exposes for the scene without its background, which " +
                            "may show it brighter: set autoExposure to false in the same dataJSON, with " +
                            "aperture, shutterSpeed and sensitivity, to keep it as it is. For a session " +
                            "joined with image_format png only.",
                    ),
            },
            annotations: { readOnlyHint: true, openWorldHint: true },
        },
        async ({ session_id, alpha }) => {
            const { frame, camera_entity, assets_loaded } = await sessions.capture({ session_id, keeps_alpha: alpha });
            const { position, orientation } = camera_entity.global_transform;
            return {
                content: [
                    {
                        type: "image",
                        data: Buffer.from(frame.image).toString("base64"),
                        mimeType: `image/${frame.image_format}`,
                    },
                    {
                        type: "text",
                        text: toJson({
                            frame_counter: frame.meta_data.frame_counter,
                            camera: { entity_id: camera_entity.id, position, orientation },
                            assets_loaded,
                        }),
                    },
                ],
            };
        },
    );

    server.registerTool(
        "pick_entity",
        {
            title: "Pick the entity at a pixel",
            description:
                "Tell what the client's camera of a joined session shows at a pixel of its images: the entity, " +
                "with its linkage, and the point hit and the surface's normal there, in world space. Answers hit: " +
                "false when nothing shows there, and a null entity for one this client does not know. The ray goes " +
                "through the camera's current pose: pick before moving the camera, to pick in the last image.",
            inputSchema: {
                session_id,
                x: z.number().int().min(0).describe("The pixel's column, from the left edge of the image."),
                y: z.number().int().min(0).describe("The pixel's row, from the top edge of the image."),
            },
            annotations: { readOnlyHint: true, openWorldHint: true },
        },
        async ({ session_id, x, y }) => {
            const picked = await sessions.pick({ session_id, x, y });
            if (picked === null) {
                return result({ hit: false });
            }

            const { entity, world_position, world_normal } = picked;
            return result({
                hit: true,
                entity: entity && { id: entity.id, name: entity.name, linkage: entity.lineage?.value ?? [] },
                world_position,
                world_normal,
            });
        },
    );

    server.registerTool(
        "profile_frames",
        {
            title: "Profile the frames",
            description:
                "Measure what the renderer spends on the frames of the client's camera of a joined session. " +
                "Captures frames in a loop with the renderer's profiler on, then answers, over the frames " +
                "measured, the median, minimum and maximum time in milliseconds of the whole frame, of the " +
                "GPU's work for the client and of each scope it is made of (gpu_scopes: the camera's render " +
                "graphs holding their passes and their nodes, with the medians of their draw calls and " +
                "instances, then what follows them; a node and a pass tell their index in the render graph, " +
                "which identifies them, names repeating), of the scopes of the thread encoding and sending the client's frames, and of " +
                "the scopes of the renderer's other threads. A frame runs up to the start of the next one. " +
                "gpu_times tells whether the GPU's times are on the clock of the threads (calibrated) or " +
                "placed as ending when the renderer read them (estimated). To measure a change (a shader, a " +
                "material, a setting), profile before and after it, " +
                "from the same camera and frame size. Only time is measured: a node drawing a batch times " +
                "every material of the batch together, so the shader of one material is measured in a scene " +
                "drawing it alone, while a compute or fullscreen shader has a node of its own. Other " +
                "renderers on the same GPU skew the times.",
            inputSchema: {
                session_id,
                frame_count: z.number().int().min(1).max(300).default(30).describe("The frames to measure."),
                skip_frame_count: z
                    .number()
                    .int()
                    .min(0)
                    .max(100)
                    .default(5)
                    .describe("The frames rendered first and left out, which carry warm-up."),
            },
            annotations: { readOnlyHint: true, openWorldHint: true },
        },
        async ({ session_id, frame_count, skip_frame_count }) =>
            result(await sessions.profile({ session_id, frame_count, skip_frame_count })),
    );

    return server;
}

/**
 * A tool's result, as JSON text.
 */
function result(value: unknown): CallToolResult {
    return { content: [{ type: "text", text: toJson(value) }] };
}

/**
 * The lenses a camera renders through, one of which it needs.
 */
const LENSES = ["perspective_lens", "orthographic_lens"];

/**
 * Check that an update leaves the client's camera with its camera component and a lens, without
 * which no image is rendered.
 *
 * @throws If the update removes them.
 */
function assertStillACamera({ entity, components }: { entity: Entity; components: Record<string, unknown> }): void {
    const current = entity.toJSON() as Record<string, unknown>;
    const hasAfter = (name: string): boolean => (name in components ? components[name] !== null : name in current);

    if (!hasAfter("camera") || !LENSES.some(hasAfter)) {
        throw new Error(
            `Entity ${entity.id} is this client's camera, which renders its images: it keeps its camera ` +
                `component and a lens (${LENSES.join(" or ")}).`,
        );
    }
}

/**
 * The frame a client is set up with, its camera's components checked.
 */
function frameRequest({
    width,
    height,
    image_format,
    camera,
}: {
    width: number;
    height: number;
    image_format?: PictureFormat;
    camera?: Record<string, Record<string, unknown> | "default">;
}): FrameRequest {
    if (camera === undefined) {
        return { width, height, image_format };
    }
    assertComponentNames(Object.keys(camera));
    return { width, height, image_format, camera: withDefaults(camera) };
}

/**
 * Turn the "default" values of a creation into empty components, which the core fills with default
 * values.
 */
function withDefaults(components: Record<string, Record<string, unknown> | "default">): ComponentsManifest {
    return Object.fromEntries(
        Object.entries(components).map(([name, value]) => [name, value === "default" ? {} : value]),
    ) as ComponentsManifest;
}
