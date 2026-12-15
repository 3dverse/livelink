import { describe, expect, it } from "vitest";

import type { LivelinkCore } from "@3dverse/livelink.core";

import { Scene } from "../../sources/scene/Scene";
import type { LivelinkInstance } from "../../sources/LivelinkInstance";

//------------------------------------------------------------------------------
function makeScene({ is_headless }: { is_headless: boolean }): { scene: Scene; highlights: number } {
    const result = { scene: null as unknown as Scene, highlights: 0 };
    const core = { highlightEntities: async () => void ++result.highlights } as unknown as LivelinkCore;
    const instance = { _isHeadless: () => is_headless } as unknown as LivelinkInstance;
    result.scene = new Scene(instance, core);
    return result;
}

//------------------------------------------------------------------------------
describe("Scene.highlightEntities", () => {
    it("sends the highlight of a client that renders", async () => {
        const made = makeScene({ is_headless: false });

        await made.scene.highlightEntities({ entities: [] });

        expect(made.highlights).toBe(1);
    });

    // Bug: the renderer draws a highlight in the frames of the client asking, and a headless client
    // has none: its highlight waited for the session to end.
    it("refuses the highlight of a headless client", async () => {
        const made = makeScene({ is_headless: true });

        await expect(made.scene.highlightEntities({ entities: [] })).rejects.toThrow("headless");

        expect(made.highlights).toBe(0);
    });
});
