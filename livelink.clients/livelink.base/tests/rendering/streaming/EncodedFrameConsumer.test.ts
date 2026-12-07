import { beforeEach, describe, expect, it } from "vitest";
import type { Mat4 } from "@3dverse/livelink.core";
import { EncodedFrameConsumer } from "../../../sources/rendering/streaming/EncodedFrameConsumer";
import type { FrameMetaData } from "../../../sources/rendering/streaming/FrameMetaData";
import type { Client } from "../../../sources/session/Client";
import type { EntityUpdatedEvent } from "../../../sources/scene/EntityEvents";
import { createMockScene, makeEntity, type MockScene } from "../../helpers/mock-scene";

/**
 * Presents each frame as soon as it is received.
 */
class PresentingConsumer extends EncodedFrameConsumer {
    async configure(): Promise<EncodedFrameConsumer> {
        return this;
    }
    resize(): void {}
    release(): void {}
    consumeEncodedFrame({ encoded_frame }: { encoded_frame: { meta_data: FrameMetaData } }): void {
        this._onFramePresented({ meta_data: encoded_frame.meta_data });
    }
}

const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const other_client = { id: "other" } as unknown as Client;

let scene: MockScene;

beforeEach(() => {
    ({ scene } = createMockScene());
});

describe("EncodedFrameConsumer", () => {
    it("moves the other clients' cameras to their pose in the presented frame", () => {
        const camera = makeEntity(scene);
        const updates: Array<EntityUpdatedEvent> = [];
        camera.addEventListener("on-entity-updated", event => updates.push(event));

        new PresentingConsumer().consumeEncodedFrame({
            encoded_frame: {
                meta_data: {
                    renderer_timestamp: 0,
                    frame_counter: 0,
                    current_client_cameras: [],
                    other_clients_cameras: [
                        {
                            camera_entity: camera,
                            world_from_view_matrix: IDENTITY,
                            world_position: [4, 5, 6],
                            world_orientation: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
                            client: other_client,
                        },
                    ],
                },
            },
        });

        expect([...camera.global_transform.position]).toEqual([4, 5, 6]);
        camera.global_transform.orientation.forEach((value, index) =>
            expect(value).toBeCloseTo([0, 0, Math.SQRT1_2, Math.SQRT1_2][index]),
        );
        expect(updates).toHaveLength(1);
        expect(updates[0].emitter).toBe(other_client);
    });

    it("leaves the current client's cameras to the SDK", () => {
        const camera = makeEntity(scene);

        new PresentingConsumer().consumeEncodedFrame({
            encoded_frame: {
                meta_data: {
                    renderer_timestamp: 0,
                    frame_counter: 0,
                    current_client_cameras: [
                        {
                            camera_entity: camera,
                            world_from_view_matrix: IDENTITY,
                            world_position: [4, 5, 6],
                            world_orientation: [0, 0, 0, 1],
                        },
                    ],
                    other_clients_cameras: [],
                },
            },
        });

        expect([...camera.global_transform.position]).toEqual([0, 0, 0]);
    });
});
