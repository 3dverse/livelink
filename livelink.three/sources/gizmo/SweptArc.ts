import * as THREE from "three";

import type { GizmoControls } from "./controls";
import type { GizmoColors } from "./options";
import { getAxisColor, getGizmoUnit, getWorldRotationAxis, RING_RADIUS, VIEW_RING_RADIUS } from "./space";

//------------------------------------------------------------------------------
const ARC_SEGMENTS = 64;
const MIN_ANGLE = 1e-6;
const EPSILON_SQUARED = 1e-12;

/**
 * Drawn under the graduations, over the gizmo's own handles.
 */
const ARC_RENDER_ORDER = 1000;

//------------------------------------------------------------------------------
/**
 * A filled circular sector showing the angle swept by the current rotation.
 */
export class SweptArc {
    readonly mesh: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;

    constructor() {
        this.mesh = new THREE.Mesh(
            new THREE.CircleGeometry(1, 2, 0, 0),
            new THREE.MeshBasicMaterial({
                transparent: true,
                side: THREE.DoubleSide,
                depthTest: false,
                depthWrite: false,
            }),
        );
        this.mesh.renderOrder = ARC_RENDER_ORDER;
        this.mesh.matrixAutoUpdate = false;
        this.mesh.visible = false;
    }

    /**
     * Draws the sector from where the drag started, around the rotation axis, over the angle rotated
     * so far, at the radius of the gizmo rings.
     */
    update({
        controls,
        camera,
        colors,
        opacity,
    }: {
        controls: GizmoControls;
        camera: Readonly<THREE.Camera>;
        colors: GizmoColors;
        opacity: number;
    }): void {
        const angle = controls.rotationAngle;
        const center = controls.worldPositionStart;
        const axis = getWorldRotationAxis({ controls, camera });

        // Sector basis: from the start direction, sweeping toward axis × start.
        const from = axis ? controls.pointStart.clone().projectOnPlane(axis) : null;
        if (!axis || !from || from.lengthSq() < EPSILON_SQUARED || Math.abs(angle) < MIN_ANGLE) {
            this.hide();
            return;
        }
        from.normalize();
        const sign = angle < 0 ? -1 : 1;
        const toward = new THREE.Vector3().crossVectors(axis, from).multiplyScalar(sign);
        const normal = axis.clone().multiplyScalar(sign);

        const unit = getGizmoUnit({ center, camera, size: controls.size });
        const radius = (controls.axis === "E" ? VIEW_RING_RADIUS : RING_RADIUS) * unit;

        this.mesh.geometry.dispose();
        this.mesh.geometry = new THREE.CircleGeometry(radius, ARC_SEGMENTS, 0, Math.min(Math.abs(angle), Math.PI * 2));
        this.mesh.material.color.copy(getAxisColor({ axis: controls.axis, colors }));
        this.mesh.material.opacity = opacity;
        this.mesh.matrix.makeBasis(from, toward, normal).setPosition(center);
        this.mesh.matrixWorldNeedsUpdate = true;
        this.mesh.visible = true;
    }

    hide(): void {
        this.mesh.visible = false;
    }

    dispose(): void {
        this.mesh.geometry.dispose();
        this.mesh.material.dispose();
    }
}
