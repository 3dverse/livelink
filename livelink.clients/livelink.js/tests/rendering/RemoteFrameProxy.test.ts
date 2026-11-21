import { beforeEach, describe, expect, it } from "vitest";
import type { Components, UUID, Vec2, Vec2u16 } from "@3dverse/livelink.core";
import type { FrameViewport } from "@livelink.base/rendering/streaming/FrameViewport";
import { Rect } from "@livelink.base/rendering/surfaces/Rect";
import { RelativeRect } from "@livelink.base/rendering/surfaces/RelativeRect";

import type { Livelink } from "../../sources/Livelink";
import { CameraProjection } from "../../sources/rendering/camera/CameraProjection";
import { Viewport } from "../../sources/rendering/camera/Viewport";
import { RemoteFrameProxy } from "../../sources/rendering/streaming/RemoteFrameProxy";
import { RenderingSurfaceBase } from "../../sources/rendering/surfaces/RenderingSurfaceBase";
import { Entity } from "../../sources/scene/Entity";
import { createMockScene, type MockScene } from "../helpers/mock-scene";

/**
 * A surface placed on the page at a given rect.
 */
class PlacedSurface extends RenderingSurfaceBase {
    readonly #rect: Rect;

    constructor(rect: Rect) {
        super();
        this.#rect = rect;
    }

    get width(): number {
        return this.#rect.width;
    }

    get height(): number {
        return this.#rect.height;
    }

    getBoundingRect(): Rect {
        return this.#rect;
    }

    protected _onScaleUpdated(): void {}

    protected _drawFrame(): void {}
}

/**
 * Records the layouts given, and answers with fixed frame dimensions.
 */
class LayoutRecorder {
    layouts: Array<{ viewports: ReadonlyArray<FrameViewport>; size?: Vec2 }> = [];
    answer: Vec2u16 = [320, 128];

    setFrameLayout(layout: { viewports: ReadonlyArray<FrameViewport>; size?: Vec2 }): Vec2u16 {
        this.layouts.push(layout);
        return this.answer;
    }
}

// What a viewport asks of its Livelink instance when its camera changes.
const viewport_core = {
    _refreshViewports: (): void => {},
    TO_REMOVE__startIfReady: (): void => {},
} as unknown as Livelink;

let scene: MockScene;
let rtid = 1000n;

beforeEach(() => {
    ({ scene } = createMockScene());
});

function makeCamera(): Entity {
    return new Entity({
        scene,
        parent: null,
        components: {
            euid: { value: crypto.randomUUID() as UUID, rtid: rtid++ },
            camera: {} as Components.Camera,
            perspective_lens: { fovy: 60, nearPlane: 0.1, farPlane: 100 } as Components.PerspectiveLens,
        },
    });
}

function makeViewport({
    surface,
    rect,
    z_index = 0,
    camera = true,
}: {
    surface: RenderingSurfaceBase;
    rect?: RelativeRect;
    z_index?: number;
    camera?: boolean;
}): { viewport: Viewport; camera_entity: Entity } {
    const viewport = new Viewport({ core: viewport_core, rendering_surface: surface, options: { rect, z_index } });
    const camera_entity = makeCamera();
    if (camera) {
        viewport.camera_projection = new CameraProjection({ camera_entity, viewport });
    }
    return { viewport, camera_entity };
}

describe("RemoteFrameProxy layout", () => {
    it("gives one canvas's viewport in pixels, and the canvas's size", () => {
        const recorder = new LayoutRecorder();
        const proxy = new RemoteFrameProxy(recorder);
        const surface = new PlacedSurface(new Rect({ left: 10, top: 20, width: 200, height: 100 }));
        const { viewport, camera_entity } = makeViewport({ surface });

        proxy.addViewports({ viewports: [viewport] });

        const { viewports, size } = recorder.layouts.at(-1)!;
        expect(size).toEqual([200, 100]);
        expect(viewports).toHaveLength(1);
        expect(viewports[0].camera_entity).toBe(camera_entity);
        expect(viewports[0].rect).toMatchObject({ left: 0, top: 0, width: 200, height: 100 });
        expect(proxy.dimensions).toEqual([320, 128]);
        expect(surface.relative_rect).toMatchObject({ left: 0, top: 0, width: 200 / 320, height: 100 / 128 });
    });

    it("packs two canvases side by side, their viewports back to front", () => {
        const recorder = new LayoutRecorder();
        const proxy = new RemoteFrameProxy(recorder);
        const left = new PlacedSurface(new Rect({ left: 10, top: 20, width: 200, height: 100 }));
        const right = new PlacedSurface(new Rect({ left: 210, top: 20, width: 100, height: 100 }));
        const front = makeViewport({ surface: left, z_index: 1 });
        const back = makeViewport({
            surface: right,
            rect: new RelativeRect({ left: 0.5, top: 0, width: 0.5, height: 1 }),
            z_index: 0,
        });

        proxy.addViewports({ viewports: [front.viewport, back.viewport] });

        const { viewports, size } = recorder.layouts.at(-1)!;
        expect(size).toEqual([300, 100]);
        expect(viewports.map(({ camera_entity }) => camera_entity)).toEqual([back.camera_entity, front.camera_entity]);
        expect(viewports[0].rect).toMatchObject({ left: 250, top: 0, width: 50, height: 100 });
        expect(viewports[1].rect).toMatchObject({ left: 0, top: 0, width: 200, height: 100 });
        expect(right.relative_rect).toMatchObject({ left: 200 / 320, width: 100 / 320 });
    });

    it("says which viewports' cameras this client controls", () => {
        const recorder = new LayoutRecorder();
        const proxy = new RemoteFrameProxy(recorder);
        const surface = new PlacedSurface(new Rect({ width: 200, height: 100 }));
        const controlled = makeViewport({
            surface,
            rect: new RelativeRect({ left: 0, top: 0, width: 0.5, height: 1 }),
        });
        const watched = makeViewport({ surface, rect: new RelativeRect({ left: 0.5, top: 0, width: 0.5, height: 1 }) });
        controlled.viewport.is_camera_controlled_by_current_client = true;

        proxy.addViewports({ viewports: [controlled.viewport, watched.viewport] });

        expect(recorder.layouts.at(-1)!.viewports.map(v => v.is_camera_controlled_by_current_client)).toEqual([
            true,
            false,
        ]);
    });

    it("gives no layout while a viewport waits for its camera, then gives the new one", () => {
        const recorder = new LayoutRecorder();
        const proxy = new RemoteFrameProxy(recorder);
        const left = new PlacedSurface(new Rect({ left: 0, top: 0, width: 200, height: 100 }));
        const controlled = makeViewport({ surface: left });
        controlled.viewport.is_camera_controlled_by_current_client = true;
        proxy.addViewports({ viewports: [controlled.viewport] });
        const valid = recorder.layouts.at(-1)!;

        // A viewport added on a second canvas, its camera not set yet.
        const right = new PlacedSurface(new Rect({ left: 200, top: 0, width: 100, height: 100 }));
        const waiting = makeViewport({ surface: right, camera: false });
        proxy.addViewport({ viewport: waiting.viewport });

        // The stream keeps the last layout: the renderer draws it, and its controlled cameras stay so.
        expect(recorder.layouts).toHaveLength(1);
        expect(recorder.layouts[0]).toBe(valid);

        waiting.viewport.camera_projection = new CameraProjection({
            camera_entity: waiting.camera_entity,
            viewport: waiting.viewport,
        });
        proxy.init();

        const { viewports, size } = recorder.layouts.at(-1)!;
        expect(size).toEqual([300, 100]);
        expect(viewports.map(({ camera_entity }) => camera_entity)).toEqual([
            controlled.camera_entity,
            waiting.camera_entity,
        ]);
    });

    it("gives no viewport until every viewport has a camera, but still sizes the frame", () => {
        const recorder = new LayoutRecorder();
        const proxy = new RemoteFrameProxy(recorder);
        const surface = new PlacedSurface(new Rect({ width: 200, height: 100 }));
        const { viewport } = makeViewport({ surface, camera: false });

        proxy.addViewports({ viewports: [viewport] });

        expect(recorder.layouts.at(-1)).toEqual({ viewports: [], size: [200, 100] });
    });
});
