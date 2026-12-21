//------------------------------------------------------------------------------
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Swiper, SwiperSlide } from "swiper/react";
import type { Swiper as SwiperType } from "swiper";
import { RiTriangleFill } from "react-icons/ri";
import { CameraController, default_speed_kmh } from "@3dverse/livelink";
import { useSceneInfo } from "@3dverse/livelink-react";

//------------------------------------------------------------------------------
import { Icon } from "../../components-common";
import styles from "./style.module.css";
import { DEFAULT_SPEEDS, computeDiagonalKm, generateSpeeds } from "./speeds";

//------------------------------------------------------------------------------
//------------------------------------------------------------------------------
export const CameraSpeedSlider = ({
    cameraController,
    defaultSpeed,
    orientation = "vertical",
    label,
    onChange,
}: {
    cameraController?: CameraController;
    defaultSpeed?: number;
    orientation?: "vertical" | "horizontal";
    label?: string;
    onChange?: (speed: number) => void;
}) => {
    //--------------------------------------------------------------------------
    const [initialSlide, setInitialSlide] = useState(0);
    const swiperRef = useRef<SwiperType | null>(null);
    const defaultApplied = useRef(false);
    const { sceneInfo } = useSceneInfo();
    const speeds = useMemo(
        () => (sceneInfo?.aabb ? generateSpeeds(computeDiagonalKm(sceneInfo.aabb)) : DEFAULT_SPEEDS),
        [sceneInfo],
    );

    //--------------------------------------------------------------------------
    const handleSlideChange = (event: any) => {
        const speed = speeds[event.activeIndex];
        onChange?.(speed);

        if (cameraController) {
            cameraController.speed_kmh = speed;
        }
    };

    //--------------------------------------------------------------------------
    useEffect(() => {
        if (!cameraController) {
            console.warn("CameraController is not provided");
        }
        // `defaultSpeed` is an initial value. Once it has been applied the slider follows the controller, so
        // the scene-derived speeds replacing the placeholder list keeps the speed the user picked.
        const initialSpeed = defaultApplied.current
            ? (cameraController?.speed_kmh ?? default_speed_kmh)
            : (defaultSpeed ?? cameraController?.speed_kmh ?? default_speed_kmh);
        defaultApplied.current = true;

        const index = speeds.findIndex(v => v >= initialSpeed);
        const newInitialSlide = index === -1 ? speeds.length - 1 : index;
        setInitialSlide(newInitialSlide);

        // The speed is snapped to the nearest step the scene allows, and `slideTo` reports nothing when the
        // slide does not move, so the controller is told what the slider ends up showing.
        if (cameraController) {
            cameraController.speed_kmh = speeds[newInitialSlide];
        }
    }, [cameraController, speeds]);

    //--------------------------------------------------------------------------
    useEffect(() => {
        if (swiperRef.current && swiperRef.current.activeIndex !== initialSlide) {
            swiperRef.current.slideTo(initialSlide);
        }
    }, [initialSlide]);

    //--------------------------------------------------------------------------
    useEffect(() => {
        // Swiper doesn't recompute its slide grid on its own when the number of
        // slides changes after mount (e.g. once the scene-derived speeds replace
        // the DEFAULT_SPEEDS fallback) — without this, slides overlap and the far
        // end of the range becomes unreachable.
        swiperRef.current?.update();
    }, [speeds]);

    //--------------------------------------------------------------------------
    return (
        <div
            className={`${styles.container} ${orientation === "horizontal" ? styles.horizontal : ""} livelink-react-ui-component`}
        >
            <div className={styles.growContainer}>
                <div className={styles.headerRow}>
                    <Icon as={RiTriangleFill} className={styles.icon} />
                    <p className={styles.unit}>km/h</p>
                </div>

                <div className={styles.swiperHost}>
                    <Swiper
                        onSwiper={swiper => (swiperRef.current = swiper)}
                        onSlideChange={handleSlideChange}
                        loop={false}
                        direction={orientation === "vertical" ? "vertical" : "horizontal"}
                        initialSlide={initialSlide}
                        touchEventsTarget="container"
                        grabCursor
                        mousewheel
                        slidesPerView="auto"
                        freeMode
                        centeredSlides
                        slideToClickedSlide
                        className={styles.swiper}
                    >
                        {speeds.map(v => (
                            <SwiperSlide className={styles.slide} key={v}>
                                <span className={styles.slideRule} />
                                {v}
                            </SwiperSlide>
                        ))}
                    </Swiper>
                </div>
            </div>
            {label && <p className={styles.label}>{label}</p>}
        </div>
    );
};
