//------------------------------------------------------------------------------
import { RelativeRect } from "@livelink.base/rendering/surfaces/RelativeRect";

//------------------------------------------------------------------------------
import { InvalidSizeError } from "./InvalidSizeError";
import { OutOfBoundsError } from "./OutOfBoundsError";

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
        relativePos.left < 0 ||
        relativePos.top < 0 ||
        relativePos.left + rect.width > parentRect.width ||
        relativePos.top + rect.height > parentRect.height
    ) {
        throw new OutOfBoundsError(rect, parentRect);
    }

    const PRECISION = 6 as const;
    return new RelativeRect({
        left: parseFloat((relativePos.left / parentRect.width).toPrecision(PRECISION)),
        top: parseFloat((relativePos.top / parentRect.height).toPrecision(PRECISION)),
        width: parseFloat((rect.width / parentRect.width).toPrecision(PRECISION)),
        height: parseFloat((rect.height / parentRect.height).toPrecision(PRECISION)),
    });
}
