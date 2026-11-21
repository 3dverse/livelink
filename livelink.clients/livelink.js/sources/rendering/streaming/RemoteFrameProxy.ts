//------------------------------------------------------------------------------
import type { Vec2, Vec2u16 } from "@3dverse/livelink.core";
import type { FrameViewport } from "@livelink.base/rendering/streaming/FrameViewport";
import { Rect } from "@livelink.base/rendering/surfaces/Rect";
import { RelativeRect } from "@livelink.base/rendering/surfaces/RelativeRect";
import type { DecodedFrame } from "@livelink.base/rendering/streaming/DecodedFrame";
import type { DecodedFrameConsumer } from "@livelink.base/rendering/streaming/DecodedFrameConsumer";

//------------------------------------------------------------------------------
import { Viewport } from "../camera/Viewport";
import { RenderingSurfaceBase } from "../surfaces/RenderingSurfaceBase";

/**
 * What the decoded pixels are held in for a consumer taking the frames of either browser decoder:
 * a `VideoFrame` from {@link WebCodecsDecoder}, an `OffscreenCanvas` from {@link SoftwareDecoder}.
 *
 * @category Streaming
 */
export type DecodedPixels = VideoFrame | OffscreenCanvas;

/**
 * Where the frame layout goes: the Livelink instance streaming the frames.
 */
type FrameLayoutTarget = {
    setFrameLayout(params: { viewports: ReadonlyArray<FrameViewport>; size?: Vec2 }): Vec2u16;
};

/**
 * A remote frame proxy represents the surface on which the remote renderer will draw.
 *
 * It packs the rendering surfaces into one frame, side by side as they are on the page, and gives
 * the Livelink instance the frame's layout: the viewports of every surface, in pixels in the frame.
 *
 * It then splits the decoded frames back into the sections of each surface.
 *
 * @internal
 */
export class RemoteFrameProxy implements DecodedFrameConsumer<DecodedPixels> {
    /**
     * Where the frame layout goes.
     */
    readonly #livelink: FrameLayoutTarget;

    /**
     * Reference counted rendering surfaces.
     */
    #surfaces: Array<RenderingSurfaceBase> = [];

    /**
     * The frame dimensions, padded for the codec.
     */
    #dimensions: Vec2u16 = [0, 0];

    /**
     * Whether a layout was given while every viewport had a camera.
     */
    #has_given_valid_layout = false;

    /**
     * The frame dimensions, padded for the codec.
     */
    get dimensions(): Vec2u16 {
        return this.#dimensions;
    }
    get width(): number {
        return this.#dimensions[0];
    }
    get height(): number {
        return this.#dimensions[1];
    }

    /**
     * Registered viewports.
     */
    get viewports(): Array<Viewport> {
        const result: Array<Viewport> = [];
        for (const surface of this.#surfaces) {
            result.push(...surface.viewports);
        }
        return result;
    }

    /**
     *
     */
    constructor(livelink: FrameLayoutTarget) {
        this.#livelink = livelink;
    }

    /**
     *
     */
    init(): void {
        this.#onFrameLayoutModified();
    }

    /**
     *
     */
    release(): void {
        for (const surface of this.#surfaces) {
            this.#removeSurface({ surface });
        }
        this.#surfaces = [];
        this.#has_given_valid_layout = false;
    }

    /**
     * Updates the viewports' camera projections from the frame, then draws it.
     *
     * Skips drawing (not decoding) frames still at a stale size, so a pending resize/viewport
     * change can't flash a mismatched composite — the last good frame just stays on screen.
     */
    consumeDecodedFrame({ decoded_frame }: { decoded_frame: DecodedFrame<DecodedPixels> }): void {
        this.#updateCameraProjections({ decoded_frame });

        const [width, height] = decoded_frame.dimensions_in_pixels;
        if (width !== this.#dimensions[0] || height !== this.#dimensions[1]) {
            return;
        }

        for (const surface of this.#surfaces) {
            surface.drawFrame({ decoded_frame });
        }
    }

    /**
     * Attach a viewport to the surface
     *
     * @param viewport The viewport to attach to the surface
     */
    addViewport({ viewport }: { viewport: Viewport }): void {
        this.#addViewport({ viewport });
        this.#onFrameLayoutModified();
    }

    /**
     * Attach viewports to the surface
     *
     * @param viewports The viewports to attach to the surface
     */
    addViewports({ viewports }: { viewports: Array<Viewport> }): void {
        for (const viewport of viewports) {
            this.#addViewport({ viewport });
        }
        this.#onFrameLayoutModified();
    }

    /**
     * Detach a viewport from the surface
     */
    removeViewport({ viewport }: { viewport: Viewport }): void {
        const index = this.#surfaces.indexOf(viewport.rendering_surface);
        if (index === -1) {
            throw new Error("Viewport without registered surface");
        }

        const surface = this.#surfaces[index];
        surface._removeViewport({ viewport });

        viewport.release();

        if (surface.viewports.length === 0) {
            this.#removeSurface({ surface });
            this.#surfaces.splice(index, 1);
        }

        this.#onFrameLayoutModified();
    }

    /**
     * Gives each of the current client's cameras in the frame to the viewport showing it.
     */
    #updateCameraProjections({ decoded_frame }: { decoded_frame: DecodedFrame<DecodedPixels> }): void {
        const viewports = this.viewports;
        for (const frame_camera_transform of decoded_frame.meta_data.current_client_cameras) {
            const camera_rtid = frame_camera_transform.camera_entity.rtid;
            const viewport = viewports.find(v => v.camera_projection?.camera_entity.rtid === camera_rtid);
            viewport?.camera_projection?.updateFromFrameCameraTransform({ frame_camera_transform });
        }
    }

    /**
     *
     */
    #isValid(): boolean {
        return this.#surfaces.length > 0 && this.#surfaces.every(s => s.isValid());
    }

    /**
     *
     */
    #addViewport({ viewport }: { viewport: Viewport }): void {
        viewport.rendering_surface._addViewport({ viewport });

        if (this.#surfaces.includes(viewport.rendering_surface)) {
            return;
        }

        this.#addSurface({ surface: viewport.rendering_surface });
    }

    /**
     *
     */
    #addSurface({ surface }: { surface: RenderingSurfaceBase }): void {
        console.debug("Adding a new surface", surface);
        surface.addEventListener("on-rendering-surface-resized", this.#onFrameLayoutModified);
        this.#surfaces.push(surface);
    }

    /**
     * Lays the surfaces out in the frame, and gives the Livelink instance the frame's layout once
     * each viewport has a camera.
     *
     * Until then, nothing is given: the stream keeps the last layout, which the renderer keeps
     * drawing, with the cameras it says this client controls. Before any valid layout, no viewport
     * is given, only the size, which configuring the remote server needs.
     */
    #onFrameLayoutModified = (): void => {
        const { offset, size } = this.#computeBoundingRect();

        if (this.#surfaces.length > 0 && (Math.floor(size[0]) === 0 || Math.floor(size[1]) === 0)) {
            throw new Error("Invalid surface dimensions");
        }

        const is_valid = this.#isValid();
        if (!is_valid && this.#has_given_valid_layout) {
            return;
        }

        const viewports = is_valid ? this.#computeFrameViewports({ offset }) : [];
        this.#dimensions = this.#livelink.setFrameLayout({ viewports, size });
        this.#has_given_valid_layout ||= is_valid;
        this.#computeSurfaceRects({ offset });
    };

    /**
     * The bounding rectangle of the surfaces on the page.
     */
    #computeBoundingRect(): { offset: Vec2; size: Vec2 } {
        if (this.#surfaces.length === 0) {
            return { offset: [0, 0], size: [0, 0] };
        }

        const min: Vec2 = [Number.MAX_VALUE, Number.MAX_VALUE];
        const max: Vec2 = [-Number.MAX_VALUE, -Number.MAX_VALUE];

        for (const surface of this.#surfaces) {
            const clientRect = surface.getBoundingRect();
            min[0] = Math.min(min[0], clientRect.left);
            min[1] = Math.min(min[1], clientRect.top);
            max[0] = Math.max(max[0], clientRect.right);
            max[1] = Math.max(max[1], clientRect.bottom);
        }

        return { offset: min, size: [max[0] - min[0], max[1] - min[1]] };
    }

    /**
     * The viewports of every surface in pixels in the frame, back to front.
     */
    #computeFrameViewports({ offset }: { offset: Vec2 }): Array<FrameViewport> {
        const viewports: Array<FrameViewport & { z_index: number }> = [];

        for (const surface of this.#surfaces) {
            const clientRect = surface.getBoundingRect();
            const surface_left = clientRect.left - offset[0];
            const surface_top = clientRect.top - offset[1];

            for (const viewport of surface.viewports) {
                viewports.push({
                    camera_entity: viewport.camera_projection!.camera_entity,
                    rect: new Rect({
                        left: surface_left + viewport.offset[0],
                        top: surface_top + viewport.offset[1],
                        width: viewport.width,
                        height: viewport.height,
                    }),
                    render_target_index: viewport.render_target_index,
                    is_camera_controlled_by_current_client: viewport.is_camera_controlled_by_current_client,
                    z_index: viewport.z_index,
                });
            }
        }

        return viewports.sort((a, b) => a.z_index - b.z_index);
    }

    /**
     * Where each surface's section is in the frame.
     */
    #computeSurfaceRects({ offset }: { offset: Vec2 }): void {
        const [width, height] = this.#dimensions;
        if (width === 0 || height === 0) {
            return;
        }

        for (const surface of this.#surfaces) {
            const clientRect = surface.getBoundingRect();
            surface.relative_rect = new RelativeRect({
                left: (clientRect.left - offset[0]) / width,
                top: (clientRect.top - offset[1]) / height,
                width: (clientRect.right - clientRect.left) / width,
                height: (clientRect.bottom - clientRect.top) / height,
            });
        }
    }

    /**
     *
     */
    #removeSurface({ surface }: { surface: RenderingSurfaceBase }): void {
        surface.removeEventListener("on-rendering-surface-resized", this.#onFrameLayoutModified);
        surface.reset();
    }
}
