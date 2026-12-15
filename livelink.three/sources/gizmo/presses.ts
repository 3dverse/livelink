//------------------------------------------------------------------------------
/**
 * Keeps controls listening on an element, such as three's TransformControls on the viewport, out of
 * the presses on what `ownsPress` says is not the element's, such as a button laid over it: three's
 * controls capture the pointer on any press within their element, which takes its click from the
 * button. The controls are turned off for such a press, and back on once it is dispatched.
 *
 * @returns A function that stops watching.
 */
export function ignoreForeignPresses({
    element,
    ownsPress,
    controls,
}: {
    element: EventTarget;
    ownsPress: (target: EventTarget | null) => boolean;
    controls: { enabled: boolean };
}): () => void {
    const onPointerDown = (event: Event): void => {
        if (ownsPress(event.target)) {
            return;
        }
        const enabled = controls.enabled;
        controls.enabled = false;
        setTimeout(() => {
            controls.enabled = enabled;
        });
    };

    element.addEventListener("pointerdown", onPointerDown, { capture: true });
    return () => element.removeEventListener("pointerdown", onPointerDown, { capture: true });
}
