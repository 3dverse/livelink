import { describe, expect, it } from "vitest";

import { watchDragCancel } from "../sources/gizmo/cancel";

//------------------------------------------------------------------------------
const key = (name: string): Event => Object.assign(new Event("keydown", { cancelable: true }), { key: name });
const press = (button: number): Event => Object.assign(new Event("mousedown", { cancelable: true }), { button });
const menu = (): Event => new Event("contextmenu", { cancelable: true });

function watched() {
    const target = new EventTarget();
    let cancels = 0;
    const stop = watchDragCancel({ target, onCancel: () => cancels++ });
    return { target, stop, cancels: () => cancels };
}

//------------------------------------------------------------------------------
describe("watchDragCancel", () => {
    it("cancels on Escape, taking the key", () => {
        const { target, cancels } = watched();
        const escape = key("Escape");
        target.dispatchEvent(escape);
        expect(cancels()).toBe(1);
        expect(escape.defaultPrevented).toBe(true);
    });

    it("cancels on the secondary button, without its context menu", () => {
        const { target, stop, cancels } = watched();
        target.dispatchEvent(press(2));
        stop();
        const first = menu();
        target.dispatchEvent(first);
        const next = menu();
        target.dispatchEvent(next);
        expect(cancels()).toBe(1);
        expect([first.defaultPrevented, next.defaultPrevented]).toEqual([true, false]);
    });

    it("cancels on the secondary button pressed while the main one is held", () => {
        const { target, cancels } = watched();
        target.dispatchEvent(Object.assign(new Event("pointermove"), { buttons: 1 }));
        expect(cancels()).toBe(0);
        target.dispatchEvent(Object.assign(new Event("pointermove", { cancelable: true }), { buttons: 3 }));
        expect(cancels()).toBe(1);
        const shown = menu();
        target.dispatchEvent(shown);
        expect(shown.defaultPrevented).toBe(true);
    });

    it("leaves other keys, the main button and context menus alone", () => {
        const { target, cancels } = watched();
        const other = key("a");
        target.dispatchEvent(other);
        target.dispatchEvent(press(0));
        const shown = menu();
        target.dispatchEvent(shown);
        expect(cancels()).toBe(0);
        expect([other.defaultPrevented, shown.defaultPrevented]).toEqual([false, false]);
    });

    it("cancels once", () => {
        const { target, cancels } = watched();
        target.dispatchEvent(key("Escape"));
        target.dispatchEvent(press(2));
        expect(cancels()).toBe(1);
    });

    it("stops watching", () => {
        const { target, stop, cancels } = watched();
        stop();
        target.dispatchEvent(key("Escape"));
        expect(cancels()).toBe(0);
    });
});
