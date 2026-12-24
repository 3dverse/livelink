//------------------------------------------------------------------------------
import type { ACTION, Touches } from "@3dverse/livelink-camera-controls";
import type { Vec2 } from "@3dverse/livelink.core";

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

/**
 * Mean of `points`, or `null` with none.
 */
export function centroidOf(points: Iterable<Vec2>): Vec2 | null {
    let count = 0;
    let x = 0;
    let y = 0;
    for (const point of points) {
        x += point[0];
        y += point[1];
        count++;
    }
    return count > 0 ? [x / count, y / count] : null;
}

/**
 * Deflection of a virtual stick whose centre is where the gesture started, on each axis in `[-1, 1]`.
 *
 * The dead zone is radial, so a drag along a diagonal does not snap to an axis, and past it the deflection ramps
 * linearly up to full at `full_deflection`. `up` is positive for a drag toward the top of the screen.
 */
export function touchStickDeflection({
    offset,
    dead_zone,
    full_deflection,
}: {
    offset: Vec2;
    dead_zone: number;
    full_deflection: number;
}): { right: number; up: number } {
    const [x, y] = offset;
    const distance = Math.hypot(x, y);
    if (distance <= dead_zone) {
        return { right: 0, up: 0 };
    }

    const range = full_deflection - dead_zone;
    const deflection = range > 0 ? Math.min((distance - dead_zone) / range, 1) : 1;

    return { right: (x / distance) * deflection, up: (-y / distance) * deflection };
}
