//------------------------------------------------------------------------------
import { Rect } from "./Rect";
import { logger } from "../../logger";

/**
 * A rect relative to another one, its values in the [0,1] range.
 *
 * @category Rendering Surfaces
 */
export class RelativeRect extends Rect {
    /**
     * Default relative rect that covers the whole area.
     */
    static readonly default: RelativeRect = Object.freeze(
        new RelativeRect({ left: 0, top: 0, width: 1, height: 1 }),
    ) as RelativeRect;

    /**
     *
     */
    constructor({
        left = 0,
        top = 0,
        right,
        bottom,
        width = 1,
        height = 1,
    }: {
        left?: number;
        top?: number;
        right?: number;
        bottom?: number;
        width?: number;
        height?: number;
    }) {
        super({ left, top, right, bottom, width, height });

        if (!this.#areValuesRelative()) {
            logger.error("Relative rect values must fall in [0,1] range", this);
        }
    }

    /**
     *
     */
    #areValuesRelative(): boolean {
        return (
            this.left < 1 && this.top < 1 && this.right <= 1 && this.bottom <= 1 && this.width <= 1 && this.height <= 1
        );
    }
}
