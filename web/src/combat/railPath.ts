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

export function railXAtZ(z: number): number {
  if (z <= 1150) return SOUTH_X;
  if (z < 1900) {
    const t = smoothstep01((z - 1150) / 750);
    return lerp(SOUTH_X, BRIDGE_X, t);
  }
  return BRIDGE_X;
}

export function railYAtZ(z: number, x: number): number {
  if (z < 1900) return terrainHeight(x, z) + 0.8;
  if (z < 1974) {
    const t = smoothstep01((z - 1900) / 74);
    return lerp(terrainHeight(x, z) + 0.8, RAIL_Y, t);
  }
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
  straightSouthZ: 1974,
  straightNorthZ: 2926,
  deckStartZ: 2280,
  deckEndZ: 2620,
  bridgeGapStartZ: BRIDGE_Z - 80,
  bridgeGapEndZ: BRIDGE_Z + 80,
} as const;
