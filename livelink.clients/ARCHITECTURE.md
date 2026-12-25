# Architecture — `livelink.clients/`

This folder hosts the family of 3dverse client SDKs. It contains three sibling
packages built around one shared, headless core:

```
livelink.clients/
├── livelink.base/     @3dverse/livelink-base   (private — never published)
├── livelink.js/       @3dverse/livelink        (browser SDK)
└── livelink.agent/    @3dverse/livelink-agent  (headless agent SDK, Node + browser)
```

```
                 ┌────────────────────────┐   ┌──────────────────────────┐
                 │   @3dverse/livelink    │   │ @3dverse/livelink-agent  │
                 │      (livelink.js)     │   │     (livelink.agent)     │
                 │                        │   │                          │
                 │ streaming / rendering  │   │  Agent (attach policy)   │
                 │ viewports / inputs     │   │  headless Livelink       │
                 │ audio / proxied Entity │   │  data ingestion module   │
                 └───────────┬────────────┘   └────────────┬─────────────┘
                             │      bundles (source alias) │
                             ▼                             ▼
                 ┌─────────────────────────────────────────────────────┐
                 │        livelink.base  (shared headless core)        │
                 │  LivelinkBase · Session/Client · SceneBase/Entity   │
                 │  EntityRegistry · TypedEventTarget · config · maths │
                 └───────────────────────────┬─────────────────────────┘
                                             │ npm dependency
                                             ▼
                              @3dverse/livelink.core
                       (protocol, gateway connection, types)
```

## Package roles

### `livelink.base` — the shared headless core

Everything that does not depend on a browser: the connection facade, the
session/client model, the scene/entity model, dirty-state tracking and the
update loops. It is **private and never published**: the two SDKs consume it
as a _source folder_ through the `@livelink.base/*` import alias and compile /
bundle it into their own artifacts. There is exactly one copy of the core
logic at runtime — inside whichever SDK you installed.

Key modules (`livelink.base/sources/`):

| Module                                        | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `LivelinkBase.ts`                             | Abstract connection facade: owns the `LivelinkCore`, registers the client, installs/uninstalls the core event listeners, runs the update & broadcast loops that flush dirty entities and scene settings (`startUpdateLoop`, restart-safe: starting the loop again stops any loop already running), starts and finds sessions for every SDK (`start`, `join_or_start`, which call the SDK's own `join` and session class, `_session_class`), and runs the stream whatever the codec: the frame layout (`setFrameLayout`), sized and padded for the codec, given to the renderer once streaming and resized with it; the configuration (`configureRemoteServer`); the encoded frames and their meta data handed to the consumer (`setEncodedFrameConsumer`, `startStreaming`, `suspendStreaming`, `resumeStreaming`), frames rendered on request (`requestFrame`), as the image codecs render, the audio packets handed to an audio consumer (`setAudioConsumer`), the profile of the frames the renderer renders handed to a consumer while there is one (`setFrameProfileConsumer`), the state of input devices sent to the renderer (`sendInputState`, the devices declared at configuration), and screen space ray casts through a camera (`castScreenSpaceRay`). Also defines the shared connection-stage vocabulary (`LivelinkConnectionStage` / `LivelinkProgressCallback`) used by both facades' `onProgress` callbacks. |
| `LivelinkInstance.ts`                         | Minimal structural interface (`session`, `scene`, `_updateEntities`) so `Session`, `Client` and `SceneBase` stay decoupled from any concrete facade.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `inactivity.ts`                               | `disableInactivityTimeout`: pushes the core's activity-watcher timeouts to their maximum, for a client nobody is sitting at. Used by the agent's `join`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `session/Session.ts`                          | Session REST lifecycle (`create` / `list` / `find` / `findById` / `findByGuestToken`), client registration against the gateway, connected-client map, session events. Generic in its `ClientType`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `session/Client.ts`                           | A connected client: its identity (`id`, `user_id`, `username`, `client_type`, `is_external`), and what it _shows_, from the client metadata the frames carry (`Session._updateClients`, fed by the stream): the camera entities it views the scene through (`getCameraEntities`) and the 3d data under its mouse pointer (`getHoveredEntity`, `CursorData`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `scene/Scene.ts`                              | `SceneBase<EntityType>`: entity creation/lookup/deletion, script events, incoming core events (`_onEntitiesCreated`, `_updateEntityFromEvent`, …). Abstract `_instantiateEntity` lets each SDK produce its own entity flavour. Also exports the concrete headless `Scene`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `scene/Entity.ts`                             | The headless entity with the **explicit component model** (see below), dirty/deleted component sets, script event listeners (kept by its `EntityScriptEvents`), parenting, and the transforms, kept by its `EntityTransform`: `global_transform`, `global_aabb`, `ls_to_ws` / `ws_to_ls`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `scene/EntityTransform.ts`                    | An entity's transform state: its world transform, cached until its `local_transform` or its parent's world transform changes, and the sync of the `local_transform`'s quaternion and euler angles when a caller mutated one of them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `scene/EntityScriptEvents.ts`                 | The listeners of an entity's script events, those it receives and those it emits, by their `<event_map_id>/<event_name>` id.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `scene/Transform.ts`                          | `Transform`: the position, orientation, scale and euler angles of a local or global transform. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `scene/Aabb.ts`                               | `Aabb`: a bounding box with its center and longest edge. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `scene/WorldTransformMath.ts`                 | The world transform math, as functions: `computeWorldTransform` (from the local transform and the parent's world transform), `localTransformFromGlobal`, `aabbToWorld`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `inputs/GamepadInputRelay.ts`                 | `GamepadInputRelay`: a gamepad driven by code, sending its axes and buttons through `sendInputState`, with the `GamepadButton`, `GamepadAxis` and `GamepadJoystick` constants. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `rendering/camera/CameraProjection.ts`        | `CameraProjection`: a camera's projection and view matrices in a frame, world ↔ clip space, rays from a position in the frame. Takes the aspect ratio of the viewport the camera renders in (`ProjectionViewport`), and the camera's pose from the frame's meta data. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `rendering/surfaces/Rect.ts`                  | `Rect`: a rectangle in pixels. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `rendering/surfaces/RelativeRect.ts`          | `RelativeRect`: a rectangle relative to another one, its values in [0,1]. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `rendering/streaming/EncodedFrame.ts`         | `EncodedFrame`: the bytes of a rendered frame and its meta data. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `rendering/streaming/FrameMetaData.ts`        | `FrameMetaData`: a frame's timestamp and counter, and the pose of the cameras it was rendered with, the current client's and the other clients', named by camera, never by viewport. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `rendering/streaming/EncodedFrameConsumer.ts` | `EncodedFrameConsumer`: the base class of whatever consumes the encoded frames. When a frame is presented (decoded, captured…), `_onFramePresented` moves the other clients' cameras to their pose in it. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `rendering/streaming/RawFrame.ts`             | `RawFrame`: a decoded frame's pixels in main memory, `rgba` or `yuv420p` (`RawPixelFormat`), rows tightly packed, what a `FrameDecoder` outside a browser hands back where a browser decoder gives a `VideoFrame`. It refuses pixels that are not the bytes of its format and size. `RawFrame.byteLength` gives the size a decoder cuts a raw byte stream at, and `crop` copies a rect out of the frame. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `rendering/streaming/FrameCameraTransform.ts` | Internal: a camera's pose in a frame.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `rendering/streaming/FrameViewport.ts`        | `FrameViewport`: a camera drawn into a rect of the frame, in pixels, with its render target and whether this client controls the camera. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `rendering/streaming/FrameLayout.ts`          | `FrameLayout`: the viewports of the frame a client renders and the size of its content, what `setFrameLayout` takes; it does not change. `FrameLayout.pack` makes one from views (`FrameLayoutView`: a viewport and the size it asks for), wrapping rows at `max_row_width`, by default so that the frame is roughly square, every rect even-aligned so that a crop can express it on `yuv420p` chroma planes. `crop` and `cropViewport` take the viewports' images back out of a `RawFrame`. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `rendering/streaming/RemoteStream.ts`         | Internal: the stream between a client and the renderer, which `LivelinkBase` owns and wires the core's events to: the frame layout, padded for the codec and given to the renderer once streaming, resized with it; the configuration; the frames received, their meta data converted (cameras named by entity; other clients' views of the cameras this client's viewports control left out) and handed to the consumer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `rendering/streaming/ImageCodec.ts`           | `ImageCodec` (`"image"`) and `isImageCodec`. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `rendering/streaming/CapturedFrame.ts`        | `CapturedFrame`: a captured image, its format and its frame's meta data. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `rendering/streaming/ImageFrameConsumer.ts`   | `ImageFrameConsumer`: the consumer of a client configured with the image codec. `capture()` requests a frame in a format and resolves with a copy of its bytes (`ImageFormat.ts`: `ImageFormat`, `CompositeFilter`, `FrameCapture`). Frames do not tell which request they answer, so one request is sent at a time, for every capture queued with the same format, filter and `keeps_alpha`. Waiting for the assets to load (`SceneBase.waitForAssetsLoaded`) is the caller's. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `audio/AudioPacket.ts`                        | `AudioPacket`: a packet of the streamed audio, 32-bit float PCM samples one channel after the other, with their format. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `audio/AudioConsumer.ts`                      | `AudioConsumer`: whatever consumes the streamed audio (a player, a recorder), set with `setAudioConsumer`. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `rendering/profiling/FrameProfileConsumer.ts` | `FrameProfileConsumer`: whatever consumes the profile of the frames (one whole frame at a time), set with `setFrameProfileConsumer`. Public.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `scene/EntityRegistry.ts`                     | RTID/EUID lookup tables, dirty & broadcast lists — generic in `EntityType`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `TypedEventTarget.ts`                         | Typed wrapper over DOM `EventTarget`, the event backbone of every layer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `config/api.ts`                               | Mutable API base URL (`getApiUrl` / `setApiUrl`), surfaced by the facades as `Livelink._api_url`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `config/env.ts`                               | `BROWSER_ENV` / `NODE_ENV` detection without relying on DOM or Node ambient types.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `rates.ts`                                    | `computeIntervalInMs`: the single guard every Hz-to-`setInterval` conversion in the family goes through, so they all reject the same things — notably `NaN`, which `setInterval` coerces to a busy loop.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `_prebuild/EntityComponents.ts`               | **Generated** (see "Code generation"): the component storage class with one accessor per engine component.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

The compiler keeps browser and Node code out of this package. Its `tsconfig.json`
compiles `sources/` and `_prebuild/` against `"lib": ["ES2022"]` and `"types": []`,
and `sources/shared-globals.d.ts` declares the only host APIs base may use: those both
browsers and Node provide (`console`, timers, `Event`, `EventTarget`, `fetch`,
`crypto.randomUUID`…). A DOM name (`document`, `VideoFrame`) or a Node one
(`process`, `Buffer`) does not compile. Declare a name there only when both
platforms provide it. The check runs with `npm run typecheck`, and before the
tests. The SDKs compile these sources with their own platform's declarations.

### `livelink.js` — the browser SDK

Extends the core with everything rendering- and input-related: frame
streaming and decoding (`rendering/streaming/`), viewports and camera
controllers (`rendering/camera/`, its `CameraProjection` the base's for its own
`Entity` and `Viewport`), canvas/WebGL surfaces
(`rendering/surfaces/`), mouse/keyboard/gamepad inputs (`inputs/`), and audio.
The rects are base's; measuring DOM elements into a `RelativeRect`
(`relativeRectFromDomElements`, with `InvalidSizeError` and `OutOfBoundsError`)
stays here. So does decoding: base defines the encoded and decoded frames and
their consumers, and `FrameDecoder`, the `EncodedFrameConsumer` handing
`DecodedFrame`s to a `DecodedFrameConsumer`. The browser decoders extend it:
`WebCodecsDecoder` gives `VideoFrame`s, `SoftwareDecoder` an `OffscreenCanvas`.
The default consumer, `RemoteFrameProxy`, takes either (`DecodedPixels`), packs
the canvases into one frame as they sit on the page, hands base the frame layout
(`setFrameLayout`: every viewport in pixels, and the canvases' size), gives each
of the current client's camera poses to the viewport showing that camera, then
draws each canvas's section of the frame.

Its `Livelink` class `extends LivelinkBase<Entity, Scene, Session>` and adds
the viewports (`addViewports`, `removeViewport`, `viewports`) and what the
browser does around the stream base runs: the input devices it declares, which
cameras this client controls (each viewport's flag, copied into the layout),
and suspending the stream while the page is hidden. Its audio player (`audio/AudioPlayer.ts`, an `AudioConsumer` over Web Audio) plays the scene only when the application sets it, and opens its audio output at the first packet. It
ships thin subclasses of the core model classes:

- `scene/Entity.ts` — browser entity: **proxied component accessors** plus the
  `local_transform` / `global_transform` views (`scene/TransformView.ts`), live
  arrays reading the current values and writing a field back through the entity.
- `scene/ComponentHandler.ts` / `scene/ComponentProxyCache.ts` — the two halves
  of the proxied model: the `ProxyHandler` that flags the entity dirty on nested
  mutation, and the stable-Proxy cache the generated `EntityComponentsProxy`
  hands its accessors through. Both are browser-only and type their entity as
  the _base_ `Entity`, so neither pulls browser code into the shared core.
- `scene/Scene.ts` — implements `_instantiateEntity` to produce browser entities.
- `session/Session.ts` / `session/Client.ts` — fix the base generics to the
  browser `Client` so events and lookups yield the browser flavours; the browser
  `Client` only narrows the entities it resolves to browser entities.

### `livelink.agent` — the headless agent SDK

An SDK for driving sessions programmatically (bots, server-side logic). It joins headless, rendering
nothing, unless joined with `is_headless: false`: it then streams with base's stream like any
client, e.g. capturing images with base's `ImageFrameConsumer`, or decoding the video stream with a
`FrameDecoder` of its own — base ships no decoder, only `RawFrame` for such a one to hand back,
`FrameLayout` to share the frame between cameras (`pack`) and to take each back out (`crop`). Runs in Node.js or the browser. Two layers behind one entry point: the agent core below, and an
opt-in data-ingestion module (`sources/data/`) that drives scene entities from an external event
stream — transports, mappings, pipeline. The module has its own
[ARCHITECTURE.md](./livelink.agent/ARCHITECTURE.md); nothing in the core knows it exists.

- `Livelink.ts` — headless facade: its own `join` (headless by default, the
  Node socket guard, no inactivity timeout); `start`, `join_or_start` and
  `startUpdateLoop()` are base's.
  Exposes the core almost as-is (`extends LivelinkBase<Entity, Scene, Session>`
  using the _base_ entity/scene directly).
- `Agent.ts` — the user-facing class and the session-attachment policy engine in
  one (`extends TypedEventTarget<AgentEvents>`, so you listen on the agent
  itself). Exposes `start` / `stop` / `join` / `leave`, the attached
  `livelinks` / `getLivelink`, and single-session conveniences (`session`,
  `scene`). The policy it implements:
  - **modes**: `start`, `join`, `join-or-start` (default), `join-all`, `manual`;
  - **watch loop**: polls the session list and joins sessions as they appear
    (`join` / `join-all` modes only), with a per-reason rejoin policy;
  - **leave-on-condition**: leaves a session once a configurable `should_stay`
    predicate has been false for `after_seconds`; the default predicate can use
    an `agent_roster` entity (each agent registers a marker child named after
    its client id) to distinguish real viewers from other agents;
  - sessions are listed/started/joined through the `Session`/`Livelink` statics
    directly; tests spy on those statics rather than injecting a seam.
  - a single `#started` flag gates everything reached from a timer or an
    in-flight promise, and a pending-leave map catches `leave()` / `stop()`
    calls that land while a join is still in flight, so the agent never ends
    up attached to a session it was asked to leave;
  - the leave timer re-checks `should_stay` before actually leaving
    (`#leaveIfStillAlone`), so a stale async evaluation can never abandon a
    session that has a live viewer.
- `AgentEvents.ts` — the session lifecycle (`on-session-created/joined/ready/left`, each carrying
  the session's `livelink`), plus `on-error` (whose `livelink` is null when no session was
  established) and `on-stopped`, dispatched once every session has been left and flagging whether
  the agent stopped itself or was stopped through `Agent.stop`.
- `nodeSocketGuard.ts`, and base's `inactivity.ts` — two accommodations of the core, applied
  by `Livelink.ts`. The first pushes the core's activity-watcher timeouts to their maximum: the
  watcher exists to reclaim seats from users who walked away, and an agent — which may only
  _receive_ — looked exactly like one and was disconnected six minutes after joining. Whether to
  leave is `Agent`'s `leave_on_condition` policy, not a timer counting messages. The second
  neutralizes a `throw` from the core's WebSocket `onerror`, which under Node escapes as an
  `uncaughtException` and says nothing a `close` does not; it goes once the core stops throwing.
- `ObservedEventTarget.ts` — a `TypedEventTarget` that tracks its own listeners, so an emitter can
  tell whether an error event reached anybody. Only `SceneIngestion` needs it, which is why it is
  here and not in `livelink.base`.

## The two component models

Both SDKs share one storage layer, `_prebuild/EntityComponents`, but expose it
differently:

- **Explicit model (base + agent)** — components are read through
  `getComponent()` (live value) or the generated getters, patched through
  `updateComponent()` / `updateComponents()` (apply a partial patch and/or
  flag dirty — "mutate-then-flag") or the generated setters (`entity.foo =
patch` delegates to `updateComponent` / `deleteComponent`), and removed with
  `deleteComponent()`. No magic: mutations are only sent once flagged, and
  patch merges preserve object and array identity, so a `getComponent()`
  handle stays live across patches. One exception on flag: `local_transform`
  re-synchronizes its two rotation representations — a shadow copy of the
  last-synced pair detects whether the caller mutated `orientation` or
  `eulerOrientation`, and the other one is recomputed from it (both mutated →
  both trusted, like on the patch path).
- **Proxied model (browser)** — the generated `EntityComponentsProxy`
  accessors return stable `Proxy` objects so nested mutations
  (`entity.point_light.color[0] = 1`) automatically flag the entity dirty,
  and setters delegate to `updateComponent` / `deleteComponent`.
  React-friendly: proxies are cached per component so reference identity
  survives re-renders. The caching logic lives in the browser SDK as the
  standalone `ComponentProxyCache` utility, next to the `ComponentHandler` it
  builds proxies with, so the codegen template stays thin glue. Headless
  entities have no counterpart: they hand out the raw stored values and carry
  no proxy state.

### Global transforms

Base's `Entity` computes its global transform, `ls_to_ws` and `ws_to_ls` from its
`local_transform` and its parent's world transform (its own private maths), and
caches the result with the parent's world transform it was computed from. Every
path writing `local_transform` or the parent (`updateComponent`,
`deleteComponent`, server updates, `_setGlobalTransform`, `_set_parent`) drops the
entity's cache, and a descendant sees an ancestor moved because its parent's world
transform is then another object. A read costs one comparison per ancestor while
nothing changed. The cached transform is frozen.

Setting a global value converts it to a local patch and goes through
`updateComponent`; `_setGlobalTransform`, for other clients' camera poses, writes
it without flagging so they are not sent back. A raw edit of
`getComponent("local_transform")` counts once flagged, as everywhere in the
explicit model.

The browser views keep no state: their arrays read the current local or global
values on every access, and writing an element writes the whole field back through
the entity. Server updates merge `local_transform` in place and sync its two
rotation forms, so `getComponent` handles stay live.

## Data flow

```
user code ──► Entity.updateComponent / proxy mutation
                    │  (dirty set + EntityRegistry dirty list)
                    ▼
   LivelinkBase update loop (updates_per_second) ──► core.updateEntities(persist: false)
   LivelinkBase broadcast loop (broadcasts_per_second) ──► core.updateEntities(persist: true)

server ──► core events (on-entities-updated, on-client-connected, …)
                    │  (installed by LivelinkBase._installCoreEventListeners)
                    ▼
   SceneBase / Session handlers ──► TypedEventTarget events on Scene / Session / Entity
```

## Generics: how each SDK gets its own flavour

The core is written once but must hand out browser entities in the browser SDK
and plain entities in the agent SDK. This is threaded through three seams:

- `LivelinkBase<EntityType, SceneType, SessionType>` with abstract
  `_createScene` (the entity type is threaded explicitly because
  `SceneBase` is _invariant_ in its entity type);
- `SceneBase<EntityType>` with abstract `_instantiateEntity`;
- `Session<ClientType>` with overridable `_instantiateClient`. The browser SDK
  subclasses it _non-generically_ (`Session extends SessionBase<Client>`); to
  keep the polymorphic statics (`create` / `find` / …) callable on such a
  subclass, their `this` constraint is the structural `SessionClass`
  (`prototype` + `_make` only) instead of `typeof Session`, which would compare
  construct signatures and reject any subclass that fixes `ClientType`.

### Host types: don't name `SceneBase` just to use a scene

`SceneBase`'s invariance is the recurring friction here. It holds a
`PromiseWithResolver<SceneInfo<EntityType>>`, whose `resolve` getter puts
`EntityType` in a contravariant position, so `SceneBase<browserEntity>` is _not_
assignable to `SceneBase<Entity>`. That is why `LivelinkBase` threads
`EntityType` explicitly — and it is a property of `SceneBase` itself, not of its
call sites: no amount of restructuring around it will let `LivelinkBase` drop
that parameter.

The consequence for everything that merely _uses_ a scene: naming `SceneBase` as
your type forces an unchecked `as unknown as` at every hand-off. Instead, declare
a **host interface** naming only the members the consumer calls, and have
`SceneBase` declare `implements` against it:

```ts
// Scene.ts
export interface SceneScriptEventInterface<EntityType extends Entity = Entity> {
    _findEntity(params: { entity_rtid: RTID }): Promise<EntityType | null>;
}

export abstract class SceneBase<EntityType extends Entity = Entity>
    extends TypedEventTarget<SceneEvents<EntityType>>
    implements SceneEntityInterface<EntityType>, SceneScriptEventInterface<EntityType>
{ ... }
```

Member-by-member interface comparison sidesteps the invariance — `implements`
checks it once at the `SceneBase` declaration instead of with a cast at every
call site — and every `Scene` flavour satisfies it as-is. Each consumer gets its
own minimal interface, declared alongside `SceneBase` in `scene/Scene.ts`
(`SceneEntityInterface` for `Entity`, `SceneScriptEventInterface` for
`ScriptEventEmitted`) and listed in `SceneBase`'s `implements` clause; the
consumer module imports the interface by name instead of declaring its own
local `Pick`.

The plain `Pick` idiom is the other half of the picture, used where the
consumer sits close enough to declare its own: `SceneSettings` holds a local,
non-exported `type SceneHost = Pick<SceneBase, "_dispatchEvent" |
"_resolveEmitter">`, `LivelinkInstance.scene` a `Pick<SceneBase,
"_findEntity">`, and `SessionClass` is the same idea for the session statics.
A `Pick` re-derives its signatures from `SceneBase` automatically and stays
off the public surface by construction; a named interface has to be exported
(`SceneBase` lives in `Scene.ts`, a different module than most consumers, and
must be able to name them), relies on `@internal` to stay out of the docs, and
must be kept matching `SceneBase` by hand. Reach for the interface when the
same member set is needed in more than one module.

## Public API surface

The agent SDK's `sources/index.ts` star re-exports the shared base modules
as-is — it overrides none of them.

The browser SDK cannot: for the six modules it overrides (`LivelinkBase`,
`Session`, `SessionEvents`, `Entity`, `Scene`, `SceneEvents`) a star re-export
would put the base flavour on the public surface right next to the browser one
it exists to back. Those modules are therefore **not** star re-exported; only
their non-overridden siblings are picked out by name (`SessionSelector`,
`DisconnectedEvent`, `EntitiesDeletedEvent`, `SceneInfo`, …). Nor are the
shadowed base symbols republished under alias names (`SessionBase`,
`ClientBase`, `EntityBase`): TypeDoc gives an aliased re-export of a shadowed
symbol no page, so such an alias widens the TypeScript surface and documents
nothing. Pick base siblings out with `export type { … }` when
they are types: `stripInternal` deletes `@internal` declarations from the
emitted `.d.ts`, so naming one explicitly would leave `index.d.ts` re-exporting
a declaration that no longer exists.

Three events are **rebound** rather than shadowed. `EntitiesCreatedEvent`,
`ClientJoinedEvent` and `ClientLeftEvent` are generic in the entity/client
flavour, and the shared base defaults that parameter to the headless one; the
browser SDK republishes each name so an explicit annotation
(`(event: EntitiesCreatedEvent) => …`, as `livelink.react` writes) resolves to
the browser flavour. Each is a pair sharing one name:

```ts
/** @internal */
export const ClientJoinedEvent = ClientJoinedEventBase; // the value: same class, so `instanceof` holds
/** @event @noInheritDoc @category Session / Events */
export interface ClientJoinedEvent<ClientType extends Client = Client> extends ClientJoinedEventBase<ClientType> {
  readonly client: ClientType; // redeclared so the payload is documented on the public type
}
```

A `const` alone would only bind a value — `(event: ClientJoinedEvent)` would
not compile — which is why the type half exists. It is an **interface**, not a
`type X = XBase<…>` alias: TypeDoc renders such an alias as a bare reference
with no members, so the payload went undocumented. Extending the base class
keeps the shape exact (and nominal — a real dispatched instance stays
assignable); the redeclared member is what the docs page shows.

### Event maps are declared key by key

Every `*Events` map is spelled out entry by entry, never derived from another
map. Two rules of TypeDoc's rendering force it:

- an **alias** (`type SceneEvents = SceneEventsBase<EntityType>`) renders as an
  opaque reference — no entries at all — and its entries would point at the
  shared classes, which the browser SDK does not publish;
- an **intersection** (`SessionEventsBase<ClientType> & { … }`) expands only its
  literal half, silently dropping every inherited entry from the page.

So `livelink.js` declares `SceneEvents` and `SessionEvents` in full, and
`livelink.agent` declares `SceneIngestionEvents` in full rather than
`Omit<AgentEvents, "on-error"> & { … }`. The browser `SceneEvents` is
structurally identical to the shared one, so `Scene` needs no bridge — its
inherited listener methods already carry these types; `Session` keeps its
`as never` bridge because its map adds a key.

The cost is duplication, so each SDK carries a `tests/EventMaps.test.ts` whose
type-level assertions fail to **compile** if a map drifts from the one it
mirrors (a missing key, an extra key or a retyped entry all break it).

### Every event names its emitter

Each event class/interface carries a `Dispatched by {@link X} as \`event-name\`.`line, and each map carries the reciprocal`The events dispatched by {@link X}.`,
so the relationship reads from either end instead of only through
`X extends TypedEventTarget<XEvents>`.

In the shared base, write the emitter link **unqualified** (`{@link Scene}`,
`{@link Session}`, `{@link Entity}`): none of the event modules import those
classes, so the name resolves against whichever flavour the consuming SDK
publishes — the browser one in the `livelink.js` docs, the headless one in the
`livelink.agent` docs. Where the module _does_ import the class (`ScriptEvents.ts`
imports `Entity`), a link would bind to the shared symbol, which has no page in
the browser docs; use unlinked prose there.

### Events live in a `<Area> / Events` category

Every `@event`-carrying declaration — the event classes/interfaces _and_ the
`*Events` maps that describe them — is tagged `@category <Area> / Events` rather
than `@category <Area>`, so each area's events collect into their own sidebar
node instead of trailing at the bottom of the area's list. The
`categoryOrder` in both `typedoc.config.mjs` files interleaves the titles so
`Session / Events` sits right after `Session`, and so on.

It is a **sibling category, not a nested group**. TypeDoc renders a category
node's children flat (`DefaultTheme.buildNavigation`), so `@group Events`
cannot add a sub-node under `Session`; the only nesting on offer is the inverse
(`categorizeByGroup: true`), which would move every area onto the group axis
while `@3dverse/livelink.core` — a separate package shipping its own
`@category` tags and no `@group` — stayed on the category axis, mixing our
areas with TypeDoc's default `Classes` / `Interfaces` buckets. So the `/` in
`Session / Events` is not a path: a category title is a trimmed string, and
this is an ordinary top-level node whose name carries the relationship.

Left alone: `EditionEvent` stays in `@category Utils` — it is the shared base
class of the edition events, not an event itself.

## Build & packaging

- **Code generation** (`livelink.base/ci/auto-generate.js` + templates): reads
  the engine component declarations from
  `@3dverse/livelink.core/dist/_prebuild/engine_types/components.d.ts` and
  generates `_prebuild/EntityComponents.ts` (component storage + explicit
  accessors). `livelink.js/ci/auto-generate.js` additionally generates the
  browser flavour (`_prebuild/EntityComponentsProxy.ts`, proxied accessors). Runs
  as `prebuild`/`pretest` in each package.
- **Bundling** (per-SDK `esbuild.js`): bundles `sources/index.ts` to
  `dist/index.mjs` + `dist/index.cjs`, resolving the `@livelink.base/*` alias
  to `../livelink.base/{sources,_prebuild}` so the core is compiled in.
  Build-time defines inject `PACKAGE_NAME`, `LIVELINK_VERSION` and
  `API_HOSTNAME`.
- **Type declarations** (per-SDK `tsconfig.json`): `tsc` runs with
  `emitDeclarationOnly` and `rootDir: ".."` (spanning `livelink.clients/`), so
  `dist/` contains both `livelink.<sdk>/sources/**.d.ts` and
  `livelink.base/**.d.ts` with declaration maps pointing at the canonical
  sources; `tsc-alias` then rewrites the `@livelink.base/*` specifiers to
  relative paths so `dist` is self-contained for consumers.
- **Workspaces**: the root `package.json` declares `livelink.clients/*` as npm
  workspaces; root scripts build in dependency order
  (`build:base → build:agent → build:js → …`).

## Testing

Each package has its own `vitest` suite under `tests/`:

- `livelink.base/tests/` — core model tests (component dirty classification,
  transform sync, session find, events, filters) against a mock scene helper;
- `livelink.agent/tests/` — `Agent` policy tests (start/stop lifecycle, modes,
  watch loop, leave-on-condition, roster, stop/rejoin) spying on the
  `Session.list` / `Livelink` connection statics, and the data module's own
  suites: the pipeline, `SceneIngestion`, and one per transport against a fake
  client;
- `livelink.js/tests/` — browser-flavour tests (proxied component identity,
  transform handling, rendering events).
