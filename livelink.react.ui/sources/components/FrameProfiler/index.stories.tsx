//------------------------------------------------------------------------------
import type { Meta, StoryObj } from "@storybook/react-vite";

//------------------------------------------------------------------------------
import { ViewerPanel } from "../../components-common";
import { FrameProfiler } from ".";

//------------------------------------------------------------------------------
const meta = {
    title: "Components/Frame Profiler (experimental)",
    component: FrameProfiler,
    parameters: {
        layout: "fullscreen",
    },
} satisfies Meta<typeof FrameProfiler>;

//------------------------------------------------------------------------------
export default meta;
type Story = StoryObj<typeof meta>;

//------------------------------------------------------------------------------
export const _Component: Story = {
    args: {},
    render: (args: any) => {
        return (
            <ViewerPanel
                style={{
                    position: "absolute",
                    bottom: "1rem",
                    left: "1rem",
                    right: "1rem",
                    padding: ".5rem 1rem",
                }}
            >
                <FrameProfiler {...args} />
            </ViewerPanel>
        );
    },
};
