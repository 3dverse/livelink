import { describe, expect, it } from "vitest";
import { CLICK_TOLERANCE_PX, watchClicks } from "../../sources/rendering/camera/ClickGesture";

// ---------------------------------------------------------------------------

function pointer(type: string, x: number, y: number): Event {
    return Object.assign(new Event(type), { clientX: x, clientY: y });
}

function watched() {
    const element = new EventTarget();
    const clicks: number[] = [];
    const overlay = new EventTarget();
    const stop = watchClicks({
        element,
        ownsPress: target => target === element || target === overlay,
        onClick: event => clicks.push(event.clientX),
    });
    const gesture = (from: [number, number], to: [number, number]): void => {
        element.dispatchEvent(pointer("pointerdown", ...from));
        element.dispatchEvent(pointer("click", ...to));
    };
    return { element, overlay, clicks, stop, gesture };
}

// ---------------------------------------------------------------------------

describe("watchClicks", () => {
    it("tells a click, the pointer still or barely moved", () => {
        const { clicks, gesture } = watched();
        gesture([10, 10], [10, 10]);
        gesture([20, 20], [20 + CLICK_TOLERANCE_PX, 20]);
        expect(clicks).toEqual([10, 20 + CLICK_TOLERANCE_PX]);
    });

    // Bug: a drag moving the camera ended in a click, which picked what was under the pointer.
    it("leaves out the click ending a drag", () => {
        const { clicks, gesture } = watched();
        gesture([10, 10], [60, 40]);
        gesture([10, 10], [10, 10 + CLICK_TOLERANCE_PX + 1]);
        expect(clicks).toEqual([]);
    });

    // Bug: a click on a button laid over the viewport picked what was under it. A camera controller
    // capturing the pointer makes the viewport the click's target: only the press tells.
    it("leaves out a click pressed on an element laid over it", () => {
        const { element, clicks } = watched();
        const press = pointer("pointerdown", 10, 10);
        Object.defineProperty(press, "target", { value: new EventTarget() });
        element.dispatchEvent(press);
        element.dispatchEvent(pointer("click", 10, 10));
        expect(clicks).toEqual([]);
    });

    it("tells a click pressed on what it owns, such as an overlay", () => {
        const { element, overlay, clicks } = watched();
        const press = pointer("pointerdown", 10, 10);
        Object.defineProperty(press, "target", { value: overlay });
        element.dispatchEvent(press);
        element.dispatchEvent(pointer("click", 10, 10));
        expect(clicks).toEqual([10]);
    });

    it("leaves out a click without a press", () => {
        const { element, clicks } = watched();
        element.dispatchEvent(pointer("click", 10, 10));
        expect(clicks).toEqual([]);
    });

    it("judges each gesture from its own press", () => {
        const { clicks, gesture } = watched();
        gesture([10, 10], [80, 80]);
        gesture([80, 80], [80, 80]);
        expect(clicks).toEqual([80]);
    });

    it("stops watching", () => {
        const { clicks, gesture, stop } = watched();
        stop();
        gesture([10, 10], [10, 10]);
        expect(clicks).toEqual([]);
    });
});
