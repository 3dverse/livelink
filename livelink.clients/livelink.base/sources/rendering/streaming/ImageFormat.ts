//------------------------------------------------------------------------------
import type { Commands, Enums } from "@3dverse/livelink.core";

/**
 * The format a captured frame is encoded in. `"jpeg"` and `"png"` hold 8 bits per channel, the
 * values clamped to [0, 1], without alpha. `"exr"` holds the frame's four channels as 32 bits
 * floats, untouched: values out of [0, 1], infinities and NaNs included. `"exr_zip"` is the same
 * under EXR's lossless ZIP compression: a smaller file, longer to encode.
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
 * What a capture asks of its frame: the format of the image and the filter its viewports are
 * composed with.
 *
 * @category Streaming
 */
export type FrameCapture = Commands.FrameCapture;
