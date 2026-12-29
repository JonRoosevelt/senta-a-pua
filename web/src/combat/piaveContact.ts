import { localPoint, segmentBoxT } from '../core/math.ts';
import type { Vec3 } from '../core/state.ts';
import { BOMB_CONFIG, TARGETS_CONFIG, TRAIN_CONFIG, WEAPONS_CONFIG } from './config.ts';
import { HINGE_Y, NORTH_END, piaveCarPose, RAIL_POINTS, SOUTH_END, tippedSpan } from './railPath.ts';
import type { CombatState, TrainCarState } from './targets.ts';

export function carContactT(
  combat: CombatState, down: boolean, car: TrainCarState, p0: Vec3, p1: Vec3, bomb = false,
): number {
  // Reject distant rounds before sampling two track tangents. Includes the 2.2 m hinge shift.
  if (Math.min(p0.z, p1.z) > Math.max(car.pos.z, car.prevPos.z) + 15 ||
      Math.max(p0.z, p1.z) < Math.min(car.pos.z, car.prevPos.z) - 15 ||
      Math.min(p0.x, p1.x) > Math.max(car.pos.x, car.prevPos.x) + 15 ||
      Math.max(p0.x, p1.x) < Math.min(car.pos.x, car.prevPos.x) - 15) return Infinity;
  const from = piaveCarPose(car, combat, down, 0);
  const to = piaveCarPose(car, combat, down);
  const a = localPoint(p0, from, from.headingRad, from.pitchRad);
  const b = localPoint(p1, to, to.headingRad, to.pitchRad);
  const pad = bomb ? BOMB_CONFIG.radius : WEAPONS_CONFIG.bulletRadius;
  // Rounds must pass between the buffer faces even in the 60 cm lead coupling.
  const end = bomb ? pad : 0;
  let best = Infinity;
  function box(width: number, bottom: number, top: number, rear: number, front: number, margin: number = pad, x = 0) {
    const half = width + margin;
    best = Math.min(best, segmentBoxT(a, b, x - half, x + half, bottom - margin, top + margin, rear - end, front + end));
  }
  const engine = car.kind === 'loco';
  if (engine) {
    box(1.675, 0.1, 4.77, -2.34, 0.52);
    box(1.55, 0, 2.08, 0.52, 8.38);
    box(1.13, 1.94, 4.15, 0.52, 8.39);
    box(1.26, 1.3, 1.92, 8.38, 8.72, end);
    box(0.42, 4, 4.89, 6.73, 7.57, end);
    box(0.5, 4, 4.44, 1.62, 2.6, end);
    box(0.66, 4, 4.61, 3.93, 5.25, end);
    box(1.565, 1, 3.62, -8.69, -2.55, end);
    box(1.42, 3.3, 4.1, -8.6, -2.6, end);
    box(1.23, 0, 1, -8.2, -3.03);
  } else {
    box(1.882, 1.15, 4.68, -6.64, 6.64);
    box(1.882, 4.1, 4.68, -6.79, 6.79, end);
    for (const z of [-4.62, 4.62]) box(1.32, 0, 1.16, z - 0.6, z + 0.6);
  }
  const length = engine ? TRAIN_CONFIG.locoVisualHalfLength : TRAIN_CONFIG.boxcarVisualHalfLength;
  for (const side of [-1, 1]) {
    const face = side * length;
    const beam = face - side * 0.47;
    box(1.56, 0.835, 1.295, beam - 0.12, beam + 0.12, end);
    for (const x of [-1.1, 1.1]) {
      box(0.262, 0.798, 1.322, Math.min(face, face - side * 0.38), Math.max(face, face - side * 0.38), end, x);
    }
  }
  return best;
}

export function deckContactT(combat: CombatState, down: boolean, p0: Vec3, p1: Vec3): number {
  const { bridgePos, deckHalfWidth, deckHalfLength, deckHitY } = TARGETS_CONFIG;
  const left = bridgePos.x - deckHalfWidth, right = bridgePos.x + deckHalfWidth;
  const start = bridgePos.z - deckHalfLength, end = bridgePos.z + deckHalfLength;
  function flat(lo: number, hi: number) {
    return segmentBoxT(p0, p1, left, right, -Infinity, deckHitY, lo, hi);
  }
  if (!down) return flat(start, end);
  function spanContact(lo: number, hi: number) {
    const span = tippedSpan((lo + hi) / 2, combat, down);
    if (!span) return flat(lo, hi);
    const origin = { x: 0, y: HINGE_Y, z: span.z };
    return segmentBoxT(localPoint(p0, origin, 0, span.pitch), localPoint(p1, origin, 0, span.pitch),
      left, right, -Infinity, deckHitY - HINGE_Y, lo - span.z, hi - span.z);
  }
  return Math.min(flat(start, SOUTH_END.z), spanContact(SOUTH_END.z, RAIL_POINTS.bridgeGapStartZ),
    spanContact(RAIL_POINTS.bridgeGapEndZ, NORTH_END.z), flat(NORTH_END.z, end));
}
