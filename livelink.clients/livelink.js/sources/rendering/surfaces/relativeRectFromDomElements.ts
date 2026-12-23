//------------------------------------------------------------------------------
import { RelativeRect } from "@livelink.base/rendering/surfaces/RelativeRect";

//------------------------------------------------------------------------------
import { InvalidSizeError } from "./InvalidSizeError";
import { OutOfBoundsError } from "./OutOfBoundsError";

/**
 * Overflow tolerated, in CSS pixels: browsers snap each box to a fraction of a pixel,
 * so elements that exactly fill their parent can exceed it slightly.
 */
const SUBPIXEL_TOLERANCE = 0.5 as const;

/**
 * The position and size of a DOM element inside its parent element, relative to the parent.
 *
 * @param params
 * @param params.element - The element to get the relative rect from.
 * @param params.parent - The parent element of the element.
 *
 * @throws {InvalidSizeError} - If the element has an invalid size.
 * @throws {OutOfBoundsError} - If the element is not contained into its parent bounds.
 *
 * @returns The relative rect.
 *
 * @category Rendering Surfaces
 */
export function relativeRectFromDomElements({
    element,
    parent,
}: {
    element: HTMLElement;
    parent: HTMLElement;
}): RelativeRect {
    const rect = element.getBoundingClientRect();
    const parentRect = parent.getBoundingClientRect();

    if (!rect.width || !rect.height) {
        throw new InvalidSizeError(rect);
    }

    const relativePos = {
        left: rect.left - parentRect.left,
        top: rect.top - parentRect.top,
    };

    if (
        relativePos.left < -SUBPIXEL_TOLERANCE ||
        relativePos.top < -SUBPIXEL_TOLERANCE ||
        relativePos.left + rect.width > parentRect.width + SUBPIXEL_TOLERANCE ||
        relativePos.top + rect.height > parentRect.height + SUBPIXEL_TOLERANCE
    ) {
        throw new OutOfBoundsError(rect, parentRect);
    }

    const PRECISION = 6 as const;
    const round = (value: number): number => parseFloat(value.toPrecision(PRECISION));

    // Clamp so that neither the tolerated overflow nor the rounding leaves the [0,1] range.
    const left = Math.max(0, round(relativePos.left / parentRect.width));
    const top = Math.max(0, round(relativePos.top / parentRect.height));
    return new RelativeRect({
        left,
        top,
        width: Math.min(round(rect.width / parentRect.width), 1 - left),
        height: Math.min(round(rect.height / parentRect.height), 1 - top),
    });
}
