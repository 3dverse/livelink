//------------------------------------------------------------------------------
import React, { forwardRef, useEffect, useRef, useState } from "react";

import { FaRegSun } from "react-icons/fa6";
import type { Components, Entity, EntityUpdatedEvent, Vec2, Vec3 } from "@3dverse/livelink";

//------------------------------------------------------------------------------
import { Checkbox } from "../../components-common";
import styles from "./style.module.css";

//------------------------------------------------------------------------------
// Radius of the horizon circle: the sun is at the zenith in the center and on the horizon on this circle.
const RADIUS = 40;
// Width of the band beyond the horizon circle where the sun sets below the horizon.
const NIGHT_BAND_WIDTH = 10;
// Furthest the sun can be from the center, as a fraction of RADIUS.
const MAX_SUN_DISTANCE = (RADIUS + NIGHT_BAND_WIDTH) / RADIUS;
const LINE_WIDTH = 1;
const CENTER_RADIUS = 3;
const CENTER_MARGIN = 2;
const SUN_RADIUS = 6;
const SUN_MARGIN = 0;
const SUN_RAY_LENGTH = 3.5;
const CANVAS_SIZE = (RADIUS + NIGHT_BAND_WIDTH + SUN_RADIUS + SUN_RAY_LENGTH) * 2 + 1;
const CANVAS_SIZE_PX = `${CANVAS_SIZE}px`;
const CARDINAL_POINTS_RADIUS = RADIUS + NIGHT_BAND_WIDTH / 2;

//------------------------------------------------------------------------------
const containerStyle = {
    position: "relative",
    width: CANVAS_SIZE_PX,
    height: CANVAS_SIZE_PX,
} as const;

const canvasStyle = {
    position: "absolute",
} as const;

//------------------------------------------------------------------------------
const STROKE_COLOR = "#837cdf60";
const HANDLE_COLOR = "#FFC700";
const NIGHT_HANDLE_COLOR = "#8E93B8";
const RED_COLOR = "#B32D27";
const BLUE_COLOR = "#262CCD";

//------------------------------------------------------------------------------
export const SunPositionPicker = ({
    sun,
    hasShadowToggle = true,
    hasCardinalPoints = false,
    northAngle = 0,
}: {
    sun?: Entity | null;
    hasShadowToggle?: Boolean;
    /**
     * Shows the cardinal points (N, E, S, W) around the picker.
     */
    hasCardinalPoints?: boolean;
    /**
     * Direction of the north, in degrees, measured clockwise in the picker from the -Z axis (the top of the picker)
     * towards the +X axis. Only used when `hasCardinalPoints` is set.
     */
    northAngle?: number;
}) => {
    //--------------------------------------------------------------------------
    const bgCanvasRef = useRef<HTMLCanvasElement>(null);
    const sunCanvasRef = useRef<HTMLCanvasElement>(null);
    const movingLightHintRef = useRef<HTMLDivElement>(null);
    const [shadowCasterSavedState, setShadowCasterSavedState] = useState<Partial<Components.ShadowCaster>>({});
    const [hasShadows, setHasShadows] = useState(Boolean(sun?.shadow_caster));

    //--------------------------------------------------------------------------
    useEffect(() => {
        setHasShadows(Boolean(sun?.shadow_caster));
    }, [sun]);

    //--------------------------------------------------------------------------
    const onToggleShadows = () => {
        if (!sun) {
            return "No sun entity";
        }
        if (sun.shadow_caster) {
            setShadowCasterSavedState(sun.shadow_caster);
            sun.shadow_caster = undefined;
            setHasShadows(false);
        } else {
            sun.shadow_caster = shadowCasterSavedState;
            setHasShadows(true);
        }
    };

    //--------------------------------------------------------------------------
    useEffect(() => {
        const canvas = bgCanvasRef.current;

        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;
        ctx.translate(0.5, 0.5);
        ctx.strokeStyle = STROKE_COLOR;
        ctx.fillStyle = STROKE_COLOR;
        ctx.lineWidth = LINE_WIDTH;

        const centerX = canvas.width / 2;
        const centerY = canvas.height / 2;

        // draw circle
        ctx.beginPath();
        ctx.arc(centerX, centerY, RADIUS, 0, 2 * Math.PI);
        ctx.stroke();

        // draw the x axis
        ctx.strokeStyle = STROKE_COLOR;
        ctx.beginPath();
        ctx.moveTo(centerX - RADIUS, centerY);
        ctx.lineTo(centerX - (CENTER_RADIUS + CENTER_MARGIN), centerY);
        ctx.stroke();
        ctx.strokeStyle = RED_COLOR;
        ctx.beginPath();
        ctx.moveTo(centerX + (CENTER_RADIUS + CENTER_MARGIN), centerY);
        ctx.lineTo(centerX + RADIUS, centerY);
        ctx.stroke();

        // draw the y axis
        ctx.strokeStyle = STROKE_COLOR;
        ctx.beginPath();
        ctx.moveTo(centerX, centerY - RADIUS);
        ctx.lineTo(centerX, centerY - (CENTER_RADIUS + CENTER_MARGIN));
        ctx.stroke();
        ctx.strokeStyle = BLUE_COLOR;
        ctx.beginPath();
        ctx.moveTo(centerX, centerY + (CENTER_RADIUS + CENTER_MARGIN));
        ctx.lineTo(centerX, centerY + RADIUS);
        ctx.stroke();
    }, []);

    //------------------------------------------------------------------------------
    useEffect(() => {
        if (!sun) return;

        const canvas = sunCanvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;
        canvas.style.cursor = "pointer";
        ctx.fillStyle = HANDLE_COLOR;
        ctx.lineWidth = LINE_WIDTH;
        ctx.strokeStyle = HANDLE_COLOR;
        ctx.shadowBlur = 10;
        ctx.shadowOffsetX = 3;
        ctx.shadowOffsetY = 3;
        const centerX = canvas.width / 2;
        const centerY = canvas.height / 2;

        let isMouseDown = false;

        const [initX, initY] = eulerToSunPosition(sun.global_transform.eulerOrientation);

        let sunX = initX * RADIUS + centerX;
        let sunY = initY * RADIUS + centerY;

        const onSunEntityUpdated = (event: EntityUpdatedEvent) => {
            if (event.isAnyComponentDirty({ components: ["local_transform"] })) {
                const [x, y] = eulerToSunPosition(sun.global_transform.eulerOrientation);
                sunX = x * RADIUS + centerX;
                sunY = y * RADIUS + centerY;
                updateCanvas();
            }

            if (event.isAnyComponentDirty({ components: ["shadow_caster"] })) {
                setHasShadows(Boolean(sun.shadow_caster));
            }
        };

        const updateSunPosition = ({ x, y }: { x: number; y: number }) => {
            const distance = Math.sqrt(Math.pow(x - centerX, 2) + Math.pow(y - centerY, 2));
            const maxDistance = RADIUS * MAX_SUN_DISTANCE;
            if (distance > maxDistance) {
                const angle = Math.atan2(y - centerY, x - centerX);
                sunX = centerX + Math.cos(angle) * maxDistance;
                sunY = centerY + Math.sin(angle) * maxDistance;
            } else {
                sunX = x;
                sunY = y;
            }
        };

        const showGrabbing = () => {
            canvas.style.cursor = "grabbing";
            ctx.shadowColor = "rgba(0, 0, 0, 0.9)";
        };

        const hideGrabbing = () => {
            canvas.style.cursor = "pointer";
            ctx.shadowColor = "rgba(0, 0, 0, 0)";
        };

        const updateLightHintPosition = ({ x, y }: { x: number; y: number }) => {
            const el = movingLightHintRef.current;
            if (!el) return;
            el.style.maskPosition = `${x - CANVAS_SIZE / 2}px ${y - CANVAS_SIZE / 2}px`;
        };

        const updateCanvas = () => {
            ctx.clearRect(0, 0, canvas.width, canvas.height);

            if (hasShadows) {
                // Draw shadow
                updateCastShadow();
            }

            // Draw circle center
            ctx.fillStyle = STROKE_COLOR;
            ctx.beginPath();
            ctx.arc(centerX, centerY, 4, 0, 2 * Math.PI);
            ctx.fill();

            // Below the horizon the sun is drawn dimmed and without rays.
            const isNight = Math.hypot(sunX - centerX, sunY - centerY) > RADIUS;
            const handleColor = isNight ? NIGHT_HANDLE_COLOR : HANDLE_COLOR;
            ctx.strokeStyle = handleColor;

            // Draw sun
            ctx.fillStyle = handleColor;
            ctx.beginPath();
            ctx.arc(sunX, sunY, SUN_RADIUS, 0, 2 * Math.PI);
            ctx.fill();

            const angle = Math.atan2(sunY - centerY, sunX - centerX);

            const xCenterOffset = Math.cos(angle) * (CENTER_RADIUS + CENTER_MARGIN);
            const yCenterOffset = Math.sin(angle) * (CENTER_RADIUS + CENTER_MARGIN);
            const xOffset = Math.cos(angle) * (SUN_RADIUS + SUN_MARGIN);
            const yOffset = Math.sin(angle) * (SUN_RADIUS + SUN_MARGIN);

            ctx.beginPath();
            ctx.moveTo(centerX + xCenterOffset, centerY + yCenterOffset);
            ctx.lineTo(sunX - xOffset, sunY - yOffset);
            ctx.stroke();

            if (isNight) {
                return;
            }

            // Draw sun rays
            const numRays = 12;
            const rayLength = SUN_RAY_LENGTH;
            for (let i = 0; i < numRays; i++) {
                const rayAngle = (i * 2 * Math.PI) / numRays;
                const rayXStart = sunX + Math.cos(rayAngle) * SUN_RADIUS;
                const rayYStart = sunY + Math.sin(rayAngle) * SUN_RADIUS;
                const rayXEnd = sunX + Math.cos(rayAngle) * (SUN_RADIUS + rayLength);
                const rayYEnd = sunY + Math.sin(rayAngle) * (SUN_RADIUS + rayLength);

                ctx.beginPath();
                ctx.moveTo(rayXStart, rayYStart);
                ctx.lineTo(rayXEnd, rayYEnd);
                ctx.stroke();
            }
        };

        const updateCastShadow = () => {
            const dx = sunX - centerX;
            const dy = sunY - centerY;
            const distance = Math.sqrt(dx * dx + dy * dy);

            // Shadow properties
            const shadowAngle = Math.atan2(dy, dx) + Math.PI;
            const shadowLength = distance * 0.8;
            const shadowOpacity = Math.max(0, 1 - distance / RADIUS);
            if (shadowOpacity === 0) {
                return;
            }
            const shadowBlur = 10 + distance * 0.5;
            const shadowX = centerX + (Math.cos(shadowAngle) * shadowLength) / 2;
            const shadowY = centerY + (Math.sin(shadowAngle) * shadowLength) / 2;

            ctx.save();
            ctx.translate(shadowX, shadowY);
            ctx.rotate(shadowAngle);
            ctx.globalAlpha = shadowOpacity;
            ctx.fillStyle = "rgba(0,0,0,0.4)";
            ctx.shadowColor = "rgba(0,0,0,0.3)";
            ctx.shadowBlur = shadowBlur;
            ctx.beginPath();
            ctx.ellipse(0, 0, shadowLength, 6, 0, 0, 2 * Math.PI);
            ctx.fill();
            ctx.restore();
            ctx.globalAlpha = 1;
        };

        const update = () => {
            if (!sun) return;
            updateCanvas();
            const normalizedPosition: Vec2 = [(sunX - centerX) / RADIUS, (sunY - centerY) / RADIUS];

            sun.global_transform.eulerOrientation = sunPositionToEuler(normalizedPosition);
        };

        const onMouseDown = (event: PointerEvent) => {
            isMouseDown = true;
            event.stopPropagation();
            // Keep receiving the moves when the pointer leaves the canvas, so the sun can be dragged to its furthest.
            canvas.setPointerCapture(event.pointerId);
            showGrabbing();
            requestAnimationFrame(update);

            canvas.addEventListener("pointerup", onMouseUp);
            canvas.addEventListener("pointermove", onMouseMove);
            canvas.addEventListener("pointerleave", onMouseLeave);
        };

        const onMouseUp = (event: PointerEvent) => {
            event.preventDefault();
            event.stopPropagation();
            if (!isMouseDown) return;
            isMouseDown = false;
            updateSunPosition({
                x: event.offsetX,
                y: event.offsetY,
            });
            hideGrabbing();
            requestAnimationFrame(update);

            canvas.removeEventListener("pointerup", onMouseUp);
            canvas.removeEventListener("pointermove", onMouseMove);
            canvas.removeEventListener("pointerleave", onMouseLeave);
        };

        const onMouseMove = (event: PointerEvent) => {
            event.preventDefault();
            event.stopPropagation();
            updateLightHintPosition({ x: event.offsetX, y: event.offsetY });

            if (!isMouseDown) return;
            updateSunPosition({
                x: event.offsetX,
                y: event.offsetY,
            });

            requestAnimationFrame(update);
        };

        const onMouseLeave = (event: PointerEvent) => {
            event.stopPropagation();
            updateLightHintPosition({ x: -100, y: -100 });
        };

        requestAnimationFrame(updateCanvas);

        canvas.addEventListener("pointerdown", onMouseDown);

        sun.addEventListener("on-entity-updated", onSunEntityUpdated);

        return () => {
            sun.removeEventListener("on-entity-updated", onSunEntityUpdated);
            canvas.removeEventListener("pointerdown", onMouseDown);
            canvas.removeEventListener("pointerup", onMouseUp);
            canvas.removeEventListener("pointermove", onMouseMove);
            canvas.removeEventListener("pointerleave", onMouseLeave);
        };
    }, [sun, hasShadows]);

    //--------------------------------------------------------------------------
    return (
        <div className={`${styles.container} livelink-react-ui-component`}>
            <div style={containerStyle}>
                <div style={{ opacity: sun ? 1 : 0 }}>
                    <MovingLightHint ref={movingLightHintRef} />
                    <NightBand />
                    <CircleShadow />
                    <canvas width={CANVAS_SIZE_PX} height={CANVAS_SIZE_PX} ref={bgCanvasRef} style={canvasStyle} />
                    {hasCardinalPoints && <CardinalPoints northAngle={northAngle} />}
                    <canvas width={CANVAS_SIZE_PX} height={CANVAS_SIZE_PX} ref={sunCanvasRef} style={canvasStyle} />
                </div>
                {!sun && <Skeleton />}
            </div>
            {sun && hasShadowToggle && (
                <ShadowCheckbox isDisabled={false} isChecked={hasShadows} onChange={onToggleShadows} />
            )}
        </div>
    );
};

//------------------------------------------------------------------------------
const ShadowCheckbox = ({
    isDisabled,
    isChecked,
    onChange,
}: {
    isDisabled: boolean;
    isChecked: boolean;
    onChange: () => void;
}) => {
    return (
        <Checkbox size="xs" isDisabled={isDisabled} isChecked={isChecked} onChange={onChange}>
            Shadows
        </Checkbox>
    );
};

//------------------------------------------------------------------------------
const CircleShadow = () => {
    return <div className={styles.circleShadow} role="presentation" />;
};

//------------------------------------------------------------------------------
const NightBand = () => {
    return (
        <div
            className={styles.nightBand}
            style={{ width: `${(RADIUS + NIGHT_BAND_WIDTH) * 2 + 1}px`, borderWidth: `${NIGHT_BAND_WIDTH}px` }}
            role="presentation"
        />
    );
};

//------------------------------------------------------------------------------
const CARDINAL_POINTS = [
    { label: "N", offset: 0 },
    { label: "E", offset: 90 },
    { label: "S", offset: 180 },
    { label: "W", offset: 270 },
] as const;

//------------------------------------------------------------------------------
const CardinalPoints = ({ northAngle }: { northAngle: number }) => {
    return (
        <>
            {CARDINAL_POINTS.map(({ label, offset }) => {
                const angle = ((northAngle + offset) * Math.PI) / 180;
                return (
                    <span
                        key={label}
                        className={`${styles.cardinalPoint} ${label === "N" ? styles.north : ""}`}
                        style={{
                            left: `${CANVAS_SIZE / 2 + Math.sin(angle) * CARDINAL_POINTS_RADIUS}px`,
                            top: `${CANVAS_SIZE / 2 - Math.cos(angle) * CARDINAL_POINTS_RADIUS}px`,
                        }}
                        aria-hidden
                    >
                        {label}
                    </span>
                );
            })}
        </>
    );
};

//------------------------------------------------------------------------------
const MovingLightHint = forwardRef<HTMLDivElement, {}>((_, ref) => {
    return <div ref={ref} className={styles.movingLightHint} role="presentation" />;
});

//--------------------------------------------------------------------------
const Skeleton = () => {
    return (
        <div
            className={styles.skeleton}
            style={{
                width: `${RADIUS * 2}px`,
                margin: `${(CANVAS_SIZE - RADIUS * 2) / 2}px`,
            }}
        >
            <FaRegSun className={styles.icon} />
        </div>
    );
};

//------------------------------------------------------------------------------
/**
 * Euler angles of the sun light from its position in the picker.
 *
 * The position is normalized so that the horizon circle has a radius of 1: the sun is at the zenith in the center,
 * on the horizon at a distance of 1 and below the horizon beyond.
 */
const sunPositionToEuler = (sunPosition: Vec2): Vec3 => {
    const [sunX, sunY] = sunPosition;
    const distance = Math.sqrt(sunX * sunX + sunY * sunY);
    const yaw = distance === 0 ? 0 : Math.atan2(sunX, sunY);
    const pitch_degrees = (distance - 1) * 90;
    const yaw_degrees = (yaw * 180) / Math.PI;
    return [pitch_degrees, yaw_degrees, 0];
};

//------------------------------------------------------------------------------
/**
 * Position of the sun in the picker from the euler angles of the sun light, normalized as in `sunPositionToEuler`.
 *
 * The position is read from the direction the light comes from, so any euler angles describing the same orientation
 * give the same position.
 */
const eulerToSunPosition = (euler: Vec3): Vec2 => {
    // The light shines along its -Z axis, rotated by Z * Y * X.
    const [x, y, z] = euler.map(degrees => (degrees * Math.PI) / 180);
    const [cx, sx] = [Math.cos(x), Math.sin(x)];
    const [cy, sy] = [Math.cos(y), Math.sin(y)];
    const [cz, sz] = [Math.cos(z), Math.sin(z)];

    // Direction towards the sun.
    const toSunX = cx * sy * cz + sx * sz;
    const toSunY = cx * sy * sz - sx * cz;
    const toSunZ = cx * cy;

    const elevation = Math.asin(Math.max(-1, Math.min(toSunY, 1)));
    const distance = Math.min(1 - elevation / (Math.PI / 2), MAX_SUN_DISTANCE);
    const horizontalLength = Math.hypot(toSunX, toSunZ);
    if (horizontalLength < 1e-6) {
        return [0, 0];
    }

    return [(toSunX / horizontalLength) * distance, (toSunZ / horizontalLength) * distance];
};
