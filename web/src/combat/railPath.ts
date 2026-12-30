import type { Vec3 } from '../core/state.ts';
import type { CombatState, TrainCarState } from './targets.ts';
import { WORLD_CONFIG } from '../core/config.ts';

export const RAIL_ESCAPE_Z = 3800;

const BRIDGE_X = WORLD_CONFIG.landmarks.piaveBridgePos.x;
const RAIL_Y = 16.4;
const SOUTH_X = -700;
const Z_MIN = -3550;
const Z_MAX = 5900;
const SAMPLE_STEP_Z = 1;
const PATH_STEP_S = 10;

const BRIDGE_Z = WORLD_CONFIG.landmarks.piaveBridgePos.z;

function smoothstep01(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function riverCenterZ(x: number): number {
  return (
    BRIDGE_Z +
    Math.sin((x - 80) * 0.00085) * 185 +
    Math.cos((x - 80) * 0.00032) * 75 -
    75
  );
}

// Same pure formula as samplePoValleyHeight in world/poValley.ts (kept dependency-free here).
function terrainHeight(x: number, z: number): number {
  const dxRunway = Math.max(0, Math.abs(x) - 180);
  const dzRunway = z < -860 ? -860 - z : z > 240 ? z - 240 : 0;
  const distRunway = Math.hypot(dxRunway, dzRunway);
  const runwayMask = smoothstep01(distRunway / 320);

  const riverZ = riverCenterZ(x);
  const riverMask = smoothstep01((Math.abs(z - riverZ) - 130) / 250);

  const valleyFlatMask = smoothstep01((Math.abs(x) - 380) / 1220);
  const lowRoll =
    Math.sin(x * 0.0017 + 0.4) * Math.cos(z * 0.0014) * 14 +
    Math.sin((x + z) * 0.0031) * 6;
  const foothills =
    Math.max(0, Math.abs(x) - 1150) * 0.032 * (0.65 + 0.35 * Math.sin(z * 0.0023));
  const northernRise =
    Math.max(0, z - 3050) * 0.045 * (0.6 + 0.4 * Math.cos(x * 0.0019));

  return (lowRoll * valleyFlatMask + foothills + northernRise) * runwayMask * riverMask;
}

const BEND_START_Z = 1150;
const BEND_LENGTH = 750;
const ARC_START_Z = 1800;
const joinT = (ARC_START_Z - BEND_START_Z) / BEND_LENGTH;
const joinSlope = (BRIDGE_X - SOUTH_X) * 6 * joinT * (1 - joinT) / BEND_LENGTH;
const joinGap = (BRIDGE_X - SOUTH_X) * (1 - smoothstep01(joinT));
// The circle must be tangent to both the incoming bend and the bridge axis.
const radius = joinGap / (1 - 1 / Math.hypot(1, joinSlope));
const arcEndZ = ARC_START_Z + (radius - joinGap) * joinSlope;

export function railXAtZ(z: number): number {
  if (z <= BEND_START_Z) return SOUTH_X;
  if (z < ARC_START_Z) {
    return lerp(SOUTH_X, BRIDGE_X, smoothstep01((z - BEND_START_Z) / BEND_LENGTH));
  }
  if (z >= arcEndZ) return BRIDGE_X;
  return BRIDGE_X - radius + Math.sqrt(radius * radius - (arcEndZ - z) ** 2);
}

export const SOUTH_GRADE_Z = 1760;
const SOUTH_CREST_Z = 1974;

function southGradeWeight(z: number): number {
  const t = (z - SOUTH_GRADE_Z) / (SOUTH_CREST_Z - SOUTH_GRADE_Z);
  return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2;
}

export function railYAtZ(z: number, x: number): number {
  if (z < SOUTH_GRADE_Z) return terrainHeight(x, z) + 0.8;
  if (z < SOUTH_CREST_Z) return lerp(terrainHeight(x, z) + 0.8, RAIL_Y, southGradeWeight(z));
  if (z <= 2926) return RAIL_Y;
  const ground = terrainHeight(BRIDGE_X, z) + 1.1;
  if (z < 3250) return lerp(RAIL_Y, ground, smoothstep01((z - 2926) / 324));
  return ground;
}

export interface RailSample {
  s: number;
  x: number;
  y: number;
  z: number;
  headingRad: number;
}

const zCount = Math.round((Z_MAX - Z_MIN) / SAMPLE_STEP_Z) + 1;
const zSamples = new Float64Array(zCount);
const sAtZSamples = new Float64Array(zCount);

{
  let prevX = railXAtZ(Z_MIN);
  let prevY = railYAtZ(Z_MIN, prevX);
  let prevZ = Z_MIN;
  let acc = 0;
  zSamples[0] = Z_MIN;
  sAtZSamples[0] = 0;
  for (let i = 1; i < zCount; i += 1) {
    const z = Z_MIN + i * SAMPLE_STEP_Z;
    const x = railXAtZ(z);
    const y = railYAtZ(z, x);
    acc += Math.hypot(x - prevX, y - prevY, z - prevZ);
    zSamples[i] = z;
    sAtZSamples[i] = acc;
    prevX = x;
    prevY = y;
    prevZ = z;
  }
}

function headingAtZ(z: number): number {
  const eps = 0.25;
  const z0 = Math.max(Z_MIN, z - eps);
  const z1 = Math.min(Z_MAX, z + eps);
  const dx = railXAtZ(z1) - railXAtZ(z0);
  const dz = z1 - z0;
  return Math.atan2(dx, dz);
}

function zAtSamples(s: number): number {
  const total = sAtZSamples[zCount - 1]!;
  const clamped = Math.max(0, Math.min(total, s));
  let lo = 0;
  let hi = zCount - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (sAtZSamples[mid]! <= clamped) lo = mid;
    else hi = mid;
  }
  const s0 = sAtZSamples[lo]!;
  const s1 = sAtZSamples[hi]!;
  const t = s1 > s0 ? (clamped - s0) / (s1 - s0) : 0;
  return lerp(zSamples[lo]!, zSamples[hi]!, t);
}

export function sAtZ(z: number): number {
  if (z <= Z_MIN) return 0;
  if (z >= Z_MAX) return sAtZSamples[zCount - 1]!;
  const f = (z - Z_MIN) / SAMPLE_STEP_Z;
  const lo = Math.floor(f);
  const hi = Math.min(zCount - 1, lo + 1);
  const t = f - lo;
  return lerp(sAtZSamples[lo]!, sAtZSamples[hi]!, t);
}

function sampleAtS(s: number): RailSample {
  const z = zAtSamples(s);
  const x = railXAtZ(z);
  const y = railYAtZ(z, x);
  return { s, x, y, z, headingRad: headingAtZ(z) };
}

function buildRailPath(): RailSample[] {
  const total = sAtZSamples[zCount - 1]!;
  const out: RailSample[] = [];
  for (let s = 0; s < total; s += PATH_STEP_S) out.push(sampleAtS(s));
  out.push(sampleAtS(total));
  return out;
}

export const RAIL_PATH: ReadonlyArray<RailSample> = buildRailPath();
export const railLength = RAIL_PATH[RAIL_PATH.length - 1]!.s;

export function railPoseAt(s: number): { x: number; y: number; z: number; headingRad: number } {
  const clamped = Math.max(0, Math.min(railLength, s));
  let lo = 0;
  let hi = RAIL_PATH.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (RAIL_PATH[mid]!.s <= clamped) lo = mid;
    else hi = mid;
  }
  const a = RAIL_PATH[lo]!;
  const b = RAIL_PATH[hi]!;
  if (a === b || b.s <= a.s) {
    return { x: a.x, y: a.y, z: a.z, headingRad: a.headingRad };
  }
  const t = (clamped - a.s) / (b.s - a.s);
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    z: lerp(a.z, b.z, t),
    headingRad: lerp(a.headingRad, b.headingRad, t),
  };
}

export const RAIL_POINTS = {
  straightSouthZ: SOUTH_CREST_Z,
  straightNorthZ: 2926,
  deckStartZ: 2280,
  deckEndZ: 2620,
  bridgeGapStartZ: BRIDGE_Z - 80,
  bridgeGapEndZ: BRIDGE_Z + 80,
} as const;

const RAIL_DECK_OFFSET = RAIL_Y - 15.16;
export const SOUTH_END = { z: 2290, pitch: 0.235 };
export const NORTH_END = { z: 2610, pitch: -0.235 };
export const HINGE_Y = 15.08;

export function tippedSpan(z: number, combat: CombatState, down: boolean) {
  if (!down) return;
  if (z >= SOUTH_END.z && z <= RAIL_POINTS.bridgeGapStartZ && combat.pillars[0]!.destroyed) return SOUTH_END;
  if (z >= RAIL_POINTS.bridgeGapEndZ && z <= NORTH_END.z && combat.pillars[2]!.destroyed) return NORTH_END;
}

// Physics keeps the train pivot 1.24 m above the track datum on the causeway.
export function railSurfaceYAtZ(z: number, sampleY: number): number {
  let deckWeight = 0;
  if (z >= RAIL_POINTS.straightSouthZ && z <= RAIL_POINTS.straightNorthZ) {
    deckWeight = 1;
  } else if (z > SOUTH_GRADE_Z && z < SOUTH_CREST_Z) {
    deckWeight = southGradeWeight(z);
  } else if (z > RAIL_POINTS.straightNorthZ && z < 3250) {
    deckWeight = 1 - smoothstep01((z - RAIL_POINTS.straightNorthZ) / (3250 - RAIL_POINTS.straightNorthZ));
  }
  return sampleY - deckWeight * RAIL_DECK_OFFSET;
}

export function railPitchAtS(s: number): number {
  const halfSpan = 4.0;
  const p0 = railPoseAt(Math.max(0, s - halfSpan));
  const p1 = railPoseAt(Math.min(railLength, s + halfSpan));
  const y0 = railSurfaceYAtZ(p0.z, p0.y);
  const y1 = railSurfaceYAtZ(p1.z, p1.y);
  const ds = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  if (ds < 0.1) return 0;
  return -Math.atan2(y1 - y0, ds);
}

const wheelsets = {
  loco: [[-7.61, 0.58], [-5.61, 0.58], [-3.61, 0.58], [-0.06, 0.942],
    [1.9, 0.942], [3.86, 0.942], [5.82, 0.942], [7.86, 0.51]],
  boxcar: [[-4.62, 0.59], [4.62, 0.59]],
} as const;

export function railPose(pos: Vec3, s: number, headingRad: number, combat: CombatState, down: boolean,
  kind: TrainCarState['kind']) {
  const { x, z } = pos;
  const y = railSurfaceYAtZ(z, pos.y);
  const axles = wheelsets[kind];
  const rear = axles[0][0], front = axles.at(-1)![0];
  const span = tippedSpan(z, combat, down) ??
    (z < SOUTH_END.z ? tippedSpan(z + front, combat, down) :
      z > NORTH_END.z ? tippedSpan(z + rear, combat, down) : undefined);
  if (!span) return { x, y, z, headingRad, pitchRad: railPitchAtS(s) };

  const dz = z - span.z;
  const south = span === SOUTH_END;
  const fraction = (south ? dz + front : -dz - rear) / (front - rear);
  const pitchRad = span.pitch * Math.min(1, fraction);
  const c = Math.cos(span.pitch), t = Math.sin(span.pitch);
  const offset = y - HINGE_Y;
  if (fraction >= 1) return {
    x, headingRad, pitchRad,
    y: HINGE_Y + offset * c - dz * t,
    z: span.z + offset * t + dz * c,
  };

  // At a convex break the outer-axle chord cuts through the inner drivers.
  // Seat the rigid frame on the highest wheel constraint across both rail planes.
  const cos = Math.cos(pitchRad), sin = Math.sin(pitchRad);
  const center = dz * (dz * span.pitch > 0 ? c : 1) + offset * sin;
  let height = -Infinity;
  for (const [axle, radius] of axles) {
    const wheelZ = center + axle * cos + radius * sin;
    const flat = y + radius;
    const slope = HINGE_Y + (offset + radius - wheelZ * t) / c;
    height = Math.max(height, Math.min(flat, slope) + axle * sin - radius * cos);
  }
  return { x, y: height, z: span.z + center, headingRad, pitchRad };
}

export function piaveCarPose(car: TrainCarState, combat: CombatState, down: boolean, alpha = 1) {
  if (alpha === 1) return railPose(car.pos, car.s, car.headingRad, combat, down, car.kind);
  const s = lerp(car.prevS, car.s, alpha);
  const pos = {
    x: lerp(car.prevPos.x, car.pos.x, alpha),
    y: lerp(car.prevPos.y, car.pos.y, alpha),
    z: lerp(car.prevPos.z, car.pos.z, alpha),
  };
  return railPose(pos, s, car.prevS === car.s ? car.headingRad : railPoseAt(s).headingRad, combat, down, car.kind);
}

export function carAnchor(pose: ReturnType<typeof railPose>, height = 2.4): Vec3 {
  const forward = height * Math.sin(pose.pitchRad);
  return {
    x: pose.x + forward * Math.sin(pose.headingRad),
    y: pose.y + height * Math.cos(pose.pitchRad),
    z: pose.z + forward * Math.cos(pose.headingRad),
  };
}
