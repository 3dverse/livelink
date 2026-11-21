/**
 * Occurs when an element has an invalid size.
 * @noInheritDoc
 * @category Rendering Surfaces
 */
export class InvalidSizeError extends Error {
    /**
     * Element bounds.
     */
    rect: DOMRect;

    /**
     *
     */
    constructor(rect: DOMRect) {
        super(`Element has an invalid size : [${rect.width} x ${rect.height}]`);
        this.rect = rect;
    }
}
