//------------------------------------------------------------------------------
import type { Enums, Commands, Vec2i, Vec2u16 } from "@3dverse/livelink.core";
import { RelativeRect } from "@livelink.base/rendering/surfaces/RelativeRect";
import type { DecodedFrame } from "@livelink.base/rendering/streaming/DecodedFrame";
import type { DecodedFrameConsumer } from "@livelink.base/rendering/streaming/DecodedFrameConsumer";

//------------------------------------------------------------------------------
import { Livelink } from "../../Livelink";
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
 * A remote frame proxy represents the surface on which the remote renderer will draw.
 *
 * It is responsible for computing the total required area for the remote renderer to draw on
 * and splitting this area into viewports.
 *
 * This drawing area is split into viewports. Each viewport must have an
 * associated camera.
 * Note that viewports will be packed arbitrarily on the rendering surface.
 *
 * The surface is also responsible of decoding the encoded frame returned by the
 * renderer and spliting the decoded frame into areas corresponding to their
 * respective viewports.
 *
 * @internal
 */
export class RemoteFrameProxy implements DecodedFrameConsumer<DecodedPixels> {
    /**
     * Owning Livelink instance.
     */
    #core: Livelink;

    /**
     * Reference counted rendering surfaces.
     */
    #surfaces: Array<RenderingSurfaceBase> = [];

    /**
     * Surface actual dimensions with padding.
     */
    #dimensions: Vec2u16 = [0, 0];

    /**
     * Because of the way the encoder works, pixels may be grouped in macroblocks,
     * to avoid artifacts the surface dimensions must be a multiple of a power of 2.
     * This multiple value depends on the encoder used.
     */
    #size_multiple: Vec2u16 = [32, 32];

    /**
     *
     */
    #remote_frame_dimensions: Vec2u16 = [0, 0];

    /**
     * Surface dimensions in pixels rounded up to the next multiple of 8.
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
     * Config for all registered viewports.
     */
    get #config(): Array<Commands.ViewportConfig> {
        const result: Array<Commands.ViewportConfig & { z_index: number }> = [];
        for (const surface of this.#surfaces) {
            result.push(...surface._getViewportConfigs({ width: this.width, height: this.height }));
        }
        return result.sort((a, b) => a.z_index - b.z_index);
    }

    /**
     *
     */
    constructor(core: Livelink) {
        this.#core = core;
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
     *
     */
    _computeRemoteCanvasSize({ codec }: { codec: Enums.CodecType }): Vec2u16 {
        if (codec === "h265") {
            const HEVC_MACROBLOCK_SIZE: Vec2i = [64, 64] as const;
            this.#size_multiple = HEVC_MACROBLOCK_SIZE;
        }

        this.#computeSurfaceSize();
        this.#remote_frame_dimensions = this.#dimensions;

        return this.#dimensions;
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
     *
     */
    #onFrameLayoutModified = (): void => {
        this.#computeSurfaceSize();

        if (this.#core.isConfigured() && this.#isValid()) {
            const needs_resize =
                this.#remote_frame_dimensions[0] !== this.#dimensions[0] ||
                this.#remote_frame_dimensions[1] !== this.#dimensions[1];

            if (needs_resize) {
                this.#core._resize({ size: this.#dimensions });
                this.#remote_frame_dimensions = this.#dimensions;
            }
            console.debug("Viewports reconfigured", this.#config);
            this.#core._setViewports({ viewport_configs: this.#config });
        }
    };

    /**
     *
     */
    #next_multiple = (n: number, multiple: number): number => {
        return Math.floor(n) + (Math.floor(n) % multiple === 0 ? 0 : multiple - (Math.floor(n) % multiple));
    };

    /**
     *
     */
    #computeSurfaceSize(): void {
        const { offset, width, height } = this.#computeBoundingRect();

        const new_dimensions: Vec2i = [
            this.#next_multiple(width, this.#size_multiple[0]),
            this.#next_multiple(height, this.#size_multiple[1]),
        ];

        this.#dimensions = new_dimensions;

        this.#computeSurfaceDimensions({ offset, width: this.#dimensions[0], height: this.#dimensions[1] });
    }

    /**
     *
     */
    #computeBoundingRect(): { offset: Vec2i; width: number; height: number } {
        const min: Vec2i = [Number.MAX_VALUE, Number.MAX_VALUE];
        const max: Vec2i = [-Number.MAX_VALUE, -Number.MAX_VALUE];

        for (const surface of this.#surfaces) {
            const clientRect = surface.getBoundingRect();
            min[0] = Math.min(min[0], clientRect.left);
            min[1] = Math.min(min[1], clientRect.top);
            max[0] = Math.max(max[0], clientRect.right);
            max[1] = Math.max(max[1], clientRect.bottom);
        }

        const width = max[0] - min[0];
        const height = max[1] - min[1];
        return { offset: min, width, height: height };
    }

    /**
     *
     */
    #computeSurfaceDimensions({ offset, width, height }: { offset: Vec2i; width: number; height: number }): void {
        if (width === 0 || height === 0) {
            throw new Error("Invalid surface dimensions");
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
