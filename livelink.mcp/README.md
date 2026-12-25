# @3dverse/livelink-mcp

An [MCP](https://modelcontextprotocol.io) server letting an AI agent join 3dverse rendering sessions and read and edit their scenes live, through [`@3dverse/livelink-agent`](../livelink.clients/livelink.agent/README.md). It runs locally, launched by the MCP client over stdio, and acts with the token it is given.

The agent sees the scene as data (the entity tree and the components' values), and as images through a camera of its own.

## Setup

The server is a single file, `dist/main.mjs`, that runs on Node 22 or later with nothing else installed: its dependencies are bundled in. Declare it to the MCP client through npm, e.g. for Claude Code in `.mcp.json`:

```json
{
  "mcpServers": {
    "livelink": {
      "command": "npx",
      "args": ["-y", "@3dverse/livelink-mcp"],
      "env": { "LIVELINK_TOKEN": "<an API key or a user token>" }
    }
  }
}
```

Or copy the file anywhere and run it with Node: `"command": "node", "args": ["<path to>/main.mjs"]`. To build it from the repository root: `npm run build:mcp`.

It loads the 3dverse core's runtime from the 3dverse CDN when it starts, so it needs network access to 3dverse.

| Variable                       | Default                          |                                                              |
| ------------------------------ | -------------------------------- | ------------------------------------------------------------ |
| `LIVELINK_TOKEN`               | required                         | The token the server acts with.                              |
| `LIVELINK_API_URL`             | `https://api.3dverse.com/app/v1` | The 3dverse API, to target another environment.              |
| `LIVELINK_MCP_TIMEOUT_MS`      | `30000`                          | The deadline of each call into a session.                    |
| `LIVELINK_MCP_JOIN_TIMEOUT_MS` | `60000`                          | The deadline of joining or starting a session.               |
| `LIVELINK_MCP_DEBUG`           | unset                            | `1` logs every message the core receives, on standard error. |

## Tools

| Tool                                             |                                                                                          |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `list_sessions`                                  | The running sessions of a scene.                                                         |
| `join_session`, `start_session`, `leave_session` | Join a running session, start one (transient by default), leave one.                     |
| `capture_image`                                  | An image of what the client's camera sees, JPEG or PNG as the join asked.                |
| `pick_entity`                                    | The entity at a pixel of the images, with the point hit and its normal.                  |
| `profile_frames`                                 | What the renderer spends on the camera's frames, node by node of its render graph.       |
| `get_scene`                                      | The entity tree, from the roots or under an entity, to a depth and a number of entities. |
| `find_entities`                                  | Entities by name, or by the components they have and have not.                           |
| `get_entity`                                     | An entity's name, parent, visibility and components' values.                             |
| `update_entity`                                  | Set, reset or remove components, show or hide.                                           |
| `create_entity`, `delete_entities`               | Create an entity under a parent or at the root; delete entities.                         |
| `fire_event`                                     | Fire a script event.                                                                     |
| `get_scene_settings`                             | The scene's settings.                                                                    |

The `livelink://component-types` resource gives every component's fields and types, from the installed `@3dverse/livelink.core`.

Joining or starting a session sets up the client's frame before answering: the images' size (`width` and `height`, 1280x720 by default), their format (`image_format`: `jpeg` by default, or `png`, lossless, to inspect fine detail) and a camera entity of its own, whose id the join answers. The camera renders with the default render graph through a perspective lens, from the scene's default camera transform, unless the join gives it other components (`camera`). The agent moves it with `update_entity`, like any entity, and `capture_image` renders what it sees, with `alpha` on a see-through background where the camera draws none (`displayBackground: false` in its `dataJSON`), for a session capturing PNG images. `pick_entity` tells which entity shows at a pixel of the images: the renderer casts a ray through the pixel from the camera's current pose, so the camera must not have moved since the image. The camera is transient, and deleted when the client leaves.

`profile_frames` measures what the renderer spends on the camera's frames, to tell what a change costs (a shader, a material, a setting): profile before and after it, from the same camera and frame size. It turns the renderer's profiler on, captures frames in a loop (`frame_count`, 30 by default, after `skip_frame_count`, 5 by default, which carry warm-up), turns it off, and answers the median, minimum and maximum time in milliseconds of the whole frame, of the GPU's work for the client and of each scope it is made of (the camera's render graphs holding their passes and their nodes, with the medians of their draw calls and instances, then what follows them), of the scopes of the thread encoding and sending the client's frames, and of the scopes of the renderer's other threads. A frame runs up to the start of the next one. A node and a pass tell their index in the render graph (`index`), which identifies them, names repeating; a graph tells its render graph (`render_graph_id`); other scopes of the GPU of the same name are told apart by their order. `gpu_times` tells whether the GPU's times are on the clock of the threads (`calibrated`) or placed as ending when the renderer read them (`estimated`). Only time is measured: a node drawing a batch times every material of the batch together, so one material's shader is measured in a scene drawing it alone, while a compute or fullscreen shader has a node of its own. Other renderers on the same GPU skew the times. The renderer profiles every client's frames while a client asks: the tool keeps the frames holding the GPU's work for its own client, which the renderer names after the client and its id. The encoding of a frame may run past the start of the next one, and is then measured with that one.

Updates and deletions of existing entities are saved to the scene when the session is not transient and the token has write access to the scene. They are saved by the update loop's broadcast, once per second: leaving a session waits for it. Entities created through Livelink are transient: they are never saved to the scene.

## Behaviour around the core

- **Deadlines.** The core never rejects a connection that fails nor a request left open by a disconnection: every call into a session runs against a deadline. A join that connects after its deadline is disconnected.
- **The client renders on request.** It joins as a rendering client configured with the image codec, so the renderer only renders the frames captured, each in the format the join asked. A client whose frame cannot be set up is disconnected, and the join fails.
- **Captures run one at a time per session**, after the scene's assets finish loading or the deadline passes; the image says which. The changes made before a capture reach the renderer before its frame is requested, so a moved camera shows in it; a change that loads assets may only show in a later capture.
- **Creations and deletions run one at a time per session.** The core answers creations in order, so one that never gets its answer would hand every later creation its predecessor's entity: a creation or deletion missing its deadline leaves the session, to be joined again.
- **Standard output** carries the protocol, so every console output goes to standard error, and an unhandled rejection is logged rather than ending the process.
