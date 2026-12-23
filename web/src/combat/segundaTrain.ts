import { lerp, segmentSphereHit } from '../core/math.ts';
import type { Vec3 } from '../core/state.ts';
import { WEAPONS_CONFIG } from './config.ts';
import { segundaRailPoseAt, segundaWestRailPoseAt } from './segundaRail.ts';

export const SEGUNDA_TRAIN = {
  startS: 480,
  escapeS: 1850,
  searchHoldS: 930,
  cruiseSpeed: 14,
  engineHealth: 30,
  brakeTimeSec: 4.5,
  restBeforeClearanceSec: 0.35,
  cars: [
    { id: 'loco', kind: 'engine', offset: 0, halfLength: 9.2 },
    { id: 'wagon_1', kind: 'wagon', offset: 18.5, halfLength: 7 },
    { id: 'wagon_2', kind: 'wagon', offset: 34.5, halfLength: 7 },
    { id: 'wagon_3', kind: 'wagon', offset: 50.5, halfLength: 7 },
  ],
  maxCompressionRatio: 0.03,
  hitCenterY: 2.5,
  hitHalfWidth: 2.2,
  hitHalfHeight: 2.5,
} as const;

export const SEGUNDA_WEST_TRAIN = { startS: 0, escapeS: 1540, searchHoldS: 560 } as const;

export type SegundaTrainId = 'opening' | 'west';
export type SegundaCar = (typeof SEGUNDA_TRAIN.cars)[number];

export function segundaCarPoseAt(car: SegundaCar, headS: number, compression = 0, trainId: SegundaTrainId = 'opening') {
  const s = headS - car.offset * (1 - compression * SEGUNDA_TRAIN.maxCompressionRatio);
  const pose = trainId === 'west' ? segundaWestRailPoseAt(s) : segundaRailPoseAt(s);
  return { s, ...pose };
}

export function segundaCarHitCenter(
  car: SegundaCar,
  headS: number,
  compression: number,
  trainId: SegundaTrainId = 'opening',
): Vec3 {
  const { x, y, z } = segundaCarPoseAt(car, headS, compression, trainId);
  return { x, y: y + SEGUNDA_TRAIN.hitCenterY, z };
}

const OPEN_WAGON_BOXES = [
  { x: 2.1, y: 0.875, z: 7, cy: 0.875, cz: 0 },
  { x: 2, y: 0.18, z: 0.14, cy: 1.79, cz: -6.83 },
  { x: 2, y: 0.18, z: 0.14, cy: 1.79, cz: 6.83 },
] as const;

function openWagonContact(from: Vec3, to: Vec3, pad: number): number {
  let nearest = Infinity;
  for (const box of OPEN_WAGON_BOXES) {
    const center = { x: 0, y: box.cy, z: box.cz };
    let entry = 0;
    let exit = 1;
    for (const axis of ['x', 'y', 'z'] as const) {
      const start = from[axis] - center[axis];
      const delta = to[axis] - from[axis];
      const half = box[axis] + pad;
      if (Math.abs(delta) < 1e-9) {
        if (Math.abs(start) > half) exit = -1;
        continue;
      }
      const a = (-half - start) / delta;
      const b = (half - start) / delta;
      entry = Math.max(entry, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
    }
    if (entry <= exit) nearest = Math.min(nearest, entry);
  }
  return nearest;
}

export function sweepSegundaTrain(
  from: Vec3,
  to: Vec3,
  previousHeadS: number,
  headS: number,
  previousCompression: number,
  compression: number,
  trainId: SegundaTrainId = 'opening',
  openRear = false,
  pad: number = WEAPONS_CONFIG.bulletRadius,
) {
  let nearest: { car: SegundaCar; t: number; pos: Vec3 } | null = null;
  for (const car of SEGUNDA_TRAIN.cars) {
    const pose = segundaCarPoseAt(car, headS, compression, trainId);
    const previous = segundaCarPoseAt(car, previousHeadS, previousCompression, trainId);
    const local = (point: Vec3, center: typeof pose): Vec3 => {
      const cos = Math.cos(center.headingRad);
      const sin = Math.sin(center.headingRad);
      const dx = point.x - center.x;
      const dz = point.z - center.z;
      return { x: dx * cos - dz * sin, y: point.y - center.y, z: dx * sin + dz * cos };
    };
    const a = local(from, openRear ? previous : { ...previous, headingRad: pose.headingRad });
    const b = local(to, pose);
    let t: number;
    if (openRear && car.id === 'wagon_3') {
      t = openWagonContact(a, b, pad);
    } else {
      const normalized = (point: Vec3): Vec3 => ({
        x: point.x / (SEGUNDA_TRAIN.hitHalfWidth + pad),
        y: (point.y - SEGUNDA_TRAIN.hitCenterY) / (SEGUNDA_TRAIN.hitHalfHeight + pad),
        z: point.z / (car.halfLength + pad),
      });
      const hit = segmentSphereHit(normalized(a), normalized(b), { x: 0, y: 0, z: 0 }, 1);
      t = hit.hit ? hit.t : Infinity;
    }
    if (t > 1 || (nearest && nearest.t <= t)) continue;
    nearest = {
      car,
      t,
      pos: { x: lerp(from.x, to.x, t), y: lerp(from.y, to.y, t), z: lerp(from.z, to.z, t) },
    };
  }
  return nearest;
}
