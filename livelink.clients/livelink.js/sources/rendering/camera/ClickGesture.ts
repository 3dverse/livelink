//------------------------------------------------------------------------------
/**
 * How far, in CSS pixels, the pointer may move between press and release for the gesture to still be
 * a click rather than a drag, e.g. one moving the camera.
 */
export const CLICK_TOLERANCE_PX = 4;

//------------------------------------------------------------------------------
/**
 * Calls `onClick` for the clicks on an element, but not for the click a browser fires at the end of
 * a drag, when the pointer moved further than {@link CLICK_TOLERANCE_PX} since it was pressed, nor
 * for a click pressed on something `ownsPress` says is not the element's, such as a button laid over
 * it. The press tells, not the click: a control capturing the pointer makes the element the click's
 * target.
 *
 * @returns A function that stops watching.
 */
export function watchClicks({
    element,
    ownsPress,
    onClick,
}: {
    element: EventTarget;
    ownsPress: (target: EventTarget | null) => boolean;
    onClick: (event: MouseEvent) => void;
}): () => void {
    let pressed_at: { x: number; y: number } | null = null;

    const onPointerDown = (event: Event): void => {
        const { clientX, clientY } = event as PointerEvent;
        pressed_at = ownsPress(event.target) ? { x: clientX, y: clientY } : null;
    };

    const onClicked = (event: Event): void => {
        const { clientX, clientY } = event as MouseEvent;
        const pressed = pressed_at;
        pressed_at = null;
        if (pressed && Math.hypot(clientX - pressed.x, clientY - pressed.y) <= CLICK_TOLERANCE_PX) {
            onClick(event as MouseEvent);
        }
    };

    element.addEventListener("pointerdown", onPointerDown);
    element.addEventListener("click", onClicked);
    return () => {
        element.removeEventListener("pointerdown", onPointerDown);
        element.removeEventListener("click", onClicked);
    };
}
