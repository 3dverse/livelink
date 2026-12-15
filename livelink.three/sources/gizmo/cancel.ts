//------------------------------------------------------------------------------
const CANCEL_KEY = "Escape";
const SECONDARY_BUTTON = 2;
/** The secondary button in `MouseEvent.buttons`. */
const SECONDARY_BUTTON_FLAG = 2;

//------------------------------------------------------------------------------
/**
 * Calls `onCancel` once when the drag in progress is cancelled, by Escape or by a press of the
 * secondary button, as in most editors. The key and the button are taken: shortcuts listening after
 * see Escape's default prevented, and the button opens no context menu.
 *
 * @returns A function that stops watching, to call when the drag ends.
 */
export function watchDragCancel({ target, onCancel }: { target: EventTarget; onCancel: () => void }): () => void {
    let cancelled = false;

    const cancel = (event: Event): void => {
        event.preventDefault();
        event.stopPropagation();
        if (!cancelled) {
            cancelled = true;
            onCancel();
        }
    };
    const onKeyDown = (event: Event): void => {
        if ((event as KeyboardEvent).key === CANCEL_KEY) {
            cancel(event);
        }
    };
    // The context menu comes when the button is released, which may be after the drag: it is
    // watched for until then.
    const onContextMenu = (event: Event): void => {
        event.preventDefault();
        target.removeEventListener("contextmenu", onContextMenu, { capture: true });
    };
    const cancelByButton = (event: Event): void => {
        if (!cancelled) {
            target.addEventListener("contextmenu", onContextMenu, { capture: true });
        }
        cancel(event);
    };
    const onMouseDown = (event: Event): void => {
        if ((event as MouseEvent).button === SECONDARY_BUTTON) {
            cancelByButton(event);
        }
    };
    // A button pressed while another is held may only be told by a move of the pointer.
    const onPointerMove = (event: Event): void => {
        if ((event as PointerEvent).buttons & SECONDARY_BUTTON_FLAG) {
            cancelByButton(event);
        }
    };

    target.addEventListener("keydown", onKeyDown, { capture: true });
    target.addEventListener("mousedown", onMouseDown, { capture: true });
    target.addEventListener("pointermove", onPointerMove, { capture: true });
    return () => {
        target.removeEventListener("keydown", onKeyDown, { capture: true });
        target.removeEventListener("mousedown", onMouseDown, { capture: true });
        target.removeEventListener("pointermove", onPointerMove, { capture: true });
    };
}
