import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Vec2, Vec3 } from "@3dverse/livelink.core";
import type { Entity } from "../../../sources/scene/Entity";
import type { Viewport } from "../../../sources/rendering/camera/Viewport";
import { CameraController } from "../../../sources/rendering/camera/CameraController";
import * as CameraControllerPresets from "../../../sources/rendering/camera/CameraControllerPresets";

const SIZE = 1000;
const CENTER: Vec2 = [SIZE / 2, SIZE / 2];
const CAMERA_Z = 20;

type Pick = { screen_position: Vec2; answer: (world_position: Vec3 | null) => Promise<void> };

/** The few members of an element the controller uses, so that it runs without a DOM. */
class FakeElement extends EventTarget {
    readonly ownerDocument = Object.assign(new EventTarget(), { pointerLockElement: null });
    readonly style = {};
    setAttribute(): void {}
    removeAttribute(): void {}
    getBoundingClientRect(): object {
        return { left: 0, top: 0, width: SIZE, height: SIZE };
    }
}

describe("CameraController pinch", () => {
    let element: FakeElement;
    let controller: CameraController;
    let picks: Pick[];
    let frame: FrameRequestCallback | null;
    let now: number;

    beforeEach(() => {
        now = 0;
        frame = null;
        picks = [];
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        vi.spyOn(performance, "now").mockImplementation(() => now);
        vi.stubGlobal(
            "DOMRect",
            class {
                constructor(
                    public x = 0,
                    public y = 0,
                    public width = 0,
                    public height = 0,
                ) {}
                get left(): number {
                    return this.x;
                }
                get top(): number {
                    return this.y;
                }
            },
        );
        vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
            frame = callback;
            return 1;
        });
        vi.stubGlobal("cancelAnimationFrame", () => {});
        vi.stubGlobal("window", globalThis);

        element = new FakeElement();
        const viewport = {
            dom_element: element,
            overlay_dom_elements: [],
            aspect_ratio: 1,
            rendering_surface: new EventTarget(),
            getScreenPositionFromEvent: ({ event }: { event: MouseEvent }) => [
                event.clientX / SIZE,
                event.clientY / SIZE,
            ],
            _getScreenPosition: ({ position }: { position: Vec2 }) => [position[0] / SIZE, position[1] / SIZE],
            castScreenSpaceRay: ({ screen_position }: { screen_position: Vec2 }) =>
                new Promise(resolve => {
                    picks.push({
                        screen_position,
                        answer: async world_position => {
                            resolve(world_position ? { world_position } : null);
                            await flush();
                        },
                    });
                }),
        };
        const camera_entity = {
            local_transform: { position: [0, 0, CAMERA_Z], orientation: [0, 0, 0, 1] },
            perspective_lens: { fovy: 60, nearPlane: 0.1, farPlane: 1000 },
            parent: null,
        };
        controller = new CameraController({
            camera_entity: camera_entity as unknown as Entity,
            viewport: viewport as unknown as Viewport,
            preset: { ...CameraControllerPresets.pointer_locked_orbital, init_options: { target: [0, 0, 0] } },
        });
    });

    afterEach(() => {
        controller.release();
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    async function flush(): Promise<void> {
        for (let i = 0; i < 10; i++) {
            await Promise.resolve();
        }
    }

    function step(frames = 1): void {
        for (let i = 0; i < frames; i++) {
            now += 1000 / 60;
            frame?.(now);
        }
    }

    function send(type: string, pointerId: number, [clientX, clientY]: Vec2): void {
        const target = type === "pointerdown" ? element : element.ownerDocument;
        target.dispatchEvent(
            Object.assign(new Event(type), {
                pointerId,
                pointerType: "touch",
                clientX,
                clientY,
                buttons: 1,
                button: 0,
            }),
        );
    }

    /** Spreads two fingers about the centre, the first landing before the second. */
    function spread(): void {
        send("pointerdown", 1, [CENTER[0] - 50, CENTER[1]]);
        send("pointerdown", 2, [CENTER[0] + 50, CENTER[1]]);
        step();
        for (let half = 60; half <= 150; half += 10) {
            send("pointermove", 1, [CENTER[0] - half, CENTER[1]]);
            send("pointermove", 2, [CENTER[0] + half, CENTER[1]]);
            step();
        }
    }

    it("picks once under the middle of the fingers, and zooms by the distance to that point", async () => {
        spread();
        step(120);
        expect(picks.map(({ screen_position }) => screen_position)).toEqual([
            [0.45, 0.5],
            [0.5, 0.5],
        ]);
        expect(controller.position.z).toBeCloseTo(CAMERA_Z, 6);

        await picks[1].answer([0, 0, 16]);
        expect(controller.distance).toBeCloseTo(4, 6);
        step(120);

        expect(controller.position.z).toBeLessThan(CAMERA_Z - 1);
        expect(controller.position.z).toBeGreaterThan(16);
    });

    it("drops the first finger's pick once a second finger has landed", async () => {
        spread();
        await picks[0].answer([0, 0, 18]);
        expect(controller.distance).toBeCloseTo(CAMERA_Z, 6);

        await picks[1].answer([0, 0, 16]);
        expect(controller.distance).toBeCloseTo(4, 6);
    });

    it.each<[string, Vec3 | null]>([
        ["nothing is there", null],
        ["the point is closer than minDistance", [0, 0, CAMERA_Z - 0.2]],
    ])("zooms by the current distance when %s", async (_, world_position) => {
        spread();
        await picks[1].answer(world_position);
        expect(controller.position.z).toBeCloseTo(CAMERA_Z, 6);
        expect(controller.getTarget(controller.position.clone()).toArray()).toEqual([0, 0, 0]);

        step(120);
        expect(controller.position.z).toBeLessThan(CAMERA_Z - 5);
    });

    it("zooms by the current distance when the pick never answers", async () => {
        spread();
        await vi.advanceTimersByTimeAsync(200);
        step(120);

        expect(controller.position.z).toBeLessThan(CAMERA_Z - 5);
    });

    it("picks nothing without orbit_on_cursor", () => {
        controller.orbit_on_cursor.enabled = false;
        spread();
        step(120);

        expect(picks).toEqual([]);
        expect(controller.position.z).toBeLessThan(CAMERA_Z - 5);
    });
});
