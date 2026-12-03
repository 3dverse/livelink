//------------------------------------------------------------------------------
import React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Canvas, useCameraEntity, useEntity, Viewport } from "@3dverse/livelink-react";

//------------------------------------------------------------------------------
import { ViewerPanel } from "../../components-common";
import { SunPositionPicker } from ".";

//------------------------------------------------------------------------------
const meta = {
    title: "Components/Sun Position Picker",
    component: SunPositionPicker,
    parameters: {
        layout: "fullscreen",
    },
    argTypes: {
        hasShadowToggle: {
            type: "boolean",
        },
        hasCardinalPoints: {
            type: "boolean",
        },
        northAngle: {
            control: { type: "range", min: -180, max: 180, step: 1 },
        },
    },
} satisfies Meta<typeof SunPositionPicker>;

//------------------------------------------------------------------------------
export default meta;
type Story = StoryObj<typeof meta>;

//------------------------------------------------------------------------------
const SUN_ENTITY_ID = "23e6b1cc-5e04-42c4-b179-12447556a170" as const;

//------------------------------------------------------------------------------
export const _Component: Story = {
    args: {},
    render: (args: any) => {
        const { cameraEntity } = useCameraEntity({
            settings: { atmosphere: true, gradient: false },
        });
        const { isPending, entity: theSun } = useEntity({ euid: SUN_ENTITY_ID });

        if (!isPending && !theSun) {
            console.error("There's no sun entity in the scene");
            return <div>No sun entity found</div>;
        }

        return (
            <Canvas style={{ width: "100vw", height: "100vh" }}>
                <Viewport cameraEntity={cameraEntity} style={{ width: "100%", height: "100%" }}>
                    <ViewerPanel
                        style={{
                            position: "absolute",
                            top: "50%",
                            left: "50%",
                            transform: "translate(-50%, -50%)",
                        }}
                    >
                        <SunPositionPicker {...args} sun={theSun!} />
                    </ViewerPanel>
                </Viewport>
            </Canvas>
        );
    },
};
