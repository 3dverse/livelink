//------------------------------------------------------------------------------
import type { Commands, Enums } from "@3dverse/livelink.core";

/**
 * The format a captured frame is encoded in. `"jpeg"` and `"png"` hold 8 bits per channel, the
 * values clamped to [0, 1], without alpha. `"exr"` holds the frame's four channels as 32 bits
 * floats, untouched: values out of [0, 1], infinities and NaNs included. `"exr_zip"` is the same
 * under EXR's lossless ZIP compression: a smaller file, longer to encode.
 *
 * A capture keeping the alpha (`keeps_alpha`) gives a `"png"` of four channels, see-through where
 * the frame is: where a camera draws no background, with a render graph leaving an alpha of 0
 * there. A `"jpeg"` holds no alpha: such a capture is refused. An `"exr"` holds the frame's alpha
 * either way, its colors left multiplied by it.
 *
 * A viewport showing a render target of integers or of depth is only captured as an EXR, alone in
 * the frame and at its target's size. The file then holds the target's own channels: `R`, `G`,
 * `B`, `A` of unsigned 32 bits integers, as many as the target has, or a single `Z` of floats for
 * depth. Any other capture of such a target, or of one of several samples, is refused.
 *
 * @category Streaming
 */
export type ImageFormat = Enums.ImageFormat;

/**
 * How a viewport's render target is resampled into a captured frame when their sizes differ.
 * `"nearest"` keeps the target's values exact, each texel repeated; `"linear"` blends them.
 *
 * @category Streaming
 */
export type CompositeFilter = Enums.CompositeFilter;

/**
 * What a capture asks of its frame: the format of the image, the filter its viewports are
 * composed with, and whether the image keeps the frame's alpha.
 *
 * @category Streaming
 */
export type FrameCapture = Commands.FrameCapture;
