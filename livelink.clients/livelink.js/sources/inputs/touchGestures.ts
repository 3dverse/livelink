//------------------------------------------------------------------------------
import type { ACTION, Touches } from "@3dverse/livelink-camera-controls";

/**
 * Whether the binding for `pointer_count` fingers is one of `actions`.
 */
export function touchBindingIncludes({
    touches,
    pointer_count,
    actions,
}: {
    touches: Touches;
    pointer_count: number;
    actions: ACTION[];
}): boolean {
    const mask = actions.reduce((mask, action) => mask | action, 0);
    switch (pointer_count) {
        case 1:
            return (touches.one & mask) !== 0;
        case 2:
            return (touches.two & mask) !== 0;
        case 3:
            return (touches.three & mask) !== 0;
        default:
            return false;
    }
}
