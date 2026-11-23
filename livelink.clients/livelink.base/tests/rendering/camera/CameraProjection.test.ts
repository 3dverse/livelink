import { beforeEach, describe, expect, it } from "vitest";
import type { Mat4, Quat, Vec3 } from "@3dverse/livelink.core";

import { CameraProjection } from "../../../sources/rendering/camera/CameraProjection";
import type { Entity } from "../../../sources/scene/Entity";
import { createMockScene, makeEntity, type MockScene } from "../../helpers/mock-scene";

let scene: MockScene;

beforeEach(() => {
    ({ scene } = createMockScene());
});

function expectClose(actual: ReadonlyArray<number>, expected: ReadonlyArray<number>): void {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value));
}

function perspectiveCamera(): Entity {
    const camera_entity = makeEntity(scene);
    camera_entity.updateComponent("camera", { renderGraphRef: "graph", renderTargetIndex: -1, dataJSON: {} });
    camera_entity.updateComponent("perspective_lens", { fovy: 90, nearPlane: 0.1, farPlane: 100, offset: [0, 0] });
    return camera_entity;
}

/**
 * The camera's pose in a frame, as the frame's meta data gives it: at `position`, looking down -z.
 */
function framePose(camera_entity: Entity, position: Vec3): Parameters<CameraProjection["updateFromFrameCameraTransform"]>[0] {
    const world_from_view_matrix: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...position, 1];
    return {
        frame_camera_transform: {
            camera_entity,
            world_from_view_matrix,
            world_position: position,
            world_orientation: [0, 0, 0, 1] as Quat,
        },
    };
}

describe("CameraProjection, outside a browser", () => {
    it("projects with the aspect ratio it is given, from the camera's pose in a frame", () => {
        const camera_entity = perspectiveCamera();
        const projection = new CameraProjection({ camera_entity, viewport: { aspect_ratio: 2 } });
        projection.updateFromFrameCameraTransform(framePose(camera_entity, [0, 0, 10]));

        // A 90° vertical field of view: at 5 units, the frame spans 5 units up and down, and twice
        // that left and right.
        expectClose(projection.projectWorldToClip({ world_position: [0, 0, 5] }).slice(0, 2), [0, 0]);
        expectClose(projection.projectWorldToClip({ world_position: [0, 5, 5] }).slice(0, 2), [0, 1]);
        expectClose(projection.projectWorldToClip({ world_position: [10, 0, 5] }).slice(0, 2), [1, 0]);
    });

    it("casts a ray from a position in the frame", () => {
        const camera_entity = perspectiveCamera();
        const projection = new CameraProjection({ camera_entity, viewport: { aspect_ratio: 1 } });
        projection.updateFromFrameCameraTransform(framePose(camera_entity, [1, 2, 3]));

        const center = projection.computeRayFromScreenPosition({ screen_position: [0.5, 0.5] });
        expectClose(center.origin, [1, 2, 3]);
        expectClose(center.direction, [0, 0, -1]);

        // The top-left corner of a square 90° frame: 45° up and 45° left.
        const corner = projection.computeRayFromScreenPosition({ screen_position: [0, 0] });
        expectClose(corner.direction, [-1 / Math.sqrt(3), 1 / Math.sqrt(3), -1 / Math.sqrt(3)]);
    });

    it("follows a lens change of its camera", () => {
        const camera_entity = perspectiveCamera();
        const projection = new CameraProjection({ camera_entity, viewport: { aspect_ratio: 1 } });
        const before = projection.clip_from_view_matrix[5];

        // A narrower field of view magnifies: the vertical scale of the projection grows.
        camera_entity.updateComponent("perspective_lens", { fovy: 45 });

        expect(projection.clip_from_view_matrix[5]).toBeGreaterThan(before);
        projection.release();
    });

    it("refuses an entity without a camera and a lens", () => {
        const entity = makeEntity(scene);

        expect(() => new CameraProjection({ camera_entity: entity, viewport: { aspect_ratio: 1 } })).toThrow(
            "Camera entity must have a camera component",
        );
    });
});
