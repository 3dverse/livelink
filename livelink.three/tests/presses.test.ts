import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ignoreForeignPresses } from "../sources/gizmo/presses";

//------------------------------------------------------------------------------
function pressOn(element: EventTarget, target: EventTarget, seen: boolean[], controls: { enabled: boolean }): void {
    const press = new Event("pointerdown");
    Object.defineProperty(press, "target", { value: target });
    element.addEventListener("pointerdown", () => seen.push(controls.enabled), { once: true });
    element.dispatchEvent(press);
}

function watched() {
    const element = new EventTarget();
    const button = new EventTarget();
    const controls = { enabled: true };
    const stop = ignoreForeignPresses({ element, ownsPress: target => target === element, controls });
    return { element, button, controls, stop };
}

//------------------------------------------------------------------------------
describe("ignoreForeignPresses", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("leaves the controls on for a press on the element", () => {
        const { element, controls } = watched();
        const seen: boolean[] = [];
        pressOn(element, element, seen, controls);
        expect(seen).toEqual([true]);
    });

    // Bug: the gizmo's controls captured the pointer on a press on a button laid over the viewport,
    // so the button never got its click.
    it("turns the controls off for a press on something laid over the element, then back on", () => {
        const { element, button, controls } = watched();
        const seen: boolean[] = [];
        pressOn(element, button, seen, controls);
        expect(seen).toEqual([false]);
        vi.runAllTimers();
        expect(controls.enabled).toBe(true);
    });

    it("leaves controls turned off as they were", () => {
        const { element, button, controls } = watched();
        controls.enabled = false;
        pressOn(element, button, [], controls);
        vi.runAllTimers();
        expect(controls.enabled).toBe(false);
    });

    it("stops watching", () => {
        const { element, button, controls, stop } = watched();
        stop();
        const seen: boolean[] = [];
        pressOn(element, button, seen, controls);
        expect(seen).toEqual([true]);
    });
});
