import type { TickKind } from "./options";

//------------------------------------------------------------------------------
const EPSILON = 1e-6;
const FULL_TURN = 360;
const MIN_ROTATION_STEP = 1;

//------------------------------------------------------------------------------
/**
 * Graduations around a rotation ring, in degrees from where the drag started: every snapping step,
 * or every `step` without snapping.
 */
export function getRotationTicks({
    snap_degrees,
    step,
    medium_every,
    major_every,
}: {
    snap_degrees: number | null;
    step: number;
    medium_every: number;
    major_every: number;
}): Array<{ degrees: number; kind: TickKind }> {
    const spacing = Math.max(snap_degrees && snap_degrees > 0 ? snap_degrees : step, MIN_ROTATION_STEP);
    const ticks: Array<{ degrees: number; kind: TickKind }> = [];
    for (let index = 0; index * spacing < FULL_TURN - EPSILON; index++) {
        const degrees = index * spacing;
        const kind = isMultiple(degrees, major_every)
            ? "major"
            : isMultiple(degrees, medium_every)
              ? "medium"
              : "minor";
        ticks.push({ degrees, kind });
    }
    return ticks;
}

//------------------------------------------------------------------------------
/**
 * Graduations along a moved axis, as offsets from where the drag started: every snapping step, or
 * every round step giving `ticks_per_unit` ticks per gizmo unit. Every `major_every` tick is major,
 * or every whole meter when snapping to fractions of a meter.
 */
export function getTranslationTicks({
    snap_step,
    unit,
    ticks_per_unit,
    count,
    major_every,
}: {
    snap_step: number | null;
    /** World size of one gizmo unit. */
    unit: number;
    ticks_per_unit: number;
    count: number;
    major_every: number;
}): Array<{ offset: number; kind: TickKind }> {
    const { step, major } = getLatticeStep({ snap_step, unit, per_unit: ticks_per_unit, major_every });
    const ticks: Array<{ offset: number; kind: TickKind }> = [];
    for (let index = -count; index <= count; index++) {
        if (index !== 0) {
            ticks.push({ offset: index * step, kind: index % major === 0 ? "major" : "minor" });
        }
    }
    return ticks;
}

//------------------------------------------------------------------------------
/**
 * The spacing of graduations and how often one is major: the snapping step, or a round step giving
 * `per_unit` per gizmo unit. When snapping to fractions of a meter, whole meters are major.
 */
export function getLatticeStep({
    snap_step,
    unit,
    per_unit,
    major_every,
}: {
    snap_step: number | null;
    unit: number;
    per_unit: number;
    major_every: number;
}): { step: number; major: number } {
    const snap = snap_step && snap_step > 0 ? snap_step : null;
    const step = snap ?? getRoundStep(unit / per_unit);
    const major = snap && snap < 1 && isMultiple(1, snap) ? Math.round(1 / snap) : major_every;
    return { step, major };
}

//------------------------------------------------------------------------------
/**
 * The round number (1, 2 or 5 times a power of ten) closest to a value.
 */
export function getRoundStep(value: number): number {
    if (!(value > 0)) {
        return 1;
    }
    const power = 10 ** Math.floor(Math.log10(value));
    const mantissa = value / power;
    return (mantissa < 1.5 ? 1 : mantissa < 3.5 ? 2 : mantissa < 7.5 ? 5 : 10) * power;
}

//------------------------------------------------------------------------------
function isMultiple(value: number, step: number): boolean {
    const ratio = value / step;
    return Math.abs(ratio - Math.round(ratio)) < EPSILON;
}
