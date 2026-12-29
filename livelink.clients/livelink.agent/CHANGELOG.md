# @3dverse/livelink-agent

## 0.6.10

### Patch Changes

- This release includes the following changes from livelink.base:

  - refactor(livelink.webxr): name the update loop driver type
  - feat(livelink.webxr): let an external frame loop drive the update sending

## 0.6.9

### Patch Changes

- This release includes the following changes from livelink.base:

  - feat: identify the nodes of a frame profile by their index

- feat: identify the nodes of a frame profile by their index

## 0.6.8

### Patch Changes

- This release includes the following changes from livelink.base:

  - feat: read the frame profile one whole frame at a time
  - feat: add a logger an application can silence or redirect
  - build: load the vitest configs as ES modules
  - perf(livelink.base): make an entity nobody uses cost less
  - test(livelink.base): add a benchmark suite for entities

- feat: read the frame profile one whole frame at a time
- feat: add a logger an application can silence or redirect

## 0.6.7

### Patch Changes

- This release includes the following changes from livelink.base:

  - refactor(livelink.base): move the update loop to its own module
  - fix(livelink.base): send updates from the frame callback in a browser
  - Merge branch 'release'

- refactor(livelink.base): move the update loop to its own module

## 0.6.6

### Patch Changes

- This release includes the following changes from livelink.base:

  - feat: hand the renderer's profile of each frame to a consumer
  - chore: update the dependencies to their latest minor and patch versions

- chore: update the dependencies to their latest minor and patch versions
- feat: hand the renderer's profile of each frame to a consumer

## 0.6.5

### Patch Changes

- This release includes the following changes from livelink.base:

  - fix(livelink.base): show and hide the entities under the one changed
  - fix(livelink.base): keep the hierarchy current as entities change
  - fix(livelink.base): handle the updates and highlights the core rejects
  - fix(livelink.base): tell the entities a client deletes itself
  - chore: require the core 1.1.23
  - chore: declare the dependencies each package uses
  - refactor(livelink.js): move the browser detection out of livelink.base
  - Merge branch 'release'

- chore: require the core 1.1.23
- fix(livelink.base): tell the entities a client deletes itself

## 0.6.4

### Patch Changes

- This release includes the following changes from livelink.base:

  - feat(livelink.base)!: remove reloadShaders

## 0.6.3

### Patch Changes

- This release includes the following changes from livelink.base:

  - feat(livelink.base): add updateAssets
  - chore: require the core 1.1.22
  - fix(livelink.base): catch a resize the session ended before answering
  - feat(livelink.base): add createTransientAssets

- chore: require the core 1.1.22
- feat(livelink.base): add createTransientAssets

## 0.6.2

### Patch Changes

- fix(livelink.agent): declare gl-matrix, which the livelink.base sources import
- docs: say how a camera drawing no background exposes

## 0.6.1

### Patch Changes

- This release includes the following changes from livelink.base:

  - feat: let a capture keep the alpha of its frame

- feat: let a capture keep the alpha of its frame

## 0.6.0

### Minor Changes

- feat!: start sessions and run the update loop from livelink.base

### Patch Changes

- feat(livelink.base): hold a decoded frame's pixels in main memory, and pack views into one frame
- feat: run the stream in livelink.base, from a frame layout
- feat(livelink.base): drive a gamepad from any client
- feat: name the image format in each capture
- feat: keep the clients' metadata in livelink.base, from any client
- feat: capture images of a session, from any client
- feat: hand the streamed audio to an audio consumer, from any client
- feat: reject a capture the renderer refuses
- docs(livelink.agent): drop the link to the README from ARCHITECTURE.md
- feat(livelink.base): project a camera into its frames from any client
- feat(livelink.base): add reloadShaders
- refactor(livelink.base): move the inactivity helper from the agent
- refactor(livelink.base): move the entity transforms from livelink.js

## 0.5.11

### Patch Changes

- This release includes the following changes from livelink.base:

  - fix(livelink.base): install core event listeners before connecting

## 0.5.10

### Patch Changes

- docs(livelink.clients): ARCHITECTURE.md files review

## 0.5.9

### Patch Changes

- fix(livelink.agent): default session selector for join_or_start mode must filter transient sessions if requested by is_transient option

## 0.5.8

### Patch Changes

- This release includes the following changes from livelink.base:

  - feat(livelink.js): expose update loop rates updates_per_second & broadcasts_per_second, so the sdk user can control those

- feat(livelink.js): expose update loop rates updates_per_second & broadcasts_per_second, so the sdk user can control those
- chore(livelink.agent): snake case renaming, ticks_per_second, updates_per_second, broadcasts_per_second

## 0.5.7

### Patch Changes

- fix(livelink.agent): never let the core's inactivity watcher drop an agent connection
- fix(livelink.agent): connect MqttTransport with a copy of its options and name a session takeover

## 0.5.6

### Patch Changes

- This release includes the following changes from livelink.base:

  - feat(livelink.webxr): revamp app clip launch for webxr on ios using variant and plan migration to 3dverse fork of https://github.com/wem-technology/ios-webxr

- feat(livelink.agent): expose IClientOptions for MqttTransport

## 0.5.5

### Patch Changes

- Rebuild and release after livelink.base changes.

## 0.5.4

### Patch Changes

- fix(livelink.agent): prevent prototype pollution in entity id resolution
- feat(livelink.agent): stop the agent when it runs out of sessions
- chore(livelink.agent): test linting
- feat(livelink.agent): continuous motion updates with per-entity state
- fix(livelink.agent): don't let a throwing gateway onerror crash the process

## 0.5.3

### Patch Changes

- fix(livelink.agent): remove samples related documentation from livelink.agent

## 0.5.2

### Patch Changes

- chore(livelink.agent): remove deprecated eslint config for nodejs samples moved to livelink.samples
- docs(livelink.agent): review README

## 0.5.1

### Patch Changes

- refactor(livelink.agents): moved agent samples
- refactor(livelink.clients): declare event maps explicitly
- feat(livelink.agent): add data-ingestion layer (Transport + IngestionPipeline + EventMapping + SceneIngestion)
- feat(livelink.agent): add headless agent SDK built on livelink.base
- feat(livelink.agents): add advanced opcua & mqtt samples to run from command line along with docker servers
- docs(livelink.clients): group events in a "<Area> / Events" sidebar category
- refactor(livelink.agent): type the OPC UA transport against the real node-opcua-client
