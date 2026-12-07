/**
 * Occurs when an element is not contained into its parent bounds.
 * @noInheritDoc
 * @category Rendering Surfaces
 */
export class OutOfBoundsError extends Error {
    /**
     * Element bounds.
     */
    rect: DOMRect;

    /**
     * Parent bounds.
     */
    parentRect: DOMRect;

    /**
     *
     */
    constructor(rect: DOMRect, parentRect: DOMRect) {
        super("Element MUST be contained into its parent bounds.");
        this.rect = rect;
        this.parentRect = parentRect;
    }
}
