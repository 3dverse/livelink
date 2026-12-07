import { beforeEach, describe, expect, it } from "vitest";
import type { Commands } from "@3dverse/livelink.core";

import { GamepadAxis, GamepadButton, GamepadInputRelay, GamepadJoystick } from "../../sources/inputs/GamepadInputRelay";

let sent: Array<Commands.InputStateData>;
let relay: GamepadInputRelay;

beforeEach(() => {
    sent = [];
    relay = new GamepadInputRelay({
        instance: { sendInputState: ({ input_state }): void => void sent.push(input_state) },
        index: 2,
    });
});

function read(input_state: Commands.InputStateData): DataView {
    const data = input_state.input_data as Uint8Array;
    return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

describe("GamepadInputRelay", () => {
    it("sends an axis as the gamepad's index, the axis and its value", () => {
        relay.setAxis({ axis: GamepadAxis.RightTrigger, value: 0.5 });

        expect(sent).toHaveLength(1);
        expect(sent[0].input_operation).toBe("gamepad_axis");
        const data = read(sent[0]);
        expect(data.getUint8(0)).toBe(2);
        expect(data.getUint8(1)).toBe(GamepadAxis.RightTrigger);
        expect(data.getFloat32(2, true)).toBe(0.5);
    });

    it("sends a joystick as its two axes", () => {
        relay.setJoystick({ joystick: GamepadJoystick.Left, value: [0.25, -0.75] });

        expect(sent.map(input_state => [read(input_state).getUint8(1), read(input_state).getFloat32(2, true)])).toEqual([
            [GamepadAxis.LeftThumbstickX, 0.25],
            [GamepadAxis.LeftThumbstickY, -0.75],
        ]);
    });

    it("sends the buttons as the XInput mask of those pressed", () => {
        relay.setButton({ button: GamepadButton.A, isPressed: true });
        relay.setButton({ button: GamepadButton.DPadUp, isPressed: true });
        relay.setButton({ button: GamepadButton.A, isPressed: false });

        expect(sent.every(input_state => input_state.input_operation === "gamepad_buttons")).toBe(true);
        // A is 4, DPadUp 64 in XInput's mask.
        expect(sent.map(input_state => read(input_state).getUint16(1, true))).toEqual([4, 4 | 64, 64]);
        expect(read(sent[0]).getUint8(0)).toBe(2);
    });

    it("sends nothing when a value does not change", () => {
        relay.setAxis({ axis: GamepadAxis.LeftTrigger, value: 0 });
        relay.setButton({ button: GamepadButton.B, isPressed: false });

        expect(sent).toHaveLength(0);
    });

    it("resets every axis it moved and releases every button", () => {
        relay.setAxis({ axis: GamepadAxis.LeftTrigger, value: 1 });
        relay.setButton({ button: GamepadButton.Y, isPressed: true });
        sent = [];

        relay.resetInput();

        expect(sent.map(input_state => input_state.input_operation)).toEqual(["gamepad_axis", "gamepad_buttons"]);
        expect(read(sent[0]).getFloat32(2, true)).toBe(0);
        expect(read(sent[1]).getUint16(1, true)).toBe(0);
    });
});
