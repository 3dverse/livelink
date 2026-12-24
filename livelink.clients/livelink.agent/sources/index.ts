export type * from "@3dverse/livelink.core";

// Shared headless base modules re-exported as-is (the agent SDK overrides none of them).
export * from "@livelink.base/EditionEvent";
export * from "@livelink.base/logger";
export * from "@livelink.base/LivelinkInstance";
export * from "@livelink.base/LivelinkBase";
export * from "@livelink.base/TypedEventTarget";
export * from "@livelink.base/session/Client";
export * from "@livelink.base/session/CursorData";
export * from "@livelink.base/session/ClientInfo";
export * from "@livelink.base/session/SessionInfo";
export * from "@livelink.base/session/Session";
export * from "@livelink.base/session/SessionEvents";
export * from "@livelink.base/scene/Scene";
export * from "@livelink.base/scene/Entity";
export * from "@livelink.base/scene/Transform";
export * from "@livelink.base/scene/Aabb";
export * from "@livelink.base/scene/EntityRegistry";
export * from "@livelink.base/scene/EntityEvents";
export * from "@livelink.base/scene/SceneEvents";
export * from "@livelink.base/scene/ScriptEvents";
export * from "@livelink.base/inputs/GamepadInputRelay";
export * from "@livelink.base/rendering/camera/CameraProjection";
export * from "@livelink.base/rendering/surfaces/Rect";
export * from "@livelink.base/rendering/streaming/FrameViewport";
export * from "@livelink.base/rendering/streaming/FrameLayout";
export * from "@livelink.base/audio/AudioPacket";
export * from "@livelink.base/audio/AudioConsumer";
export * from "@livelink.base/rendering/profiling/FrameProfileConsumer";
export * from "@livelink.base/rendering/streaming/FrameMetaData";
export * from "@livelink.base/rendering/streaming/EncodedFrame";
export * from "@livelink.base/rendering/streaming/EncodedFrameConsumer";
export * from "@livelink.base/rendering/streaming/DecodedFrame";
export * from "@livelink.base/rendering/streaming/DecodedFrameConsumer";
export * from "@livelink.base/rendering/streaming/FrameDecoder";
export * from "@livelink.base/rendering/streaming/RawFrame";
export * from "@livelink.base/rendering/streaming/ImageCodec";
export * from "@livelink.base/rendering/streaming/ImageFormat";
export * from "@livelink.base/rendering/streaming/CapturedFrame";
export * from "@livelink.base/rendering/streaming/ImageFrameConsumer";
export { EntityComponents } from "@livelink.base/_prebuild/EntityComponents";

export * from "./Livelink";
export * from "./Agent";
export * from "./AgentEvents";

// The data-ingestion layer (transports, pipeline, SceneIngestion). Optional at runtime: its heavy
// dependencies (mqtt / @azure/event-hubs / ajv) are external + lazily imported, so re-exporting it
// here never pulls them in unless a consumer actually uses the corresponding transport/validation.
export * from "./data/index";
